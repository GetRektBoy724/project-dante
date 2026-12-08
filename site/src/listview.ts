/**
 * Paginated, sortable table used by the type list and the symbol list.
 *
 * Both lists used to truncate silently ("first 400 of 2230") with no way to
 * reach the rest. State (filter, sort, page, page size) lives in the URL so a
 * particular view is a shareable link, and every control re-renders in place
 * without losing filter focus.
 */

export interface Column<T> {
  key: string;
  label: string;
  /** Sortable columns need a comparable value; render returns the cell HTML. */
  sortValue?: (row: T) => string | number;
  render: (row: T) => string;
  /** Right-align numeric columns. */
  numeric?: boolean;
  /** Reference rather than navigation: hidden on narrow screens. */
  lowPriority?: boolean;
}

export interface ListState {
  q: string;
  sort: string;
  dir: "asc" | "desc";
  page: number;
  size: number;
}

export const PAGE_SIZES = [100, 250, 500, 1000, 0] as const; // 0 = all

export interface ListConfig<T> {
  container: HTMLElement;
  columns: Column<T>[];
  rows: T[];
  /** Rows matching the query; the caller owns what "matches" means. */
  matches: (row: T, query: string) => boolean;
  state: ListState;
  onStateChange: (state: ListState) => void;
  placeholder: string;
  /** Shown when nothing matches. */
  emptyHtml: string;
}

