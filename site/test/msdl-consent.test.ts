import { describe, it, expect, vi, beforeEach } from "vitest";
import { disclose, giveConsent, type ConsentState } from "../src/inspect/consent.js";
import { startFetch, type FetchSource } from "../src/inspect/msdl.js";
import type { Identification } from "../src/inspect/identify.js";

const pdb: Identification = {
  kind: "pdb",
  guid: "727ccec0-d755-5847-c444-4de4a55320f0",
  age: 6,
  machine: 0x8664,
  declaredTypes: 12533,
};
const source: FetchSource = { kind: "pdb", pdbName: "ntkrnlmp.pdb", identification: pdb };

function mockFetch() {
  const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("consent state machine", () => {
  it("starts idle, and disclosure does not grant consent", () => {
    let state: ConsentState = { kind: "idle" };
    state = disclose(state);
    expect(state.kind).toBe("disclosed");
  });

  it("only an explicit yes reaches given, and a no ends at declined", () => {
    let state: ConsentState = { kind: "idle" };
    state = disclose(state);
    expect(giveConsent(state, true).kind).toBe("given");
    expect(giveConsent(state, false).kind).toBe("declined");
  });

  it("consent cannot be given before the disclosure was shown", () => {
    expect(giveConsent({ kind: "idle" }, true).kind).toBe("idle");
  });

  it("declining is final: a second ask does not re-open consent", () => {
    let state: ConsentState = { kind: "idle" };
    state = disclose(state);
    state = giveConsent(state, false);
    expect(disclose(state).kind).toBe("declined");
  });
});

describe("msdl fetch is consent-gated", () => {
  it("makes NO request unless consent was given", async () => {
    const fetchMock = mockFetch();
    const onProgress = vi.fn();
    const { promise } = startFetch({ source, consent: { kind: "disclosed" }, fetch: fetchMock, onProgress });
    await expect(promise).rejects.toThrow(/consent/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks the API for the PDB once consent is given", async () => {
    const fetchMock = mockFetch();
    const { promise } = startFetch({ source, consent: { kind: "given" }, fetch: fetchMock });
    const bytes = await promise;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0]![0]), "http://localhost:5173");
    expect(url.pathname).toBe("/pdb");
    expect(url.searchParams.get("name")).toBe("ntkrnlmp.pdb");
    expect(url.searchParams.get("guid")).toBe(pdb.guid);
    expect(url.searchParams.get("age")).toBe("6");
    expect([...bytes]).toEqual([1, 2, 3]);
  });

  it("refuses a source that names no PDB", () => {
    const fetchMock = mockFetch();
    const noPdb: FetchSource = { kind: "pe", pdbName: null, identification: { kind: "pe", machine: 0x8664, pdbName: null, guid: null, age: null } };
    expect(() => startFetch({ source: noPdb, consent: { kind: "given" }, fetch: fetchMock })).toThrow(/no PDB/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("honours an abort signal", async () => {
    const controller = new AbortController();
    // a fetch that never completes on its own, so only the abort can end it
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const { promise } = startFetch({ source, consent: { kind: "given" }, fetch: fetchMock as unknown as typeof fetch, signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops reading a streamed body when aborted mid-download", async () => {
    const controller = new AbortController();
    let cancelled = false;
    let pulls = 0;
    // a body that keeps sending, like a long download: only the abort can end it
    const body = new ReadableStream<Uint8Array>({
      async pull(streamController) {
        pulls++;
        // pace the stream like a network would, so it never ends before the abort
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (!cancelled) streamController.enqueue(new Uint8Array([1]));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    const onProgress = vi.fn();
    const { promise } = startFetch({ source, consent: { kind: "given" }, fetch: fetchMock, signal: controller.signal, onProgress });
    // abort once the body has started arriving, as "start over" would
    await vi.waitFor(() => expect(onProgress).toHaveBeenCalled(), { timeout: 1000 });
    controller.abort();
    await expect(promise).rejects.toThrow();
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(50);
  });

  it("reports progress as the body arrives", async () => {
    const fetchMock = mockFetch();
    const onProgress = vi.fn();
    await startFetch({ source, consent: { kind: "given" }, fetch: fetchMock, onProgress }).promise;
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ loaded: 0 }));
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ loaded: 3 }));
  });
});
