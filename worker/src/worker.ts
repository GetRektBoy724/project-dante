/**
 * Project Dante Worker — thin, read-only API over the published corpus.
 *
 *   KV   INDEX  : the store index JSON (hot, small, cached at the edge)
 *   R2   DUMPS  : brotli bundles, one object per binary/arch/build
 *
 * Routes:
 *   GET /dump?version=&binary=&arch=                one build's full document,
 *                                                    streamed as the stored brotli
 *                                                    bytes (no encoding header:
 *                                                    Cloudflare strips it, so JSON
 *                                                    consumers decode brotli)
 *   GET /builds                                the index (KV, edge-cached)
 *   GET /builds/:version/types                 type list (summary rows; ?binary=)
 *   GET /builds/:version/types/:name           one type: cSource + rows + fields (?binary=)
 *   GET /builds/:version/downloads             msdl PE + PDB links for this build (?binary=&arch=)
 *   GET /types/:name/builds                    reverse-index lookup (R2 shard)
 *   GET /symbols?q=                            symbol search within a build (?build=, ?binary=)
 *   GET /symbols/diff?from=&to=                symbol presence diff between builds (?binary=)
 *                                              (&symbols=a,b &rva=1 to whitelist / show movement)
 *   GET /timeline?type=&builds=                per-field offset history across builds
 *                                              (&binary= selects the timeline tree)
 *   GET /diff?from=&to=                        whitelisted diff: &types= &symbols= &fields= (&binary=)
 *                                              field specs are "Type.Field.SubField"
 *   POST /diff                                 the same, from a JSON body, for whitelists
 *                                              too large for a URL (not cached)
 *   GET /rva-fn?symbol=                        generated version-dispatch C for one
 *                                              symbol's RVA (fmt=json; &build=&ubr= lookup;
 *                                              &binary= selects the per-binary index)
 *   GET /rva-fn?names=a,b,c                    bulk C emission (<=32, one R2 read per symbol)
 *   POST /rva-fn                               the same, from {symbols:[...]} (not cached)
 *
 * Everything is read-only; nothing writes at request time. GET is the
 * canonical read; POST /diff is a read-only query carrier for bulk
 * whitelists (a URL cannot hold thousands of specs). CORS: allowlist
 * (the demo origins + localhost) — never `*` even for read-only data.
 */

import {
  typeDisplayName, diffSymbols, diffFieldPaths, DumpAdapter, diff as diffTypes,
  generateDiffPseudocode, generateSymbolPseudocode, generateFieldPathPseudocode,
  generateTimelinePseudocode, timeline as buildTimeline,
  statesInRange, selectFields, generateIndexPseudocode, compareVersions, transitionsFromStates,
  presenceInRange,
  resolveNestedPath, shardOf,
  generateSymbolRvaPseudocode, symbolRvaFnName, symbolKeyFromDigest, resolveRvaLookup,
  pdbUrl, peUrl,
  type TimelineIndex, type TimelineState,
  type SymbolHistory, type RvaMeta,
} from "@dante/shared";

export interface Env {
  INDEX: KVNamespace;
  DUMPS: R2Bucket;
}

const CORS_ALLOW = new Set([
  "https://getrektboy724.github.io",
  // the custom domains (the canonical site + API on one zone); www is
  // 301-redirected to the apex at the edge, but a browser preflight can
  // still arrive on it before following the redirect
  "https://project-dante.com",
  "https://www.project-dante.com",
  // the pages.dev origins: kept while anything still links there
  "https://project-dante-site.pages.dev",
  "https://project-dante.pages.dev",
  "http://localhost:5173",
  "http://localhost:4173",
]);

const IMMUTABLE_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
const VOLATILE_CACHE = "public, max-age=300";
// Generated code is deterministic per corpus generation, but a renderer fix
// must not take a day to surface: an hour of edge freshness, not a day.
const RVA_CACHE = "public, max-age=3600";

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    // a JSON POST body is not a CORS-simple request, so the preflight must
    // clear the content type
    "Access-Control-Allow-Headers": "content-type",
    // The allow-origin header depends on the REQUEST's Origin, so responses
    // are not interchangeable across origins. Without this, an edge-cached
    // response produced for one origin is served to another and the
    // legitimate origin silently loses its grant.
    Vary: "Origin",
  };
  if (origin && CORS_ALLOW.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}

function json(data: unknown, status: number, origin: string | null, cache: string): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": cache,
      ...corsHeaders(origin),
    },
  });
}

function problem(
  status: number, title: string, detail: string, origin: string | null,
  extras?: Record<string, unknown>,
): Response {
  return new Response(
    JSON.stringify({ type: "about:blank", title, status, detail, ...extras }),
    {
      status,
      headers: {
        "content-type": "application/problem+json",
        "cache-control": "no-store",
        ...corsHeaders(origin),
      },
    },
  );
}

function withCors(base: Headers, origin: string | null): Headers {
  const headers = new Headers(base);
  for (const [name, value] of Object.entries(corsHeaders(origin))) {
    headers.set(name, value);
  }
  return headers;
}

/**
 * Edge cache for successful GET responses. Without it every build view is
 * one R2 Class B read and every page load one KV read — per visitor, not
 * per PoP, because the worker's Maps live inside a single isolate.
 *
 * Only the body is cached: Access-Control-Allow-Origin depends on the
 * request's Origin, so it is re-applied per response. A shared cache entry
 * carrying one origin's grant would hand it to every other origin.
 */
