#!/usr/bin/env node
/**
 * Production probe: is the corpus alive, current, and complete?
 *
 * Every check here has failed at least once during development, so each one
 * answers a question someone actually asked: is the API up, did the weekly
 * ingest stop, did the mirror lose builds, did a deploy ship a broken site.
 *
 * Runs from a GitHub schedule (a failure emails the owner) and by hand:
 *   node scripts/monitor.mjs
 *
 * Environment:
 *   DANTE_API                 API origin
 *   DANTE_SITE                site origin
 *   MONITOR_MIN_BUILDS        floor; below this the corpus shrank
 *   MONITOR_MAX_STALE_DAYS    max age of the index's `updated` stamp
 */
import process from "node:process";

const API = (process.env.DANTE_API ?? "https://project-dante-api.dante-worker.workers.dev").replace(/\/$/, "");
const SITE = (process.env.DANTE_SITE ?? "https://project-dante-site.pages.dev").replace(/\/$/, "");
const MIN_BUILDS = Number(process.env.MONITOR_MIN_BUILDS ?? 1000);
const MAX_STALE_DAYS = Number(process.env.MONITOR_MAX_STALE_DAYS ?? 10);

const failures = [];

function record(ok, label, detail) {
  const mark = ok ? "ok  " : "FAIL";
  console.log(`${mark}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function get(path, timeoutMs = 20_000) {
  const at = Date.now();
  const res = await fetch(path, { signal: AbortSignal.timeout(timeoutMs) });
  const body = res.headers.get("content-type")?.includes("json")
    ? await res.json().catch(() => null)
    : await res.text();
  return { status: res.status, body, headers: res.headers, ms: Date.now() - at };
}

/**
 * /dump streams the stored brotli bytes; the platform strips the
 * Content-Encoding header, so undici serves them as raw bytes under a JSON
 * content-type and res.json() fails. Fetch + arrayBuffer + brotli decode,
 * with an identity path for plain-JSON bodies.
 */
async function getDump(path, timeoutMs = 60_000) {
  const at = Date.now();
  const res = await fetch(path, { signal: AbortSignal.timeout(timeoutMs) });
  const bytes = new Uint8Array(await res.arrayBuffer());
  let body = null;
  if (bytes.length > 0 && bytes[0] === 0x7b) {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } else {
    const { brotliDecompressSync } = await import("node:zlib");
    body = JSON.parse(brotliDecompressSync(Buffer.from(bytes)).toString("utf8"));
  }
  return { status: res.status, body, headers: res.headers, ms: Date.now() - at };
}

function compareBuildNumbers(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

async function main() {
  // 1. The corpus exists and did not shrink.
  let builds = [];
  let updated = "";
  try {
    const { status, body, headers, ms } = await get(`${API}/builds?types=0`);
    const okShape = status === 200 && body && Array.isArray(body.builds);
    record(okShape, "GET /builds returns an index", `HTTP ${status}, ${ms}ms`);
    if (okShape) {
      builds = body.builds;
      updated = body.updated ?? "";
      record(
        builds.length >= MIN_BUILDS,
        `corpus at or above the floor (${MIN_BUILDS})`,
        `${builds.length} builds`,
      );
      record(
        headers.get("access-control-allow-origin") === null,
        "index is served without a CORS grant for an unknown origin",
        headers.get("access-control-allow-origin") ?? "none",
      );
    }
  } catch (e) {
    record(false, "GET /builds", e.message);
  }

  // 2. The corpus is current: a stalled weekly ingest shows up here and
  //    nowhere else.
  if (updated) {
    const ageDays = (Date.now() - Date.parse(updated)) / 86_400_000;
    record(
      Number.isFinite(ageDays) && ageDays <= MAX_STALE_DAYS,
      "index was updated recently",
      `${ageDays.toFixed(1)}d ago (max ${MAX_STALE_DAYS})`,
    );
  }

  if (builds.length === 0) {
    console.log("\nno builds to probe further");
    return finish();
  }

  const sorted = [...builds].sort((a, b) => compareBuildNumbers(a.buildnumber, b.buildnumber));
  const oldest = sorted[0].buildnumber;
  const newest = sorted[sorted.length - 1].buildnumber;

  // 2b. Releases are grouped by (family, osname) in the UI; a build labelled
  //     with the wrong release would land among strangers and inflate its
  //     count without any page looking broken.
  if (builds.length > 0) {
    const groups = new Map();
    for (const b of builds) {
      if (!b.family || !b.osname) {
        record(false, "every build names its family and release", b.buildnumber);
        continue;
      }
      const key = `${b.family} ${b.osname}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(b.buildnumber);
    }
    const line = (v) => v.split(".").slice(0, 3).join(".");
    const strays = [];
    for (const [release, versions] of groups) {
      const base = line(versions[0]);
      for (const v of versions) {
        if (line(v) !== base) strays.push(`${release}: ${v} is not ${base}`);
      }
    }
    record(
      strays.length === 0,
      "every build sits in a release of its own build line",
      strays.length === 0 ? `${groups.size} releases` : strays.slice(0, 3).join(" | "),
    );
  }

  // 3. A whole build still parses out of R2 — the path /dump serves and the
  //    site depends on for every type page.
  try {
    const { status, body, ms } = await getDump(`${API}/dump?version=${encodeURIComponent(newest)}`, 60_000);
    const ok = status === 200 && body?.buildnumber === newest && body.types?.length > 0;
    record(ok, "GET /dump returns a complete build", `${newest}: HTTP ${status}, ${ms}ms, ${body?.types?.length ?? 0} types, ${body?.symbols?.length ?? 0} symbols`);
  } catch (e) {
    record(false, "GET /dump", e.message);
  }

  // 4. The timeline index answers across the full range — this is the shard
  //    path, which a mirror gap breaks first.
  try {
    const q = new URLSearchParams({ type: "_EPROCESS", from: oldest, to: newest });
    const { status, body, ms } = await get(`${API}/timeline?${q}`, 30_000);
    const ok = status === 200 && Array.isArray(body?.states) && body.states.length > 0;
    record(ok, "GET /timeline answers over the whole range", `HTTP ${status}, ${ms}ms, ${body?.states?.length ?? 0} states`);
  } catch (e) {
    record(false, "GET /timeline", e.message);
  }

  // 5. A diff runs (compute route over two decoded builds).
  try {
    const q = new URLSearchParams({ from: oldest, to: newest, fields: "_EPROCESS.UniqueProcessId" });
    const { status, ms } = await get(`${API}/diff?${q}`, 60_000);
    record(status === 200, "GET /diff computes", `HTTP ${status}, ${ms}ms`);
  } catch (e) {
    record(false, "GET /diff", e.message);
  }

  // 5b. The RVA index: C emission, determinism, the rva==0 guard, honest
  //     lookups, 404 suggestions, and the workers.dev edge-cache reality.
  try {
    const c = await get(`${API}/rva-fn?symbol=PsActiveProcessHead`, 30_000);
    const okC =
      c.status === 200 && typeof c.body === "string" &&
      c.body.includes("size_t PsActiveProcessHead_rva_x64(") &&
      c.body.includes("#define DANTE_RVA_UNKNOWN");
    record(okC, "GET /rva-fn emits the dispatch C", `HTTP ${c.status}`);

    const c2 = await get(`${API}/rva-fn?symbol=PsActiveProcessHead`, 30_000);
    record(c.body === c2.body, "rva-fn emission is deterministic");

    // informational: the edge cache is active (measured: cf-cache-status HIT
    // with Age on /rva-fn, /dump and /builds alike); this line exists to keep
    // the observed behaviour visible in every run
    record(
      true,
      "edge cache status for /rva-fn",
      c.headers.get("cf-cache-status") ?? "absent",
    );

    const zero = await get(`${API}/rva-fn?symbol=__guard_fids_table&build=10240&ubr=16384`, 30_000);
    record(
      zero.status === 200 && zero.body?.rva === 0 && zero.body?.observed === true,
      "RVA 0 answers as a real value, not the sentinel",
      JSON.stringify(zero.body),
    );

    const interp = await get(`${API}/rva-fn?symbol=PsActiveProcessHead&build=26100&ubr=3500`, 30_000);
    record(
      interp.status === 200 &&
        (interp.body?.observed === true || interp.body?.interpolated === true || interp.body?.rva === null),
      "lookups carry observed/interpolated provenance",
      JSON.stringify(interp.body),
    );

    const missing = await get(`${API}/rva-fn?symbol=DefinitelyNotARealSymbolName`, 30_000);
    record(
      missing.status === 404 && Array.isArray(missing.body?.suggestions),
      "unknown symbols 404 with suggestions",
      `HTTP ${missing.status}`,
    );
  } catch (e) {
    record(false, "GET /rva-fn", e.message);
  }

  // 5c. The timeline marks absence windows instead of inheriting a layout.
  //     _MI_USER_VA_INFO is one of the corpus's 138 mid-range-absent types.
  try {
    const q = new URLSearchParams({ type: "_MI_USER_VA_INFO", from: oldest, to: newest });
    const { status, body, ms } = await get(`${API}/timeline?${q}`, 60_000);
    const okShape = status === 200 && Array.isArray(body?.presence) && body.presence.length >= 2;
    record(okShape, "GET /timeline returns presence intervals", `HTTP ${status}, ${ms}ms`);
    record(
      okShape && typeof body.pseudocode === "string" && body.pseudocode.includes("WINVER_AFTER"),
      "timeline pseudocode marks absence windows",
    );
  } catch (e) {
    record(false, "GET /timeline presence", e.message);
  }

  // 6. The site is deployed and its bundle loads — a Pages deploy that
  //    half-succeeds leaves the HTML while the asset 404s.
  try {
    const page = await get(`${SITE}/`, 20_000);
    record(page.status === 200 && typeof page.body === "string", "site HTML is served", `HTTP ${page.status}`);
    const asset = typeof page.body === "string" ? /assets\/[A-Za-z0-9._-]+\.js/.exec(page.body)?.[0] : undefined;
    if (asset) {
      const js = await get(`${SITE}/${asset}`, 20_000);
      record(js.status === 200, "site bundle is served", `${asset}: HTTP ${js.status}`);
    } else {
      record(false, "site bundle reference is present", "no /assets/*.js in the HTML");
    }
  } catch (e) {
    record(false, "site", e.message);
  }

  finish();
}

function finish() {
  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed:\n  - ${failures.join("\n  - ")}`);
    process.exit(1);
  }
  console.log("\nall checks passed");
}

main().catch((e) => {
  console.error("monitor crashed:", e);
  process.exit(1);
});
