import { createHash } from "node:crypto";
import type { PdbEnvelope, DumpDocument, BuildMeta, DumpSymbol } from "@dante/shared";
export type { DumpDocument, BuildMeta };
import { vergilize } from "../vergilize/vergilize.js";
import { flattenAll, type FlatType } from "../flatten/flatten.js";
import { renderType } from "../render/render.js";
import { FORMAT_VERSION, RENDERER_VERSION, isPrimitiveIndex, primitiveRecord } from "@dante/shared";

/**
 * Produces the complete dump document for one build: the Vergilius-compatible
 * types array (flattened rows + rendered C), the symbols array, provenance,
 * and the canonical build hash (equal hash = skip republish).
 */

/** Family classification from a Win10+ buildnumber (e.g. 10.0.26100.x). */
export function familyOf(buildnumber: string): { family: string; osname: string } {
  const m = /(\d+)\.(\d+)\.(\d+)\./.exec(buildnumber);
  const ubr = m ? Number(m[3]) : 0;
  // Line names per Microsoft's release information (learn.microsoft.com/
  // windows/release-health/windows11-release-information): 26H1 = build
  // 28000 (the new-device base shipped 2026-02), 26H2 = build 26300 (the
  // fall enablement update for existing devices), 25H2 = 26200. The
  // enablement lines (26200/26300) never appear as nt buildnumbers — their
  // ntoskrnl files stay on the 26100.x line — so the ranges below are what
  // the nt corpus can actually reach.
  if (ubr >= 28000) return { family: "Windows 11", osname: "26H1" };
  if (ubr >= 26100) return { family: "Windows 11", osname: "24H2" };
  if (ubr >= 26040) return { family: "Windows 11", osname: "24H2 (Preview)" };
  if (ubr >= 22621) return { family: "Windows 11", osname: "23H2" };
  if (ubr >= 22000) return { family: "Windows 11", osname: "22H2" };
  if (ubr >= 19045) return { family: "Windows 10", osname: "22H2" };
  if (ubr >= 19044) return { family: "Windows 10", osname: "21H2" };
  if (ubr >= 19041) return { family: "Windows 10", osname: "20H1" };
  if (ubr >= 18363) return { family: "Windows 10", osname: "19H2" };
  if (ubr >= 18362) return { family: "Windows 10", osname: "19H1" };
  if (ubr >= 17763) return { family: "Windows 10", osname: "1809" };
  if (ubr >= 17134) return { family: "Windows 10", osname: "1803" };
  if (ubr >= 16299) return { family: "Windows 10", osname: "1709" };
  if (ubr >= 15063) return { family: "Windows 10", osname: "1703" };
  if (ubr >= 14393) return { family: "Windows 10", osname: "1607" };
  if (ubr >= 10586) return { family: "Windows 10", osname: "1511" };
  if (ubr >= 10240) return { family: "Windows 10", osname: "1507" };
  return { family: "Windows 10", osname: `build ${ubr}` };
}


/**
 * Every primitive index referenced anywhere in the dump: member type ids,
 * underlying types, array elements, and flattened field rows.
 */
function referencedPrimitives(
  envelope: PdbEnvelope,
  types: Array<{ data: Array<{ id: number }> }>,
): number[] {
  const found = new Set<number>();
  const note = (ti: number | null | undefined): void => {
    if (ti != null && isPrimitiveIndex(ti)) found.add(ti);
  };
  for (const r of envelope.records) {
    note(r.underlying_type);
    if (r.kind === "fieldlist") {
      for (const row of r.data as Array<{ typeIndex?: number; kind?: string }>) {
        note(row.typeIndex);
      }
    }
  }
  for (const t of types) for (const f of t.data) note(f.id);
  return [...found];
}

/**
 * Hash of a dump's SEMANTIC content (types, symbols, provenance) excluding
 * the renderer version. Two dumps with equal semantic hashes differ only in
 * derived text (cSource) — safe to re-render in place.
 */
export function semanticHashOf(doc: DumpDocument): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        t: doc.types.map((t) => [t.name, t.kind, t.sizeof, t.data]),
        s: doc.symbols.map((s) => [s.name, s.rva, s.section]),
        g: doc.pdbGuid,
        a: doc.pdbAge,
        v: doc.format,
      }),
    )
    .digest("hex");
}

export function buildDumpDocument(
  envelope: PdbEnvelope,
  build: BuildMeta,
  revision = 0,
  flatInput?: FlatType[],
): DumpDocument {
  const records = new Map(envelope.records.map((r) => [r.typeIndex, r] as const));

  const types = (flatInput ?? flattenAll(vergilize(envelope), envelope))
    .map((t) => ({
      ...t,
      cSource: renderType(records, t.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const symbols = envelope.publics
    .map((p) => ({ ...p, isFunction: (p as { isFunction?: boolean }).isFunction ?? false }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // canonical build hash: over the semantic content (types + symbols),
  // sorted, provenance included — equal content ⇒ equal hash regardless of
  // TPI record ordering
  // typeTable: every record, minimal shape (short keys keep the dump small)
  const typeTable: Record<string, { k: string; n?: string; s?: number; u?: number; d?: number[] }> = {};
  for (const r of envelope.records) {
    const row: { k: string; n?: string; s?: number; u?: number; d?: number[] } = { k: r.kind };
    if (r.name) row.n = r.name;
    if (r.sizeof != null) row.s = r.sizeof;
    if (r.underlying_type != null) row.u = r.underlying_type;
    if (r.kind === "array" && r.data && r.data.length > 0) {
      row.d = (r.data as unknown[]).map(Number);
    }
    typeTable[String(r.typeIndex)] = row;
  }

  // Primitives (TPI indexes < 0x1000) are not stream records, so without
  // this every consumer resolving a member id (site field table, API
  // clients) hits a hole. Emit only the ones actually referenced.
  for (const ti of referencedPrimitives(envelope, types)) {
    const prim = primitiveRecord(ti);
    if (!prim) continue;
    if (prim.kind === "pointer") {
      typeTable[String(ti)] = { k: "pointer", u: prim.underlying_type, s: 8 };
    } else {
      typeTable[String(ti)] = { k: "base", n: prim.name, s: prim.sizeof };
    }
  }

  const semantic = {
    t: types.map((t) => [t.name, t.kind, t.sizeof, t.data]),
    s: symbols.map((s) => [s.name, s.rva, s.section]),
    g: envelope.pdbGuid,
    a: envelope.pdbAge,
    v: envelope.schemaVersion,
  };
  const buildHash = createHash("sha256")
    .update(JSON.stringify({ ...semantic, rv: RENDERER_VERSION }))
    .digest("hex");


  const { family, osname } = familyOf(build.buildnumber);

  return {
    format: FORMAT_VERSION,
    revision: 1,
    binary: build.binary,
    typeTable,
    family,
    osname,
    buildnumber: build.buildnumber,
    arch: build.arch,
    timestamp: build.timestamp,
    pdbGuid: envelope.pdbGuid,
    pdbAge: envelope.pdbAge,
    ...(build.pdbName != null && { pdbName: build.pdbName }),
    ...(build.sizeOfImage != null && { sizeOfImage: build.sizeOfImage }),
    ...(build.peSha256 != null && { peSha256: build.peSha256 }),
    ...(build.peMachine != null && { peMachine: build.peMachine }),
    buildHash,
    types,
    symbols,
  };
}
