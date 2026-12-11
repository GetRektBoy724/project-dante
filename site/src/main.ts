/**
 * Project Dante site — a static, dependency-light SPA on real paths:
 *   /                      build list
 *   /build/<version>       type list (searchable)
 *   /type/<name>           type detail (rendered cSource + fields)
 *   /type/<name>/<build>   type detail pinned to a build
 *   /symbol/<name>         cross-build RVA history + generated C
 *   /releases /diff /timeline /docs
 *
 * Cloudflare Pages serves a prerendered HTML file when one exists and falls
 * back to index.html otherwise, so the crawlable pages (types, releases,
 * docs) are real documents and every other route still boots this app.
 */
import { loadIndex, loadBuild, type StoreIndex , RvaFnDoc, loadSymbolRva, lookupSymbolRva, SymbolNotFoundError } from "./store.js";
import { releaseGroups, compareBuild } from "./releases.js";
import { API_URL } from "./api.js";
import { groupRunsByPresence, rvaHex } from "./symbol-runs.js";
import { absenceSpans } from "./timeline-gaps.js";
import {
  DumpAdapter, diff, diffSymbols, diffFieldPaths, typeDisplayName, aggregateName,
  generateDiffPseudocode, generateSymbolPseudocode, generateFieldPathPseudocode,
  generateTimelinePseudocode, timeline as buildTimeline, transitionsFromStates,
  type ChangeKind, type Change,
} from "@dante/shared";
import type { DumpType } from "@dante/shared";
import { windowsVersionsOf } from "@dante/shared";
import { renderMarkdown } from "./markdown.js";
import { renderList, parseListState, serializeListState, type Column, type ListState } from "./listview.js";
import { parseRoute, diffHash, orderPair, type Route } from "./router.js";

const app = document.getElementById("app")!;
const nav = document.getElementById("nav")!;

let INDEX: StoreIndex | null = null;

// Repo link for the header nav (the footer's links are static HTML).
const REPO_URL = "https://github.com/GetRektBoy724/project-dante";
// The API answers timelines over a wide range; the site falls back to
// computing locally (capped) when it is unreachable.


// ---------- routing ----------

/**
 * Path + query for the current view, redirecting legacy "#/..." links.
 * A plain anchor ("#file-versions") is not a legacy route — the docs view
 * consumes it after render, so it must survive into the returned input.
 */
function routeInput(): string {
  const legacy = location.hash.match(/^#\/(.+)/);
  if (legacy) {
    const target = `/${legacy[1]}`;
    history.replaceState(null, "", target);
    return target;
  }
  return location.pathname + location.search;
}

function navigate(path: string): void {
  history.pushState(null, "", path);
  window.scrollTo(0, 0);
  void render();
}

function setActiveNav(view: string): void {
  for (const a of nav.querySelectorAll("a")) {
    if (a.hasAttribute("data-external")) continue;
    const target = a.getAttribute("href")!.replace(/^\//, "").split("/")[0] || "builds";
    a.classList.toggle("active", target === view);
  }
}

/**
 * The nav's build-scoped links follow the build AND binary you are looking
 * at: from a win32k build's type list, "symbols" opens THAT build's
 * symbols, not the newest kernel build's. Views without a single build
 * context keep the newest of their binary (default: kernel).
 */
function syncNavBuild(version: string | undefined, binary: string): void {
  const target = version ?? buildsOf(binary)[0]?.buildnumber;
  if (!target) return;
  const q = binQ(binary);
  const types = nav.querySelector('[data-nav="types"]') as HTMLAnchorElement | null;
  const symbols = nav.querySelector('[data-nav="symbols"]') as HTMLAnchorElement | null;
  if (types) types.href = `/build/${encodeURIComponent(target)}${q}`;
  if (symbols) symbols.href = `/symbols/${encodeURIComponent(target)}${q}`;
}

function buildSelect(id: string, current: string, binary: string): string {
  const builds = buildsOf(binary).map((b) => b.buildnumber);
  return `<select id="${id}">${builds
    .map((v) => `<option value="${v}"${v === current ? " selected" : ""}>${v}</option>`)
    .join("")}</select>`;
}

/**
 * Page head everywhere: the name is the h2, the provenance is a meta line —
 * one hierarchy instead of a title blob of "·"-joined facts.
 * metaHtml items are caller-built HTML.
 */
function pageHead(title: string, metaHtml: string[]): string {
  return `<h2>${title}</h2>
  <p class="meta">${metaHtml.join('<span class="sep">·</span>')}</p>`;
}

/**
 * One pseudocode block for every view: collapsible, with a copy button in the
 * summary. The button stops the click from toggling the details.
 */
function pseudocodeBlock(id: string, code: string, label?: string, open = true): string {
  return `<details${open ? " open" : ""}>
    <summary>generated pseudocode${label ? ` · ${escapeHtml(label)}` : ""}
      <button class="btn copy" data-copy="${id}">copy</button>
    </summary>
    <pre id="${id}">${escapeHtml(code)}</pre>
  </details>`;
}

function wireCopyButtons(root: HTMLElement): void {
  for (const btn of root.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = document.getElementById(btn.dataset.copy!);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.textContent ?? "");
        btn.textContent = "copied";
        setTimeout(() => {
          btn.textContent = "copy";
        }, 1500);
      } catch {
        // clipboard denied — the pre stays selectable
      }
    });
  }
}

function pageTitle(route: Route): string {
  switch (route.view) {
    case "releases": return "Releases — Project Dante";
    case "build": return `${route.version} — Project Dante`;
    case "type": return `${route.name} — Windows kernel layout — Project Dante`;
    case "symbol": return `${route.name} — RVA history — Project Dante`;
    case "symbols": return `Symbols · ${route.version} — Project Dante`;
    case "diff": return "Diff two builds — Project Dante";
    case "timeline": return "Type timeline — Project Dante";
    case "docs": return "Docs — Project Dante";
    default: return "Project Dante — Windows kernel type index";
  }
}

