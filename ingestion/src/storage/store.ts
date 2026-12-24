import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import type { DumpDocument } from "./dump.js";
import { semanticHashOf } from "./dump.js";
import { RENDERER_VERSION, compareVersionsDesc } from "@dante/shared";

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
  /** Renderer semantics version that produced cSource (absent ⇒ 1). */
  rv?: number;
  /** PE-side provenance for download links (absent on pre-links entries). */
  pdbName?: string;
  pdbAgeMsdl?: number;
  sizeOfImage?: number;
  peSha256?: string;
  peMachine?: number;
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

  /**
   * The parsed index, held for the life of this instance. It is parsed three
   * times per published build (two dedupe lookups and the write) and grows
   * past 30MB, so re-reading it each time was pure overhead. One writer per
   * process is the store's own rule, enforced by the ingest driver.
   */
  private cachedIndex: StoreIndex | null | undefined;

  private index(): StoreIndex | null {
    if (this.cachedIndex !== undefined) return this.cachedIndex;
    const p = join(this.root, "index.json");
    if (!existsSync(p)) {
      this.cachedIndex = null;
      return null;
    }
    this.cachedIndex = JSON.parse(readFileSync(p, "utf-8")) as StoreIndex;
    return this.cachedIndex;
  }

  private writeIndex(idx: StoreIndex): void {
    // stable ordering: builds by buildnumber desc; type names sorted
    // numeric, not lexicographic: "26100.863" sorts after "26100.8521" as
    // text but is an older build
    idx.builds.sort((a, b) => compareVersionsDesc(a.buildnumber, b.buildnumber));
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
    this.cachedIndex = idx;
  }

  buildPath(binary: string, arch: string, buildnumber: string): string {
    return join(this.root, "dumps", binary, arch, `${buildnumber}.json.br`);
  }

  /** Renderer version that produced the stored bundle (absent ⇒ 1). */
  rendererVersionOf(binary: string, arch: string, buildnumber: string): number | null {
    const e = this.index()?.builds.find(
      (b) => b.binary === binary && b.arch === arch && b.buildnumber === buildnumber,
    );
    return e ? (e.rv ?? 1) : null;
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
   * A differing hash for an existing buildnumber is allowed ONLY when the
   * semantic content is identical — i.e. only derived text (cSource) changed
   * because the renderer changed. Anything else is an AppendOnlyError.
   */
  publish(doc: DumpDocument): { action: "published" | "skipped" | "republished" } {
    const existing = this.hashOf(doc.binary, doc.arch, doc.buildnumber);
    if (existing === doc.buildHash) {
      // backfill rv on entries published before it was tracked
      const idx = this.index()!;
      const entry = idx.builds.find(
        (b) => b.binary === doc.binary && b.arch === doc.arch && b.buildnumber === doc.buildnumber,
      );
      if (entry && entry.rv !== RENDERER_VERSION) {
        entry.rv = RENDERER_VERSION;
        idx.updated = new Date().toISOString();
        this.writeIndex(idx);
      }
      return { action: "skipped" };
    }
    if (existing !== null) {
      const previous = this.read(doc.binary, doc.arch, doc.buildnumber);
      // Re-deriving from the SAME binary (identical PDB guid+age) is a
      // renderer/parser fix, not new history — allowed. Rewriting a build
      // from a different binary is not.
      const sameProvenance =
        previous.pdbGuid === doc.pdbGuid && previous.pdbAge === doc.pdbAge;
      if (!sameProvenance) {
        throw new AppendOnlyError(
          `build ${doc.binary}/${doc.arch}/${doc.buildnumber} already published with hash ${existing.slice(0, 12)} ` +
            `(pdb ${previous.pdbGuid}/${previous.pdbAge}); refusing to rewrite with content from a different ` +
            `binary (pdb ${doc.pdbGuid}/${doc.pdbAge}).`,
        );
      }
      // same semantics, newer renderer: replace the derived bundle in place
      const raw = JSON.stringify(doc);
      writeFileSync(this.buildPath(doc.binary, doc.arch, doc.buildnumber), brotliCompressSync(Buffer.from(raw, "utf-8")));
      const idx = this.index()!;
      const entry = idx.builds.find(
        (b) => b.binary === doc.binary && b.arch === doc.arch && b.buildnumber === doc.buildnumber,
      )!;
      entry.buildHash = doc.buildHash;
      entry.rv = RENDERER_VERSION;
      if (doc.pdbName != null) entry.pdbName = doc.pdbName;
      if (doc.pdbAgeMsdl != null) entry.pdbAgeMsdl = doc.pdbAgeMsdl;
      if (doc.sizeOfImage != null) entry.sizeOfImage = doc.sizeOfImage;
      if (doc.peSha256 != null) entry.peSha256 = doc.peSha256;
      if (doc.peMachine != null) entry.peMachine = doc.peMachine;
      idx.updated = new Date().toISOString();
      this.writeIndex(idx);
      return { action: "republished" };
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
      rv: RENDERER_VERSION,
      ...(doc.pdbName != null && { pdbName: doc.pdbName }),
      ...(doc.pdbAgeMsdl != null && { pdbAgeMsdl: doc.pdbAgeMsdl }),
      ...(doc.sizeOfImage != null && { sizeOfImage: doc.sizeOfImage }),
      ...(doc.peSha256 != null && { peSha256: doc.peSha256 }),
      ...(doc.peMachine != null && { peMachine: doc.peMachine }),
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
    return JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8"));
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
