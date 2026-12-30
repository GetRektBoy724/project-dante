/**
 * Exact corpus match for an in-browser extracted PDB identity: is this exact
 * build already in the published index? A GUID alone is NOT a match — the
 * corpus contains shared-GUID pairs where msdl served one arch's PDB for
 * both, so age and arch must agree too. Never returns a "nearest" build.
 */
import type { StoreIndex } from "../store.js";

export interface Extraction {
  guid: string;
  age: number | null;
  arch: "x64" | "arm64" | null;
}

export type IndexBuild = StoreIndex["builds"][number];

export interface CorpusMatch {
  exact: IndexBuild | null;
  guidOnly: IndexBuild[];
}

/** PE machine -> corpus arch; null when the machine has no corpus namespace. */
export function archFromMachine(machine: number): "x64" | "arm64" | null {
  if (machine === 0x8664) return "x64";
  if (machine === 0xaa64) return "arm64";
  return null;
}

export function matchCorpus(identity: Extraction, index: StoreIndex): CorpusMatch {
  const guid = identity.guid.toLowerCase();
  const sameGuid = index.builds.filter((b) => b.pdbGuid.toLowerCase() === guid);
  if (identity.age == null) return { exact: null, guidOnly: sameGuid };

  // compare the PDB's own age: pdbAgeMsdl is what the symbol server's URL
  // says, and the two genuinely differ on real builds
  const sameAge = sameGuid.filter((b) => b.pdbAge === identity.age);

  if (identity.arch == null) {
    return { exact: sameAge.length === 1 ? sameAge[0]! : null, guidOnly: sameGuid };
  }

  const sameArch = sameAge.filter((b) => b.arch === identity.arch);
  return { exact: sameArch.length === 1 ? sameArch[0]! : null, guidOnly: sameGuid };
}
