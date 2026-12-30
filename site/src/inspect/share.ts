/**
 * Share actions for the /inspect page: a link to the matching corpus build, a
 * link that lets someone else reproduce the parse of a public Microsoft PDB,
 * and a local JSON export of the assembled envelope.
 *
 * Pure functions — no DOM, no fetch, no global state.
 */
import type { WasmEnvelope } from "@dante/ingestion/pure";
import type { FetchSource } from "./msdl.js";
import { archFromMachine, type CorpusMatch } from "./match.js";

const DEFAULT_BINARY = "ntoskrnl.exe";
const DEFAULT_ARCH = "x64";

/** Bytes on a PDB download must be JSON, so browsers preview or save cleanly. */
const JSON_TYPE = "application/json";

/**
 * A link to this build in the corpus, in the same form the site's own build
 * pages use: `/build/<version>`, with `binary=` for a non-kernel binary and
 * `arch=` for a non-x64 build (mirrors `binQ` in site/src/main.ts).
 */
export function corpusLink(build: { binary: string; arch: string; buildnumber: string }): string {
  const params = new URLSearchParams();
  if (build.binary !== DEFAULT_BINARY) params.set("binary", build.binary);
  if (build.arch !== DEFAULT_ARCH) params.set("arch", build.arch);
  const q = params.toString();
  return `/build/${encodeURIComponent(build.buildnumber)}${q ? `?${q}` : ""}`;
}

/**
 * A link that lets someone else reproduce this parse of a public Microsoft
 * PDB: `/inspect?src=msdl&name=…&guid=…&age=…&arch=…`.
 *
 * CONTRACT: following this link NEVER fetches anything. It only prefills the
 * consent panel with the PDB's identity; the msdl fetch happens solely after
 * the visitor agrees. The query carries no local file path and no bytes —
 * only the PDB's own public identity (name, GUID, age, arch), so a visitor's
 * local file leaves no trace in the link.
 *
 * Returns null when the file names no PDB or carries no readable identity,
 * because there is nothing to reproduce.
 */
export function reproLink(source: FetchSource, match: CorpusMatch): string | null {
  const pdbName = source.pdbName;
  if (!pdbName) return null;

  const { identification } = source;
  if (identification.kind === "unknown") return null;
  if (identification.guid == null || identification.age == null) return null;

  const arch = archFromMachine(identification.machine) ?? archOf(match);

  const params = new URLSearchParams({
    src: "msdl",
    name: pdbName,
    guid: identification.guid,
    age: String(identification.age),
  });
  if (arch != null) params.set("arch", arch);
  return `/inspect?${params.toString()}`;
}

function archOf(match: CorpusMatch): string | null {
  return match.exact?.arch ?? null;
}

/**
 * The assembled envelope as a downloadable JSON file, wrapped so the reader
 * can tell it came from a local in-browser analysis rather than the corpus.
 */
export function exportEnvelope(
  envelope: WasmEnvelope,
  identity: { guid: string; age: number },
): Blob {
  const body = {
    origin: "local-inspect",
    pdbGuid: identity.guid,
    pdbAge: identity.age,
    envelope,
  };
  return new Blob([JSON.stringify(body, null, 2)], { type: JSON_TYPE });
}
