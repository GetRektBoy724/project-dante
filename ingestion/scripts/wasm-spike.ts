import { spawnSync } from "node:child_process";
import { deepStrictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";

/**
 * WASM gate spike (Task 1 of the v2 in-browser parser plan). Runs the
 * wasm32 build of the PDB decoder over a size-stratified sample of
 * data/pdb-cache and checks it against the native CLI, which built the
 * corpus and is therefore the regression oracle:
 *
 *   - PARITY: the envelope assembled from the wasm module equals the CLI's
 *     stdout after a JSON parse round-trip (key-for-key stringify equality)
 *   - time to first type (first `dante_progress` callback), time to all
 *     types, full parse, next to the native CLI's wall time (spawn included)
 *   - wasm linear-memory size per file (peak beyond file bytes) and
 *     COPY_BYTES
 *
 * Everything is local; nothing is fetched. Node 22+, no wasm-bindgen.
 *
 * Usage: npx tsx scripts/wasm-spike.ts
 */

const ROOT = join(import.meta.dirname, "..", "..");
const CLI = join(ROOT, "ingestion", "rust-cli", "target", "release", "dante-pdb.exe");
const WASM = join(ROOT, "site", "public", "wasm", "dante-pdb.wasm");
const CACHE = join(ROOT, "data", "pdb-cache");
const INDEX = join(ROOT, "data", "store", "index.json");
const G6_FIXTURE = join(ROOT, "shared", "test", "fixtures", "real-envelope-10.0.28000.3614.json.gz");

/** Mandated by the plan: the smallest and largest cached PDBs, plus whichever cached PDB carries the G6 fixture's identity. */
const MUST_INCLUDE = ["ddcf616cc7fc.pdb", "abf685432502.pdb"];
const REPEATS = 5;
const SAMPLE = 24;
const MiB = 1024 * 1024;
const BUDGET = { firstTypeMs: 2_000, fullMs: 10_000, peakBeyond: 256 * MiB };
const KILL = { gzip: 2 * MiB, firstTypeMs: 4_000, fullMs: 20_000, peakBeyond: 512 * MiB };

interface Build {
  binary: string;
  arch: string;
  buildnumber: string;
  pdbGuid: string;
  pdbAge: number;
  peSha256?: string | undefined;
  buildHash?: string | undefined;
}

interface PublicRow {
  name: string;
  rva: number;
  section: number;
  isFunction: boolean;
}

interface Row {
  file: string;
  label: string;
  arch: string;
  bytes: number;
  records: number;
  publics: number;
  parity: boolean;
  nativeMs: number;
  firstTypeMs: number;
  typesMs: number;
  fullMs: number;
  memBytes: number;
  copyBytes: number;
}

interface Identity {
  pdbGuid: string;
  pdbAge: number;
  machine: number;
  declaredTypeCount: number;
}

type DecodeFn = (ptr: number, len: number) => number;
type AllocFn = (len: number) => number;

/** One wasm instance per file, so linear memory is a per-file measurement. */
class Decoder {
  private readonly instance: WebAssembly.Instance;
  private onFirstType: () => void = () => undefined;

  constructor(module: WebAssembly.Module) {
    // the cdylib exports its own linear memory; read it fresh after any call
    // that may have grown it (growth detaches the previous ArrayBuffer)
    this.instance = new WebAssembly.Instance(module, {
      env: {
        dante_progress: (stage: number): void => {
          if (stage === 0) this.onFirstType();
        },
      },
    });
  }

  private get memory(): WebAssembly.Memory {
    const m = this.instance.exports.memory;
    if (!(m instanceof WebAssembly.Memory)) throw new Error("wasm memory export missing");
    return m;
  }

  private fn(name: string): DecodeFn {
    const f = this.instance.exports[name];
    if (typeof f !== "function") throw new Error(`wasm export ${name} missing`);
    return f as DecodeFn;
  }

  private allocFn(name: string): AllocFn {
    const f = this.instance.exports[name];
    if (typeof f !== "function") throw new Error(`wasm export ${name} missing`);
    return f as AllocFn;
  }

  private num(name: string): () => number {
    const f = this.instance.exports[name];
    if (typeof f !== "function") throw new Error(`wasm export ${name} missing`);
    return f as () => number;
  }

  /** Copies `bytes` in once, runs every step against that copy, frees it. */
  decode(bytes: Uint8Array): {
    identity: Identity;
    records: unknown[];
    publics: PublicRow[];
    firstTypeMs: number;
    typesMs: number;
    fullMs: number;
    memBytes: number;
    copyBytes: number;
  } {
    const alloc = this.allocFn("dante_alloc");
    const free = this.fn("dante_free");
    const lastLen = this.num("dante_last_len");
    const copyBytes = this.num("dante_copy_bytes");
    const ptr = alloc(bytes.length);
    if (ptr === 0) throw new Error("dante_alloc returned null");
    // the allocator does not grow memory for the host's write; make room
    const PAGE = 64 * 1024;
    while (this.memory.buffer.byteLength < ptr + bytes.length) {
      this.memory.grow(Math.ceil(bytes.length / PAGE));
    }
    new Uint8Array(this.memory.buffer, ptr, bytes.length).set(bytes);

    const read = (p: number): Uint8Array =>
      new Uint8Array(this.memory.buffer, p, lastLen()).slice();
    let firstTypeMs = Number.NaN;
    let copy0 = 0;
    const typesStart = performance.now();
    let identity: Identity;
    let records: unknown[];
    let publics: PublicRow[];
    let typesMs = Number.NaN;
    let fullMs = Number.NaN;
    try {
      const idPtr = this.fn("dante_identify")(ptr, bytes.length);
      if (idPtr === 0) throw new Error("dante_identify failed");
      identity = JSON.parse(new TextDecoder().decode(read(idPtr))) as Identity;

      copy0 = copyBytes();
      this.onFirstType = (): void => {
        this.onFirstType = (): void => undefined;
        firstTypeMs = performance.now() - typesStart;
      };
      const typesPtr = this.fn("dante_decode_types")(ptr, bytes.length);
      if (typesPtr === 0) throw new Error("dante_decode_types failed");
      const types = JSON.parse(new TextDecoder().decode(read(typesPtr))) as {
        records: unknown[];
      };
      records = types.records;
      typesMs = performance.now() - typesStart;

      const pubsPtr = this.fn("dante_decode_publics")(ptr, bytes.length);
      if (pubsPtr === 0) throw new Error("dante_decode_publics failed");
      publics = unpackPublics(read(pubsPtr));
      fullMs = performance.now() - typesStart;
    } finally {
      this.onFirstType = (): void => undefined;
      free(ptr, bytes.length);
    }
    return {
      identity,
      records,
      publics,
      firstTypeMs,
      typesMs,
      fullMs,
      memBytes: this.memory.buffer.byteLength,
      copyBytes: copyBytes() - copy0,
    };
  }
}

/** `[u32 count][u32 namesLen][names][u32 offsets[count+1]][u32 rva][u16 section][u8 isFunction]`. */
function unpackPublics(buf: Uint8Array): PublicRow[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = dv.getUint32(0, true);
  const namesLen = dv.getUint32(4, true);
  const names = buf.subarray(8, 8 + namesLen);
  const offPos = 8 + namesLen;
  const rvaPos = offPos + 4 * (count + 1);
  const secPos = rvaPos + 4 * count;
  const fnPos = secPos + 2 * count;
  const rows: PublicRow[] = [];
  for (let i = 0; i < count; i++) {
    const start = dv.getUint32(offPos + 4 * i, true);
    const end = dv.getUint32(offPos + 4 * (i + 1), true);
    rows.push({
      name: new TextDecoder().decode(names.subarray(start, end)),
      isFunction: buf[fnPos + i] === 1,
      rva: dv.getUint32(rvaPos + 4 * i, true),
      section: dv.getUint16(secPos + 2 * i, true),
    });
  }
  return rows;
}

/** JSON with object keys sorted at every depth, so key order never decides parity. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

function envelope(identity: Identity, declared: number, records: unknown[], publics: PublicRow[]): unknown {
  return {
    schemaVersion: 1,
    pdbGuid: identity.pdbGuid,
    pdbAge: identity.pdbAge,
    declaredTypeCount: declared,
    records,
    publics: publics.map((p) => ({ name: p.name, rva: p.rva, section: p.section, isFunction: p.isFunction })),
  };
}

function fmt(n: number, digits = 0): string {
  if (Number.isNaN(n)) return "n/a";
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : (((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

function main(): void {
  if (!existsSync(WASM)) throw new Error("run scripts/build-wasm.ts first");
  const wasmBytes = readFileSync(WASM);
  const module = new WebAssembly.Module(wasmBytes);
  const buildByFile = new Map<string, Build>();
  const index = JSON.parse(readFileSync(INDEX, "utf-8")) as { builds: Build[] };
  for (const b of index.builds) {
    for (const h of [b.peSha256, b.buildHash]) {
      const file = h ? `${h.slice(0, 12)}.pdb` : undefined;
      if (file && !buildByFile.has(file)) buildByFile.set(file, b);
    }
  }

  const cached = readdirSync(CACHE)
    .filter((n) => n.endsWith(".pdb") && buildByFile.has(n))
    .map((n) => ({ n, size: statSync(join(CACHE, n)).size }))
    .sort((a, b) => a.size - b.size);
  const chosen = new Map<string, number>();
  for (let i = 0; i < SAMPLE; i++) {
    const e = cached[Math.floor((i * cached.length) / SAMPLE)];
    if (e) chosen.set(e.n, e.size);
  }
  const g6 = JSON.parse(gunzipSync(readFileSync(G6_FIXTURE)).toString("utf-8")) as {
    pdbGuid: string;
    pdbAge: number;
  };
  for (const b of index.builds) {
    if (b.pdbGuid.toLowerCase() === g6.pdbGuid.toLowerCase() && b.pdbAge === g6.pdbAge) {
      for (const h of [b.peSha256, b.buildHash]) {
        const n = h ? `${h.slice(0, 12)}.pdb` : undefined;
        if (n && existsSync(join(CACHE, n))) chosen.set(n, statSync(join(CACHE, n)).size);
      }
    }
  }
  for (const n of MUST_INCLUDE) {
    if (buildByFile.has(n)) chosen.set(n, statSync(join(CACHE, n)).size);
  }
  // complete the coverage the plan mandates: every binary on both arches
  for (const [file, info] of buildByFile) {
    const covered = [...chosen.keys()].some((n) => {
      const b = buildByFile.get(n);
      return b !== undefined && b.binary === info.binary && b.arch === info.arch;
    });
    if (!covered && cached.some((c) => c.n === file)) chosen.set(file, statSync(join(CACHE, file)).size);
  }
  const files = [...chosen.entries()].sort((a, b) => a[1] - b[1]);

  let g6Result = "not produced (no sampled PDB carries the fixture GUID+age)";

  const rows: Row[] = [];
  for (const [file, bytesLen] of files) {
    const info = buildByFile.get(file);
    if (!info) throw new Error(`unmapped cache file ${file}`);
    const bytes = readFileSync(join(CACHE, file));
    const nativeStart = performance.now();
    const native = spawnSync(CLI, [join(CACHE, file)], { maxBuffer: 1024 * MiB });
    const nativeMs = performance.now() - nativeStart;
    if (native.status !== 0) throw new Error(`native CLI failed for ${file}: ${native.stderr}`);
    const nativeText = native.stdout.toString("utf-8");
    const nativeEnvelope = JSON.parse(nativeText) as { pdbGuid: string; pdbAge: number };

    const decoder = new Decoder(module);
    const r = decoder.decode(bytes);
    const assembled = canonical(envelope(r.identity, r.identity.declaredTypeCount, r.records, r.publics));
    const parity = assembled === canonical(nativeEnvelope);
    if (nativeEnvelope.pdbGuid.toLowerCase() === g6.pdbGuid.toLowerCase() && nativeEnvelope.pdbAge === g6.pdbAge) {
      const mine = JSON.parse(assembled) as unknown;
      try {
        deepStrictEqual(mine, g6);
        g6Result = "PASS: wasm envelope deep-equals the committed fixture";
      } catch {
        const a = canonical(mine);
        const b = canonical(g6);
        let at = 0;
        while (at < a.length && a[at] === b[at]) at++;
        g6Result = `FAIL vs fixture: wasm == native CLI on this PDB (parity above), so the fixture disagrees with the current native CLI; first difference at ${at} (wasm ${a.length} chars, fixture ${b.length} chars): wasm ${JSON.stringify(a.slice(at - 40, at + 60))} fixture ${JSON.stringify(b.slice(at - 40, at + 60))}`;
      }
    }
    rows.push({
      file,
      label: `${info.binary}/${info.arch} ${info.buildnumber}`,
      arch: info.arch,
      bytes: bytesLen,
      records: r.records.length,
      publics: r.publics.length,
      parity,
      nativeMs,
      firstTypeMs: r.firstTypeMs,
      typesMs: r.typesMs,
      fullMs: r.fullMs,
      memBytes: r.memBytes,
      copyBytes: r.copyBytes,
    });
    if (!parity) throw new Error(`PARITY FAILED for ${file} (${rows.length}/${files.length})`);
  }

  const arches = [...new Set(rows.map((r) => r.arch))].sort();
  const binaries = [...new Set(rows.map((r) => r.label.split(" ")[0]))].sort();
  const largest = rows[rows.length - 1];
  const gz = createHash("sha256").update(wasmBytes).digest("hex").slice(0, 12);
  const passed = rows.filter((r) => r.parity).length;

  // the headline numbers come from a median, not one noisy run
  if (largest) {
    const bytes = readFileSync(join(CACHE, largest.file));
    const runs = Array.from({ length: REPEATS }, () => new Decoder(module).decode(bytes));
    largest.firstTypeMs = median(runs.map((r) => r.firstTypeMs));
    largest.typesMs = median(runs.map((r) => r.typesMs));
    largest.fullMs = median(runs.map((r) => r.fullMs));
    largest.memBytes = Math.max(...runs.map((r) => r.memBytes));
  }

  console.log(`wasm module: raw ${fmt(wasmBytes.length)} B, sha256 ${gz}…`);
  console.log(`sample: ${rows.length} PDBs (${arches.join(", ")}), binaries: ${binaries.join(", ")}`);
  console.log(`parity: ${passed}/${rows.length} PASS`);
  console.log(`G6 fixture equality: ${g6Result}`);
  if (largest) {
    const beyond = largest.memBytes - largest.bytes;
    console.log(`at the largest file (${fmt(largest.bytes)} B): first type ${fmt(largest.firstTypeMs)} ms, full ${fmt(largest.fullMs)} ms, peak ${fmt(largest.memBytes)} B (${fmt(beyond)} B beyond file bytes), copied ${fmt(largest.copyBytes)} B`);
    console.log(`budgets (at 12 MB): first type <= ${BUDGET.firstTypeMs} ms, full <= ${BUDGET.fullMs} ms, peak beyond <= ${fmt(BUDGET.peakBeyond)} B; kill: ${KILL.firstTypeMs} ms / ${KILL.fullMs} ms / ${fmt(KILL.peakBeyond)} B`);
  }
  console.log("");
  console.log("| file | build | bytes | records | publics | parity | native ms | first type ms | all types ms | full ms | mem B | copy B |");
  console.log("|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|");
  for (const r of rows) {
    console.log(
      `| ${r.file} | ${r.label} | ${fmt(r.bytes)} | ${fmt(r.records)} | ${fmt(r.publics)} | ${r.parity ? "PASS" : "FAIL"} | ${fmt(r.nativeMs)} | ${fmt(r.firstTypeMs)} | ${fmt(r.typesMs)} | ${fmt(r.fullMs)} | ${fmt(r.memBytes)} | ${fmt(r.copyBytes)} |`,
    );
  }
}

main();