async function withEdgeCache(
  request: Request,
  origin: string | null,
  compute: () => Promise<Response>,
): Promise<Response> {
  const cache = caches.default;
  const key = new Request(request.url, { method: "GET" });

  const hit = await cache.match(key);
  if (hit) {
    return new Response(hit.body, {
      status: hit.status,
      headers: withCors(hit.headers, origin),
    });
  }

  const res = await compute();
  if (res.status !== 200) return res;

  const cacheControl = res.headers.get("cache-control") ?? "";
  if (cacheControl.includes("no-store")) return res;

  const body = await res.arrayBuffer();
  const headers = withCors(res.headers, origin);
  await cache.put(
    key,
    new Response(body, {
      status: 200,
      headers: {
        "content-type": res.headers.get("content-type") ?? "application/json",
        "cache-control": cacheControl,
      },
    }),
  );
  return new Response(body, { status: 200, headers });
}

interface StoreIndex {
  format: number;
  updated: string;
  builds: Array<{
    buildnumber: string;
    arch: string;
    binary: string;
    family: string;
    osname: string;
    pdbGuid: string;
    pdbAge: number;
    buildHash: string;
    timestamp: number;
    file: string;
    pdbName?: string;
    pdbAgeMsdl?: number;
    sizeOfImage?: number;
    peSha256?: string;
    misattributed?: boolean;
  }>;
  types?: Record<string, Record<string, string[]>>;
}

interface DumpDocument {
  format: number;
  revision: number;
  binary: string;
  typeTable: Record<string, { k: string; n?: string; s?: number; u?: number; d?: number[] }>;
  buildnumber: string;
  arch: string;
  buildHash: string;
  types: Array<{
    name: string;
    id: number;
    kind: "struct" | "union" | "enum" | "base" | "pointer" | "array";
    sizeof: number;
    data: Array<{ name: string; id: number; offset: number; ordinal: number; bitfieldWidth?: number }>;
    cSource: string;
  }>;
  symbols: Array<{ name: string; rva: number; section: string | number; isFunction: boolean }>;
}

/**
 * Timelines are mirrored as shards (hash(type) % 16) so one read serves one
 * type without decoding any build. Cached per isolate.
 */
const timelineCache = new Map<string, Record<string, TimelineIndex> | null>();

/**
 * Loads the indexes a field whitelist needs: the root type, plus any nested
 * type a "Pcb.DirectoryTableBase" style path descends into. Nested types are
 * discovered from the states' member-type map, so the walk is explicit.
 */
async function loadIndexesFor(
  env: Env,
  binary: string,
  arch: string,
  rootType: string,
  fieldSpecs: string[],
): Promise<Map<string, TimelineIndex>> {
  const out = new Map<string, TimelineIndex>();
  const load = async (name: string): Promise<TimelineIndex | null> => {
    if (out.has(name)) return out.get(name)!;
    const idx = await getTimelineIndex(env, binary, arch, name);
    if (idx) out.set(name, idx);
    return idx;
  };

  const root = await load(rootType);
  if (!root) return out;

  // walk each spec's segments, loading the type each one names. A spec may
  // name its own root ("_EPROCESS.Pcb.X") or omit it ("Pcb.X"); drop a
  // leading root segment so both forms walk the same way.
  for (const spec of fieldSpecs) {
    const parts = spec.split(".").filter(Boolean);
    const segments = parts[0] === rootType ? parts.slice(1) : parts;
    if (segments.length < 2) continue;
    let current = rootType;
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i]!;
      const idx = out.get(current);
      if (!idx) break;
      const nextName = idx.states.map((st) => st.types?.[segment]).find((n) => n != null);
      if (!nextName) break;
      if (!(await load(nextName))) break;
      current = nextName;
    }
  }
  return out;
}

async function getTimelineIndex(
  env: Env,
  binary: string,
  arch: string,
  typeName: string,
): Promise<TimelineIndex | null> {
  await cachesFresh(env);
  const key = `timelines/${binary}/${arch}/${shardOf(typeName)}.json`;
  let shard = timelineCache.get(key);
  if (shard === undefined) {
    const obj = await env.DUMPS.get(key);
    shard = obj ? ((await obj.json()) as { types: Record<string, TimelineIndex> }).types : null;
    timelineCache.set(key, shard);
  }
  return shard?.[typeName] ?? null;
}


/**
 * The module-level caches (dump/timeline/type-shard/RVA) are per-isolate
 * memory with no built-in expiry — a long-lived isolate would serve a
 * pre-mirror dump forever. Every push-corpus run writes KV INDEX *last*
 * (the single commit point), so its `updated` stamp is the invalidation
 * signal: the first request after a mirror sees a new stamp and flushes
 * every cache. Nothing is invalidated mid-mirror, so a partially pushed
 * corpus never poisons a healthy cache.
 */
let cachesKeyedTo: string | null = null;
async function cachesFresh(env: Env): Promise<void> {
  const idx = await getIndex(env);
  const gen = idx?.updated ?? null;
  if (cachesKeyedTo !== gen) {
    dumpCache.clear();
    timelineCache.clear();
    typeShardCache.clear();
    rvaHistoryCache.clear();
    rvaMetaCache.clear();
    cachesKeyedTo = gen;
  }
}

async function getIndex(env: Env): Promise<StoreIndex | null> {
  const cached = await env.INDEX.get("index", "json");
  return (cached as StoreIndex | null) ?? null;
}

const typeShardCache = new Map<string, Record<string, Record<string, string[]>> | null>();

/**
 * The reverse type index (type -> binary -> builds) is too large for one KV
 * value (KV caps at 25MiB), so it is mirrored to R2 as shards. One lookup
 * decodes one shard.
 */
async function getTypeLocations(
  env: Env,
  typeName: string,
): Promise<Record<string, string[]> | null> {
  const key = `index/types/${shardOf(typeName)}.json`;
  await cachesFresh(env);
  let shard = typeShardCache.get(key);
  if (shard === undefined) {
    const obj = await env.DUMPS.get(key);
    shard = obj ? ((await obj.json()) as Record<string, Record<string, string[]>>) : null;
    typeShardCache.set(key, shard);
  }
  return shard?.[typeName] ?? null;
}

