import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * The browser imports the ingestion barrel directly, so the barrel's entire
 * transitive closure must stay free of Node built-ins. This walks the import
 * graph from src/pure.ts and fails on any `node:` specifier so a future edit
 * cannot quietly pull storage/dump.ts into the browser path.
 */

const SRC = join(import.meta.dirname, "..", "src");
const PURE = join(SRC, "pure.ts");
const SHARED_INDEX = join(import.meta.dirname, "..", "..", "shared", "src", "index.ts");

/** Extracts module specifiers from static import/export statements. */
function specifiers(source: string): string[] {
  const out: string[] = [];
  const fromRe = /\bfrom\s*["']([^"']+)["']/g;
  for (let m = fromRe.exec(source); m != null; m = fromRe.exec(source)) out.push(m[1]!);
  const sideEffectRe = /(?:^|\n)\s*import\s*["']([^"']+)["']/g;
  for (let m = sideEffectRe.exec(source); m != null; m = sideEffectRe.exec(source)) out.push(m[1]!);
  return out;
}

function resolveLocal(fromFile: string, spec: string): string | null {
  if (spec.startsWith(".")) {
    const base = resolve(dirname(fromFile), spec);
    if (base.endsWith(".js")) {
      const ts = base.slice(0, -3) + ".ts";
      return existsSync(ts) ? ts : null;
    }
    if (base.endsWith(".ts")) return existsSync(base) ? base : null;
    for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }
  if (spec === "@dante/shared") return existsSync(SHARED_INDEX) ? SHARED_INDEX : null;
  return null;
}

function closure(entry: string): { files: Set<string>; nodeSpecifiers: string[] } {
  const files = new Set<string>();
  const nodeSpecifiers: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, "utf-8");
    for (const spec of specifiers(source)) {
      if (spec.startsWith("node:")) {
        nodeSpecifiers.push(`${file}: ${spec}`);
        continue;
      }
      const local = resolveLocal(file, spec);
      if (local != null) queue.push(local);
    }
  }
  return { files, nodeSpecifiers };
}

describe("pure barrel is browser-safe", () => {
  it("has no node: module anywhere in its transitive closure", () => {
    const { files, nodeSpecifiers } = closure(PURE);
    expect(nodeSpecifiers).toEqual([]);
    expect(files.has(PURE)).toBe(true);
    // The closure must actually reach the pure modules, not an empty stub.
    expect([...files].some((f) => f.endsWith(join("src", "vergilize", "vergilize.ts")))).toBe(true);
    expect([...files].some((f) => f.endsWith(join("src", "flatten", "flatten.ts")))).toBe(true);
    expect([...files].some((f) => f.endsWith(join("src", "render", "render.ts")))).toBe(true);
    expect([...files].some((f) => f.endsWith(join("src", "wasm", "client.ts")))).toBe(true);
  });

  it("does not reach storage/dump.ts", () => {
    const { files } = closure(PURE);
    expect([...files].some((f) => f.endsWith(join("src", "storage", "dump.ts")))).toBe(false);
  });

  it("exports the pure API and excludes the Node-bound dump builder", async () => {
    const mod = await import("../src/pure.js");
    const names = Object.keys(mod);
    for (const name of [
      "vergilize",
      "flattenAll",
      "renderType",
      "checkInvariants",
      "reportIsClean",
      "classifyEnvelope",
      "parsePdbDebugEntry",
      "peMachineType",
      "loadModule",
      "instantiateModule",
      "assemble",
      "unpackPublics",
    ]) {
      expect(names, name).toContain(name);
    }
    expect(names).not.toContain("buildDumpDocument");
  });
});
