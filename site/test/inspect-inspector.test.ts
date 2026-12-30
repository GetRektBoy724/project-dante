import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createInspector, type Inspector } from "../src/inspect/client.js";
import { WASM_URL, type MainMessage, type WorkerMessage } from "../src/inspect/protocol.js";

/**
 * Drives the main-thread inspector against a fake Worker, so the lifecycle
 * rules are tested without a browser: the Worker is replaced on cancel, kept
 * when idle, and terminated for good on dispose. The decoder download is
 * cached for the whole module, so one fetch spy serves every test here and
 * each reads only the calls made since the test began.
 */

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;
  posted: MainMessage[] = [];

  constructor() {
    FakeWorker.instances.push(this);
  }

  postMessage(message: MainMessage): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Delivers a message as the browser would; a terminated worker delivers nothing. */
  emit(message: WorkerMessage): void {
    if (this.terminated) return;
    this.onmessage?.(new MessageEvent("message", { data: message }));
  }
}

const fetchMock = vi.fn(() => Promise.resolve(new Response(new Uint8Array([0, 97, 115, 109]).buffer)));

const bytes = () => new Uint8Array([1, 2, 3, 4]);

const EMPTY_DONE: WorkerMessage = {
  type: "done",
  envelope: { schemaVersion: 1, pdbGuid: "g", pdbAge: 1, declaredTypeCount: 0, records: [], publics: [] },
};

function latest(): FakeWorker {
  const worker = FakeWorker.instances.at(-1);
  if (!worker) throw new Error("no worker was created");
  return worker;
}

/** Waits until the current worker has been given the file. */
async function started(): Promise<FakeWorker> {
  await vi.waitFor(() => {
    if (!latest().posted.some((m) => m.type === "inspect")) throw new Error("inspect not posted yet");
  }, { timeout: 1000 });
  return latest();
}

beforeAll(() => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  FakeWorker.instances = [];
  fetchMock.mockClear();
});

describe("createInspector", () => {
  // first in the file: the decoder download is cached for the module, so only
  // this test can observe a failed download and its retry
  it("a failed decoder download reports decoder-unavailable and a retry downloads it again", async () => {
    const original = fetchMock.getMockImplementation();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    try {
      const inspector = createInspector();
      const seen: WorkerMessage[] = [];
      inspector.inspect(bytes(), (m) => seen.push(m));
      await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 1000 });
      expect(seen[0]).toMatchObject({ type: "error", code: "decoder-unavailable" });
      inspector.inspect(bytes(), (m) => seen.push(m));
      // the failed load was forgotten, so the decoder is fetched a second time
      // and delivered to the worker before the file is
      await vi.waitFor(() => expect(latest().posted.map((m) => m.type)).toEqual(["init", "inspect"]), { timeout: 1000 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      fetchMock.mockImplementation(original);
    }
  });

  it("downloads the decoder once and sends a copy to each new worker", async () => {
    const before = fetchMock.mock.calls.length;
    createInspector().inspect(bytes(), () => undefined);
    await started();
    createInspector().inspect(bytes(), () => undefined);
    await started();
    expect(fetchMock.mock.calls.length).toBe(before);
    expect(FakeWorker.instances[0]!.posted[0]).toMatchObject({ type: "init" });
    expect(FakeWorker.instances[1]!.posted[0]).toMatchObject({ type: "init" });
  });

  it("delivers the worker's messages, and done leaves it idle", async () => {
    const inspector = createInspector();
    const seen: WorkerMessage[] = [];
    inspector.inspect(bytes(), (m) => seen.push(m));
    const worker = await started();
    worker.emit({ type: "stage", stage: "types", count: 1 });
    worker.emit(EMPTY_DONE);
    expect(seen.map((m) => m.type)).toEqual(["stage", "done"]);
    inspector.cancel();
    expect(worker.terminated).toBe(false);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("cancel replaces a busy worker, and the old one can no longer deliver", async () => {
    const inspector = createInspector();
    const seen: WorkerMessage[] = [];
    inspector.inspect(bytes(), (m) => seen.push(m));
    const old = await started();
    inspector.cancel();
    expect(old.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(2);
    old.emit({ type: "stage", stage: "types", count: 1 });
    expect(seen).toEqual([]);
  });

  it("cancel before any decode replaces nothing", () => {
    const inspector = createInspector();
    inspector.cancel();
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]!.terminated).toBe(false);
  });

  it("dispose terminates the worker and does not replace it", async () => {
    const inspector = createInspector();
    inspector.inspect(bytes(), () => undefined);
    const worker = await started();
    inspector.dispose();
    expect(worker.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("transfers a whole buffer as is and copies a partial view", async () => {
    const inspector: Inspector = createInspector();
    inspector.inspect(bytes(), () => undefined);
    const whole = await started();
    const first = whole.posted[1];
    expect(first?.type === "inspect" && first.bytes.byteLength).toBe(4);

    const backing = new Uint8Array(8);
    inspector.inspect(backing.subarray(2, 6), () => undefined);
    await vi.waitFor(() => expect(latest().posted).toHaveLength(2));
    const second = latest().posted[1];
    expect(second?.type === "inspect" && second.bytes.byteLength).toBe(4);
  });
});