const dumpCache = new Map<string, DumpDocument>();

/**
 * Storage contract: every bundle is brotli in R2 under
 * dumps/<binary>/<arch>/<build>.json.br — the exact bytes the local store
 * writes. One shape for all binaries. /dump streams the bytes raw (the
 * platform strips Content-Encoding on Worker responses, so consumers that
 * want JSON decode brotli themselves — the site bundles a decoder);
 * in-worker consumers decode via the pure-JS brotli decoder.
 */
function dumpObjectKey(binary: string, arch: string, version: string): string {
  return `dumps/${binary}/${arch}/${version}.json.br`;
}

async function getDump(env: Env, version: string, arch = "x64", binary = "ntoskrnl.exe"): Promise<DumpDocument | null> {
  await cachesFresh(env);
  const key = `${binary}/${arch}/${version}`;
  const hit = dumpCache.get(key);
  if (hit) return hit;
  let obj = await env.DUMPS.get(dumpObjectKey(binary, arch, version));
  // migration fallback: a build whose .json.br object has not landed yet is
  // still served from the pre-unification identity key; after the mirror
  // converges this is a single cheap miss
  if (!obj && binary === "ntoskrnl.exe") {
    obj = await env.DUMPS.get(`dumps/${binary}/${arch}/${version}.json`);
  }
  if (!obj) return null;
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const doc = await decodeBundle(bytes);
  dumpCache.set(key, doc);
  return doc;
}

// Workers lack a native brotli DecompressionStream (gzip/deflate only), so
// bundles the pure-JS decoder from the `brotli` package (browser-safe; its
// `imports` map routes the dictionary to the compact browser variant).
// Bytes starting with '{' keep an identity fallback so the contract
// tolerates objects written before the unified .br scheme.
async function decodeBundle(bytes: Uint8Array): Promise<DumpDocument> {
  if (bytes.length > 0 && bytes[0] === 0x7b) {
    return JSON.parse(new TextDecoder().decode(bytes)) as DumpDocument;
  }
  const { decompress } = await import("brotli/decompress");
  const raw = decompress(bytes);
  if (!raw) throw new Error("brotli decode failed");
  return JSON.parse(new TextDecoder().decode(raw)) as DumpDocument;
}

const RVA_BINARY = "ntoskrnl.exe";
const RVA_ARCH = "x64";
// per-binary namespacing: two binaries can hold the same symbol name, and
// the truncated symbol-key hash alone would not disambiguate them
const rvaKeyPrefix = (binary: string, arch: string): string => `index/rva/${binary}/${arch}`;
const RVA_MAX_NAMES = 32;
const RVA_CACHE_MAX = 256;

const rvaHistoryCache = new Map<string, SymbolHistory | null>();
const rvaMetaCache = new Map<string, RvaMeta | null>();

function text(body: string, status: number, origin: string | null, cache: string): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": cache,
      ...corsHeaders(origin),
    },
  });
}

async function getRvaMeta(env: Env, binary: string, arch: string): Promise<RvaMeta | null> {
  const cacheKey = `${binary}/${arch}`;
  if (rvaMetaCache.has(cacheKey)) return rvaMetaCache.get(cacheKey) ?? null;
  const obj = await env.DUMPS.get(`${rvaKeyPrefix(binary, arch)}/meta.json`);
  const meta = obj ? ((await obj.json()) as RvaMeta) : null;
  await cachesFresh(env);
  rvaMetaCache.set(cacheKey, meta);
  return meta;
}

async function getSymbolRuns(
  env: Env, name: string, binary: string, arch: string,
): Promise<SymbolHistory | null> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name)));
  const key = symbolKeyFromDigest(digest);
  const cacheKey = `${binary}/${arch}/${key}`;
  if (rvaHistoryCache.has(cacheKey)) return rvaHistoryCache.get(cacheKey) ?? null;
  const obj = await env.DUMPS.get(`${rvaKeyPrefix(binary, arch)}/symbols/${key}.json.gz`);
  let history: SymbolHistory | null = null;
  if (obj) {
    const bytes = new Uint8Array(await obj.arrayBuffer());
    const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"));
    history = JSON.parse(await new Response(stream).text()) as SymbolHistory;
    // the key is a truncated hash; a collision would serve another symbol's history
    if (history.n !== name) history = null;
  }
  await cachesFresh(env);
  rvaHistoryCache.set(cacheKey, history);
  if (rvaHistoryCache.size > RVA_CACHE_MAX) {
    rvaHistoryCache.delete(rvaHistoryCache.keys().next().value as string);
  }
  return history;
}

async function rvaSuggestions(
  env: Env, query: string, binary: string, arch: string,
): Promise<string[]> {
  const prefix = rvaKeyPrefix(binary, arch);
  const shards = await Promise.all(
    Array.from({ length: 16 }, (_, n) => env.DUMPS.get(`${prefix}/names/${n}.json`)),
  );
  const needle = query.toLowerCase();
  const startsWith: string[] = [];
  const contains: string[] = [];
  const superstring: string[] = [];
  for (const obj of shards) {
    if (!obj) continue;
    for (const name of Object.keys((await obj.json()) as Record<string, unknown>)) {
      const lower = name.toLowerCase();
      if (lower.startsWith(needle)) startsWith.push(name);
      else if (lower.includes(needle)) contains.push(name);
      else if (needle.includes(lower)) superstring.push(name);
    }
  }
  return [...startsWith.sort(), ...contains.sort(), ...superstring.sort()].slice(0, 10);
}