async function render(): Promise<void> {
  if (!INDEX) {
    // the guide is static: it must stay reachable even if the corpus index
    // cannot be fetched, so a failed load degrades the nav instead of
    // blocking the page
    try {
      INDEX = await loadIndex();
    } catch {
      INDEX = null;
    }
    const newest = buildsOf(DEFAULT_BINARY)[0]?.buildnumber;
    nav.innerHTML = `
      <a href="/">builds</a>
      <a href="/releases">releases</a>
      ${newest ? `<span class="nav-sep"></span>
      <a data-nav="types" href="/build/${newest}">types</a>
      <a data-nav="symbols" href="/symbols/${newest}">symbols</a>` : ""}
      <span class="nav-sep"></span>
      <a href="/diff">diff</a>
      <a href="/timeline">timeline</a>
      <span class="nav-sep"></span>
      <a href="/docs">docs</a>
      <a href="${REPO_URL}" data-external target="_blank" rel="noopener noreferrer">github</a>`;
  }
  const route = parseRoute(routeInput(), buildsOf(DEFAULT_BINARY)[0]?.buildnumber ?? "");
  document.title = pageTitle(route);
  setActiveNav(route.view === "build" || route.view === "type" ? "build" : route.view);
  // the binary in context for nav-link purposes: views with ?binary= report
  // it; build-scoped views resolve it from the version; the rest are kernel
  const navBinary =
    (route.query.get("binary") ??
      (route.view === "build" || route.view === "type" || route.view === "symbols"
        ? resolveBinary(route.version)
        : DEFAULT_BINARY));
  syncNavBuild(
    route.view === "build" || route.view === "type" || route.view === "symbols"
      ? route.version
      : undefined,
    navBinary,
  );
  // data views get the viewport; prose keeps its 110ch measure
  app.classList.toggle(
    "wide",
    route.view !== "docs",
  );
  try {
    if (route.view === "builds") await viewBuilds(route.query);
    else if (route.view === "releases") await viewReleases(route.query);
    else if (route.view === "build") await viewBuild(route.version, route.query);
    else if (route.view === "type") await viewType(route.name, route.version, route.query);
    else if (route.view === "symbols") await viewSymbols(route.version, route.query);
    else if (route.view === "symbol") await viewSymbol(route.name, route.query);
    else if (route.view === "docs") await viewDocs(route.query.get("to"));
    else if (route.view === "diff") await viewDiff(route.query);
    else if (route.view === "timeline") await viewTimeline(route.query);
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    // a transport failure produces "Failed to fetch" or a TypeError; an API
    // problem-detail is already written for a person
    const transport = e instanceof TypeError || /failed to fetch|network/i.test(raw);
    app.innerHTML = transport
      ? `<div class="notice error">
           <h3>the API did not answer</h3>
           <p>The corpus is served by a separate Worker; this request never reached it.</p>
           <p><button id="retry">retry</button> <a href="/docs">docs</a></p>
         </div>`
      : `<div class="notice error">
           <h3>that did not load</h3>
           <p>${escapeHtml(raw)}</p>
           <p class="muted">Try the build list, or the docs for the same data over the API.</p>
           <p><a href="/">all builds</a> · <a href="/docs">docs</a> · <a href="/docs?to=api">API</a></p>
         </div>`;
    app.querySelector("#retry")?.addEventListener("click", () => location.reload());
  }
}

// ---------- binaries ----------

/**
 * The corpus spans binaries whose buildnumber spaces are independent; the
 * default view stays the kernel. ?binary= selects anything else.
 */
const DEFAULT_BINARY = "ntoskrnl.exe";

/** Builds of one binary, newest first (the index is newest-first already). */
function buildsOf(binary: string): StoreIndex["builds"] {
  return INDEX?.builds.filter((b) => b.binary === binary) ?? [];
}

/**
 * The binary a version string belongs to. Versions from different binaries
 * can collide, so the kernel wins ties: /build/<v> keeps meaning what it
 * always meant, and the other binaries are reached through ?binary= links.
 */
function resolveBinary(version: string, override?: string | null): string {
  if (override) return override;
  const matches = INDEX?.builds.filter((b) => b.buildnumber === version) ?? [];
  if (matches.length === 0) return DEFAULT_BINARY;
  return matches.find((b) => b.binary === DEFAULT_BINARY)?.binary ?? matches[0]!.binary;
}

/** Query suffix carrying a non-default binary through links. */
function binQ(binary: string): string {
  return binary === DEFAULT_BINARY ? "" : `?binary=${encodeURIComponent(binary)}`;
}

/**
 * The file-version notice shown on the builds/releases pages: every
 * buildnumber here is the binary's own PE file version, not the Windows
 * version the OS reports — they differ on enablement releases.
 */
function fileVersionNotice(): string {
  return `<p class="meta">every build number here is a <b>file version</b> (the binary's own PE version), not the Windows version your OS reports — <a href="/docs#file-versions">how they relate</a></p>`;
}

/**
 * The Windows versions a build's file serves — the honest release label:
 * a 26100.x kernel ships on 24H2, 25H2, AND 26H2 devices.
 */
function windowsOf(buildnumber: string): string[] {
  const m = /(\d+)\.(\d+)\.(\d+)\./.exec(buildnumber);
  if (!m) return [];
  return windowsVersionsOf(Number(m[3]));
}

function binaryTabs(current: string, base: string): string {
  const binaries = [...new Set((INDEX?.builds ?? []).map((b) => b.binary))];
  if (binaries.length < 2) return "";
  return `<div class="seg" role="tablist" aria-label="binary">${binaries
    .map((b) => b === current
      ? `<b role="tab" aria-selected="true">${escapeHtml(b)}</b>`
      : `<a role="tab" href="${base}${b === DEFAULT_BINARY ? "" : `?binary=${encodeURIComponent(b)}`}">${escapeHtml(b)}</a>`)
    .join("")}</div>`;
}

/**
 * A binary dropdown for views whose other state (from/to picks, specs)
 * should survive the switch: changing it rewrites the same view's query
 * with the new binary, keeping every other parameter.
 */
function binarySelectHtml(id: string, current: string): string {
  const binaries = [...new Set((INDEX?.builds ?? []).map((b) => b.binary))];
  if (binaries.length < 2) return "";
  return `<label>binary <select id="${id}">${binaries
    .map((b) => `<option value="${escapeHtml(b)}"${b === current ? " selected" : ""}>${escapeHtml(b)}</option>`)
    .join("")}</select></label>`;
}

/** Rewrites the current URL with a new binary, preserving other params. */
function switchBinary(binary: string): void {
  const url = new URL(location.href);
  if (binary === DEFAULT_BINARY) url.searchParams.delete("binary");
  else url.searchParams.set("binary", binary);
  navigate(url.pathname + (url.search || "") + (url.hash || ""));
}

// ---------- views ----------

