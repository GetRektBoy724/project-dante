import { describe, it, expect } from "vitest";
import { pdbUrl, peUrl, PDB_NAME_BY_BINARY } from "../src/symsrv.js";

/**
 * The msdl path form is a contract shared by the ingest, the API, and the
 * site: timestamp hex UPPERCASE, image size hex lowercase, GUID dashes
 * stripped and uppercased. The PDB names are the trap (ntkrnlmp.pdb,
 * fltMgr.pdb) — read from each binary's own debug directory, not guessed.
 */
describe("symsrv URL builders", () => {
  it("pdbUrl strips dashes and uppercases the GUID, appends the age", () => {
    expect(pdbUrl("ntkrnlmp.pdb", "b14557a9-9c5e-a9a5-8ae8-d68448d96a93", 6)).toBe(
      "https://msdl.microsoft.com/download/symbols/ntkrnlmp.pdb/B14557A99C5EA9A58AE8D68448D96A936/ntkrnlmp.pdb",
    );
  });

  it("peUrl uppercases the timestamp and lowercases the image size", () => {
    expect(peUrl("ntoskrnl.exe", 0x6675dbc0, 0x1459000)).toBe(
      "https://msdl.microsoft.com/download/symbols/ntoskrnl.exe/6675DBC01459000/ntoskrnl.exe",
    );
  });

  it("maps every corpus binary to its debug-directory PDB name", () => {
    expect(PDB_NAME_BY_BINARY["ntoskrnl.exe"]).toBe("ntkrnlmp.pdb");
    expect(PDB_NAME_BY_BINARY["win32k.sys"]).toBe("win32k.pdb");
    expect(PDB_NAME_BY_BINARY["fltmgr.sys"]).toBe("fltMgr.pdb");
    expect(PDB_NAME_BY_BINARY["netio.sys"]).toBe("netio.pdb");
    expect(PDB_NAME_BY_BINARY["ci.dll"]).toBe("ci.pdb");
  });
});