function rvaCoverage(meta: RvaMeta) {
  return {
    binary: meta.binary,
    arch: meta.arch,
    lines: meta.lines,
    coverage: {
      builds: meta.builds,
      first: meta.buildLabels[0] ?? "",
      last: meta.buildLabels[meta.buildLabels.length - 1] ?? "",
    },
    format: meta.format,
  };
}

async function rvaBulk(
  env: Env, names: string[], meta: RvaMeta,
): Promise<Array<Record<string, unknown>>> {
  const results: Array<Record<string, unknown>> = [];
  for (const name of names) {
    const history = await getSymbolRuns(env, name, meta.binary, meta.arch);
    if (!history) {
      results.push({ symbol: name, ok: false, error: "not in the RVA index" });
      continue;
    }
    results.push({
      symbol: name,
      ok: true,
      fn: symbolRvaFnName(name, meta.arch),
      cSource: generateSymbolRvaPseudocode(history, rvaCoverage(meta)),
    });
  }
  return results;
}

async function runRvaFn(env: Env, origin: string | null, url: URL): Promise<Response> {
  const binary = url.searchParams.get("binary") ?? RVA_BINARY;
  const arch = url.searchParams.get("arch") ?? RVA_ARCH;
  const symbol = url.searchParams.get("symbol");
  const names = listParam(url, "names");
  if (names && symbol) {
    return problem(400, "Bad request", "use either symbol= or names=, not both", origin);
  }
  if (!names && !symbol) {
    return problem(400, "Bad request", "symbol= is required (names= for a bulk whitelist)", origin);
  }

  if (names) {
    if (names.length > RVA_MAX_NAMES) {
      return problem(400, "Bad request", `names= is capped at ${RVA_MAX_NAMES} (one R2 read per symbol); split larger lists`, origin);
    }
    const meta = await getRvaMeta(env, binary, arch);
    if (!meta) return problem(503, "RVA index unavailable", `no RVA index for ${binary} ${arch}`, origin);
    return json({ count: names.length, binary, results: await rvaBulk(env, names, meta) }, 200, origin, VOLATILE_CACHE);
  }

  // meta first: an unindexed binary is a 503 on every path, not a
  // symbol-level 404
  const meta = await getRvaMeta(env, binary, arch);
  if (!meta) return problem(503, "RVA index unavailable", `no RVA index for ${binary} ${arch}`, origin);

  const history = await getSymbolRuns(env, symbol!, binary, arch);
  if (!history) {
    return problem(404, "Not found", `symbol ${symbol} not in the RVA index for ${binary}`, origin, {
      suggestions: await rvaSuggestions(env, symbol!, binary, arch),
    });
  }

  const build = url.searchParams.get("build");
  if (build != null) {
    const buildNum = Number(build);
    if (!Number.isInteger(buildNum) || buildNum <= 0) {
      return problem(400, "Bad request", "build= must be the numeric build line (e.g. 26100)", origin);
    }
    const ubrRaw = url.searchParams.get("ubr");
    const ubr = ubrRaw == null ? 0 : Number(ubrRaw);
    if (!Number.isInteger(ubr) || ubr < 0) {
      return problem(400, "Bad request", "ubr= must be a non-negative integer (defaults to 0)", origin);
    }
    const lookup = resolveRvaLookup(history, meta.buildLabels, buildNum, ubr);
    return json({ symbol, build: buildNum, ubr, ...lookup }, 200, origin, VOLATILE_CACHE);
  }

  const cSource = generateSymbolRvaPseudocode(history, rvaCoverage(meta));
  if (url.searchParams.get("fmt") === "json") {
    return json(
      {
        symbol,
        fn: symbolRvaFnName(symbol!, meta.arch),
        generation: history.g,
        runs: history.r,
        presence: history.p,
        cSource,
      },
      200, origin, RVA_CACHE,
    );
  }
  return text(cSource, 200, origin, RVA_CACHE);
}

async function handleRvaPost(request: Request, env: Env, origin: string | null): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return problem(400, "Bad request", "body must be JSON", origin);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return problem(400, "Bad request", "body must be a JSON object", origin);
  }
  const input = raw as Record<string, unknown>;
  const symbols = namesFrom(input.symbols, "symbols");
  if (symbols.error) return problem(400, "Bad request", symbols.error, origin);
  const names = symbols.list ?? [];
  if (names.length === 0) {
    return problem(400, "Bad request", "symbols= is required", origin);
  }
  if (names.length > RVA_MAX_NAMES) {
    return problem(400, "Bad request", `symbols= is capped at ${RVA_MAX_NAMES} (one R2 read per symbol); split larger lists`, origin);
  }
  const binary = typeof input.binary === "string" && input.binary ? input.binary : RVA_BINARY;
  const arch = typeof input.arch === "string" && input.arch ? input.arch : RVA_ARCH;
  const meta = await getRvaMeta(env, binary, arch);
  if (!meta) return problem(503, "RVA index unavailable", `no RVA index for ${binary} ${arch}`, origin);
  return json({ count: names.length, binary, results: await rvaBulk(env, names, meta) }, 200, origin, "no-store");
}

interface DiffQuery {
  from: string | null;
  to: string | null;
  types: string[] | null;
  symbols: string[] | null;
  fields: string[] | null;
  rva: boolean;
  binary: string;
  arch: string;
}

const MAX_BODY_BYTES = 1_000_000;

/**
 * One implementation behind GET and POST /diff. GET is canonical: it is
 * cacheable at the edge and a diff is a shareable link. POST exists for
 * whitelists that do not fit a URL (Cloudflare drops a request line around
 * 100 KB; many proxies at 8 KB), and is deliberately NOT cached — a body
 * this large was never cacheable anyway.
 */
