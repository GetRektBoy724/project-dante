/**
 * The `/inspect` page: drop a PDB, see it decoded in the browser.
 *
 * String-HTML like the rest of the site: `draw` renders the whole page from
 * the state (`./state.ts`) and events dispatch actions back into it. The
 * file never leaves the device; the only network request is an optional,
 * consent-gated fetch of a PDB from Microsoft's symbol server.
 */
import { flattenAll, renderType, vergilize, type WasmEnvelope } from "@dante/ingestion/pure";
import { DumpAdapter, type Change } from "@dante/shared";
import { renderList, type Column, type ListState } from "../listview.js";
import { loadBuild, type StoreIndex } from "../store.js";
import type { Inspector } from "./client.js";
import { diffLocal, localResolver, type FlatType } from "./diff.js";
import type { Identification } from "./identify.js";
import { deleteKept, hashBytes, readKept, writeKept } from "./keeplocal.js";
import { exportEnvelope, reproLink } from "./share.js";
import { startFetch } from "./msdl.js";
import { consentGiven } from "./consent.js";
import { FILE_CAP_BYTES, type ErrorCode } from "./protocol.js";
import { initialInspectState, reduceInspect, type InspectAction, type InspectState } from "./state.js";

export interface InspectDeps {
  app: HTMLElement;
  index: StoreIndex | null;
  inspector: Inspector;
}

type CorpusBuild = StoreIndex["builds"][number];
type Progress = Extract<InspectState, { phase: "parsing" }>;
type Done = Extract<InspectState, { phase: "done" }>;

const MB = 1024 * 1024;
const X86_MACHINE = 0x14c;
const MACHINE_OF_ARCH: Record<string, number> = { x64: 0x8664, arm64: 0xaa64 };

/** What each failure code means for the person at the keyboard. */
const FAILURE_TEXT: Record<ErrorCode, string> = {
  oom: "The decoder ran out of memory on this file. Close other tabs and try again, or use a smaller PDB.",
  corrupt: "The decoder could not read this file. It may be damaged, or use a PDB layout this decoder does not understand yet.",
  "decoder-unavailable": "The decoder itself could not be loaded from this site, so nothing was read. Check your connection and drop the file again.",
  cancelled: "The decode was cancelled before it finished. Drop the file again to retry.",
  "cancelled-by-user": "You cancelled the decode. Drop the file again when you want to continue.",
  "refused-x86": "32-bit (x86) PDBs are not decoded here: this site indexes 64-bit and ARM64 kernel builds only.",
  "refused-too-large": `This file is larger than the ${FILE_CAP_BYTES / MB} MB limit and was not read. Use a smaller PDB.`,
  "not-a-pdb": "This file is not a PDB. Drop a PDB, or a PE (a .dll or .exe) whose PDB can be fetched from Microsoft.",
};

