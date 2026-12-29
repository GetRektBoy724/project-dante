import { describe } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import type { PdbEnvelope } from "@dante/shared";
import { runG6 } from "./support/g6.js";

/**
 * G6 — real-PDB golden gate, over the committed REAL envelope for
 * 10.0.28000.3614 (the native CLI's output). The assertions live in
 * support/g6.ts so wasm-g6.test.ts can run the identical gate over a
 * WASM-produced envelope.
 */

const FIXTURES = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures");
const ENVELOPE_GZ = join(FIXTURES, "real-envelope-10.0.28000.3614.json.gz");
const GOLDENS = join(FIXTURES, "vergilius-goldens.json");

interface GoldenFile {
  goldens: Record<string, string>;
  drift: { types: string[] };
}

const env = JSON.parse(gunzipSync(readFileSync(ENVELOPE_GZ)).toString("utf-8")) as PdbEnvelope;
const golden = JSON.parse(readFileSync(GOLDENS, "utf-8")) as GoldenFile;

describe("G6: real-PDB renderer gate", () => {
  runG6(() => env, golden.goldens);
});
