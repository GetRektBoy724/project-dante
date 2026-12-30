/**
 * TypeScript client for the WASM PDB decoder (`dante_pdb` cdylib, built by
 * scripts/build-wasm.ts to site/public/wasm/dante-pdb.wasm).
 *
 * DOM-free: uses only `WebAssembly`, `TextDecoder` and typed arrays, so it
 * runs in Node, Workers and the browser (re-exported through src/pure.ts).
 *
 * ABI (rust-cli/src/wasm.rs):
 *   - the module EXPORTS its linear memory (`exports.memory`); it imports
 *     nothing but `env.dante_progress(stage, count)`
 *   - `dante_alloc(len) -> ptr`, `dante_free(ptr, len)`: the host copies the
 *     file in ONCE and frees it when done
 *   - `dante_identify / dante_decode_types / dante_decode_publics
 *     (ptr, len) -> ptr`: a null pointer means the decode failed; the
 *     payload is `dante_last_len()` bytes at the returned pointer, UTF-8
 *     JSON for the first two, the packed layout below for publics
 *
 * Any call may grow the memory, and growth detaches the previous
 * ArrayBuffer, so the buffer is looked up after every call, never cached.
 */

import type { PdbEnvelope } from "@dante/shared";

export interface DanteImportObject {
  /** Receives the decoder's `env.dante_progress(stage, count)` callbacks. */
  onProgress?: (stage: number, count: number) => void;
}

export interface PdbIdentity {
  guid: string;
  age: number;
  machine: number;
  declaredTypes: number;
}

/** `dante_decode_types` payload: the envelope minus `publics`. */
export type TypesPart = Omit<PdbEnvelope, "publics">;

/** One public symbol, as the native CLI emits it (`section` is a number). */
export interface PublicRow {
  name: string;
  rva: number;
  section: number;
  isFunction: boolean;
}

export type WasmEnvelope = TypesPart & { publics: PublicRow[] };

export interface DecodedPdb {
  identity: PdbIdentity;
  types: TypesPart;
  publics: PublicRow[];
}

/** A file already copied into linear memory; created by `DanteModule.input`. */
export interface PdbInput {
  readonly ptr: number;
  readonly len: number;
}

export interface DanteModule {
  /** Copies `bytes` into linear memory exactly once. Pair with `release`. */
  input(bytes: Uint8Array): PdbInput;
  release(input: PdbInput): void;
  identify(src: Uint8Array | PdbInput): PdbIdentity;
  decodeTypes(src: Uint8Array | PdbInput): TypesPart;
  decodePublics(src: Uint8Array | PdbInput): PublicRow[];
  /** identify + decodeTypes + decodePublics over one copy of `bytes`. */
  decode(bytes: Uint8Array): DecodedPdb;
}

type PtrFn = (ptr: number, len: number) => number;
type U32Fn = () => number;

const PAGE = 64 * 1024;
const decoder = new TextDecoder();

/** Reads the last result payload out of linear memory (fresh buffer: it may have grown). */
function readResult(memory: WebAssembly.Memory, lastLen: U32Fn, ptr: number): Uint8Array {
  return new Uint8Array(memory.buffer, ptr, lastLen()).slice();
}

function decodeJson<T>(bytes: Uint8Array): T {
  return JSON.parse(decoder.decode(bytes)) as T;
}

/**
 * `[u32 count][u32 namesLen][names UTF-8][u32 nameOffsets[count+1]]
 * [u32 rva[count]][u16 section[count]][u8 isFunction[count]]`, little-endian.
 */
export function unpackPublics(buf: Uint8Array): PublicRow[] {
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
      name: decoder.decode(names.subarray(start, end)),
      rva: dv.getUint32(rvaPos + 4 * i, true),
      section: dv.getUint16(secPos + 2 * i, true),
      isFunction: buf[fnPos + i] === 1,
    });
  }
  return rows;
}

/** The envelope the native CLI emits, from the two WASM decode payloads. */
export function assemble(typesPart: TypesPart, publics: PublicRow[]): WasmEnvelope {
  return {
    schemaVersion: typesPart.schemaVersion,
    pdbGuid: typesPart.pdbGuid,
    pdbAge: typesPart.pdbAge,
    declaredTypeCount: typesPart.declaredTypeCount,
    records: typesPart.records,
    publics: publics.map((p) => ({ name: p.name, rva: p.rva, section: p.section, isFunction: p.isFunction })),
  };
}

