/**
 * Hash routing, kept pure so it can be tested without a DOM.
 *
 * The query string is separated FIRST: "#/diff?from=…" must route to the
 * diff view, not fall through to the home page because the first path
 * segment reads "diff?from=…". Splitting on "/" before removing the query
 * is exactly the bug that sent "diff against → diff" back to the homepage.
 */

export type Route =
  | { view: "builds"; query: URLSearchParams }
  | { view: "releases"; query: URLSearchParams }
  | { view: "build"; version: string; query: URLSearchParams }
  | { view: "type"; name: string; version: string; query: URLSearchParams }
  | { view: "diff"; query: URLSearchParams }
  | { view: "changelog"; query: URLSearchParams }
  | { view: "symbols"; version: string; query: URLSearchParams }
  | { view: "symbol"; name: string; query: URLSearchParams }
  | { view: "docs"; query: URLSearchParams }
  | { view: "timeline"; query: URLSearchParams }
  | { view: "inspect"; query: URLSearchParams };

/**
 * @param hash     location.hash, with or without a leading "#"
 * @param newest   fallback build when the route omits a version
 */
export function parseRoute(input: string, newest: string): Route {
  // accepts "/path?query" (the site) and "#/path?query" (legacy links)
  const raw = input.replace(/^#/, "").replace(/^\//, "");
  const qAt = raw.indexOf("?");
  const path = qAt >= 0 ? raw.slice(0, qAt) : raw;
  const query = new URLSearchParams(qAt >= 0 ? raw.slice(qAt + 1) : "");
  const parts = path.split("/").filter(Boolean);

  if (parts[0] === "releases") return { view: "releases", query };
  if (parts[0] === "diff") return { view: "diff", query };
  if (parts[0] === "changelog") return { view: "changelog", query };
  if (parts[0] === "docs") return { view: "docs", query };
  if (parts[0] === "timeline") return { view: "timeline", query };
  if (parts[0] === "inspect") return { view: "inspect", query };
  if (parts[0] === "symbol" && parts[1]) {
    return { view: "symbol", name: decodeURIComponent(parts[1]), query };
  }
  if (parts[0] === "symbols") {
    return {
      view: "symbols",
      version: parts[1] ? decodeURIComponent(parts[1]) : newest,
      query,
    };
  }
  if (parts[0] === "build" && parts[1]) {
    return { view: "build", version: decodeURIComponent(parts[1]), query };
  }
  if (parts[0] === "type" && parts[1]) {
    return {
      view: "type",
      name: decodeURIComponent(parts[1]),
      version: parts[2] ? decodeURIComponent(parts[2]) : newest,
      query,
    };
  }
  return { view: "builds", query };
}

/** Encodes a diff view's state as a shareable hash. */
export function diffHash(state: {
  from: string;
  to: string;
  mode: string;
  specs: string;
  rva: boolean;
  binary?: string;
}): string {
  const q = new URLSearchParams({
    from: state.from,
    to: state.to,
    mode: state.mode,
    specs: state.specs,
  });
  if (state.rva) q.set("rva", "1");
  if (state.binary && state.binary !== "ntoskrnl.exe") q.set("binary", state.binary);
  return `/diff?${q.toString()}`;
}

/**
 * Normalizes a build pair to oldest → newest. The diff engine reports deltas
 * as `to - from`, so a reversed pair silently flips every sign.
 */
export function orderPair(a: string, b: string, newestFirst: string[]): [string, string] {
  const ia = newestFirst.indexOf(a);
  const ib = newestFirst.indexOf(b);
  if (ia < 0 || ib < 0) return [a, b];
  // newestFirst: a HIGHER index means an older build
  return ia > ib ? [a, b] : [b, a];
}