export function viewInspect(params: URLSearchParams, deps: InspectDeps): () => void {
  const { app, index, inspector } = deps;
  let state: InspectState = initialInspectState();
  // set when the visitor leaves /inspect: nothing that finishes afterwards
  // may touch the page, which now shows something else
  let disposed = false;
  /** The file's bytes. The inspector transfers whatever it is given, so it always gets a copy. */
  let source: Uint8Array | null = null;
  let sourceHash: string | null = null;
  let fetchError: string | null = null;
  // a decode's messages carry the number current when it started; a message
  // from an earlier decode is dropped, so one file's result can never be
  // shown under another file's name
  let decodeToken = 0;
  // true from the moment a file is handed to the decoder until it reports
  // `done` or `error`
  let decodeInFlight = false;
  let fetchAbort: AbortController | null = null;
  // the parsed database of the result on screen; it is built once per parse
  // and reused for every type the visitor opens
  let currentDb: ReturnType<typeof vergilize> | null = null;

  const dispatch = (action: InspectAction): void => {
    if (disposed) return;
    state = reduceInspect(state, action);
    draw();
  };

  const esc = escapeHtml;

  // ---------- static pieces ----------

  const head = (): string => `<h2>inspect a PDB</h2>
    <p class="meta">decode a PDB in your browser<span class="sep">·</span><span class="kind">local analysis — not corpus validated</span></p>`;

  const disclosure = (): string => `
    <div class="notice">
      <h3>what leaves your device</h3>
      <p><strong>Nothing, unless you ask it to.</strong> A file you drop here is parsed locally in your browser and is never uploaded.
         The decoder is downloaded from this site once and runs entirely on your machine.</p>
      <p>The one exception is fetching a PDB from Microsoft's symbol server, which this page offers when you drop a PE.
         That request goes to this site's API (<code>api.project-dante.com</code>), which downloads the PDB from <code>msdl.microsoft.com</code> and passes it back.
         Microsoft sees the API's address, not yours; the API sees your IP address and which PDB you asked for.
         It happens only if you agree.</p>
    </div>`;

  const keepToggle = (): string => `
    <p class="controls"><label><input type="checkbox" id="keep"${state.keepLocal ? " checked" : ""}>
      keep a local copy of this file in this browser (IndexedDB) for a faster re-open</label></p>`;

  const dropZone = (): string => `
    <div class="drop" id="drop" tabindex="0" role="button" aria-label="drop a PDB here, or press Enter to choose a file">
      <p><strong>Drop a PDB here</strong> or <span class="as-link">choose a file</span></p>
      <p class="muted">PDB files up to ${FILE_CAP_BYTES / MB} MB. A PE (.dll / .exe) is identified, and its PDB fetched only with your permission.</p>
      <input id="file" type="file" accept=".pdb,.exe,.dll" hidden>
    </div>`;

  const cancelButton = (): string => `<button class="btn" id="cancel" type="button">cancel</button>`;
  const resetButton = (): string => `<button class="btn" id="reset" type="button">start over</button>`;

  /** Where the share actions (corpus link / reproduction link / export) go; ./share.ts owns them. */
  const shareSlot = (): string => {
    if (state.phase !== "done") return "";
    const repro = reproLink({ kind: "pdb", pdbName: pdbNameOf(state), identification: state.identification }, state.match ?? { exact: null, guidOnly: [] });
    return `<p class="controls" id="share-slot">${repro ? `<a href="${esc(repro)}" title="a link that reopens this PDB's fetch offer on another device; it fetches nothing by itself">reproduction link</a> ` : ""}<button class="btn" id="export" type="button">export JSON</button></p>`;
  };

  /** The PDB's file name: a PE names it; a bare PDB does not, so the dropped file's name stands in. */
  const pdbNameOf = (d: Done): string | null => d.identification.kind === "pe" ? d.identification.pdbName : state.name;

  const failCard = (code: ErrorCode, detail: string): string => `
    <div class="notice error">
      <h3>${esc(code)}</h3>
      <p>${esc(FAILURE_TEXT[code])}</p>
      <p class="muted">detail: ${esc(detail)}</p>
    </div>`;

  const buildLink = (b: CorpusBuild): string => {
    const q = new URLSearchParams();
    if (b.binary !== "ntoskrnl.exe") q.set("binary", b.binary);
    if (b.arch !== "x64") q.set("arch", b.arch);
    return `<a href="/build/${encodeURIComponent(b.buildnumber)}${buildQuery(b)}">${esc(b.buildnumber)}</a>`;
  };

  const identifyCard = (identification: Identification, match: { exact: CorpusBuild | null; guidOnly: CorpusBuild[] } | null): string => {
    const known = identification.kind !== "unknown";
    const rows: Array<[string, string]> = [
      ["file", identification.kind === "pe" ? "PE (Windows binary)" : identification.kind === "pdb" ? "PDB" : "not recognised"],
      ["machine", known ? machineLabel(identification.machine) : "—"],
      ["PDB GUID", known && identification.guid ? identification.guid : "—"],
      ["age", known && identification.age != null ? String(identification.age) : "—"],
    ];
    if (identification.kind === "pe" && identification.pdbName) rows.push(["PDB name", identification.pdbName]);
    return `<h3 class="family">what this file is</h3>
      <div class="table-wrap"><table><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table></div>
      ${matchHtml(match)}`;
  };

  const matchHtml = (match: { exact: CorpusBuild | null; guidOnly: CorpusBuild[] } | null): string => {
    if (!match) return "";
    if (match.exact) {
      const b = match.exact;
      const link = `/build/${encodeURIComponent(b.buildnumber)}${buildQuery(b)}`;
      return `<div class="notice">
        <h3>This build is already in the corpus — view ${esc(b.buildnumber)}</h3>
        <p>The exact build (${esc(b.binary)}, ${esc(b.arch)}) is published, validated and diffed against every other build.
           Parsing it again here gives the same types with no corpus context.</p>
        <p><a class="btn" href="${link}">view ${esc(b.buildnumber)} in the corpus</a>
           <button class="btn" id="parse-anyway" type="button">parse anyway</button></p>
      </div>`;
    }
    const others = match.guidOnly;
    if (others.length === 0) return "";
    return `<p class="notice">${others.length === 1 ? "Another corpus build" : `${others.length} corpus builds`} share${others.length === 1 ? "s" : ""} this PDB GUID
      but not this exact build (age or architecture differs): ${others.map(buildLink).join(", ")}.
      This is <strong>not</strong> the same build.</p>`;
  };

  const buildQuery = (b: CorpusBuild): string => {
    const q = new URLSearchParams();
    if (b.binary !== "ntoskrnl.exe") q.set("binary", b.binary);
    if (b.arch !== "x64") q.set("arch", b.arch);
    const qs = q.toString();
    return qs ? `?${qs}` : "";
  };

  const progressHtml = (p: Progress): string => {
    const parts = [
      p.progress == null ? null : `${p.progress} records so far`,
      p.records == null ? null : `${p.records} records decoded`,
      p.publics == null ? null : `${p.publics} public symbols decoded`,
    ].filter((s): s is string => s != null);
    return `<p class="loading">decoding… ${esc(parts.join(" · "))}</p>`;
  };

  const fetchOffer = (identification: Identification): string => {
    const canFetch = identification.kind === "pe" && identification.pdbName != null && identification.guid != null && identification.age != null;
    if (identification.kind === "pe" && identification.machine === X86_MACHINE) {
      return `<p class="notice">${FAILURE_TEXT["refused-x86"]}</p>`;
    }
    if (!canFetch) {
      return `<p class="notice">This PE does not name a PDB, so there is nothing to fetch. Drop the PDB itself to decode it.</p>`;
    }
    const consent = state.consent;
    if (consent.kind === "declined") {
      return `<p class="notice">You declined the fetch from Microsoft's symbol server, so nothing was requested. Drop the PDB itself to decode it.</p>`;
    }
    if (consent.kind === "disclosed") {
      return `<div class="notice">
        <h3>fetch ${esc(identification.pdbName ?? "")} from Microsoft?</h3>
        <p>The request goes to this site's API (<code>api.project-dante.com</code>), which downloads the PDB from <code>msdl.microsoft.com</code> and passes it back.
        Microsoft sees the API's address, not yours; the API sees your IP address and which PDB you asked for. Nothing else is sent.</p>
        <p><button class="btn" id="fetch-yes" type="button">yes, fetch it</button>
           <button class="btn" id="fetch-no" type="button">no</button></p>
      </div>`;
    }
    return `<p class="controls"><button class="btn" id="fetch" type="button">fetch its PDB from Microsoft</button>
      <span class="muted" id="fetch-status">${esc(fetchError ?? "")}</span></p>`;
  };

  function machineLabel(machine: number): string {
    const arch = machine === 0x8664 ? "x64" : machine === 0xaa64 ? "arm64" : machine === 0x14c ? "x86" : null;
    return `0x${machine.toString(16)}${arch ? ` (${arch})` : ""}`;
  }

  // ---------- result ----------

  const listState: ListState = { q: "", sort: "name", dir: "asc", page: 1, size: 100 };
  let flatTypes: FlatType[] = [];
  let detail: FlatType | null = null;

  const duplicateNames = (envelope: WasmEnvelope): string[] => {
    const seen = new Map<string, number>();
    for (const r of envelope.records) {
      if (r.forwardDecl || !r.name) continue;
      seen.set(r.name, (seen.get(r.name) ?? 0) + 1);
    }
    return [...seen].filter(([, n]) => n > 1).map(([name]) => name);
  };

  const typeName = (db: ReturnType<typeof vergilize>, records: WasmEnvelope["records"], ti: number): string => {
    const node = db.nodes.get(ti);
    const name = node?.name ?? records.find((r) => r.typeIndex === ti)?.name;
    return name ? `${node?.kind ?? ""} ${name}`.trim() : `t${ti}`;
  };

  const fieldsTable = (db: ReturnType<typeof vergilize>, records: WasmEnvelope["records"], t: FlatType): string => {
    const rows: string[] = [];
    const walk = (fields: FlatType["data"], prefix: string): void => {
      for (const f of fields) {
        const bits = f.bitfieldWidth == null ? ""
          : f.bitfieldPosition == null ? `:${f.bitfieldWidth}`
          : `:${f.bitfieldWidth} <span class="muted">bits ${f.bitfieldPosition}–${f.bitfieldPosition + f.bitfieldWidth - 1}</span>`;
        rows.push(`<tr><td class="n">${esc(prefix + f.name)}</td><td>0x${f.offset.toString(16)}</td><td>${bits}</td><td>${esc(typeName(db, records, f.id))}</td></tr>`);
        if (f.nested) walk(f.nested.data, `${prefix + f.name}.`);
      }
    };
    walk(t.data, "");
    return `<h3>fields <span class="muted">(${t.data.length})</span></h3>
      <div class="table-wrap"><table><tr><th>name</th><th>offset</th><th>bits</th><th>type</th></tr>${rows.join("")}</table></div>`;
  };

  const typeDetail = (db: ReturnType<typeof vergilize>, records: WasmEnvelope["records"], t: FlatType): string => {
    const exact = state.phase === "done" ? state.match?.exact ?? null : null;
    const sourceHtml = renderType(new Map(records.map((r) => [r.typeIndex, r] as const)), t.id);
    return `<h3 class="family">${esc(t.name)}
        <span class="kind">${esc(t.kind)}</span> <span class="muted">sizeof 0x${t.sizeof.toString(16)}</span></h3>
      ${exact ? `<p class="controls"><button class="btn" id="diff-corpus" type="button">diff against ${esc(exact.buildnumber)} in the corpus</button></p>` : ""}
      <pre>${esc(sourceHtml)}</pre>
      ${fieldsTable(db, records, t)}
      <div id="diff-result"></div>`;
  };

  const showType = (t: FlatType): void => {
    if (state.phase !== "done" || !currentDb) return;
    detail = t;
    const db = currentDb;
    const target = document.getElementById("detail");
    if (!target || disposed) return;
    target.innerHTML = typeDetail(db, state.envelope.records, t);
    document.getElementById("diff-corpus")?.addEventListener("click", () => void runDiff(t, db));
  };

  const runDiff = async (t: FlatType, db: ReturnType<typeof vergilize>): Promise<void> => {
    if (disposed || state.phase !== "done") return;
    const exact = state.match?.exact;
    if (!exact) return;
    const out = document.getElementById("diff-result");
    if (!out) return;
    const { records } = state.envelope;
    out.innerHTML = `<p class="loading">loading ${esc(exact.buildnumber)}…</p>`;
    try {
      const doc = await loadBuild(exact.buildnumber, exact.arch, exact.binary);
      const corpusType = new DumpAdapter(doc).typeByName(t.name);
      if (!corpusType) {
        out.innerHTML = `<p class="notice">${esc(t.name)} is not published in ${esc(exact.buildnumber)}.</p>`;
        return;
      }
      if (!disposed) out.innerHTML = changesHtml(exact.buildnumber, diffLocal(t, corpusType, localResolver(db, { records })));
    } catch (e) {
      if (!disposed) out.innerHTML = `<p class="notice">the corpus build did not load: ${esc(e instanceof Error ? e.message : String(e))}</p>`;
    }
  };

  const changesHtml = (corpusBuild: string, changes: Change[]): string => {
    if (changes.length === 0) return `<p class="notice">No differences: this type matches its definition in the corpus build.</p>`;
    const rows = changes.map((c) => `<tr>
        <td><span class="chg chg-${c.kind}">${c.kind}</span></td>
        <td class="n">${esc(c.path)}</td>
        <td>${c.fromOffset != null ? `0x${c.fromOffset.toString(16)}` : ""}</td>
        <td>${c.toOffset != null ? `0x${c.toOffset.toString(16)}` : ""}</td>
        <td>${c.offsetDelta ? `${c.offsetDelta > 0 ? "+" : "-"}0x${Math.abs(c.offsetDelta).toString(16)}` : ""}</td>
        <td>${c.fromType ? esc(c.fromType) : ""}</td>
        <td>${c.toType ? esc(c.toType) : ""}</td>
      </tr>`).join("");
    return `<h3>local vs corpus ${esc(corpusBuild)} — ${changes.length} change${changes.length === 1 ? "" : "s"}</h3>
      <p class="muted">offsets are from the start of the type; local is "from", corpus is "to"</p>
      <div class="table-wrap"><table><tr><th>kind</th><th>field</th><th>local</th><th>corpus</th><th>Δ</th><th>from type</th><th>to type</th></tr>${rows}</table></div>`;
  };

  const resultHtml = (d: Done): string => {
    const { envelope } = d;
    // the pure barrel takes the stored envelope shape (publics carry a section name);
    // it only reads records, so an empty publics list stands in
    const pdb = { ...envelope, publics: [] };
    const db = vergilize(pdb);
    flatTypes = flattenAll(db, pdb);
    currentDb = db;
    detail = flatTypes.find((t) => t.name === "_KPRCB") ?? flatTypes[0] ?? null;
    const unknown = envelope.records.filter((r) => r.kind === "unknown");
    const dupes = duplicateNames(envelope);
    const symbolsOnly = envelope.records.length === 0 && envelope.publics.length > 0;
    return `
      ${identifyCard(d.identification, d.match)}
      <div id="banners">
        ${unknown.length > 0 ? `<div class="notice" id="unknown-records"><h3>${unknown.length} record${unknown.length === 1 ? "" : "s"} could not be decoded</h3>
          <p>These leaves are kept but not interpreted, so types referring to them may look incomplete. Type indices: ${unknown.map((r) => r.typeIndex).join(", ")}.</p></div>` : ""}
        ${dupes.length > 0 ? `<p class="notice">The TPI stream defines ${dupes.length} name${dupes.length === 1 ? "" : "s"} more than once (${dupes.slice(0, 8).map(esc).join(", ")}${dupes.length > 8 ? ", …" : ""}). The last definition is shown, as in the published corpus.</p>` : ""}
      </div>
      ${symbolsOnly ? `<div class="notice">
          <h3>symbols only</h3>
          <p>This PDB declares no type records, but it carries ${envelope.publics.length} public symbol${envelope.publics.length === 1 ? "" : "s"}. That is a valid result: the symbols are listed below.</p>
        </div>` : ""}
      ${envelope.records.length === 0 && envelope.publics.length === 0 ? `<div class="notice empty"><h3>nothing to show</h3>
          <p>This PDB declares no type records and no public symbols.</p></div>` : ""}
      ${symbolsOnly ? "" : `<h3 class="family">types <span class="muted">(${flatTypes.length})</span></h3><div id="types"></div>`}
      ${envelope.publics.length > 0 ? `<h3 class="family">public symbols <span class="muted">(${envelope.publics.length})</span></h3><div id="publics"></div>` : ""}
      <div id="detail"></div>
      ${shareSlot()}
      ${keepToggle()}
      <p class="controls">${resetButton()}</p>`;
  };

  const wireLists = (d: Done): void => {
    const typeCols: Column<FlatType>[] = [
      { key: "name", label: "name", sortValue: (t) => t.name, render: (t) => `<button class="as-link" type="button" data-type="${esc(t.name)}">${esc(t.name)}</button>` },
      { key: "kind", label: "kind", sortValue: (t) => t.kind, render: (t) => `<span class="kind kind-${t.kind}">${t.kind}</span>` },
      { key: "sizeof", label: "sizeof", numeric: true, sortValue: (t) => t.sizeof, render: (t) => `0x${t.sizeof.toString(16)}` },
    ];
    const types = document.getElementById("types");
    if (types) {
      // delegated: renderList redraws its own container on every filter change
      types.addEventListener("click", (e) => {
        const button = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-type]");
        if (!button) return;
        const wanted = flatTypes.find((t) => t.name === button.dataset.type);
        if (wanted) showType(wanted);
      });
      renderList({
        container: types, columns: typeCols, rows: flatTypes, state: listState,
        matches: (t, q) => t.name.toLowerCase().includes(q),
        onStateChange: () => undefined,
        placeholder: "filter types…",
        emptyHtml: '<span class="muted">no types match</span>',
      });
    }
    const pubs = document.getElementById("publics");
    if (pubs && d.envelope.publics.length > 0) {
      renderList({
        container: pubs,
        columns: [
          { key: "name", label: "name", sortValue: (p) => p.name, render: (p) => esc(p.name) },
          { key: "rva", label: "rva", numeric: true, sortValue: (p) => p.rva, render: (p) => `0x${p.rva.toString(16)}` },
          { key: "section", label: "section", sortValue: (p) => p.section, render: (p) => String(p.section) },
        ],
        rows: d.envelope.publics,
        matches: (p, q) => p.name.toLowerCase().includes(q),
        state: { q: "", sort: "name", dir: "asc", page: 1, size: 100 },
        onStateChange: () => undefined,
        placeholder: "filter symbols…",
        emptyHtml: '<span class="muted">no symbols match</span>',
      });
    }
    if (detail) showType(detail);
  };

  // ---------- decode ----------

  /**
   * A reproduction link (`/inspect?src=msdl&name=&guid=&age=&arch=`) opens
   * the consent panel for that PDB. Nothing is fetched here: the fetch needs
   * the visitor's own yes on this device.
   */
  const prefillFromLink = (params: URLSearchParams): void => {
    if (params.get("src") !== "msdl") return;
    const name = params.get("name");
    const guid = params.get("guid");
    const age = Number(params.get("age"));
    const machine = MACHINE_OF_ARCH[params.get("arch") ?? "x64"];
    if (!name || !guid || !Number.isInteger(age) || age < 1 || machine == null) return;
    dispatch({ type: "prefilled", identification: { kind: "pe", machine, pdbName: name, guid, age } });
  };

  const startInspect = (bytes: Uint8Array): void => {
    inspector.cancel();
    decodeToken = decodeToken + 1;
    const token = decodeToken;
    decodeInFlight = true;
    inspector.inspect(bytes, (msg) => {
      if (disposed || token !== decodeToken) return;
      if (msg.type === "done" || msg.type === "error") decodeInFlight = false;
      if (msg.type === "identify") {
        dispatch({ type: "identify", identification: msg.identification, index });
        return;
      }
      // the corpus publishes this exact build, so the decoder's own result is
      // dropped and the card offers "parse anyway"; the worker is kept alive,
      // which is what lets "parse anyway" work with no network
      if (state.phase === "inCorpus") return;
      if (msg.type === "stage") return dispatch({ type: "stage", stage: msg.stage, count: msg.count });
      if (msg.type === "types") return dispatch({ type: "types", count: msg.envelope.records.length });
      if (msg.type === "publics") return dispatch({ type: "publics", publics: msg.publics });
      if (msg.type === "error") return dispatch({ type: "error", code: msg.code, detail: msg.detail });
      if (msg.type === "done") {
        dispatch({ type: "done", envelope: msg.envelope });
        if (state.phase === "done" && state.keepLocal && source && sourceHash) {
          void writeKept({ hash: sourceHash, name: state.name ?? "", bytes: source, envelope: msg.envelope, identification: state.identification });
        }
      }
    });
  };

  const chooseFile = async (file: File): Promise<void> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (disposed) return;
    source = bytes;
    sourceHash = null;
    fetchError = null;
    dispatch({ type: "fileChosen", name: file.name, size: bytes.length });
    if (state.keepLocal) {
      sourceHash = await hashBytes(bytes);
      if (sourceHash && !disposed) {
        const kept = await readKept(sourceHash);
        if (disposed) return;
        if (kept) {
          dispatch({ type: "restored", name: file.name, envelope: kept.envelope, identification: kept.identification, index });
          return;
        }
      }
    }
    if (disposed) return;
    startInspect(bytes.slice());
  };

  const startFetchFromMsdl = (): void => {
    if (state.phase !== "identified" || state.identification.kind !== "pe" || !consentGiven(state.consent)) return;
    const identification = state.identification;
    const pdbName = identification.pdbName ?? "";
    const status = document.getElementById("fetch-status");
    const report = (text: string): void => {
      if (status) status.textContent = text;
    };
    // the download is aborted by "start over" and by leaving the page, so
    // its result can never take over a view that moved on
    const controller = new AbortController();
    fetchAbort = controller;
    const { promise } = startFetch({
      source: { kind: "pe", pdbName, identification },
      consent: state.consent,
      signal: controller.signal,
      onProgress: (p) => report(p.total ? `downloading… ${Math.round((p.loaded / p.total) * 100)}%` : `downloading… ${Math.round(p.loaded / MB)} MB`),
    });
    report("downloading…");
    promise.then(
      (bytes) => {
        if (controller.signal.aborted) return;
        dispatch({ type: "fetchSettled" });
        if (disposed || state.phase !== "identified") return;
        source = bytes;
        sourceHash = null;
        dispatch({ type: "fileChosen", name: pdbName || "fetched.pdb", size: bytes.length });
        startInspect(bytes.slice());
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({ type: "fetchSettled" });
        if (disposed) return;
        fetchError = err instanceof Error ? err.message : String(err);
        draw();
      },
    );
  };

  // ---------- draw + wiring ----------

  const draw = (): void => {
    let body: string;
    switch (state.phase) {
      case "idle":
        body = `${disclosure()}${dropZone()}${keepToggle()}`;
        break;
      case "identifying":
        body = `<p class="loading">reading ${esc(state.name ?? "the file")}…</p><p class="controls">${cancelButton()}</p>`;
        break;
      case "identified":
        body = `${disclosure()}${identifyCard(state.identification, null)}${fetchOffer(state.identification)}<p class="controls">${resetButton()}</p>`;
        break;
      case "inCorpus":
        body = `${identifyCard(state.identification, state.match)}<p class="controls">${resetButton()}</p>`;
        break;
      case "parsing":
        body = `${identifyCard(state.identification, state.match)}${progressHtml(state)}<p class="controls">${cancelButton()} ${resetButton()}</p>`;
        break;
      case "done":
        body = resultHtml(state);
        break;
      case "failed":
        body = `${failCard(state.code, state.detail)}<p class="controls">${resetButton()}</p>`;
        break;
      case "cancelled":
        body = `<div class="notice empty"><h3>cancelled</h3><p>The decode was cancelled. Nothing was kept.</p></div><p class="controls">${resetButton()}</p>`;
        break;
    }
    app.innerHTML = `${head()}${body}`;
    wire();
  };

  const wire = (): void => {
    const drop = document.getElementById("drop");
    const file = document.getElementById("file") as HTMLInputElement | null;
    if (drop && file) {
      drop.addEventListener("click", () => file.click());
      drop.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          file.click();
        }
      });
      drop.addEventListener("dragover", (e) => {
        e.preventDefault();
        drop.classList.add("over");
      });
      drop.addEventListener("dragleave", () => drop.classList.remove("over"));
      drop.addEventListener("drop", (e) => {
        e.preventDefault();
        drop.classList.remove("over");
        const dropped = e.dataTransfer?.files?.[0];
        if (dropped) void chooseFile(dropped);
      });
      file.addEventListener("change", () => {
        const chosen = file.files?.[0];
        if (chosen) void chooseFile(chosen);
      });
    }
    document.getElementById("cancel")?.addEventListener("click", () => {
      fetchAbort?.abort();
      inspector.cancel();
      dispatch({ type: "cancelled" });
    });
    document.getElementById("reset")?.addEventListener("click", () => {
      fetchAbort?.abort();
      inspector.cancel();
      source = null;
      sourceHash = null;
      fetchError = null;
      dispatch({ type: "reset" });
    });
    document.getElementById("parse-anyway")?.addEventListener("click", () => {
      if (!source) return;
      dispatch({ type: "parseAnyway" });
      startInspect(source.slice());
    });
    document.getElementById("keep")?.addEventListener("change", async (e) => {
      const on = (e.target as HTMLInputElement).checked;
      dispatch({ type: "keepLocal", on });
      if (!on) await deleteKept();
      if (on && source && state.phase === "done") {
        sourceHash ??= await hashBytes(source);
        if (sourceHash) await writeKept({ hash: sourceHash, name: state.name ?? "", bytes: source, envelope: state.envelope, identification: state.identification });
      }
    });
    // every fetch needs its own yes, including a retry after a failure
    document.getElementById("fetch")?.addEventListener("click", () => {
      fetchError = null;
      dispatch({ type: "consentShown" });
    });
    document.getElementById("fetch-yes")?.addEventListener("click", () => {
      dispatch({ type: "consentAnswered", agreed: true });
      startFetchFromMsdl();
    });
    document.getElementById("fetch-no")?.addEventListener("click", () => dispatch({ type: "consentAnswered", agreed: false }));
    document.getElementById("export")?.addEventListener("click", () => {
      if (state.phase !== "done" || state.identification.kind === "unknown" || state.identification.guid == null || state.identification.age == null) return;
      const blob = exportEnvelope(state.envelope, { guid: state.identification.guid, age: state.identification.age });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(state.name ?? "inspect").replace(/\.pdb$/i, "")}.dante.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    if (state.phase === "done") wireLists(state);
  };

  draw();
  prefillFromLink(params);
  // a file dropped anywhere on the page is caught here: left to the browser,
  // it would open the file in the tab and leave the site
  document.addEventListener("dragover", preventDrop);
  document.addEventListener("drop", preventDrop);

  return () => {
    disposed = true;
    fetchAbort?.abort();
    inspector.dispose();
    document.removeEventListener("dragover", preventDrop);
    document.removeEventListener("drop", preventDrop);
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function preventDrop(e: DragEvent): void {
  e.preventDefault();
}