async function runDiff(
  env: Env,
  origin: string | null,
  query: DiffQuery,
  cache: string,
): Promise<Response> {
  const { from, to, types, symbols, fields, rva, binary, arch } = query;
  if (!from || !to) return problem(400, "Bad request", "from and to are required", origin);
  const [da, db] = await Promise.all([getDump(env, from, arch, binary), getDump(env, to, arch, binary)]);
  if (!da) return problem(404, "Not found", `build ${from} not in store`, origin);
  if (!db) return problem(404, "Not found", `build ${to} not in store`, origin);

  if (!types && !symbols && !fields) {
    return problem(400, "Bad request", "give at least one of types, symbols, fields", origin);
  }

  const body: Record<string, unknown> = { from, to };

  if (symbols) {
    const changes = diffSymbols(da.symbols, db.symbols, { includeRva: rva, only: symbols });
    body.symbols = {
      counts: countKinds(changes),
      changes,
      pseudocode: generateSymbolPseudocode(from, to, changes),
    };
  }

  if (types) {
    const a = new DumpAdapter(da);
    const b = new DumpAdapter(db);
    body.types = types.map((name) => {
      const ta = a.typeByName(name);
      const tb = b.typeByName(name);
      if (!ta && !tb) return { name, status: "NOT_FOUND", changes: [] };
      if (!ta) return { name, status: "ADDED", changes: [] };
      if (!tb) return { name, status: "REMOVED", changes: [] };
      const changes = diffTypes(ta, tb);
      return {
        name,
        status: changes.length === 0 ? "UNCHANGED" : "CHANGED",
        changes,
        pseudocode: generateDiffPseudocode(
          { fromBuild: from, toBuild: to, typeName: name, fromSize: ta.sizeof, toSize: tb.sizeof },
          changes,
        ),
      };
    });
  }

  if (fields) {
    const changes = diffFieldPaths(da, db, fields);
    body.fields = changes;
    body.fieldsPseudocode = generateFieldPathPseudocode(from, to, changes);
  }

  return json(body, 200, origin, cache);
}

/** Accepts either ["a","b"] or [{"spec":"a"},{"spec":"b"}] per list. */
function namesFrom(value: unknown, key: string): { list?: string[]; error?: string } {
  if (value == null) return {};
  if (!Array.isArray(value)) return { error: `${key} must be an array` };
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const v = item.trim();
      if (v) out.push(v);
    } else if (item && typeof item === "object" && typeof (item as { spec?: unknown }).spec === "string") {
      // object form is reserved for per-spec options; refuse unknown keys
      // rather than silently ignoring them
      const extra = Object.keys(item).filter((k) => k !== "spec");
      if (extra.length > 0) {
        return { error: `${key} entries support only "spec"; unknown: ${extra.join(", ")}` };
      }
      const v = (item as { spec: string }).spec.trim();
      if (v) out.push(v);
    } else {
      return { error: `${key} entries must be strings or {"spec": "..."} objects` };
    }
  }
  return { list: out.length > 0 ? out : undefined };
}

async function handleDiffPost(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return problem(413, "Payload too large", `body exceeds ${MAX_BODY_BYTES} bytes`, origin);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return problem(400, "Bad request", "body must be JSON", origin);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return problem(400, "Bad request", "body must be a JSON object", origin);
  }
  const input = raw as Record<string, unknown>;

  const types = namesFrom(input.types, "types");
  const symbols = namesFrom(input.symbols, "symbols");
  const fields = namesFrom(input.fields, "fields");
  const bad = types.error ?? symbols.error ?? fields.error;
  if (bad) return problem(400, "Bad request", bad, origin);

  return runDiff(
    env,
    origin,
    {
      from: typeof input.from === "string" ? input.from : null,
      to: typeof input.to === "string" ? input.to : null,
      types: types.list ?? null,
      symbols: symbols.list ?? null,
      fields: fields.list ?? null,
      rva: input.rva === true || input.rva === "1",
      binary: typeof input.binary === "string" && input.binary ? input.binary : "ntoskrnl.exe",
      arch: typeof input.arch === "string" && input.arch ? input.arch : "x64",
    },
    "no-store",
  );
}

/** Comma-separated query param, trimmed; null when absent or empty. */
function listParam(url: URL, key: string): string[] | null {
  const raw = url.searchParams.get(key);
  if (!raw) return null;
  const items = raw.split(",").map((v) => v.trim()).filter((v) => v.length > 0);
  return items.length > 0 ? items : null;
}

/** Per-kind tallies for a change list. */
function countKinds(changes: Array<{ kind: string }>): Record<string, number> {
  const counts: Record<string, number> = { total: changes.length };
  for (const c of changes) counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  return counts;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...corsHeaders(origin), Vary: "Origin" } });
    }
    if (request.method === "POST" && path === "/diff") {
      return handleDiffPost(request, env, origin);
    }
    if (request.method === "POST" && path === "/rva-fn") {
      return handleRvaPost(request, env, origin);
    }
    if (request.method !== "GET") {
      return problem(
        405, "Method not allowed",
        "read-only API; GET everywhere, POST only on /diff and /rva-fn (bulk whitelists)",
        origin,
      );
    }

    // /pdb is answered before the edge cache: a PDB is streamed straight
    // through and never buffered, which the cache helper would do
    if (request.method === "GET" && new URL(request.url).pathname === "/pdb") {
      return handlePdb(request, origin);
    }

    try {
      return await withEdgeCache(request, origin, () => routeGet(request, env, origin));
    } catch (e) {
      return problem(500, "Internal", (e as Error).message, origin);
    }
  },
};

