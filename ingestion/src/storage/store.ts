import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import type { DumpDocument } from "./dump.js";

/**
 * Append-only bundle store: one brotli'd whole-build bundle per build under
 * <root>/dumps/<arch>/<buildnumber>.json.br, plus an index.json manifest
 * with the per-type-name reverse index (the cross-build search/diff key).
 *
 * APPEND-ONLY RULE (enforced, not conventional): rewriting an existing
 * build's bundle or removing a build from the index is a HARD ERROR. The
 * corpus only grows; a bad build gets superseded by a new entry carrying a
 * different buildHash, never by editing history.
 */

export class AppendOnlyError extends Error {}

export interface IndexEntry {
  buildnumber: string;
  arch: string;
  binary: string;
  family: string;
  osname: string;
  pdbGuid: string;
  pdbAge: number;
  buildHash: string;
  timestamp: number;
  file: string;
}

export interface StoreIndex {
  format: number;
  updated: string;
  builds: IndexEntry[];
  /** typeName -> per-binary build lists (sorted). _LIST_ENTRY exists in many
   *  binaries; the reverse index must disambiguate by module. */
  types: Record<string, Record<string, string[]>>;
}

export class BundleStore {
  constructor(private readonly root: string) {
    mkdirSync(join(root, "dumps"), { recursive: true });
  }

  private index(): StoreIndex | null {
    const p = join(this.root, "index.json");
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf-8")) as StoreIndex;
  }

  private writeIndex(idx: StoreIndex): void {
    // stable ordering: builds by buildnumber desc; type names sorted
    idx.builds.sort((a, b) => b.buildnumber.localeCompare(a.buildnumber));
    const types: Record<string, Record<string, string[]>> = {};
    for (const name of Object.keys(idx.types).sort()) {
      const perBinary: Record<string, string[]> = {};
      for (const bin of Object.keys(idx.types[name]!).sort()) {
        perBinary[bin] = idx.types[name]![bin]!.slice().sort();
      }
      types[name] = perBinary;
    }
    idx.types = types;
    writeFileSync(join(this.root, "index.json"), JSON.stringify(idx) + "\n");
  }

  buildPath(binary: string, arch: string, buildnumber: string): string {
    return join(this.root, "dumps", binary, arch, `${buildnumber}.json.br`);
  }

  /** Returns the stored buildHash if this build is already published. */
  hashOf(binary: string, arch: string, buildnumber: string): string | null {
    const idx = this.index();
    const e = idx?.builds.find(
      (b) => b.binary === binary && b.arch === arch && b.buildnumber === buildnumber,
    );
    return e?.buildHash ?? null;
  }

  /**
   * Publishes a dump. Equal buildHash → skip (idempotent republish).
   * Different buildHash for an EXISTING buildnumber → AppendOnlyError.
   */
  publish(doc: DumpDocument): { action: "published" | "skipped" } {
    const existing = this.hashOf(doc.binary, doc.arch, doc.buildnumber);
    if (existing === doc.buildHash) {
      return { action: "skipped" };
    }
    if (existing !== null) {
      throw new AppendOnlyError(
        `build ${doc.binary}/${doc.arch}/${doc.buildnumber} already published with hash ${existing.slice(0, 12)}; ` +
          `refusing to rewrite (append-only store). Content hash now ${doc.buildHash.slice(0, 12)}.`,
      );
    }

    const raw = JSON.stringify(doc);
    const br = brotliCompressSync(Buffer.from(raw, "utf-8"));

    const dir = join(this.root, "dumps", doc.binary, doc.arch);
    mkdirSync(dir, { recursive: true });
    const target = this.buildPath(doc.binary, doc.arch, doc.buildnumber);
    if (existsSync(target)) {
      throw new AppendOnlyError(
        `bundle file exists for ${doc.binary}/${doc.arch}/${doc.buildnumber} but no index entry — ` +
          `store is inconsistent; refusing to overwrite.`,
      );
    }
    writeFileSync(target, br);

    const idx =
      this.index() ?? { format: doc.format, updated: "", builds: [], types: {} };
    idx.format = doc.format;
    idx.updated = new Date().toISOString();
    idx.builds.push({
      buildnumber: doc.buildnumber,
      arch: doc.arch,
      binary: doc.binary,
      family: doc.family,
      osname: doc.osname,
      pdbGuid: doc.pdbGuid,
      pdbAge: doc.pdbAge,
      buildHash: doc.buildHash,
      timestamp: doc.timestamp,
      file: `dumps/${doc.binary}/${doc.arch}/${doc.buildnumber}.json.br`,
    });
    for (const t of doc.types) {
      const perBinary = idx.types[t.name] ?? (idx.types[t.name] = {});
      const list = perBinary[doc.binary] ?? (perBinary[doc.binary] = []);
      if (!list.includes(doc.buildnumber)) list.push(doc.buildnumber);
    }
    this.writeIndex(idx);
    return { action: "published" };
  }

  /** Reads a published bundle (for the diff/timeline engines and the Worker). */
  read(binary: string, arch: string, buildnumber: string): DumpDocument {
    const p = this.buildPath(binary, arch, buildnumber);
    if (!existsSync(p)) {
      throw new Error(`no bundle for ${binary}/${arch}/${buildnumber}`);
    }
    const zlib = require("node:zlib") as typeof import("node:zlib");
    return JSON.parse(zlib.brotliDecompressSync(readFileSync(p)).toString("utf-8"));
  }

  list(): StoreIndex | null {
    return this.index();
  }

  /** Size accounting for the $0-tier budget. */
  stats(): { bundles: number; totalBytes: number } {
    const idx = this.index();
    let totalBytes = 0;
    if (idx) {
      for (const b of idx.builds) {
        try {
          totalBytes += statSync(join(this.root, b.file)).size;
        } catch {
          // missing file: store inconsistency; the index still counts it
        }
      }
    }
    return { bundles: idx?.builds.length ?? 0, totalBytes };
  }
}
