import { describe, it, expect } from "vitest";
import { reduceInspect, extractionOf, initialInspectState, type InspectState } from "../src/inspect/state.js";
import type { Identification } from "../src/inspect/identify.js";
import type { StoreIndex } from "../src/store.js";

const GUID = "72c69e72-6c64-8bc1-8257-af38fa78a2f2";

function build(buildnumber: string, arch: string, pdbAge: number): StoreIndex["builds"][number] {
  return {
    buildnumber, arch, binary: "ntoskrnl.exe", family: "Windows 11", osname: "24H2",
    buildHash: "h" + buildnumber, timestamp: 0, file: "f", pdbGuid: GUID, pdbAge,
  };
}

const INDEX: StoreIndex = { format: 1, updated: "2026-01-01T00:00:00.000Z", builds: [build("10.0.26100.4061", "x64", 6)] };

const PDB: Identification = { kind: "pdb", guid: GUID, age: 6, machine: 0x8664, declaredTypes: 10 };
const PE: Identification = { kind: "pe", machine: 0x8664, pdbName: "ntoskrnl.pdb", guid: GUID, age: 6 };

const envelope = (records = 1, publics = 1) => ({
  schemaVersion: 1 as const,
  pdbGuid: GUID,
  pdbAge: 6,
  declaredTypeCount: records,
  records: Array.from({ length: records }, (_, i) => ({
    typeIndex: i + 1,
    kind: "struct" as const,
    name: `T${i}`,
    size: 8,
    fields: null,
    data: [],
  })),
  publics: Array.from({ length: publics }, (_, i) => ({ name: `S${i}`, rva: i, section: 1, isFunction: true })),
});

/** Drives the reducer through a sequence of actions. */
function run(...actions: Parameters<typeof reduceInspect>[1][]): InspectState {
  return actions.reduce(reduceInspect, initialInspectState());
}

const parsing = (): InspectState =>
  run(
    { type: "fileChosen", name: "a.pdb", size: 3 },
    { type: "identify", identification: PDB, index: null },
  );

