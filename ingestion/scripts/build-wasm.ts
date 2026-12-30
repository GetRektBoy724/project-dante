import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

/**
 * Builds the in-browser PDB decoder (`dante_pdb` cdylib) for
 * wasm32-unknown-unknown and stages it for the site. Exits non-zero when the
 * gzipped module exceeds the plan's 1 MiB budget, so a size regression
 * fails the build rather than shipping.
 *
 * No wasm-bindgen / wasm-pack: the module exposes a plain C ABI (see
 * rust-cli/src/wasm.rs) and imports only `env.dante_progress`.
 *
 * Usage: npx tsx scripts/build-wasm.ts
 */

const CRATE = join(import.meta.dirname, "..", "rust-cli");
const SOURCE = join(CRATE, "target", "wasm32-unknown-unknown", "release", "dante_pdb.wasm");
const OUT_DIR = join(import.meta.dirname, "..", "..", "site", "public", "wasm");
const OUT = join(OUT_DIR, "dante-pdb.wasm");
const GZIP_BUDGET = 1_048_576;

function main(): void {
  const build = spawnSync(
    "cargo",
    ["build", "--release", "--target", "wasm32-unknown-unknown"],
    { cwd: CRATE, stdio: "inherit" },
  );
  if (build.status !== 0) {
    process.exit(build.status ?? 1);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  copyFileSync(SOURCE, OUT);

  const raw = statSync(OUT).size;
  const gzip = gzipSync(readFileSync(OUT)).length;
  const verdict = gzip > GZIP_BUDGET ? "OVER BUDGET" : "within budget";
  console.log(`dante-pdb.wasm  raw ${raw.toLocaleString()} B  gzip ${gzip.toLocaleString()} B  (${verdict}, budget ${GZIP_BUDGET.toLocaleString()} B)`);

  if (gzip > GZIP_BUDGET) {
    console.error(`build-wasm: gzip ${gzip} exceeds budget ${GZIP_BUDGET}`);
    process.exit(1);
  }
}

main();
