/**
 * Prerenders the crawlable pages after `vite build`:
 *
 *   /                builds list          (written into index.html itself —
 *                                          Pages falls back to it for routes
 *                                          without a file)
 *   /releases        release groups
 *   /docs            the usage guide
 *   /inspect         the in-browser PDB inspector shell
 *   /type/<name>     one page per type    (newest build; the high-value
 *                                          long-tail pages)
 *
 * Cloudflare Pages serves a matching HTML file first and falls back to
 * index.html otherwise, so every SPA route still works without a catch-all
 * rewrite. The SPA boots on these pages and takes over after load.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { typeDisplayName } from "@dante/shared";
import { renderMarkdown } from "../src/markdown.js";
import { releaseGroups } from "../src/releases.js";

const SITE = join(import.meta.dirname, "..");
const ROOT = join(SITE, "..");
const DIST = join(SITE, "dist");
const STORE = join(ROOT, "data", "store");
const BASE = "https://project-dante.com";
const API = "https://api.project-dante.com";
const REPO = "https://github.com/GetRektBoy724/project-dante";

interface IndexBuild {
  buildnumber: string;
  family: string;
  osname: string;
}

interface DumpField {
  name: string;
  offset: number;
  id: number;
}

interface DumpType {
  name: string;
  kind: string;
  sizeof: number;
  data: DumpField[];
  cSource?: string;
}

interface Dump {
  buildnumber: string;
  family?: string;
  osname?: string;
  types: DumpType[];
  typeTable: Record<string, { k: string; n?: string }>;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string): string => esc(s).replace(/"/g, "&quot;");

const safeName = (n: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n);

const index = JSON.parse(readFileSync(join(STORE, "index.json"), "utf8")) as {
  updated: string;
  builds: IndexBuild[];
};
// the prerendered pages are the kernel view; the other binaries are
// reached through the SPA's binary tabs and are not SEO pages (yet)
const builds = index.builds.filter((b) => b.binary === "ntoskrnl.exe" && b.arch === "x64");
const newest = builds[0]!.buildnumber;
const updated = index.updated.slice(0, 10);
const dump = JSON.parse(
  brotliDecompressSync(
    readFileSync(join(STORE, "dumps", "ntoskrnl.exe", "x64", `${newest}.json.br`)),
  ).toString("utf8"),
) as Dump;

const template = readFileSync(join(DIST, "index.html"), "utf8");

const NAV = `<a href="/">builds</a>
      <a href="/releases">releases</a>
      <span class="nav-sep"></span>
      <a href="/build/${newest}">types</a>
      <a href="/symbols/${newest}">symbols</a>
      <span class="nav-sep"></span>
      <a href="/diff">diff</a>
      <a href="/timeline">timeline</a>
      <a href="/inspect">inspect</a>
      <span class="nav-sep"></span>
      <a href="/docs">docs</a>
      <a href="${REPO}" data-external target="_blank" rel="noopener noreferrer">github</a>`;

interface PageMeta {
  title: string;
  description: string;
  path: string;
  body: string;
  jsonLd?: unknown;
}

function inject(opts: PageMeta): string {
  const head = [
    `<meta name="description" content="${attr(opts.description)}">`,
    `<link rel="canonical" href="${BASE}${opts.path}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="Project Dante">`,
    `<meta property="og:title" content="${attr(opts.title)}">`,
    `<meta property="og:description" content="${attr(opts.description)}">`,
    `<meta property="og:url" content="${BASE}${opts.path}">`,
    `<meta name="twitter:card" content="summary">`,
    ...(opts.jsonLd
      ? [`<script type="application/ld+json">${JSON.stringify(opts.jsonLd)}</script>`]
      : []),
  ].join("\n  ");
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${attr(opts.title)}</title>\n  ${head}`);
  html = html.replace(/<nav id="nav"><\/nav>/, `<nav id="nav">${NAV}</nav>`);
  html = html.replace(/<main id="app">[\s\S]*?<\/main>/, `<main id="app">${opts.body}</main>`);
  return html;
}

function writePage(pathname: string, html: string): void {
  const file = join(DIST, `${pathname === "/" ? "index" : pathname.slice(1)}.html`);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, html);
}

function siteJsonLd(): unknown {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Project Dante",
    url: BASE,
    description:
      "Windows kernel type layouts and public symbols across 1,103 builds, parsed from public PDBs.",
  };
}

// ---- home: the builds list, written into index.html itself ----------------
const buildRows = builds
  .map(
    (b) =>
      `<tr><td class="n"><a href="/build/${b.buildnumber}">${esc(b.buildnumber)}</a></td>` +
      `<td>${esc(b.family)} ${esc(b.osname)}</td></tr>`,
  )
  .join("");
const homeBody = `
    <h1>Windows kernel builds</h1>
    <p>${builds.length} published <code>ntoskrnl.exe</code> builds, oldest to
    newest, parsed from their public PDBs. <a href="/releases">Grouped by
    release</a> · <a href="/docs">how to use it</a>.</p>
    <table><tr><th>build</th><th>release</th></tr>${buildRows}</table>`;
writePage(
  "/",
  inject({
    title: "Project Dante — Windows kernel type index",
    description:
      `${builds.length} Windows kernel builds with every type layout and public symbol, parsed from public PDBs. Browse, diff and walk per-field offset history.`,
    path: "/",
    body: homeBody,
    jsonLd: siteJsonLd(),
  }),
);

// ---- releases -------------------------------------------------------------
const groups = releaseGroups(builds);
const releaseRows = groups
  .map(
    (g) =>
      `<tr><td><a href="/?family=${encodeURIComponent(g.family)}&amp;release=${encodeURIComponent(g.osname)}">${esc(g.family)} ${esc(g.osname)}</a></td>` +
      `<td class="n">${esc(g.base)}</td><td class="n">${esc(g.newest)}</td><td class="n">${g.builds.length}</td></tr>`,
  )
  .join("");
writePage(
  "/releases",
  inject({
    title: "Releases — Project Dante",
    description: `Windows 10 and Windows 11 releases from 1507 to the newest build, each with its published kernel builds.`,
    path: "/releases",
    body: `
    <h1>Releases</h1>
    <p>Every release line in the corpus, with its base build, newest build and
    build count. A release lists the builds that shipped under it.</p>
    <table><tr><th>release</th><th>base build</th><th>newest build</th><th>builds</th></tr>${releaseRows}</table>`,
  }),
);

// ---- docs -----------------------------------------------------------------
const docsMarkdown = readFileSync(join(ROOT, "docs", "usage.md"), "utf8");
writePage(
  "/docs",
  inject({
    title: "Docs — Project Dante",
    description:
      "How to read type layouts, diff builds, walk per-field offset history, and query the corpus over the API.",
    path: "/docs",
    body: `<article class="docs">${renderMarkdown(docsMarkdown)}</article>`,
  }),
);

// ---- inspect shell --------------------------------------------------------
writePage(
  "/inspect",
  inject({
    title: "Inspect a PDB — Project Dante",
    description:
      "Inspect a PDB file in the browser — parse public symbols entirely client-side.",
    path: "/inspect",
    body: `
    <h1>inspect</h1>
    <p class="muted">coming soon</p>`,
  }),
);

// ---- one page per type (newest build) -------------------------------------
let typePages = 0;
for (const t of dump.types) {
  if (!safeName(t.name)) continue;
  const rows = t.data
    .map((f) => {
      const typeName = typeDisplayName(f.id, dump.typeTable) ?? "—";
      const link =
        typeName !== "—" && safeName(typeName) && typeName !== t.name
          ? `<a href="/type/${typeName}">${esc(typeName)}</a>`
          : esc(typeName);
      return `<tr><td><code>${esc(f.name)}</code></td><td class="n">0x${f.offset.toString(16)}</td><td>${link}</td></tr>`;
    })
    .join("");
  const description =
    `${t.name} is a ${t.kind} of 0x${t.sizeof.toString(16)} bytes ` +
    `(${t.sizeof} bytes) with ${t.data.length} members in ${dump.buildnumber} — ` +
    `rendered C layout and per-field offsets, parsed from the public PDB.`;
  writePage(
    `/type/${t.name}`,
    inject({
      title: `${t.name} — Windows kernel layout (${t.kind}) — Project Dante`,
      description,
      path: `/type/${t.name}`,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "TechArticle",
        headline: `${t.name} — Windows kernel layout`,
        description,
        url: `${BASE}/type/${t.name}`,
        dateModified: updated,
        isPartOf: { "@type": "WebSite", name: "Project Dante", url: BASE },
      },
      body: `
    <h1>${esc(t.name)}</h1>
    <p class="muted">${t.kind} · sizeof 0x${t.sizeof.toString(16)} (${t.sizeof} bytes) ·
      ${t.data.length} members · build <a href="/build/${dump.buildnumber}">${esc(dump.buildnumber)}</a></p>
    <p><a href="/timeline?type=${encodeURIComponent(t.name)}">offset history across builds</a> ·
       <a href="/diff?mode=types&amp;specs=${encodeURIComponent(t.name)}">diff two builds</a> ·
       <a href="/type/${t.name}/${dump.buildnumber}">this type in other builds</a> ·
       <a href="${API}/builds/${dump.buildnumber}/types/${encodeURIComponent(t.name)}">JSON</a></p>
    ${t.cSource ? `<h2>C layout</h2>\n    <pre><code>${esc(t.cSource)}</code></pre>` : ""}
    <h2>fields</h2>
    <table><tr><th>name</th><th>offset</th><th>type</th></tr>${rows}</table>`,
    }),
  );
  typePages++;
}

// ---- sitemap + robots -----------------------------------------------------
const typeUrls = dump.types.filter((t) => safeName(t.name)).map((t) => `/type/${t.name}`);
const urls = ["/", "/releases", "/docs", ...typeUrls];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${BASE}${u}</loc><lastmod>${updated}</lastmod></url>`).join("\n")}
</urlset>
`;
writeFileSync(join(DIST, "sitemap.xml"), sitemap);
writeFileSync(
  join(DIST, "robots.txt"),
  `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n`,
);

console.log(
  `[prerender] ${builds.length} builds · ${typePages} type pages · sitemap ${urls.length} URLs`,
);