// GET /pdb?name=&guid=&age= — fetches a PDB from Microsoft's symbol server
// and streams it back. The browser cannot do this itself: msdl answers with a
// redirect that carries no CORS header, so the browser stops at the
// redirect. Parameters are validated strictly so this is a PDB route, not a
// general proxy.
async function handlePdb(request: Request, origin: string | null): Promise<Response> {
  const url = new URL(request.url);
  const name = url.searchParams.get("name") ?? "";
  const guid = (url.searchParams.get("guid") ?? "").replace(/-/g, "");
  const age = url.searchParams.get("age") ?? "";
  const validName = /^[A-Za-z0-9_.-]{1,128}\.pdb$/.test(name) && !name.includes("..");
  const validGuid = /^[0-9A-Fa-f]{32}$/.test(guid);
  const validAge = /^[1-9][0-9]{0,3}$/.test(age);
  if (!validName || !validGuid || !validAge) {
    return problem(400, "Bad request", "name= (a .pdb file name), guid= (32 hex digits) and age= are required", origin);
  }
  const target = pdbUrl(name, guid, Number(age));
  // the request is built rather than given a URL, and the visitor-identifying
  // headers are set to neutral values, so nothing that identifies the visitor
  // reaches the symbol server: the page promises Microsoft learns the API's
  // address and not the visitor's
  const headers = new Headers();
  for (const h of ["CF-Connecting-IP", "X-Forwarded-For", "True-Client-IP", "X-Real-IP"]) headers.set(h, "");
  headers.set("accept", "application/octet-stream");
  let upstream: Response;
  try {
    upstream = await fetch(new Request(target, { method: "GET", headers }));
  } catch (e) {
    return problem(502, "Bad gateway", `the symbol server could not be reached (${(e as Error).message})`, origin);
  }
  if (!upstream.ok || !upstream.body) {
    return problem(upstream.status === 404 ? 404 : 502, upstream.status === 404 ? "Not found" : "Bad gateway",
      `the symbol server answered ${upstream.status}`, origin);
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
      ...corsHeaders(origin),
    },
  });
}