export function parseListState(
  params: URLSearchParams,
  defaults: { sort: string; dir?: "asc" | "desc"; size?: number },
): ListState {
  // Number(null) is 0, which would read as "size = all" — only parse a
  // parameter that is actually present
  const num = (key: string): number | null => {
    const raw = params.get(key);
    if (raw == null || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const size = num("size");
  const page = num("page");
  const dir = params.get("dir");
  return {
    q: params.get("q") ?? "",
    sort: params.get("sort") ?? defaults.sort,
    dir: dir === "asc" || dir === "desc" ? dir : (defaults.dir ?? "asc"),
    page: page != null && page > 0 ? Math.floor(page) : 1,
    size: size != null && size >= 0 ? Math.floor(size) : (defaults.size ?? 100),
  };
}

export function serializeListState(state: ListState): Record<string, string> {
  const out: Record<string, string> = {
    sort: state.sort,
    dir: state.dir,
    page: String(state.page),
    size: String(state.size),
  };
  if (state.q) out.q = state.q;
  return out;
}

export interface Page<T> {
  rows: T[];
  page: number;
  pages: number;
  size: number;
  start: number;
  total: number;
}

/**
 * Sort then slice. Pure so the arithmetic (clamping, "all", page boundaries)
 * is testable without a DOM — the off-by-one here is what makes a pager lie.
 */
export function sortRows<T>(rows: T[], column: Column<T> | undefined, dir: "asc" | "desc"): T[] {
  if (!column?.sortValue) return rows;
  const cmp = (a: T, b: T): number => {
    const va = column.sortValue!(a);
    const vb = column.sortValue!(b);
    const base =
      typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
    return dir === "asc" ? base : -base;
  };
  return [...rows].sort(cmp);
}

export function paginate<T>(rows: T[], state: ListState): Page<T> {
  const size = state.size === 0 ? Math.max(1, rows.length) : state.size;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(1, state.page), pages);
  const start = (page - 1) * size;
  return { rows: rows.slice(start, start + size), page, pages, size, start, total: rows.length };
}

/** Draws the list into its container and wires the controls. */
export function renderList<T>(cfg: ListConfig<T>): void {
  const { container, columns, rows, matches, state } = cfg;

  const filtered = state.q ? rows.filter((r) => matches(r, state.q.toLowerCase())) : rows;
  const column = columns.find((c) => c.key === state.sort) ?? columns[0];
  const sorted = sortRows(filtered, column, state.dir);
  const paged = paginate(sorted, state);
  const { rows: slice, page, pages, size, start } = paged;
  // a page beyond the end (e.g. after filtering) clamps and stays clamped
  if (page !== state.page) state.page = page;

  const update = (patch: Partial<ListState>): void => {
    Object.assign(state, patch);
    cfg.onStateChange(state);
    renderList(cfg);
  };

  const header = columns
    .map((c) => {
      const active = c.key === state.sort;
      const arrow = active ? (state.dir === "asc" ? " ▲" : " ▼") : "";
      const attrs = c.sortValue
        ? ` data-sort="${c.key}" style="cursor:pointer" title="sort by ${c.label}"`
        : "";
      const low = c.lowPriority ? ' data-priority="low"' : "";
      return `<th${attrs}${low}${active ? ' class="sorted"' : ""}>${c.label}${arrow}</th>`;
    })
    .join("");

  const body = slice
    .map(
      (row) =>
        `<tr>${columns
          .map(
            (c) =>
              `<td${c.numeric ? ' class="num"' : ""}${c.lowPriority ? ' data-priority="low"' : ""}>${c.render(row)}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");

  const range =
    sorted.length === 0
      ? "no matches"
      : `${start + 1}–${Math.min(start + size, sorted.length)} of ${sorted.length}`;

  const pager =
    pages > 1
      ? `<span class="pager">
          <button data-page="1"${page === 1 ? " disabled" : ""} title="first">«</button>
          <button data-page="${page - 1}"${page === 1 ? " disabled" : ""} title="previous">‹</button>
          <span class="muted">page</span>
          <input id="jump" type="number" min="1" max="${pages}" value="${page}" style="min-width:5ch;width:6ch">
          <span class="muted">of ${pages}</span>
          <button data-page="${page + 1}"${page === pages ? " disabled" : ""} title="next">›</button>
          <button data-page="${pages}"${page === pages ? " disabled" : ""} title="last">»</button>
        </span>`
      : "";

  const sizeOptions = PAGE_SIZES.map(
    (s) =>
      `<option value="${s}"${s === state.size ? " selected" : ""}>${s === 0 ? "all" : s}</option>`,
  ).join("");

  container.innerHTML = `
    <div class="controls">
      <input id="listq" type="search" placeholder="${cfg.placeholder} ( / )"
             value="${state.q.replace(/"/g, "&quot;")}">
      <label class="muted">per page
        <select id="listsize">${sizeOptions}</select>
      </label>
      <span class="muted">${range}</span>
      ${pager}
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>${header}</tr></thead>
        <tbody>${body || `<tr><td colspan="${columns.length}">${cfg.emptyHtml}</td></tr>`}</tbody>
      </table>
    </div>`;

  // ---- controls ----

  const input = container.querySelector("#listq") as HTMLInputElement | null;
  input?.addEventListener("input", () => {
    const pos = input.selectionStart;
    // a new query starts from page 1; keeping the old page would land on an
    // empty page and look like "no matches"
    update({ q: input.value, page: 1 });
    const fresh = container.querySelector("#listq") as HTMLInputElement | null;
    fresh?.focus();
    fresh?.setSelectionRange(pos, pos);
  });

  (container.querySelector("#listsize") as HTMLSelectElement | null)?.addEventListener("change", (e) => {
    update({ size: Number((e.target as HTMLSelectElement).value), page: 1 });
  });

  for (const th of Array.from(container.querySelectorAll<HTMLElement>("th[data-sort]"))) {
    th.addEventListener("click", () => {
      const key = th.dataset.sort!;
      // clicking the active column flips direction; a new column starts asc
      update(key === state.sort ? { dir: state.dir === "asc" ? "desc" : "asc" } : { sort: key, dir: "asc", page: 1 });
    });
  }

  for (const btn of Array.from(container.querySelectorAll<HTMLElement>("button[data-page]"))) {
    btn.addEventListener("click", () => {
      const target = Number(btn.dataset.page);
      if (Number.isFinite(target) && target >= 1 && target <= pages) update({ page: target });
    });
  }

  const jump = container.querySelector("#jump") as HTMLInputElement | null;
  jump?.addEventListener("change", () => {
    const target = Number(jump.value);
    if (Number.isFinite(target) && target >= 1 && target <= pages) update({ page: Math.floor(target) });
    else jump.value = String(page);
  });
  jump?.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") (e.target as HTMLInputElement).blur();
  });
}
