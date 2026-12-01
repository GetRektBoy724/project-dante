import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { vergilize } from "../src/vergilize/vergilize.js";

const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");

const pdb = readdirSync(CACHE).find((f) => f.endsWith(".pdb"))!;
const res = spawnSync(CLI, [join(CACHE, pdb)], { maxBuffer: 256 * 1024 * 1024 });
const env = JSON.parse(res.stdout.toString());

const db = vergilize(env);
const listEntryRecs = env.records.filter((r) => r.name === "LIST_ENTRY");
console.log(
  "records named LIST_ENTRY:",
  listEntryRecs.map((r) => [r.typeIndex, r.kind, r.forwardDecl]),
);
console.log("byName has LIST_ENTRY:", db.byName.has("LIST_ENTRY"));
const nodes = [...db.nodes.values()].filter((n) => n.name === "LIST_ENTRY");
console.log("nodes named LIST_ENTRY:", nodes.map((n) => [n.typeIndex, n.fields.length]));
writeFileSync(
  join(CACHE, "byname-sample.json"),
  JSON.stringify([...db.byName.keys()].slice(0, 20), null, 2),
);
console.log("byName sample:", [...db.byName.keys()].slice(0, 10));
