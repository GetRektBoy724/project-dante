import { createHash } from "node:crypto";
import type { PdbEnvelope } from "@dante/shared";
import { vergilize } from "../vergilize/vergilize.js";
import { flattenAll, type FlatType } from "../flatten/flatten.js";
import { renderType } from "../render/render.js";
import { FORMAT_VERSION } from "@dante/shared";

/**
 * Produces the complete dump document for one build: the Vergilius-compatible
 * types array (flattened rows + rendered C), the symbols array, provenance,
 * and the canonical build hash (equal hash = skip republish).
 */

export interface BuildMeta {
  /** Source module (ntoskrnl.exe, hal.dll, ...). v1 ingests ntoskrnl.exe
   *  only, but the dimension exists from day one — a later revision bump
   *  would be a migration, this is a field. */
  binary: string;
  family: string;
  osname: string;
  buildnumber: string;
  arch: "x86" | "x64" | "arm64";
  timestamp: number;
}

export interface DumpDocument {
  format: number;
  revision: number;
  binary: string;
  /** Minimal resolution table for EVERY record typeIndex: kind, name,
   *  sizeof, underlying_type. Lets the dump-based diff adapter (site,
   *  worker) run the full TypeDiffer without the envelope — including the
   *  G-DIFF lesson: resolve members through this table, never compare raw
   *  TPI indices. */
  typeTable: Record<string, { k: string; n?: string; s?: number; u?: number; d?: number[] }>;
  family: string;
  osname: string;
  buildnumber: string;
  arch: string;
  timestamp: number;
  pdbGuid: string;
  pdbAge: number;
  buildHash: string;
  types: Array<FlatType & { cSource: string }>;
  symbols: Array<{ name: string; rva: number; section: string | number; isFunction: boolean }>;
}

/** Family classification from a Win10+ buildnumber (e.g. 10.0.26100.x). */
export function familyOf(buildnumber: string): { family: string; osname: string } {
  const m = /(\d+)\.(\d+)\.(\d+)\./.exec(buildnumber);
  const ubr = m ? Number(m[3]) : 0;
  if (ubr >= 28000) return { family: "Windows 11", osname: "26H2" };
  if (ubr >= 27000) return { family: "Windows 11", osname: "25H2" };
  if (ubr >= 26200) return { family: "Windows 11", osname: "25H2" };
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

export function buildDumpDocument(
  envelope: PdbEnvelope,
  build: BuildMeta,
  revision = 0,
): DumpDocument {
  const db = vergilize(envelope);
  const records = new Map(envelope.records.map((r) => [r.typeIndex, r] as const));

  const types = flattenAll(db, envelope)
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

  const canon = JSON.stringify({
    t: types.map((t) => [t.name, t.kind, t.sizeof, t.data]),
    s: symbols.map((s) => [s.name, s.rva, s.section]),
    g: envelope.pdbGuid,
    a: envelope.pdbAge,
    v: envelope.schemaVersion,
  });
  const buildHash = createHash("sha256").update(canon).digest("hex");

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
    buildHash,
    types,
    symbols,
  };
}