async function viewReleases(params: URLSearchParams): Promise<void> {
  if (!INDEX) {
    app.innerHTML = `<div class="notice error"><h3>the corpus index did not load</h3>
      <p><button id="retry">retry</button></p></div>`;
    app.querySelector("#retry")?.addEventListener("click", () => location.reload());
    return;
  }
  const binary = params.get("binary") ?? DEFAULT_BINARY;
  const builds = buildsOf(binary);
  const groups = releaseGroups(builds);
  const families = [...new Set(groups.map((g) => g.family))];
  const sections = families
    .map((family) => {
      const inFamily = groups.filter((g) => g.family === family);
      const rows = inFamily
        .map((g) => {
          const href = `/builds?family=${encodeURIComponent(g.family)}&release=${encodeURIComponent(g.osname)}&binary=${encodeURIComponent(binary)}`;
          // every cell that names a build is a way in: the release filters,
          // the base and latest open that build
          return `<tr>
            <td class="n"><a href="${href}">${escapeHtml(g.osname)}</a></td>
            <td><a class="sec" href="/build/${g.base}${binQ(binary)}">${escapeHtml(g.base)}</a></td>
            <td class="num"><a href="${href}">${g.builds.length}</a></td>
            <td data-priority="low"><a class="sec" href="/build/${g.newest}${binQ(binary)}">${escapeHtml(g.newest)}</a></td>
          </tr>`;
        })
        .join("");
      return `<h3 class="family">${escapeHtml(family)}
        <span class="muted">· ${inFamily.length} releases</span></h3>
        <div class="table-wrap"><table>
          <thead><tr><th>release</th><th>base build</th><th class="num">builds</th><th data-priority="low">latest</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;
    })
    .join("");
  app.innerHTML = `
    ${pageHead("releases", [`${groups.length} releases`, escapeHtml(binary)])}
    ${binaryTabs(binary, "/releases")}
    ${fileVersionNotice()}
    <p class="meta">${builds.length} builds across ${groups.length} releases.
      A release is one Windows version line; the base build is its first build.
      A 26100.x kernel serves 24H2, 25H2 and 26H2 alike — enablement versions share one file line.</p>
    ${sections}`;
}

async function viewBuilds(query: URLSearchParams): Promise<void> {
  if (!INDEX) {
    // the index failed to load in render(); saying so beats a null deref
    app.innerHTML = `
      <div class="notice error">
        <h3>the corpus index did not load</h3>
        <p>The API did not answer, so there are no builds to list.</p>
        <p><button id="retry">retry</button> <a href="/docs">docs</a></p>
      </div>`;
    app.querySelector("#retry")?.addEventListener("click", () => location.reload());
    return;
  }
  const binary = query.get("binary") ?? DEFAULT_BINARY;
  const family = query.get("family");
  const release = query.get("osname") ?? query.get("release");
  const ofBinary = buildsOf(binary);
  const filtered = family && release
    ? ofBinary.filter((b) => b.family === family && b.osname === release)
    : ofBinary;
  const rows = filtered
    .map((b) => {
      const win = windowsOf(b.buildnumber).join(" · ");
      return `<tr>
      <td class="n"><a href="/build/${b.buildnumber}${binQ(binary)}">${b.buildnumber}</a></td>
      <td data-priority="low">${b.arch}</td>
      <td>${win ? `${escapeHtml(b.family)} ${escapeHtml(win)}` : `${escapeHtml(b.family)} ${escapeHtml(b.osname)}`}</td>
      <td data-priority="low"><code>${b.buildHash.slice(0, 12)}</code></td></tr>`;
    })
    .join("");
  const label = family && release ? `${escapeHtml(family)} ${escapeHtml(release)}` : "";
  app.innerHTML = `
    ${pageHead(label || "builds", [`${filtered.length} builds`, escapeHtml(binary)])}
    ${binaryTabs(binary, "/")}
    ${fileVersionNotice()}
    <p class="meta">${label
      ? `<a href="/?binary=${encodeURIComponent(binary)}">all ${escapeHtml(binary)} builds</a> · <a href="/releases?binary=${encodeURIComponent(binary)}">releases</a> · `
      : ""}ingested from public PDBs · store updated ${new Date(INDEX.updated).toUTCString()}</p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>build</th><th data-priority="low">arch</th>
          <th>release</th><th data-priority="low">hash</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function viewBuild(version: string, params: URLSearchParams): Promise<void> {
  const binary = resolveBinary(version, params.get("binary"));
  app.innerHTML = `<p class="loading">loading ${version}…</p>`;
  const doc = await loadBuild(version, "x64", binary);
  app.innerHTML = `<p class="loading">indexing…</p>`;

  let state: ListState = parseListState(params, { sort: "name", dir: "asc", size: 100 });
  const list = document.createElement("div");

  const win = windowsOf(version).join(" · ");
  app.innerHTML = `
    ${pageHead(escapeHtml(version), [`${doc.types.length} types`, escapeHtml(binary)])}
    ${win ? `<p class="meta">file version — serves Windows ${escapeHtml(win)} (<a href="/docs#file-versions">file vs Windows version</a>)</p>` : ""}
    <div class="controls">
      <label>build ${buildSelect("buildpick", version, binary)}</label>
      <span class="spacer"></span>
      <a href="/symbols/${encodeURIComponent(version)}${binQ(binary)}">symbols for this build</a>
    </div>`;
  app.appendChild(list);
  app.querySelector("#buildpick")?.addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    const q = new URLSearchParams(serializeListState(state));
    if (binary !== DEFAULT_BINARY) q.set("binary", binary);
    navigate(`/build/${encodeURIComponent(v)}?${q.toString()}`);
  });

  const columns: Column<DumpType>[] = [
    {
      key: "name",
      label: "name",
      sortValue: (t) => t.name,
      render: (t) => `<a href="/type/${encodeURIComponent(t.name)}/${version}${binQ(binary)}">${escapeHtml(t.name)}</a>`,
    },
    {
      key: "kind",
      label: "kind",
      sortValue: (t) => t.kind,
      render: (t) => `<span class="kind kind-${t.kind}">${t.kind}</span>`,
    },
    {
      key: "sizeof",
      label: "sizeof",
      numeric: true,
      sortValue: (t) => t.sizeof,
      render: (t) => `0x${t.sizeof.toString(16)}`,
    },
  ];

  const draw = (): void => {
    renderList({
      container: list,
      columns,
      rows: doc.types,
      matches: (t, q) => t.name.toLowerCase().includes(q),
      state,
      onStateChange: (next) => {
        state = next;
        const q = new URLSearchParams(serializeListState(next));
        if (binary !== DEFAULT_BINARY) q.set("binary", binary);
        history.replaceState(null, "", `/build/${encodeURIComponent(version)}?${q.toString()}`);
      },
      placeholder: "filter types…",
      emptyHtml: state.q
        ? `<span class="muted">no types match “${escapeHtml(state.q)}” — <a href="/build/${version}${binQ(binary)}">clear the search</a></span>`
        : `<span class="muted">this build published no types</span>`,
    });
  };
  draw();
}

async function viewType(name: string, version: string, params: URLSearchParams): Promise<void> {
  const binary = resolveBinary(version, params.get("binary"));
  app.innerHTML = `<p class="loading">loading ${name}…</p>`;
  const doc = await loadBuild(version, "x64", binary);
  const t = doc.types.find((x: DumpType) => x.name === name);
  if (!t) {
    // a type that exists in other builds is a navigation problem, not a
    // failure: say which builds have it
    const elsewhere = buildsOf(binary)
      .map((b) => b.buildnumber)
      .filter((v) => v !== version)
      .slice(0, 3);
    app.innerHTML = `
      <div class="notice empty">
        <h3>${escapeHtml(name)} is not in ${escapeHtml(version)}</h3>
        <p>This build published ${doc.types.length} types, and that name is not one of them.
           It may be spelled differently, or absent from this build entirely.</p>
        <p><a href="/build/${version}${binQ(binary)}">all types in ${escapeHtml(version)}</a> ·
           <a href="/symbols/${version}${binQ(binary)}">symbol search</a>${elsewhere.length > 0
             ? ` · try <a href="/type/${encodeURIComponent(name)}/${elsewhere[0]}${binQ(binary)}">${escapeHtml(elsewhere[0])}</a>`
             : ""}</p>
      </div>`;
    return;
  }
  const otherVersions = buildsOf(binary).map((b) => b.buildnumber).filter((v) => v !== version);
  const fields = t.data
    .map((f: DumpType["data"][number]) => {
      const typeName = typeDisplayName(f.id, doc.typeTable);
      const linkName = aggregateName(f.id, doc.typeTable);
      const typeCell = typeName == null
        ? `t${f.id}`
        : linkName
          ? `<a href="/type/${encodeURIComponent(linkName)}/${version}${binQ(binary)}">${escapeHtml(typeName)}</a>`
          : escapeHtml(typeName);
      return `<tr><td class="n">${escapeHtml(f.name)}</td><td>0x${f.offset.toString(16)}</td>
      <td>${f.bitfieldWidth != null ? `:${f.bitfieldWidth}` : ""}</td><td>${typeCell}</td></tr>`;
    })
    .join("");
  app.innerHTML = `
    ${pageHead(escapeHtml(t.name), [
      escapeHtml(version),
      escapeHtml(binary),
      `sizeof 0x${t.sizeof.toString(16)}`,
    ])}
    <div class="controls">
      <span>diff against:</span>
      <select id="other">
        ${otherVersions.map((v) => `<option value="${v}">${v}</option>`).join("")}
      </select>
      <button id="go" class="btn" type="button">diff</button>
      <button id="tgo" class="btn" type="button">timeline</button>
    </div>
    <pre>${linkifyTypes(t.cSource, doc.typeTable, version, binary)}</pre>
    <h3>fields <span class="muted">(${t.data.length})</span></h3>
    <table><tr><th>name</th><th>offset</th><th>bits</th><th>type</th></tr>${fields}</table>`;
  document.getElementById("go")!.addEventListener("click", () => {
    const other = (document.getElementById("other") as HTMLSelectElement).value;
    // canonical diff link: types mode, this type pre-filled. orderPair keeps
    // the pair oldest -> newest so deltas do not come out sign-flipped.
    const [a, b] = orderPair(version, other, buildsOf(binary).map((x) => x.buildnumber));
    navigate(diffHash({ from: a, to: b, mode: "types", specs: name, rva: false, binary }));
  });
  document.getElementById("tgo")!.addEventListener("click", () => {
    // history for this type: the whole published range, oldest -> newest
    const all = [...buildsOf(binary).map((x) => x.buildnumber)].reverse();
    location.hash =
      `/timeline?type=${encodeURIComponent(name)}` +
      `&from=${encodeURIComponent(all[0] ?? version)}` +
      `&to=${encodeURIComponent(all[all.length - 1] ?? version)}` +
      (binary === DEFAULT_BINARY ? "" : `&binary=${encodeURIComponent(binary)}`);
  });
}

async function viewSymbol(name: string, params: URLSearchParams): Promise<void> {
  const binary = params.get("binary") ?? DEFAULT_BINARY;
  app.innerHTML = `<p class="loading">loading ${escapeHtml(name)}…</p>`;
  let doc: RvaFnDoc;
  try {
    doc = await loadSymbolRva(name, binary);
  } catch (e) {
    if (e instanceof SymbolNotFoundError) {
      const links =
        e.suggestions
          .map((sug) => `<a href="/symbol/${encodeURIComponent(sug)}${binQ(binary)}">${escapeHtml(sug)}</a>`)
          .join(" · ") || '<span class="muted">no similar name in the index</span>';
      app.innerHTML = `
        <div class="notice error"><h3>symbol ${escapeHtml(name)} is not in the RVA index</h3>
        <p>suggestions: ${links}</p>
        <p><a href="/builds">all builds</a></p></div>`;
    } else {
      app.innerHTML = `
        <div class="notice error"><h3>the RVA index did not load</h3>
        <p>${escapeHtml(e instanceof Error ? e.message : String(e))}</p>
        <p><button id="retry" class="btn">retry</button></p></div>`;
      app.querySelector("#retry")?.addEventListener("click", () => location.reload());
    }
    return;
  }

  const groups = groupRunsByPresence(doc.runs, doc.presence);
  const groupsHtml = groups
    .map((g, i) => {
      const gap =
        i > 0
          ? `<tr class="gap"><td colspan="4">absent ${escapeHtml(groups[i - 1]!.interval.to)} → ${escapeHtml(g.interval.from)}</td></tr>`
          : "";
      const rows = g.runs
        .map(
          (r) => `<tr><td>${escapeHtml(r.from)}</td><td>${escapeHtml(r.to)}</td>
            <td class="n">${rvaHex(r.rva)}</td><td>${escapeHtml(String(r.section))}</td></tr>`,
        )
        .join("");
      return gap + rows;
    })
    .join("");

  const raw = `${API_URL}/rva-fn?symbol=${encodeURIComponent(name)}${binary === DEFAULT_BINARY ? "" : `&binary=${encodeURIComponent(binary)}`}`;
  app.innerHTML = `
    ${pageHead(escapeHtml(name), [`<code>${escapeHtml(doc.fn)}</code>`, escapeHtml(binary)])}
    <div class="controls">${binarySelectHtml("symbinary", binary)}
      <span class="spacer"></span>
      <a href="${raw}" target="_blank" rel="noopener">raw C</a>
      <a href="${raw}&fmt=json" target="_blank" rel="noopener">json</a>
    </div>
    <p class="meta">present in ${doc.presence.length} interval(s) · ${doc.runs.length} run(s) · corpus ${escapeHtml(doc.generation)}</p>

    <h3>look up one build</h3>
    <p>
      <input id="lookup-build" type="number" placeholder="build line (26100)" min="10240" />
      <input id="lookup-ubr" type="number" placeholder="ubr" min="0" />
      <button id="lookup-go" class="btn">look up</button>
    </p>
    <p id="lookup-result" class="muted">build line + UBR — the answer carries its provenance:
      <em>observed</em>, <em>interpolated</em>, or refused with a reason</p>

    <h3>history <span class="muted">· absence between intervals is shown, not inherited</span></h3>
    <div class="table-wrap"><table class="runs">
      <thead><tr><th>from</th><th>to</th><th class="n">rva</th><th>section</th></tr></thead>
      <tbody>${groupsHtml}</tbody>
    </table></div>

    ${pseudocodeBlock("pseudo-symbol", doc.cSource)}`;

  // the symbol name travels with the switch: same name, other binary's
  // index (a miss lands on the not-found page with that binary's suggestions)
  app.querySelector("#symbinary")?.addEventListener("change", (e) => {
    const next = (e.target as HTMLSelectElement).value;
    const url = new URL(location.href);
    if (next === DEFAULT_BINARY) url.searchParams.delete("binary");
    else url.searchParams.set("binary", next);
    navigate(url.pathname + (url.search || ""));
  });

  app.querySelector("#lookup-go")?.addEventListener("click", async () => {
    const buildInput = app.querySelector("#lookup-build") as HTMLInputElement | null;
    const ubrInput = app.querySelector("#lookup-ubr") as HTMLInputElement | null;
    const out = app.querySelector("#lookup-result") as HTMLElement | null;
    if (!buildInput || !ubrInput || !out) return;
    const build = buildInput.value.trim();
    const ubr = ubrInput.value.trim() || "0";
    if (!build) {
      out.textContent = "a build line is required (e.g. 26100)";
      return;
    }
    out.textContent = "resolving…";
    try {
      const r = await lookupSymbolRva(name, build, ubr, binary);
      if (r.rva != null) {
        const flag = r.observed ? "observed" : "interpolated";
        out.innerHTML =
          `<b>${rvaHex(r.rva)}</b> — ${flag}` +
          (r.resolvedFrom ? ` from <code>${escapeHtml(r.resolvedFrom)}</code>` : "");
      } else {
        out.innerHTML =
          `<b>no answer</b>${r.absent ? " — the symbol is absent" : ""}` +
          (r.detail ? ` (${escapeHtml(r.detail)})` : "");
      }
    } catch (e) {
      out.textContent = e instanceof Error ? e.message : String(e);
    }
  });

  wireCopyButtons(app);
}

/**
 * Compiler/linker-generated names — PCH guards, C++ mangled strings, CFG
 * guards — technically present in every PDB, useful to no one browsing.
 * __@@_PchSym, ??_C@…, __guard_… all match.
 */
function isGeneratedSymbol(name: string): boolean {
  return /^__/.test(name) || name.includes("@@") || /^\?\?/.test(name);
}

async function viewSymbols(version: string, params: URLSearchParams): Promise<void> {
  const binary = resolveBinary(version, params.get("binary"));
  app.innerHTML = `<p class="loading">loading ${version}…</p>`;
  const doc = await loadBuild(version, "x64", binary);

  let state: ListState = parseListState(params, { sort: "name", dir: "asc", size: 100 });
  const showGenerated = params.get("gen") === "1";
  const rows = showGenerated
    ? doc.symbols
    : doc.symbols.filter((s) => !isGeneratedSymbol(s.name));
  const hidden = doc.symbols.length - rows.length;
  const list = document.createElement("div");

  app.innerHTML = `
    ${pageHead(escapeHtml(version), [
      `${rows.length} symbols${hidden > 0 ? ` · ${hidden} generated hidden` : ""}`,
      escapeHtml(binary),
    ])}
    <div class="controls">
      <label>build ${buildSelect("buildpick", version, binary)}</label>
      <label class="gen-toggle">
        <input type="checkbox" id="showgen"${showGenerated ? " checked" : ""}> show generated
      </label>
      <span class="spacer"></span>
      <a href="/build/${encodeURIComponent(version)}${binQ(binary)}">types for this build</a>
    </div>`;
  app.appendChild(list);
  app.querySelector("#buildpick")?.addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    const q = new URLSearchParams(serializeListState(state));
    if (binary !== DEFAULT_BINARY) q.set("binary", binary);
    if (showGenerated) q.set("gen", "1");
    navigate(`/symbols/${encodeURIComponent(v)}?${q.toString()}`);
  });
  app.querySelector("#showgen")?.addEventListener("change", (e) => {
    const url = new URL(location.href);
    if ((e.target as HTMLInputElement).checked) url.searchParams.set("gen", "1");
    else url.searchParams.delete("gen");
    navigate(url.pathname + (url.search || ""));
  });

  const columns: Column<(typeof doc.symbols)[number]>[] = [
    {
      key: "name",
      label: "name",
      sortValue: (x) => x.name,
      render: (x) => `<a href="/symbol/${encodeURIComponent(x.name)}${binQ(binary)}">${escapeHtml(x.name)}</a>`,
    },
    {
      key: "rva",
      label: "rva",
      numeric: true,
      sortValue: (x) => Number(x.rva),
      render: (x) => `0x${Number(x.rva).toString(16)}`,
    },
    {
      key: "section",
      label: "section",
      lowPriority: true,
      sortValue: (x) => String(x.section),
      render: (x) => escapeHtml(String(x.section)),
    },
    {
      key: "kind",
      label: "kind",
      sortValue: (x) => (x.isFunction ? "function" : "data"),
      render: (x) => (x.isFunction ? "fn" : "data"),
    },
  ];

  renderList({
    container: list,
    columns,
    rows,
    matches: (x, q) => x.name.toLowerCase().includes(q),
    state,
    onStateChange: (next) => {
      state = next;
      const q = new URLSearchParams(serializeListState(next));
      if (showGenerated) q.set("gen", "1");
      history.replaceState(
        null, "",
        `/symbols/${encodeURIComponent(version)}?${q.toString()}${binary !== DEFAULT_BINARY ? `&binary=${encodeURIComponent(binary)}` : ""}`,
      );
    },
    placeholder: "filter symbols…",
    emptyHtml: state.q
      ? `<span class="muted">no symbols match “${escapeHtml(state.q)}” — <a href="/symbols/${version}${binQ(binary)}">clear the search</a></span>`
      : hidden > 0
        ? `<span class="muted">every symbol in this build is compiler-generated — <a href="/symbols/${encodeURIComponent(version)}${binQ(binary)}${showGenerated ? "" : "&gen=1"}">show generated</a></span>`
        : `<span class="muted">this build published no symbols</span>`,
  });
}

