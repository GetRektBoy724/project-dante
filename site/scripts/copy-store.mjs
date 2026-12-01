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
