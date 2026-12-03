import { describe, it, expect } from "vitest";
import type { PdbEnvelope, Record as PdbRecord } from "@dante/shared";
import { vergilize } from "../src/vergilize/vergilize.js";
import { flattenAll } from "../src/flatten/flatten.js";

/**
 * Compiler-generated anonymous structs and unions are not published types, so
 * they are dropped from `types`. Their members must still be reachable, or a
 * path like "_ACCESS_STATE.Privileges.InitialPrivilegeSet" dead-ends with no
 * way to tell "absent" from "unreachable".
 */
let ANON_TAG = "<unnamed-tag>";

function envelope(): PdbEnvelope {
  const records: PdbRecord[] = [
    { typeIndex: 100, kind: "struct", name: "PARENT", forwardDecl: false, sizeof: 8, fields: 101, data: [] },
    { typeIndex: 101, kind: "fieldlist", name: null, data: [
      { name: "Flags", typeIndex: 0x22, offset: 0, ordinal: 0 },
      { name: "Inner", typeIndex: 102, offset: 4, ordinal: 1 },
    ] },
    { typeIndex: 102, kind: "union", name: ANON_TAG, forwardDecl: false, sizeof: 4, fields: 103, data: [] },
    { typeIndex: 103, kind: "fieldlist", name: null, data: [
      { name: "AsLong", typeIndex: 0x22, offset: 0, ordinal: 0 },
      { name: "Nested", typeIndex: 104, offset: 0, ordinal: 1 },
    ] },
    { typeIndex: 104, kind: "struct", name: "<anonymous-tag>", forwardDecl: false, sizeof: 4, fields: 105, data: [] },
    { typeIndex: 105, kind: "fieldlist", name: null, data: [
      { name: "Depth", typeIndex: 0x22, offset: 0, ordinal: 0 },
    ] },
  ];
  return { schemaVersion: 1, declaredTypeCount: records.length, records } as PdbEnvelope;
}

describe("flatten: anonymous aggregates", () => {
  const types = flattenAll(vergilize(envelope()), envelope());
  const parent = types.find((t) => t.name === "PARENT")!;

  it("does not publish the anonymous aggregate as a type", () => {
    expect(types.map((t) => t.name)).not.toContain("<unnamed-tag>");
  });

  it("carries the anonymous union's members on the member that declares it", () => {
    const inner = parent.data.find((f) => f.name === "Inner")!;
    expect(inner.nested?.kind).toBe("union");
    expect(inner.nested?.sizeof).toBe(4);
    expect(inner.nested?.data.map((f) => f.name)).toEqual(["AsLong", "Nested"]);
    expect(inner.nested?.data[0]?.offset).toBe(0);
  });

  it("recurses into an anonymous aggregate nested inside another", () => {
    const inner = parent.data.find((f) => f.name === "Inner")!;
    const nested = inner.nested?.data.find((f) => f.name === "Nested")!;
    expect(nested.nested?.kind).toBe("struct");
    expect(nested.nested?.data[0]?.name).toBe("Depth");
  });

  it("leaves a named member without a nested body", () => {
    const flags = parent.data.find((f) => f.name === "Flags")!;
    expect(flags.nested).toBeUndefined();
  });
});

describe("flatten: the anonymous tag spelling split", () => {
  // PDB erasure renamed it: 18362-era dumps say <anonymous-tag>, 26100+ say
  // <unnamed-tag>. Both are compiler-generated and must be treated alike, or
  // one type becomes two depending on which era produced the dump.
  it("captures nested members for both spellings", () => {
    for (const tag of ["<unnamed-tag>", "<anonymous-tag>"]) {
      ANON_TAG = tag;
      const types = flattenAll(vergilize(envelope()), envelope());
      const inner = types.find((t) => t.name === "PARENT")!.data.find((f) => f.name === "Inner")!;
      expect(inner.nested?.data.map((f) => f.name), tag).toEqual(["AsLong", "Nested"]);
    }
    ANON_TAG = "<unnamed-tag>";
  });
});