function exportFn(exports: WebAssembly.Exports, name: string): unknown {
  const f = exports[name];
  if (typeof f !== "function") throw new Error(`dante-pdb.wasm: export ${name} missing`);
  return f;
}

function exportMemory(exports: WebAssembly.Exports): WebAssembly.Memory {
  const m = exports.memory;
  if (!(m instanceof WebAssembly.Memory)) throw new Error("dante-pdb.wasm: memory export missing");
  return m;
}

/** Synchronous instantiation from module bytes. */
export function instantiateModule(bytes: Uint8Array<ArrayBuffer>, importObject: DanteImportObject = {}): DanteModule {
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { dante_progress: (stage: number, count: number): void => importObject.onProgress?.(stage, count) },
  });
  const memory = exportMemory(instance.exports);
  const alloc = exportFn(instance.exports, "dante_alloc") as (len: number) => number;
  const free = exportFn(instance.exports, "dante_free") as (ptr: number, len: number) => void;
  const lastLen = exportFn(instance.exports, "dante_last_len") as U32Fn;
  const identifyFn = exportFn(instance.exports, "dante_identify") as PtrFn;
  const typesFn = exportFn(instance.exports, "dante_decode_types") as PtrFn;
  const publicsFn = exportFn(instance.exports, "dante_decode_publics") as PtrFn;

  const input = (bytes: Uint8Array): PdbInput => {
    if (bytes.length === 0) throw new Error("dante-pdb.wasm: empty input");
    const ptr = alloc(bytes.length);
    if (ptr === 0) throw new Error("dante-pdb.wasm: dante_alloc failed");
    // the allocator does not grow memory for the host's write; make room
    const end = ptr + bytes.length;
    if (memory.buffer.byteLength < end) {
      memory.grow(Math.ceil((end - memory.buffer.byteLength) / PAGE));
    }
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, len: bytes.length };
  };

  const release = (i: PdbInput): void => free(i.ptr, i.len);

  const call = (fn: PtrFn, name: string, src: Uint8Array | PdbInput): Uint8Array => {
    const owned = src instanceof Uint8Array;
    const i = owned ? input(src) : src;
    try {
      const ptr = fn(i.ptr, i.len);
      if (ptr === 0) throw new Error(`dante-pdb.wasm: ${name} failed`);
      return readResult(memory, lastLen, ptr);
    } finally {
      if (owned) release(i);
    }
  };

  const identify = (src: Uint8Array | PdbInput): PdbIdentity => {
    const id = decodeJson<{ pdbGuid: string; pdbAge: number; machine: number; declaredTypeCount: number }>(
      call(identifyFn, "dante_identify", src),
    );
    return { guid: id.pdbGuid, age: id.pdbAge, machine: id.machine, declaredTypes: id.declaredTypeCount };
  };

  const decodeTypes = (src: Uint8Array | PdbInput): TypesPart =>
    decodeJson<TypesPart>(call(typesFn, "dante_decode_types", src));

  const decodePublics = (src: Uint8Array | PdbInput): PublicRow[] =>
    unpackPublics(call(publicsFn, "dante_decode_publics", src));

  return {
    input,
    release,
    identify,
    decodeTypes,
    decodePublics,
    decode(bytes: Uint8Array): DecodedPdb {
      const i = input(bytes);
      try {
        return { identity: identify(i), types: decodeTypes(i), publics: decodePublics(i) };
      } finally {
        release(i);
      }
    },
  };
}

/** Instantiates the decoder from module bytes or from a URL to `dante-pdb.wasm`. */
export async function loadModule(bytesOrUrl: Uint8Array<ArrayBuffer> | string, importObject: DanteImportObject = {}): Promise<DanteModule> {
  const bytes = typeof bytesOrUrl === "string" ? new Uint8Array(await (await fetch(bytesOrUrl)).arrayBuffer()) : bytesOrUrl;
  return instantiateModule(bytes, importObject);
}
