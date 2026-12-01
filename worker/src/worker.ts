/**
 * Project Dante Worker — thin, read-only API over the published corpus.
 *
 *   KV   INDEX  : the store index JSON (hot, small, cached at the edge)
 *   R2   DUMPS  : brotli bundles, one object per binary/arch/build
 *
 * Routes:
 *   GET /builds                                the index (KV, edge-cached)
 *   GET /builds/:version/types                 type list (summary rows)
 *   GET /builds/:version/types/:name           one type: cSource + rows + fields
 *   GET /types/:name/builds                    reverse-index lookup (KV)
 *   GET /symbols?q=                            symbol search within a build (?build=)
 *   GET /symbols/diff?from=&to=                symbol presence diff between builds
 *                                              (&symbols=a,b &rva=1 to whitelist / show movement)
 *   GET /diff?from=&to=                        whitelisted diff: &types= &symbols= &fields=
 *                                              field specs are "Type.Field.SubField"
 *
 * Everything is read-only; nothing writes at request time. CORS: allowlist
 * (the demo origins + localhost) — never `*` even for read-only data.
 */

import { typeDisplayName, diffSymbols, diffFieldPaths, DumpAdapter, diff as diffTypes } from "@dante/shared";

export interface Env {
  INDEX: KVNamespace;
  DUMPS: R2Bucket;
}

const CORS_ALLOW = new Set([
  "https://getrektboy724.github.io",
  "https://project-dante.pages.dev",
  "http://localhost:5173",
  "http://localhost:4173",
]);

const IMMUTABLE_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
const VOLATILE_CACHE = "public, max-age=300";

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { "Access-Control-Allow-Methods": "GET, OPTIONS" };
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

