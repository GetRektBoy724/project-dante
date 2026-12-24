import type { DumpType, DumpTypeTableRow } from "../diff/DumpAdapter.js";

/**
 * The published dump-document contract (the seam): one brotli'd document
 * per binary/arch/build in the store. Shared owns the shape because the
 * site, the worker, AND ingestion all consume it.
 */
export interface BuildMeta {
  /** Source module (ntoskrnl.exe, hal.dll, ...). v1 ingests ntoskrnl.exe
   *  only, but the dimension exists from day one — a later revision bump
   *  would be a migration, this is a field. */
  binary: string;
  family: string;
  osname: string;
  buildnumber: string;
  arch: "x86" | "x64" | "arm64";
  timestamp: number;
  /** PDB file name from the PE's debug directory (e.g. ntkrnlmp.pdb);
   *  absent on dumps published before download links existed. */
  pdbName?: string;
  /** The RSDS age from the PE's debug directory — the age msdl indexes
   *  PDBs by. NOT the PDB-header age (pdbAge): msdl 404s that. */
  pdbAgeMsdl?: number;
  /** PE SizeOfImage in bytes; absent on older dumps. */
  sizeOfImage?: number;
  /** SHA256 of the PE file itself (winbindex's key), for verifying a
   *  downloaded PE against the build we indexed; absent on older dumps. */
  peSha256?: string;
  /** The PE's machine header (0x8664 x64, 0xaa64 ARM64, ...), read at
   *  download time — the identity check against the namespace's arch.
   *  Absent on pre-check dumps. */
  peMachine?: number;
}

export interface DumpSymbol {
  name: string;
  rva: number;
  section: string | number;
  isFunction: boolean;
}

export interface DumpDocument {
  format: number;
  revision: number;
  binary: string;
  /** Minimal resolution table for EVERY record typeIndex: kind, name,
   *  sizeof, underlying_type, array dims. Lets the dump-based diff adapter
   *  (site, worker) run the full TypeDiffer without the envelope — including
   *  the G-DIFF lesson: resolve members through this table, never compare
   *  raw TPI indices. */
  typeTable: Record<string, DumpTypeTableRow & { d?: number[] }>;
  family: string;
  osname: string;
  buildnumber: string;
  arch: string;
  timestamp: number;
  pdbGuid: string;
  pdbAge: number;
  /** PE-side provenance for download links; absent on pre-links dumps. */
  pdbName?: string;
  pdbAgeMsdl?: number;
  sizeOfImage?: number;
  peSha256?: string;
  peMachine?: number;
  buildHash: string;
  types: Array<DumpType & { cSource: string }>;
  symbols: DumpSymbol[];
}