describe("reduceInspect", () => {
  it("starts idle with no consent and no local copy", () => {
    const s = initialInspectState();
    expect(s.phase).toBe("idle");
    expect(s.consent).toEqual({ kind: "idle" });
    expect(s.keepLocal).toBe(false);
  });

  it("fileChosen moves to identifying and keeps the file name", () => {
    const s = run({ type: "fileChosen", name: "a.pdb", size: 3 });
    expect(s.phase).toBe("identifying");
    expect(s).toMatchObject({ name: "a.pdb", size: 3 });
  });

  it("identify of a PDB moves to parsing with empty progress", () => {
    const s = parsing();
    expect(s.phase).toBe("parsing");
    expect(s).toMatchObject({ identification: PDB, records: null, publics: null, match: null });
  });

  it("identify of an exact corpus build stops in inCorpus with the match", () => {
    const s = run(
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: INDEX },
    );
    expect(s.phase).toBe("inCorpus");
    expect(s.match?.exact?.buildnumber).toBe("10.0.26100.4061");
  });

  it("parseAnyway resumes parsing after an exact match", () => {
    const s = run(
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: INDEX },
      { type: "parseAnyway" },
    );
    expect(s.phase).toBe("parsing");
  });

  it("identify of a PE waits for a decision", () => {
    const s = run({ type: "fileChosen", name: "a.exe", size: 3 }, { type: "identify", identification: PE, index: null });
    expect(s.phase).toBe("identified");
  });

  it("a GUID shared with another arch is never an exact match", () => {
    const arm: Identification = { ...PDB, machine: 0xaa64 };
    const s = run({ type: "fileChosen", name: "a.pdb", size: 3 }, { type: "identify", identification: arm, index: INDEX });
    expect(s.phase).toBe("parsing");
    expect(s.match).toEqual({ exact: null, guidOnly: [INDEX.builds[0]] });
  });

  it("stage, types and publics fill the counters", () => {
    const s = run(
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: null },
      { type: "stage", stage: "types", count: 4 },
      { type: "types", count: 7 },
      { type: "publics", publics: envelope(0, 3).publics },
    );
    expect(s).toMatchObject({ phase: "parsing", progress: 4, records: 7, publics: 3 });
  });

  it("done carries the envelope and the identification", () => {
    const env = envelope();
    const s = run(
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: null },
      { type: "done", envelope: env },
    );
    expect(s).toMatchObject({ phase: "done", envelope: env, identification: PDB });
  });

  it("error clears progress and records code + detail", () => {
    const s = run(
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: null },
      { type: "stage", stage: "types", count: 4 },
      { type: "types", count: 7 },
      { type: "error", code: "oom", detail: "out of memory" },
    );
    expect(s).toEqual({
      phase: "failed",
      code: "oom",
      detail: "out of memory",
      name: "a.pdb",
      size: 3,
      consent: { kind: "idle" },
      keepLocal: false,
    });
  });

  it("cancelled ends a parse in flight", () => {
    const s = run({ type: "fileChosen", name: "a.pdb", size: 3 }, { type: "cancelled" });
    expect(s.phase).toBe("cancelled");
  });

  it("cancelled cannot follow done, failed or cancelled", () => {
    const done: Parameters<typeof reduceInspect>[1][] = [
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "identify", identification: PDB, index: null },
      { type: "done", envelope: envelope() },
    ];
    const after = reduceInspect(done.reduce(reduceInspect, initialInspectState()), { type: "cancelled" });
    expect(after.phase).toBe("done");
    const failed = run({ type: "fileChosen", name: "a.pdb", size: 3 }, { type: "error", code: "not-a-pdb", detail: "x" });
    expect(reduceInspect(failed, { type: "cancelled" }).phase).toBe("failed");
    const cancelled = run({ type: "fileChosen", name: "a.pdb", size: 3 }, { type: "cancelled" });
    expect(reduceInspect(cancelled, { type: "cancelled" }).phase).toBe("cancelled");
  });

  it("reset returns to the initial state, keeping the keep-local choice", () => {
    const s = run(
      { type: "keepLocal", on: true },
      { type: "fileChosen", name: "a.pdb", size: 3 },
      { type: "reset" },
    );
    expect(s).toEqual({ phase: "idle", name: null, size: 0, consent: { kind: "idle" }, keepLocal: true });
  });

  it("consent is only given after consentShown then consentAnswered(true)", () => {
    const base: Parameters<typeof reduceInspect>[1][] = [{ type: "fileChosen", name: "a.exe", size: 3 }, { type: "identify", identification: PE, index: null }];
    const skipped = run(...base, { type: "consentAnswered", agreed: true });
    expect(skipped.consent).toEqual({ kind: "idle" });
    const shown = run(...base, { type: "consentShown" });
    expect(shown.consent).toEqual({ kind: "disclosed" });
    expect(run(...base, { type: "consentShown" }, { type: "consentAnswered", agreed: true }).consent).toEqual({ kind: "given" });
    const declined = run(...base, { type: "consentShown" }, { type: "consentAnswered", agreed: false });
    expect(declined.consent).toEqual({ kind: "declined" });
    // a refusal is final: showing the disclosure again changes nothing
    expect(reduceInspect(declined, { type: "consentShown" }).consent).toEqual({ kind: "declined" });
    expect(reduceInspect(declined, { type: "consentAnswered", agreed: true }).consent).toEqual({ kind: "declined" });
  });

  it("a settled fetch asks again: consent returns to idle so a retry needs a new yes", () => {
    const given = run(
      { type: "fileChosen", name: "a.exe", size: 3 },
      { type: "identify", identification: PE, index: null },
      { type: "consentShown" },
      { type: "consentAnswered", agreed: true },
    );
    const settled = reduceInspect(given, { type: "fetchSettled" });
    expect(settled.consent).toEqual({ kind: "idle" });
    expect(settled.phase).toBe("identified");
    // the question is asked again before anything may be fetched
    expect(reduceInspect(settled, { type: "consentShown" }).consent).toEqual({ kind: "disclosed" });
  });

  it("fetchSettled leaves a refusal and an unanswered question as they are", () => {
    const base: Parameters<typeof reduceInspect>[1][] = [
      { type: "fileChosen", name: "a.exe", size: 3 },
      { type: "identify", identification: PE, index: null },
      { type: "consentShown" },
    ];
    expect(reduceInspect(run(...base, { type: "consentAnswered", agreed: false }), { type: "fetchSettled" }).consent).toEqual({ kind: "declined" });
    expect(reduceInspect(run(...base), { type: "fetchSettled" }).consent).toEqual({ kind: "disclosed" });
  });

  it("a reproduction link opens the fetch offer with consent still to ask", () => {
    const s = reduceInspect(initialInspectState(), { type: "prefilled", identification: PE });
    expect(s).toMatchObject({ phase: "identified", identification: PE, name: "ntoskrnl.pdb", consent: { kind: "idle" } });
    expect(reduceInspect(s, { type: "consentShown" }).consent).toEqual({ kind: "disclosed" });
  });

  it("a reproduction link never replaces a view that already shows a file", () => {
    const parsingState = parsing();
    expect(reduceInspect(parsingState, { type: "prefilled", identification: PE }).phase).toBe("parsing");
  });

  it("restored re-opens a kept envelope as done", () => {
    const env = envelope();
    const s = run({ type: "restored", name: "a.pdb", envelope: env, identification: PDB, index: null });
    expect(s).toMatchObject({ phase: "done", envelope: env, name: "a.pdb" });
  });

  it("late messages after a terminal state are ignored", () => {
    const cancelled = run({ type: "fileChosen", name: "a.pdb", size: 3 }, { type: "cancelled" });
    expect(reduceInspect(cancelled, { type: "stage", stage: "types", count: 1 }).phase).toBe("cancelled");
    expect(reduceInspect(cancelled, { type: "done", envelope: envelope() }).phase).toBe("cancelled");
  });
});

describe("extractionOf", () => {
  it("maps the machine to an arch and carries guid + age", () => {
    expect(extractionOf(PDB)).toEqual({ guid: GUID, age: 6, arch: "x64" });
    expect(extractionOf({ ...PDB, machine: 0xaa64 }).arch).toBe("arm64");
  });
  it("a PE without a debug entry has no identity to match", () => {
    expect(extractionOf({ kind: "pe", machine: 0x8664, pdbName: null, guid: null, age: null })).toBeNull();
  });
  it("unknown files yield nothing", () => {
    expect(extractionOf({ kind: "unknown" })).toBeNull();
  });
});