async function routeGet(request: Request, env: Env, origin: string | null): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  {
    {
      // GET /builds
      if (path === "/builds") {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        return json(idx, 200, origin, VOLATILE_CACHE);
      }

      // GET /corpus-log — what happened to the corpus itself, derived from
      // the git history of the store index: builds first seen, quarantines,
      // re-derives, plus per-namespace layout-change counts. One KV key,
      // written by push-corpus; VOLATILE like the index it describes.
      if (path === "/corpus-log") {
        const log = await env.INDEX.get("corpus-log", "json");
        if (!log) return problem(503, "corpus log unavailable", "KV corpus-log not populated", origin);
        return json(log, 200, origin, VOLATILE_CACHE);
      }

      if (path === "/pdb") {
        return handlePdb(request, origin);
      }

      // GET /dump?version=&binary=&arch= — one build's full document, the
      // same shape the store holds. Lets the site read the corpus from R2
      // instead of shipping a copy of it in its static bundle. Objects are
      // brotli in R2 and stream raw — Cloudflare strips Content-Encoding
      // on Worker responses, so the bytes arrive without an encoding
      // header and consumers that want JSON decode brotli themselves (the
      // site bundles a decoder; the worker stays zero-CPU on this route).
      if (path === "/dump") {
        const version = url.searchParams.get("version");
        if (!version) return problem(400, "Bad request", "version= is required", origin);
        const arch = url.searchParams.get("arch") ?? "x64";
        const binary = url.searchParams.get("binary") ?? "ntoskrnl.exe";
        const obj = await env.DUMPS.get(dumpObjectKey(binary, arch, version));
        if (!obj) return problem(404, "Not found", `build ${version} not in store`, origin);
        if (obj.key.endsWith(".json.br")) {
          return new Response(obj.body, {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": IMMUTABLE_CACHE,
              ...corsHeaders(origin),
            },
          });
        }
        // legacy identity-JSON object (pre-unification mirror); keep serving
        // it until the mirror converges to .br keys
        const doc = JSON.parse(await obj.text()) as DumpDocument;
        return json(doc, 200, origin, IMMUTABLE_CACHE);
      }

      // GET /builds/:version/types (accepts ?binary=, default ntoskrnl —
      // the multi-binary expansion: buildnumber spaces differ per binary,
      // so the routes the site drives take an explicit binary)
      let m = /^\/builds\/([^/]+)\/types$/.exec(path);
      if (m) {
        const doc = await getDump(env, m[1]!, url.searchParams.get("arch") ?? "x64", url.searchParams.get("binary") ?? "ntoskrnl.exe");
        if (!doc) return problem(404, "Not found", `build ${m[1]} not in store`, origin);
        return json(
          doc.types.map((t) => ({ name: t.name, kind: t.kind, sizeof: t.sizeof })),
          200, origin, IMMUTABLE_CACHE,
        );
      }

      // GET /builds/:version/downloads?binary=&arch= — direct msdl links for
      // this build's PE and PDB, computed from the index (no storage, no
      // re-hosting; Microsoft's symbol server stays the canonical host).
      // peSha256 lets a downloader verify the bytes against what we indexed.
      m = /^\/builds\/([^/]+)\/downloads$/.exec(path);
      if (m) {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        const binary = url.searchParams.get("binary") ?? "ntoskrnl.exe";
        const arch = url.searchParams.get("arch") ?? "x64";
        const e = idx.builds.find(
          (b) => b.binary === binary && b.arch === arch && b.buildnumber === m![1]!,
        );
        if (!e) return problem(404, "Not found", `build ${m[1]} not in store`, origin);
        const pdb = e.pdbName != null
          ? {
              name: e.pdbName, guid: e.pdbGuid, age: e.pdbAgeMsdl ?? 1,
              url: pdbUrl(e.pdbName, e.pdbGuid, e.pdbAgeMsdl ?? 1),
            }
          : null;
        // 1 is msdl's RSDS age for every first-party binary we probed (75/75
        // sample, all five namespaces): entries predating the field answer
        // with the same value the backfill recorded.
        const pe = e.sizeOfImage != null
          ? {
              timestamp: e.timestamp, sizeOfImage: e.sizeOfImage,
              ...(e.peSha256 != null && { sha256: e.peSha256 }),
              url: peUrl(binary, e.timestamp, e.sizeOfImage),
            }
          : null;
        return json(
          {
            binary, arch, buildnumber: e.buildnumber,
            pdb, pe,
            source: "https://msdl.microsoft.com/download/symbols",
          },
          200, origin, IMMUTABLE_CACHE,
        );
      }

      // GET /builds/:version/types/:name (accepts ?binary=)
      m = /^\/builds\/([^/]+)\/types\/([^/]+)$/.exec(path);
      if (m) {
        const version = m[1] as string;
        const typeName = decodeURIComponent(m[2] as string);
        const doc = await getDump(env, version, url.searchParams.get("arch") ?? "x64", url.searchParams.get("binary") ?? "ntoskrnl.exe");
        if (!doc) return problem(404, "Not found", `build ${version} not in store`, origin);
        const t = doc.types.find((x) => x.name === typeName);
        if (!t) return problem(404, "Not found", `type ${typeName} not in ${version}`, origin);
        // rows carry raw type ids; resolve them so API clients get the
        // same type names the site shows (primitives included)
        const fields = t.data.map((f) => ({
          ...f,
          type: typeDisplayName(f.id, doc.typeTable),
        }));
        return json(
          { ...t, fields, build: version, buildHash: doc.buildHash },
          200, origin, IMMUTABLE_CACHE,
        );
      }

      // GET /types/:name/builds — reverse-index lookup
      m = /^\/types\/([^/]+)\/builds$/.exec(path);
      if (m) {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        const locations = await getTypeLocations(env, decodeURIComponent(m[1]!));
        if (!locations) return problem(404, "Not found", `type ${m[1]} unknown`, origin);
        return json({ name: m[1], locations }, 200, origin, VOLATILE_CACHE);
      }

      // GET /timeline?type=&fields=&from=&to=&builds=
      // Layout history from the sharded index: change points only, so the
      // range is not capped — a build whose layout did not change inherits
      // the previous state instead of being stored (and decoded).
      if (path === "/timeline") {
        const typeName = url.searchParams.get("type");
        if (!typeName) return problem(400, "Bad request", "type= is required", origin);

        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);

        // The build list is per-binary: buildnumber spaces of different
        // binaries interleave lexically but mean different OS builds. The
        // default is ntoskrnl.exe like every other route — deriving it from
        // idx.builds[0].binary assumed the first build is always the
        // kernel, which version ties across binaries broke (a ci.dll build
        // sorted first and every default-binary timeline went to a
        // symbols-only namespace with no timeline tree).
        const binary = url.searchParams.get("binary") ?? "ntoskrnl.exe";
        const arch = url.searchParams.get("arch") ?? "x64";
        // misattributed builds (a shared-PDB contamination pair: the other
        // arch's PDB under this identity) are excluded — their layouts are
        // the other arch's, and interleaving them poisons the timeline
        const published = idx.builds
          .filter((b) => b.binary === binary && b.arch === arch && !b.misattributed)
          .map((b) => b.buildnumber)
          .sort(compareVersions);

        const requested = listParam(url, "builds");
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const rangeStart = requested ? requested[0]! : from;
        const rangeEnd = requested ? requested[requested.length - 1]! : to;
        if (!rangeStart || !rangeEnd) {
          return problem(
            400, "Bad request",
            "give from= and to=, or builds=v1,v2,…",
            origin,
          );
        }

        const index = await getTimelineIndex(env, binary, arch, typeName);
        if (!index) {
          return problem(404, "Not found", `no timeline index for ${typeName}`, origin);
        }

        const states = statesInRange(index, rangeStart, rangeEnd);
        // absence is first-class: clipped presence drives the SIZE_MAX windows
        // and is part of the response, so consumers can see where the corpus
        // does not contain the type at all
        const presence = presenceInRange(index.presence ?? [], rangeStart, rangeEnd);
        if (states.length === 0) {
          return problem(
            404, "Not found",
            `${typeName} has no state in that range`,
            origin,
          );
        }

        const requestedFields = listParam(url, "fields");
        // "Pcb.DirectoryTableBase" descends into _KPROCESS; plain names are
        // this type's own members
        const nestedSpecs = (requestedFields ?? []).filter((f) => f.includes("."));
        const plainSpecs = (requestedFields ?? []).filter((f) => !f.includes("."));
        // A whitelist that names ONLY nested paths still means "these fields
        // only" — passing null here would fall back to every member, which is
        // how a single nested spec returned 268 fields.
        const hasWhitelist = (requestedFields ?? []).length > 0;
        const fields = selectFields(states, hasWhitelist ? plainSpecs : null);

        // resolve nested paths through their own type indexes
        const nestedHistories: Array<{ path: string; points: Array<{ build: string; offset: number | null }> }> = [];
        if (nestedSpecs.length > 0) {
          const indexes = await loadIndexesFor(env, binary, arch, typeName, nestedSpecs);
          for (const spec of nestedSpecs) {
            const segments = spec.split(".").filter(Boolean);
            const rootName = segments[0]!;
            // a spec may name its own root ("_EPROCESS.Pcb.X") or omit it
            const path = rootName === typeName ? segments.slice(1) : segments;
            const totals = resolveNestedPath(indexes, typeName, path);
            // totals are per ROOT state; `states` is the range-filtered
            // subset, so pair by build rather than by position
            const at = new Map(index.states.map((st, i) => [st.from, i]));
            nestedHistories.push({
              path: spec,
              points: states.map((st) => {
                const i = at.get(st.from);
                return { build: st.from, offset: i == null ? null : totals?.[i] ?? null };
              }),
            });
          }
        }

        return json(
          {
            type: typeName,
            from: rangeStart,
            to: rangeEnd,
            builds: published.filter(
              (v) => compareVersions(v, rangeStart) >= 0 && compareVersions(v, rangeEnd) <= 0,
            ),
            states: states.map((st, i) => ({
              from: st.from,
              sizeof: st.sizeof,
              // the whitelist applies to the state view too: nested values are
              // folded in, and nothing outside the whitelist leaks out
              fields: Object.fromEntries(
                [
                  ...fields
                    .filter((f) => st.fields[f] != null)
                    .map((f) => [f, st.fields[f]] as const),
                  ...nestedHistories
                    .filter((h) => h.points[i]?.offset != null)
                    .map((h) => [h.path, h.points[i]!.offset as number] as const),
                ],
              ),
              // bitfield placement per member: the fields map carries the
              // STORAGE UNIT's byte offset, this carries where in that unit
              // the member sits — a hardcoding accessor needs both together
              bitfields: st.bitfields
                ? Object.fromEntries(
                    fields
                      .filter((f) => st.bitfields?.[f] != null)
                      .map((f) => [f, st.bitfields![f]] as const),
                  )
                : undefined,
            })),
            fieldHistories: [
              ...fields.map((path) => ({
                path,
                points: states.map((st) => ({ build: st.from, offset: st.fields[path] ?? null })),
              })),
              ...nestedHistories,
            ],
            // the same pairwise table the diff view shows, derived from states
            transitions: transitionsFromStates(states),
            presence,
            pseudocode: generateIndexPseudocode(
              typeName,
              // nested values are folded into the root states so one generator
              // covers both shapes
              states.map((st, i) => ({
                ...st,
                fields: {
                  ...st.fields,
                  ...Object.fromEntries(
                    nestedHistories
                      .filter((h) => h.points[i]?.offset != null)
                      .map((h) => [h.path, h.points[i]!.offset as number]),
                  ),
                },
              })),
              [...fields, ...nestedSpecs],
              {
              from: rangeStart,
              to: rangeEnd,
                builds: published.filter(
                  (v) => compareVersions(v, rangeStart) >= 0 && compareVersions(v, rangeEnd) <= 0,
                ).length,
              },
              presence,
            ),
          },
          200, origin, VOLATILE_CACHE,
        );
      }

      // GET /diff?from=&to=&types=&symbols=&fields=&rva=
      // Whitelisted diff. Every requested name is reported, including the
      // unchanged ones: for someone hardcoding an offset, "same as before"
      // is an answer. Field specs address nested members and resolve to the
      // ABSOLUTE offset from the root type. The same computation serves
      // POST /diff with a JSON body (whitelists too large for a URL).
      if (path === "/diff") {
        const query: DiffQuery = {
          from: url.searchParams.get("from"),
          to: url.searchParams.get("to"),
          types: listParam(url, "types"),
          symbols: listParam(url, "symbols"),
          fields: listParam(url, "fields"),
          rva: url.searchParams.get("rva") === "1",
          binary: url.searchParams.get("binary") ?? "ntoskrnl.exe",
          arch: url.searchParams.get("arch") ?? "x64",
        };
        return runDiff(env, origin, query, VOLATILE_CACHE);
      }

      // GET /symbols/diff?from=&to= — presence semantics (RVA movement is
      // not a change: it relocates every build)
      if (path === "/symbols/diff") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        if (!from || !to) return problem(400, "Bad request", "from= and to= are required", origin);
        const binary = url.searchParams.get("binary") ?? "ntoskrnl.exe";
        const arch = url.searchParams.get("arch") ?? "x64";
        const [da, db] = await Promise.all([
          getDump(env, from, arch, binary), getDump(env, to, arch, binary),
        ]);
        if (!da) return problem(404, "Not found", `build ${from} not in store`, origin);
        if (!db) return problem(404, "Not found", `build ${to} not in store`, origin);
        const only = listParam(url, "symbols");
        const changes = diffSymbols(da.symbols, db.symbols, {
          includeRva: url.searchParams.get("rva") === "1",
          only: only ?? undefined,
        });
        return json(
          { from, to, counts: countKinds(changes), changes },
          200, origin, VOLATILE_CACHE,
        );
      }

      // GET /symbols?q=&build=
      if (path === "/symbols") {
        const q = url.searchParams.get("q") ?? "";
        const build = url.searchParams.get("build");
        if (!build) return problem(400, "Bad request", "build= is required", origin);
        const doc = await getDump(env, build, url.searchParams.get("arch") ?? "x64", url.searchParams.get("binary") ?? "ntoskrnl.exe");
        if (!doc) return problem(404, "Not found", `build ${build} not in store`, origin);
        const needle = q.toLowerCase();
        const hits = doc.symbols
          .filter((s) => s.name.toLowerCase().includes(needle))
          .slice(0, 200);
        return json(hits, 200, origin, VOLATILE_CACHE);
      }

      // GET /rva-fn?symbol= — generated version-dispatch C for one symbol's
      // RVA. fmt=json returns the data behind it; &build=&ubr= answers one
      // (build, ubr) with observed/interpolated provenance instead of a guess.
      // names=a,b,c is the bulk whitelist, one R2 read per symbol.
      if (path === "/rva-fn") {
        return runRvaFn(env, origin, url);
      }

      return problem(404, "Not found", `no route for ${path}`, origin);
    }
  }
}
