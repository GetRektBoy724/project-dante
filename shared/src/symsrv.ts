/**
 * The ONE module that knows msdl.microsoft.com's symsrv path scheme —
 * shared so the ingest client, the worker API, and the site all emit the
 * same URLs. If Microsoft changes the scheme, this file is the blast radius.
 *
 * PE path:  {name}/{TIMESTAMP}{IMAGESIZE}/{name}
 * PDB path: {pdbName}/{GUID}{AGE}/{pdbName}
 */

export const SYMSRV = "https://msdl.microsoft.com/download/symbols";

/**
 * The PDB file name each module's debug directory names — NOT derivable
 * from the module name: the kernel is built as ntkrnlmp and its PDB is
 * ntkrnlmp.pdb, and fltmgr's is camelCased fltMgr.pdb. Every name here was
 * read from an actual PE's debug directory (CodeView RSDS entry).
 */
export const PDB_NAME_BY_BINARY: Record<string, string> = {
  "ntoskrnl.exe": "ntkrnlmp.pdb",
  "win32k.sys": "win32k.pdb",
  "fltmgr.sys": "fltMgr.pdb",
  "netio.sys": "netio.pdb",
  "ci.dll": "ci.pdb",
};

export function pdbUrl(pdbName: string, guid: string, age: number): string {
  return `${SYMSRV}/${pdbName}/${guid.replace(/-/g, "").toUpperCase()}${age}/${pdbName}`;
}

/** Convention: timestamp hex uppercase, image-size hex lowercase. */
export function peUrl(name: string, timestamp: number, imageSize: number): string {
  return `${SYMSRV}/${name}/${timestamp.toString(16).toUpperCase()}${imageSize
    .toString(16)
    .toLowerCase()}/${name}`;
}