function problem(status: number, title: string, detail: string, origin: string | null): Response {
  return new Response(
    JSON.stringify({ type: "about:blank", title, status, detail }),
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

interface StoreIndex {
  format: number;
  updated: string;
  builds: Array<{
    buildnumber: string;
    arch: string;
    binary: string;
    family: string;
    osname: string;
    buildHash: string;
    timestamp: number;
    file: string;
  }>;
  types: Record<string, Record<string, string[]>>;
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

async function getIndex(env: Env): Promise<StoreIndex | null> {
  const cached = await env.INDEX.get("index", "json");
  return (cached as StoreIndex | null) ?? null;
}

const dumpCache = new Map<string, DumpDocument>();

async function getDump(env: Env, version: string, arch = "x64", binary = "ntoskrnl.exe"): Promise<DumpDocument | null> {
  const key = `${binary}/${arch}/${version}`;
  const hit = dumpCache.get(key);
  if (hit) return hit;
  const obj = await env.DUMPS.get(`dumps/${key}.json`);
  if (!obj) return null;
  const bytes = new Uint8Array(await obj.arrayBuffer());
  // R2 serves the bundle bytes as-stored (brotli); decompress in-worker
  const ds = new DecompressionStream("deflate");
  // brotli is not in web streams; the bundles are brotli — use the raw
  // decode via the bundled fallback below
  void ds;
  const doc = await decodeBundle(bytes);
  dumpCache.set(key, doc);
  return doc;
}

// Brotli in a Worker: Workers lack native brotli DecompressionStream
// (they support gzip/deflate only). Bundles are stored brotli-compressed,
// so the worker ships a tiny wasm decoder — the same one the site uses —
// through the shared package's copy. For v1 the store ALSO carries an
// uncompressed variant served with Content-Encoding where the platform
// handles it; decodeBundle falls back to identity when the bytes are
// already JSON.
async function decodeBundle(bytes: Uint8Array): Promise<DumpDocument> {
  if (bytes.length > 0 && bytes[0] === 0x7b) {
    return JSON.parse(new TextDecoder().decode(bytes)) as DumpDocument;
  }
  throw new Error("brotli bundle: the R2 mirror must store the JSON variant for v1 (see docs)");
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
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") {
      return problem(405, "Method not allowed", "read-only API; GET only", origin);
    }

    try {
      // GET /builds
      if (path === "/builds") {
        const idx = await getIndex(env);
        if (!idx) return problem(503, "index unavailable", "KV INDEX not populated", origin);
        return json(idx, 200, origin, VOLATILE_CACHE);
      }

      // GET /builds/:version/types
      let m = /^\/builds\/([^/]+)\/types$/.exec(path);
      if (m) {
        const doc = await getDump(env, m[1]!);
        if (!doc) return problem(404, "Not found", `build ${m[1]} not in store`, origin);
        return json(
          doc.types.map((t) => ({ name: t.name, kind: t.kind, sizeof: t.sizeof })),
          200, origin, IMMUTABLE_CACHE,
        );
      }

      // GET /builds/:version/types/:name
      m = /^\/builds\/([^/]+)\/types\/([^/]+)$/.exec(path);
      if (m) {
        const version = m[1] as string;
        const typeName = decodeURIComponent(m[2] as string);
        const doc = await getDump(env, version);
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
        const locations = idx.types[decodeURIComponent(m[1]!)];
        if (!locations) return problem(404, "Not found", `type ${m[1]} unknown`, origin);
        return json({ name: m[1], locations }, 200, origin, VOLATILE_CACHE);
      }

      // GET /diff?from=&to=&types=&symbols=&fields=&rva=
      // Whitelisted diff. Every requested name is reported, including the
      // unchanged ones: for someone hardcoding an offset, "same as before"
      // is an answer. Field specs address nested members and resolve to the
      // ABSOLUTE offset from the root type.
      if (path === "/diff") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        if (!from || !to) return problem(400, "Bad request", "from= and to= are required", origin);
        const [da, db] = await Promise.all([getDump(env, from), getDump(env, to)]);
        if (!da) return problem(404, "Not found", `build ${from} not in store`, origin);
        if (!db) return problem(404, "Not found", `build ${to} not in store`, origin);

        const typeNames = listParam(url, "types");
        const symbolNames = listParam(url, "symbols");
        const fieldSpecs = listParam(url, "fields");
        if (!typeNames && !symbolNames && !fieldSpecs) {
          return problem(
            400, "Bad request",
            "give at least one of types=, symbols=, fields=",
            origin,
          );
        }

        const body: Record<string, unknown> = { from, to };

        if (symbolNames) {
          const changes = diffSymbols(da.symbols, db.symbols, {
            includeRva: url.searchParams.get("rva") === "1",
            only: symbolNames ?? undefined,
          });
          body.symbols = { counts: countKinds(changes), changes };
        }

        if (typeNames) {
          const a = new DumpAdapter(da);
          const b = new DumpAdapter(db);
          body.types = typeNames.map((name) => {
            const ta = a.typeByName(name);
            const tb = b.typeByName(name);
            if (!ta && !tb) return { name, status: "NOT_FOUND", changes: [] };
            if (!ta) return { name, status: "ADDED", changes: [] };
            if (!tb) return { name, status: "REMOVED", changes: [] };
            const changes = diffTypes(ta, tb);
            return { name, status: changes.length === 0 ? "UNCHANGED" : "CHANGED", changes };
          });
        }

        if (fieldSpecs) {
          body.fields = diffFieldPaths(da, db, fieldSpecs);
        }

        return json(body, 200, origin, VOLATILE_CACHE);
      }

      // GET /symbols/diff?from=&to= — presence semantics (RVA movement is
      // not a change: it relocates every build)
      if (path === "/symbols/diff") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        if (!from || !to) return problem(400, "Bad request", "from= and to= are required", origin);
        const [da, db] = await Promise.all([getDump(env, from), getDump(env, to)]);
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
        const doc = await getDump(env, build);
        if (!doc) return problem(404, "Not found", `build ${build} not in store`, origin);
        const needle = q.toLowerCase();
        const hits = doc.symbols
          .filter((s) => s.name.toLowerCase().includes(needle))
          .slice(0, 200);
        return json(hits, 200, origin, VOLATILE_CACHE);
      }

      return problem(404, "Not found", `no route for ${path}`, origin);
    } catch (e) {
      return problem(500, "Internal", (e as Error).message, origin);
    }
  },
};
