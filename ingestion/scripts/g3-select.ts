import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { vergilize } from "../src/vergilize/vergilize.js";
import type { PdbEnvelope } from "@dante/shared";

const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");

const pdb = readdirSync(CACHE).find((f) => f.endsWith(".pdb"))!;
const res = spawnSync(CLI, [join(CACHE, pdb)], { maxBuffer: 256 * 1024 * 1024 });
const env: PdbEnvelope = JSON.parse(res.stdout.toString());
const db = vergilize(env);
const recs = new Map(env.records.map((r) => [r.typeIndex, r] as const));

interface Candidate {
  name: string;
  typeIndex: number;
  sizeof: number;
  members: number;
  seam: string;
  detail: string;
}

const candidates: Candidate[] = [];

for (const node of db.nodes.values()) {
  if (node.kind !== "struct" && node.kind !== "union") continue;
  if (node.name == null) continue;
  const rec = recs.get(node.typeIndex);
  if (!rec) continue;

  // member type records for seam analysis
  const memberRecs = node.fields
    .map((f) => recs.get(f.typeIndex))
    .filter((r): r is NonNullable<typeof r> => r != null);

  // 1. huge fieldlist
  if (node.fields.length > 150) {
    candidates.push({
      name: node.name, typeIndex: node.typeIndex, sizeof: node.sizeof,
      members: node.fields.length,
      seam: "huge-fieldlist",
      detail: `${node.fields.length} members`,
    });
    continue;
  }

  // 2. bitfield-heavy unions (all-bitfield ideal; >= 2 when strict none exist)
  const bitfieldMembers = node.fields.filter((f) => f.bitfieldWidth != null);
  const bfStrict = node.fields.length >= 3 && bitfieldMembers.length === node.fields.length;
  const bfLoose = node.fields.length >= 3 && bitfieldMembers.length >= 2;
  if (node.kind === "union" && (bfStrict || (bfLoose && !candidates.some((c) => c.seam === "bitfield-union" && c.name === node.name)))) {
    candidates.push({
      name: node.name, typeIndex: node.typeIndex, sizeof: node.sizeof,
      members: node.fields.length,
      seam: "bitfield-union",
      detail: `${bitfieldMembers.length}/${node.fields.length} bitfield members${bfStrict ? " (strict)" : ""}`,
    });
    continue;
  }

  // 3. members whose type is an anonymous union/struct (nested, anon at nonzero offset)
  const anonNested = node.fields.filter((f) => {
    const mr = recs.get(f.typeIndex);
    return mr && ["union", "struct"].includes(mr.kind) && mr.forwardDecl !== true;
  });
  const anonAtNonzero = anonNested.filter((f) => f.offset > 0);
  if (anonAtNonzero.length >= 2 && node.kind === "struct") {
    candidates.push({
      name: node.name, typeIndex: node.typeIndex, sizeof: node.sizeof,
      members: node.fields.length,
      seam: "anon-union-at-offset",
      detail: `${anonNested.length} anon members, ${anonAtNonzero.length} at nonzero offsets`,
    });
    continue;
  }

  // 4. zero-sized arrays among member types
  const zeroArr = memberRecs.filter(
    (mr) => mr.kind === "array" && (mr.sizeof === 0 || (mr.data ?? []).some((d) => Number(d) === 0)),
  );
  if (zeroArr.length > 0 && node.kind === "struct") {
    candidates.push({
      name: node.name, typeIndex: node.typeIndex, sizeof: node.sizeof,
      members: node.fields.length,
      seam: "zero-sized-array",
      detail: `${zeroArr.length} zero-sized array member(s)`,
    });
  }
}

// opaque forward refs actually referenced by members
const opaqueReferenced: { name: string; ti: number; refName: string }[] = [];
for (const node of db.nodes.values()) {
  if (node.name == null || (node.kind !== "struct" && node.kind !== "union")) continue;
  for (const f of node.fields) {
    const mr = recs.get(f.typeIndex);
    if (mr?.forwardDecl && mr.name && !db.byName.has(mr.name)) {
      opaqueReferenced.push({ name: node.name, ti: node.typeIndex, refName: mr.name });
      break;
    }
  }
}

console.log("=== candidates by seam ===");
for (const seam of ["huge-fieldlist", "bitfield-union", "anon-union-at-offset", "zero-sized-array"]) {
  const list = candidates.filter((c) => c.seam === seam).slice(0, 4);
  console.log(`\n${seam}:`);
  for (const c of list) console.log(`  ${c.name} (ti=${c.typeIndex}, size=${c.sizeof}, ${c.detail})`);
}
console.log(`\nopaque-forward-ref referrers (structs referencing never-defined types):`);
for (const o of opaqueReferenced.slice(0, 6)) {
  console.log(`  ${o.name} (ti=${o.ti}) -> opaque ref to ${o.refName}`);
}
