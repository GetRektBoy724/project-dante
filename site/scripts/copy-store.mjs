// Bundles the committed store into the site build so the deployed site is
// self-contained (the worker API arrives in W7.3; the site does not depend
// on it for v1).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const src = join(root, "data", "store");
const dest = join(import.meta.dirname, "..", "public", "store");

if (!existsSync(src)) {
  console.error("site: data/store missing — run the ingestion pipeline first");
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log("site: store copied to public/store");

// The user guide is written once (docs/usage.md) and served to the site as-is,
// so what GitHub shows and what the site shows cannot drift.
const guideSrc = join(root, "docs", "usage.md");
const guideDest = join(import.meta.dirname, "..", "public", "docs");
if (existsSync(guideSrc)) {
  mkdirSync(guideDest, { recursive: true });
  cpSync(guideSrc, join(guideDest, "usage.md"));
  console.log("site: user guide copied to public/docs");
} else {
  console.warn("site: docs/usage.md missing — the docs page will fail to load");
}
