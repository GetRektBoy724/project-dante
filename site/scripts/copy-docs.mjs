// The user guide is written once (docs/usage.md) and served to the site as-is,
// so what GitHub shows and what the site shows cannot drift. The corpus is
// read from the API at runtime, not bundled.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const guideSrc = join(root, "docs", "usage.md");
const guideDest = join(import.meta.dirname, "..", "public", "docs");

if (existsSync(guideSrc)) {
  mkdirSync(guideDest, { recursive: true });
  cpSync(guideSrc, join(guideDest, "usage.md"));
  console.log("site: user guide copied to public/docs");
} else {
  console.warn("site: docs/usage.md missing — the docs page will fail to load");
}
