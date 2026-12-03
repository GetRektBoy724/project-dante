import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PdbEnvelope } from "@dante/shared";
import { vergilize } from "../src/vergilize/vergilize.js";
import { flattenAll } from "../src/flatten/flatten.js";
import { buildDumpDocument } from "../src/storage/dump.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";

// The invariant gate and the document build both need vergilize + flatten.
// Sharing one result is the optimization; these tests pin that sharing it
// cannot change either output.
const ENVELOPE = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "corpus-envelope.json");
const envelope = JSON.parse(readFileSync(ENVELOPE, "utf-8")) as PdbEnvelope;
const meta = {
  binary: "ntoskrnl.exe", family: "", osname: "",
  buildnumber: "10.0.28000.3614", arch: "x64" as const, timestamp: 0,
};

describe("shared flatten: results are identical", () => {
  const flat = flattenAll(vergilize(envelope), envelope);

  it("buildDumpDocument is byte-identical with a shared flat", () => {
    const own = buildDumpDocument(envelope, meta);
    const shared = buildDumpDocument(envelope, meta, 0, flat);
    expect(JSON.stringify(shared)).toBe(JSON.stringify(own));
  });

  it("checkInvariants agrees with and without a shared flat", () => {
    const own = checkInvariants(envelope);
    const shared = checkInvariants(envelope, new Set(), flat);
    expect(JSON.stringify(shared)).toBe(JSON.stringify(own));
    expect(reportIsClean(shared)).toBe(reportIsClean(own));
  });
});