let DOCS_CACHE: Promise<string> | null = null;

async function viewDocs(to: string | null): Promise<void> {
  app.innerHTML = `<p class="loading">loading docs…</p>`;
  if (!DOCS_CACHE) {
    DOCS_CACHE = fetch("docs/usage.md").then((r) => {
      if (!r.ok) throw new Error(`docs fetch failed: ${r.status}`);
      return r.text();
    });
    // a failed fetch must not poison the cache for the rest of the session
    DOCS_CACHE.catch(() => { DOCS_CACHE = null; });
  }
  const md = await DOCS_CACHE;
  app.innerHTML = `<div class="docs">${renderMarkdown(md)}</div>`;

  // "?to=api" (the header/footer links) jumps to a section by a short key:
  // the heading text is numbered ("3. Using the API"), so match on content.
  // A plain anchor ("#file-versions") resolves to a rendered heading id.
  const anchor = location.hash.match(/^#([\w-]+)/)?.[1];
  if (anchor) {
    document.getElementById(anchor)?.scrollIntoView({ block: "start" });
  } else if (to) {
    const wanted: Record<string, string> = {
      api: "Using the API",
      site: "Using the website",
      fields: "Field paths",
      recipes: "Recipes",
      limits: "Limits and etiquette",
    };
    const needle = wanted[to] ?? to;
    const heading = Array.from(app.querySelectorAll("h2")).find((h) =>
      (h.textContent ?? "").includes(needle),
    );
    heading?.scrollIntoView({ block: "start" });
  }
}

/** The API serves the index, so there is no build-count cap; the local
 *  fallback still decodes whole builds and stays small. */
const MAX_LOCAL_TIMELINE = 6;

interface TimelineResult {
  type: string;
  builds: string[];
  presentIn?: string[];
  transitions?: Array<{ from: string; to: string; changes: Change[] }>;
  states?: Array<{ from: string; sizeof: number; fields: Record<string, number> }>;
  fieldHistories: Array<{
    path: string;
    points: Array<{ build: string; offset: number | null }>;
    presence?: Array<{ from: string; to: string }>;
    removedIn: string | null;
  }>;
  presence?: Array<{ from: string; to: string }>;
  pseudocode: string;
  source: "api" | "local";
}

/**
 * Timeline, API first: the API computes it server-side over a wide range.
 * The local fallback decodes whole builds in the browser (~10 MB each), so it
 * is limited to a few builds and only runs when the API is unreachable.
 */
async function loadTimeline(
  typeName: string,
  range: string[],
  fields: string[] = [],
  binary = DEFAULT_BINARY,
): Promise<TimelineResult> {
  const q = new URLSearchParams({ type: typeName, builds: range.join(","), binary });
  if (fields.length > 0) q.set("fields", fields.join(","));
  try {
    const res = await fetch(`${API_URL}/timeline?${q.toString()}`);
    if (res.ok) {
      const body = (await res.json()) as Omit<TimelineResult, "source">;
      return { ...body, source: "api" };
    }
    if (res.status === 400 || res.status === 404) {
      // a real answer about the request; do not silently retry locally
      const problem = (await res.json()) as { detail?: string };
      throw new Error(problem.detail ?? `timeline request failed (${res.status})`);
    }
    // 5xx is the API failing, not the network: say so rather than
    // pretending the API is unreachable
    throw new Error(`the API failed to build this timeline (HTTP ${res.status})`);
  } catch (e) {
    // only network-level failures fall back to local computation
    if (e instanceof TypeError) {
      // fall through to local computation
    } else {
      throw e;
    }
  }

  if (range.length > MAX_LOCAL_TIMELINE) {
    throw new Error(
      `the API is unreachable, and this range is ${range.length} builds — ` +
        `the browser fallback decodes whole builds, so it is limited to ${MAX_LOCAL_TIMELINE}`,
    );
  }

  const docs = await Promise.all(range.map((v) => loadBuild(v, "x64", binary)));
  const entries = range.map((label, i) => ({
    label,
    tree: new DumpAdapter(docs[i]!).typeByName(typeName),
    present: docs[i]!.types.some((t) => t.name === typeName),
  }));
  const tl = buildTimeline(entries);
  const presence: Array<{ from: string; to: string }> = [];
  entries.forEach((e, i) => {
    if (!e.present) return;
    const prev = i > 0 ? entries[i - 1]! : null;
    const last = presence[presence.length - 1];
    if (last && prev?.present && last.to === prev.label) last.to = e.label;
    else presence.push({ from: e.label, to: e.label });
  });
  return {
    type: typeName,
    builds: range,
    presentIn: entries.filter((e) => e.present).map((e) => e.label),
    presence,
    transitions: tl.transitions,
    fieldHistories: tl.fieldHistories,
    pseudocode: generateTimelinePseudocode(typeName, range, tl),
    source: "local",
  };
}

async function viewTimeline(params: URLSearchParams): Promise<void> {
  const binary = params.get("binary") ?? DEFAULT_BINARY;
  const builds = buildsOf(binary).map((b) => b.buildnumber); // newest first
  const oldestFirst = [...builds].reverse();
  const typeName = params.get("type") ?? "_EPROCESS";

  const defaultFrom = oldestFirst[Math.max(0, oldestFirst.length - 4)] ?? oldestFirst[0]!;
  const defaultTo = builds[0]!;
  const from = params.get("from") ?? defaultFrom;
  const to = params.get("to") ?? defaultTo;
  // comma-separated member names; empty means every field
  let fieldsSpec = params.get("fields") ?? "";

  const rangeOf = (a: string, b: string): string[] => {
    const ia = oldestFirst.indexOf(a);
    const ib = oldestFirst.indexOf(b);
    if (ia < 0 || ib < 0) return [];
    return oldestFirst.slice(Math.min(ia, ib), Math.max(ia, ib) + 1);
  };

  const sel = (id: string, value: string, list: string[]): string =>
    `<select id="${id}">${list.map((v) => `<option value="${v}"${v === value ? " selected" : ""}>${v}</option>`).join("")}</select>`;

  app.innerHTML = `
    ${pageHead("timeline", ["per-field offset history across a build range"])}
    <div class="controls">
      ${binarySelectHtml("tlbinary", binary)}
      <label>type <input id="ttype" type="text" value="${escapeHtml(typeName)}" style="min-width:28ch"></label>
      <label>from ${sel("tfrom", from, oldestFirst)}</label>
      <label>to ${sel("tto", to, oldestFirst)}</label>
    </div>
    <div class="controls">
      <label style="flex:1 1 100%">fields
        <input id="tfields" type="text" style="width:100%" spellcheck="false"
               placeholder="leave empty for every field — e.g. VadRoot, Pcb.DirectoryTableBase"
               value="${escapeHtml(fieldsSpec)}">
      </label>
    </div>
    <div id="tresult"><p class="loading">loading…</p></div>`;

  // switching binary keeps the type/fields but re-picks the range (build
  // numbers do not exist across binaries)
  app.querySelector("#tlbinary")?.addEventListener("change", (e) => {
    const next = (e.target as HTMLSelectElement).value;
    const url = new URL(location.href);
    if (next === DEFAULT_BINARY) url.searchParams.delete("binary");
    else url.searchParams.set("binary", next);
    url.searchParams.delete("from");
    url.searchParams.delete("to");
    navigate(url.pathname + (url.search || ""));
  });

  const run = async (): Promise<void> => {
    const out = document.getElementById("tresult")!;
    const wantType = (document.getElementById("ttype") as HTMLInputElement).value.trim();
    const wanted = fieldsSpec.split(",").map((f) => f.trim()).filter((f) => f.length > 0);
    const a = (document.getElementById("tfrom") as HTMLSelectElement).value;
    const b = (document.getElementById("tto") as HTMLSelectElement).value;
    if (!wantType) {
      out.innerHTML = `<p class="muted">enter a type name</p>`;
      return;
    }
    const range = rangeOf(a, b);
    if (range.length === 0) {
      out.innerHTML = `<p class="muted">pick two published builds</p>`;
      return;
    }
    const hash = new URLSearchParams({
      type: wantType,
      from: a,
      to: b,
      binary,
    });
    if (wanted.length > 0) hash.set("fields", wanted.join(","));
    history.replaceState(null, "", `/timeline?${hash.toString()}`);

    out.innerHTML = `<p class="loading">loading ${range.length} build(s)…</p>`;
    let tl: TimelineResult;
    try {
      tl = await loadTimeline(wantType, range, wanted, binary);
    } catch (e) {
      out.innerHTML = `<p class="muted">${escapeHtml((e as Error).message)}</p>`;
      return;
    }
    try {

    const present =
      tl.presentIn ??
      (tl.presence
        ? range.filter((v) => {
            const i = range.indexOf(v);
            return tl.presence!.some(
              (p) => range.indexOf(p.from) <= i && i <= range.indexOf(p.to),
            );
          })
        : tl.builds);
    if (present.length === 0) {
      out.innerHTML = `<p class="muted">${escapeHtml(wantType)} is not published in any of those builds</p>`;
      return;
    }

    const absent = tl.presence
      ? absenceSpans(tl.presence, range)
      : range.filter((v) => !present.includes(v)).map((v) => ({ from: v, to: v }));
    // the API returns transitions; derive them from states if it did not
    // (an older response, or the local path's own shape)
    const transitionList =
      tl.transitions ??
      (tl.states
        ? transitionsFromStates(
            tl.states.map((st) => ({ from: st.from, sizeof: st.sizeof, fields: st.fields })),
          )
        : []);

    const transitions = transitionList
      .map(
        (t, i) => `<details${i < 2 ? " open" : ""}>
        <summary>${escapeHtml(t.from)} → ${escapeHtml(t.to)} <span class="muted">· ${t.changes.length} change(s)</span></summary>
        <table><tr><th>kind</th><th>field</th><th>Δ</th><th>from</th><th>to</th></tr>${t.changes
          .map(
            (ch) => `<tr>
              <td><span class="chg chg-${ch.kind}">${ch.kind}</span></td>
              <td class="n">${escapeHtml(ch.path)}</td>
              <td>${ch.kind === "MOVED" ? fmtDelta(ch.offsetDelta) : ""}</td>
              <td>${ch.fromOffset != null ? `0x${ch.fromOffset.toString(16)}` : ""}</td>
              <td>${ch.toOffset != null ? `0x${ch.toOffset.toString(16)}` : ""}</td>
            </tr>`,
          )
          .join("")}</table></details>`,
      )
      .join("");

    const presentSet = new Set(present);
    const MAX_STRIP_CELLS = 120;
    // a cell per build up to the cap; beyond it, contiguous buckets keep the
    // strip inside the viewport (all/none/some present per bucket)
    const cellCount = Math.min(range.length, MAX_STRIP_CELLS);
    const cells: Array<{ label: string; cls: string }> = [];
    for (let i = 0; i < cellCount; i++) {
      const start = Math.floor((i * range.length) / cellCount);
      const end = Math.floor(((i + 1) * range.length) / cellCount);
      const builds = range.slice(start, Math.max(end, start + 1));
      const on = builds.filter((v) => presentSet.has(v)).length;
      cells.push({
        label:
          builds.length === 1
            ? `${builds[0]!} — ${on ? "present" : "absent"}`
            : `${builds[0]!} → ${builds[builds.length - 1]!} — ${on}/${builds.length} present`,
        cls: on === builds.length ? "on" : on === 0 ? "off" : "part",
      });
    }
    const strip = `<div class="tl-strip" role="img" aria-label="present in ${present.length} of ${range.length} builds">
      ${cells.map((c) => `<i class="${c.cls}" title="${escapeHtml(c.label)}"></i>`).join("")}
    </div>
    <p class="meta"><span class="tl-legend"><i class="on"></i> present</span> <span class="tl-legend"><i class="part"></i> partial</span> <span class="tl-legend"><i class="off"></i> absent</span>
       <span class="sep">·</span> oldest ${escapeHtml(range[0]!)} → newest ${escapeHtml(range[range.length - 1]!)}</p>`;

    const histories = tl.fieldHistories
      .filter(
        (h) =>
          h.points.length > 1 ||
          h.removedIn != null ||
          (h.presence != null && h.presence.length > 1),
      )
      .slice(0, 200)
      .map(
        (h) => `<tr>
          <td class="n">${escapeHtml(h.path)}</td>
          <td>${h.points.map((p) => (p.offset == null ? "—" : `0x${p.offset.toString(16)}`)).join(" → ")}</td>
          <td>${h.points.map((p) => escapeHtml(p.build)).join(" → ")}</td>
          <td>${(h.presence ?? []).map((p) => `${escapeHtml(p.from)} → ${escapeHtml(p.to)}`).join("<br>")}</td>
          <td>${h.removedIn ? escapeHtml(h.removedIn) : ""}</td>
        </tr>`,
      )
      .join("");

    out.innerHTML = `
      ${pageHead(escapeHtml(tl.type), [
        `${tl.builds.length} builds`,
        `${tl.fieldHistories.length} tracked fields`,
        `present in ${present.length}`,
      ])}
      ${strip}
      ${absent.length > 0
        ? `<p class="meta">absent (not in the corpus): ${absent
            .slice(0, 3)
            .map((s) => (s.from === s.to ? escapeHtml(s.from) : `${escapeHtml(s.from)} → ${escapeHtml(s.to)}`))
            .join(", ")}${absent.length > 3 ? `, … ${absent.length - 3} more span(s)` : ""}</p>`
        : ""}
      ${tl.source === "local" ? `<p class="meta">computed in the browser (API unreachable)</p>` : ""}
      ${pseudocodeBlock("pseudo-timeline", tl.pseudocode)}
      <h3>changes <span class="muted">(${transitionList.length})</span></h3>
      ${transitions || `<p class="muted">no field changes across this range</p>`}
      ${histories ? `<h3>moving fields</h3>
      <div class="table-wrap"><table><tr><th>field</th><th>offsets</th><th>builds</th><th>present in</th><th>removed in</th></tr>${histories}</table></div>` : ""}`;
      wireCopyButtons(out);
    } catch (e) {
      // a rendering slip must not blank the page
      out.innerHTML = `<p class="muted">could not render this timeline: ${escapeHtml((e as Error).message)}</p>`;
    }
  };

  for (const id of ["tfrom", "tto"]) {
    document.getElementById(id)!.addEventListener("change", () => void run());
  }
  document.getElementById("ttype")!.addEventListener("change", () => void run());
  document.getElementById("tfields")!.addEventListener("input", () => {
    fieldsSpec = (document.getElementById("tfields") as HTMLInputElement).value;
    void run();
  });
  void run();
}

async function viewDiff(params: URLSearchParams): Promise<void> {
  const binary = params.get("binary") ?? DEFAULT_BINARY;
  const builds = buildsOf(binary).map((b) => b.buildnumber);
  const [from, to] = params.has("from") || params.has("to")
    ? orderPair(params.get("from") ?? builds[1]!, params.get("to") ?? builds[0]!, builds)
    : [builds[1] ?? builds[0]!, builds[0] ?? builds[1]!];

  type Mode = "types" | "symbols" | "fields";
  const MODES: Mode[] = ["types", "symbols", "fields"];
  // the type page used to link with ?type=NAME (pre-mode URLs): those land in
  // types mode with that type pre-filled
  const legacyType = params.get("type");
  const requested = params.get("mode") as Mode | null;
  const mode: Mode = requested && MODES.includes(requested) ? requested : "types";

  const DEFAULTS: Record<Mode, string> = {
    types: "_KPRCB",
    symbols: "KiServiceTable, KiSystemCall64, PspNotifyEnableMask",
    fields: "_EPROCESS.UniqueProcessId, _EPROCESS.Pcb.DirectoryTableBase",
  };
  const HINTS: Record<Mode, string> = {
    types: "type names, comma or newline separated",
    symbols: "symbol names, comma or newline separated — presence by default; "
      + "tick include RVA movement to see where each one landed",
    fields: "Type.Field or Type.Field.SubField — offsets are absolute from the root type",
  };

  let specs = params.get("specs") ?? legacyType ?? DEFAULTS[mode];
  let rva = params.get("rva") === "1";

  const sel = (id: string, value: string, list: string[]): string =>
    `<select id="${id}">${list.map((v) => `<option value="${v}"${v === value ? " selected" : ""}>${v}</option>`).join("")}</select>`;

  app.innerHTML = `
    ${pageHead("diff", ["types, symbols, or field offsets between two builds"])}
    <div class="controls">
      ${binarySelectHtml("diffbinary", binary)}
      <label>from ${sel("from", from, builds)}</label>
      <label>to ${sel("to", to, builds)}</label>
      <label>what <select id="mode">${MODES.map((m) => `<option value="${m}"${m === mode ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label id="rvalabel"${mode === "symbols" ? "" : ' style="display:none"'}>
        <input type="checkbox" id="rva"${rva ? " checked" : ""}> include RVA movement
      </label>
    </div>
    <div class="controls">
      <textarea id="specs" rows="3" spellcheck="false" style="width:100%">${escapeHtml(specs)}</textarea>
    </div>
    <p class="muted" id="hint">${escapeHtml(HINTS[mode])}</p>
    <div id="result"><p class="loading">loading…</p></div>`;

  const parseSpecs = (): string[] =>
    specs.split(/[,\n]/).map((v) => v.trim()).filter((v) => v.length > 0);

  // switching binary keeps the specs/mode but re-picks the from/to pair:
  // a build of the old binary rarely exists in the new one
  app.querySelector("#diffbinary")?.addEventListener("change", (e) => {
    const next = (e.target as HTMLSelectElement).value;
    const url = new URL(location.href);
    const keptMode = (document.getElementById("mode") as HTMLSelectElement | null)?.value ?? mode;
    const keptSpecs = (document.getElementById("specs") as HTMLTextAreaElement | null)?.value ?? specs;
    if (next === DEFAULT_BINARY) url.searchParams.delete("binary");
    else url.searchParams.set("binary", next);
    url.searchParams.set("mode", keptMode);
    url.searchParams.set("specs", keptSpecs);
    url.searchParams.delete("from");
    url.searchParams.delete("to");
    navigate(url.pathname + (url.search || ""));
  });

  /** Collapsible generated pseudocode; open by default (it is the point). */
  const pseudo = (code: string, label: string, id: string): string =>
    pseudocodeBlock(id, code, label);

  const renderSymbols = (changes: ReturnType<typeof diffSymbols>): string => {
    if (changes.length === 0) return `<h3>symbols: no changes</h3>`;
    const rows = changes
      .map((c) => `<tr>
        <td><span class="chg chg-${c.kind}">${c.kind}</span></td>
        <td class="n">${escapeHtml(c.name)}</td>
        <td>${c.fromRva != null ? `0x${Number(c.fromRva).toString(16)}` : ""}</td>
        <td>${c.toRva != null ? `0x${Number(c.toRva).toString(16)}` : ""}</td>
        <td>${fmtDelta(c.rvaDelta)}</td>
      </tr>`)
      .join("");
    return `<h3>symbols: ${changes.length} row(s)</h3>
      <table><tr><th>kind</th><th>symbol</th><th>from</th><th>to</th><th>Δ</th></tr>${rows}</table>
      ${pseudo(generateSymbolPseudocode(from, to, changes), "RVA per build", "pseudo-diff-symbols")}`;
  };

  const renderFields = (changes: ReturnType<typeof diffFieldPaths>): string => {
    if (changes.length === 0) return `<h3>fields: nothing requested</h3>`;
    const rows = changes
      .map((c) => `<tr>
        <td><span class="chg chg-${c.kind}">${c.kind}</span></td>
        <td class="n">${escapeHtml(c.spec)}</td>
        <td>${c.fromOffset != null ? `0x${c.fromOffset.toString(16)}` : ""}</td>
        <td>${c.toOffset != null ? `0x${c.toOffset.toString(16)}` : ""}</td>
        <td>${fmtDelta(c.offsetDelta)}</td>
        <td>${c.toType ? escapeHtml(String(c.toType)) : ""}${c.bitfieldWidth != null ? ` :${c.bitfieldWidth}` : ""}</td>
        <td>${c.detail ? escapeHtml(c.detail) : ""}</td>
      </tr>`)
      .join("");
    return `<h3>fields: ${changes.length} row(s)</h3>
      <p class="muted">offsets are absolute from the start of the root type</p>
      <table><tr><th>kind</th><th>spec</th><th>from</th><th>to</th><th>Δ</th><th>type</th><th></th></tr>${rows}</table>
      ${pseudo(generateFieldPathPseudocode(from, to, changes), "offset per build", "pseudo-diff-fields")}`;
  };

  const renderTypes = (results: Array<{ name: string; status: string; changes: Array<{ kind: string; path: string; offsetDelta?: number; fromType?: string; toType?: string }> }>): string => {
    if (results.length === 0) return `<h3>types: nothing requested</h3>`;
    return results
      .map((r) => {
        if (r.status !== "CHANGED") {
          return `<h3>${escapeHtml(r.name)}: <span class="muted">${r.status.toLowerCase()}</span></h3>`;
        }
        const rows = r.changes
          .map((c) => `<tr>
            <td><span class="chg chg-${c.kind}">${c.kind}</span></td>
            <td class="n">${escapeHtml(c.path)}</td>
            <td>${c.kind === "MOVED" && c.offsetDelta != null ? `+${c.offsetDelta}` : ""}</td>
            <td>${c.fromType ? escapeHtml(String(c.fromType)) : ""}</td>
            <td>${c.toType ? escapeHtml(String(c.toType)) : ""}</td>
          </tr>`)
          .join("");
        const code = generateDiffPseudocode(
          { fromBuild: from, toBuild: to, typeName: r.name },
          r.changes as Parameters<typeof generateDiffPseudocode>[1],
        );
        return `<h3>${escapeHtml(r.name)}: ${r.changes.length} change(s)</h3>
          <table><tr><th>kind</th><th>field</th><th>Δ</th><th>from</th><th>to</th></tr>${rows}</table>
          ${pseudo(code, "build-aware access", "pseudo-diff-types")}`;
      })
      .join("");
  };

  const run = async (): Promise<void> => {
    const f = (document.getElementById("from") as HTMLSelectElement).value;
    const t2 = (document.getElementById("to") as HTMLSelectElement).value;
    const which = (document.getElementById("mode") as HTMLSelectElement).value as Mode;
    const out = document.getElementById("result")!;
    const wanted = parseSpecs();
    if (wanted.length === 0) {
      out.innerHTML = `<p class="muted">enter at least one name</p>`;
      return;
    }
    history.replaceState(null, "", diffHash({ from: f, to: t2, mode: which, specs, rva, binary }));

    const [da, db] = await Promise.all([loadBuild(f, "x64", binary), loadBuild(t2, "x64", binary)]);

    if (which === "symbols") {
      out.innerHTML = renderSymbols(diffSymbols(da.symbols, db.symbols, { only: wanted, includeRva: rva }));
      wireCopyButtons(out);
      return;
    }
    if (which === "fields") {
      out.innerHTML = renderFields(diffFieldPaths(da, db, wanted));
      wireCopyButtons(out);
      return;
    }
    const a = new DumpAdapter(da);
    const b = new DumpAdapter(db);
    const results = wanted.map((name) => {
      const ta = a.typeByName(name);
      const tb = b.typeByName(name);
      if (!ta && !tb) return { name, status: "NOT_FOUND", changes: [] };
      if (!ta) return { name, status: "ADDED", changes: [] };
      if (!tb) return { name, status: "REMOVED", changes: [] };
      const changes = diff(ta, tb) as Array<{ kind: string; path: string; offsetDelta?: number; fromType?: string; toType?: string }>;
      return { name, status: changes.length === 0 ? "UNCHANGED" : "CHANGED", changes };
    });
    out.innerHTML = renderTypes(results);
    wireCopyButtons(out);
  };

  const syncMode = (): void => {
    const which = (document.getElementById("mode") as HTMLSelectElement).value as Mode;
    (document.getElementById("rvalabel") as HTMLElement).style.display = which === "symbols" ? "" : "none";
    (document.getElementById("hint") as HTMLElement).textContent = HINTS[which];
    specs = DEFAULTS[which];
    (document.getElementById("specs") as HTMLTextAreaElement).value = specs;
    void run();
  };

  for (const id of ["from", "to"]) {
    document.getElementById(id)!.addEventListener("change", () => void run());
  }
  document.getElementById("mode")!.addEventListener("change", syncMode);
  document.getElementById("rva")!.addEventListener("change", () => {
    rva = (document.getElementById("rva") as HTMLInputElement).checked;
    void run();
  });
  document.getElementById("specs")!.addEventListener("input", () => {
    specs = (document.getElementById("specs") as HTMLTextAreaElement).value;
    void run();
  });
  void run();
}

/** Signed hex delta ("+0x40", "-0xa0", "" for zero/absent). */
function fmtDelta(delta: number | null | undefined): string {
  if (delta == null || delta === 0) return "";
  return `${delta > 0 ? "+" : "-"}0x${Math.abs(delta).toString(16)}`;
}

/**
 * Vergilius renders type references as links inside the C source. Link the
 * `struct|union|enum NAME` refs that resolve to a page in this build.
 */
function linkifyTypes(
  cSource: string,
  table: Record<string, { k: string; n?: string }>,
  version: string,
  binary = DEFAULT_BINARY,
): string {
  const known = new Set<string>();
  for (const row of Object.values(table)) {
    if ((row.k === "struct" || row.k === "union" || row.k === "enum") && row.n) known.add(row.n);
  }
  const escaped = escapeHtml(cSource);
  return escaped.replace(/\b(struct|union|enum) ([A-Za-z_]\w*)/g, (whole, kw: string, name: string) =>
    known.has(name)
      ? `${kw} <a href="/type/${encodeURIComponent(name)}/${version}${binQ(binary)}">${name}</a>`
      : whole,
  );
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.("a");
  if (!a) return;
  if (a.hasAttribute("data-external") || a.target === "_blank" || a.hasAttribute("download")) return;
  const href = a.getAttribute("href");
  if (!href || !href.startsWith("/") || href.startsWith("//")) return;
  e.preventDefault();
  navigate(href);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (/^(input|textarea|select)$/i.test(t.tagName)) return;
  const q = document.querySelector<HTMLInputElement>("#listq");
  if (q) {
    e.preventDefault();
    q.focus();
  }
});
window.addEventListener("popstate", () => void render());
void render();
