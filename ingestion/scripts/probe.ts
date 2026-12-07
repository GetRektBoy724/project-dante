import { gunzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchNtoskrnlEntries } from "../src/discovery/winbindex.js";
import { SymsrvClient, peUrl } from "../src/symsrv/symsrv.js";
import { parsePdbDebugEntry } from "../src/probe/pe-debug-dir.js";

/**
 * Day-1 ingestion premise probe:
 *   winbindex → ntoskrnl.exe msdl link (via PE timestamp + virtualSize from
 *   winbindex's own fileInfo) → download PE → read debug dir → PDB GUID+age
 *   → construct the PDB's symsrv URL → verify it returns 200.
 *
 * The GUID/age from the PE must be what the PDB URL is keyed on — that is
 * the whole loop closing in one script.
 */
async function main(): Promise<void> {
  const limit = Number(process.argv[2] ?? 3);
  console.log(`[probe] fetching winbindex ntoskrnl entries (x64)...`);
  const builds = (await fetchNtoskrnlEntries("x64")).slice(0, limit);
  console.log(`[probe] newest ${builds.length} candidates:`);

  const client = new SymsrvClient();
  const out: unknown[] = [];
  let ok = 0;

  for (const b of builds) {
    if (b.virtualSize == null) continue; // MSU entry: needs candidate probing (ingest does that)
    const url = peUrl("ntoskrnl.exe", b.peTimestamp, b.virtualSize);
    console.log(`[probe]   ${b.version} → ${url}`);
    const pe = await client.get(url);
    if (pe.byteLength === 0) {
      console.log(`[probe]     PE FETCH FAILED (msdl may not serve this version)`);
      continue;
    }
    const entry = parsePdbDebugEntry(pe);
    const pUrl = `https://msdl.microsoft.com/download/symbols/${entry.pdbName}/${entry.guid.replace(/-/g, "").toUpperCase()}${entry.age}/${entry.pdbName}`;
    const head = await client.head(pUrl);
    console.log(`[probe]     PDB: ${entry.pdbName} GUID ${entry.guid} age ${entry.age}`);
    console.log(`[probe]     ${head.ok ? "MATCH ✓ (200)" : `NO MATCH (${head.status})`}`);
    if (head.ok) ok++;
    out.push({ version: b.version, sha256: b.sha256, ...entry, pdbUrl: pUrl, ok: head.ok });
  }

  writeFileSync(join(import.meta.dirname, "../../data/probe-results.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`[probe] ${ok}/${builds.length} full GUID→PDB loops closed`);
  if (ok === 0) process.exit(1);
}

void gunzipSync;
main().catch((e) => {
  console.error("[probe] fatal:", e);
  process.exit(1);
});
