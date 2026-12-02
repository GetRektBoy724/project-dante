import { describe, it, expect } from "vitest";
import {
  paginate,
  parseListState,
  serializeListState,
  sortRows,
  PAGE_SIZES,
  type Column,
  type ListState,
} from "../src/listview.js";

const DEFAULTS = { sort: "name", dir: "asc" as const, size: 100 };

const state = (patch: Partial<ListState> = {}): ListState => ({
  q: "",
  sort: "name",
  dir: "asc",
  page: 1,
  size: 100,
  ...patch,
});

describe("list state parsing", () => {
  it("uses the defaults when the URL carries nothing", () => {
    // the bug this guards: Number(null) is 0, which read as "size = all"
    expect(parseListState(new URLSearchParams(""), DEFAULTS)).toMatchObject({
      q: "",
      sort: "name",
      dir: "asc",
      page: 1,
      size: 100,
    });
  });

  it("round-trips through the URL", () => {
    const original = state({ q: "EPROCESS", sort: "sizeof", dir: "desc", page: 3, size: 250 });
    const url = new URLSearchParams(serializeListState(original));
    expect(parseListState(url, DEFAULTS)).toEqual(original);
  });

  it("omits an empty query from the URL", () => {
    const url = serializeListState(state());
    expect(url.q).toBeUndefined();
  });

  it("treats size=0 as 'all', not as missing", () => {
    const parsed = parseListState(new URLSearchParams("size=0"), DEFAULTS);
    expect(parsed.size).toBe(0);
    expect(PAGE_SIZES).toContain(parsed.size);
  });

  it("falls back on nonsense instead of producing NaN", () => {
    const parsed = parseListState(new URLSearchParams("page=abc&size=-5&dir=sideways"), DEFAULTS);
    expect(parsed.page).toBe(1);
    expect(parsed.size).toBe(DEFAULTS.size);
    expect(parsed.dir).toBe("asc");
  });
});

describe("pagination arithmetic", () => {
  const rows = Array.from({ length: 2230 }, (_, i) => i);

  it("slices the requested page", () => {
    const p = paginate(rows, state({ page: 1, size: 100 }));
    expect(p.rows).toHaveLength(100);
    expect(p.rows[0]).toBe(0);
    expect(p.pages).toBe(23); // 2230 / 100 rounds up
    expect(p.start).toBe(0);

    const second = paginate(rows, state({ page: 2, size: 100 }));
    expect(second.rows[0]).toBe(100);
    expect(second.start).toBe(100);
  });

  it("gives the last page only its remainder", () => {
    const last = paginate(rows, state({ page: 23, size: 100 }));
    expect(last.rows).toHaveLength(30); // 2230 - 22*100
    expect(last.start).toBe(2200);
  });

  it("clamps a page past the end instead of returning nothing", () => {
    const p = paginate(rows, state({ page: 99, size: 100 }));
    expect(p.page).toBe(23);
    expect(p.rows.length).toBe(30);
  });

  it("clamps a page below 1", () => {
    expect(paginate(rows, state({ page: 0, size: 100 })).page).toBe(1);
    expect(paginate(rows, state({ page: -3, size: 100 })).page).toBe(1);
  });

  it("size=0 means everything on one page", () => {
    const p = paginate(rows, state({ size: 0 }));
    expect(p.rows).toHaveLength(2230);
    expect(p.pages).toBe(1);
  });

  it("handles an empty list without dividing by zero", () => {
    const p = paginate([], state());
    expect(p.rows).toEqual([]);
    expect(p.pages).toBe(1);
    expect(p.page).toBe(1);
  });

  it("every page fits exactly 100 except the last", () => {
    let seen = 0;
    for (let page = 1; page <= 23; page++) {
      const p = paginate(rows, state({ page, size: 100 }));
      expect(p.rows.length).toBeLessThanOrEqual(100);
      seen += p.rows.length;
    }
    expect(seen).toBe(2230); // no row is lost or duplicated across pages
  });
});

describe("sorting", () => {
  type Row = { name: string; sizeof: number };
  const cols: Column<Row>[] = [
    { key: "name", label: "name", sortValue: (r) => r.name, render: () => "" },
    { key: "sizeof", label: "sizeof", sortValue: (r) => r.sizeof, render: () => "" },
  ];
  const rows: Row[] = [
    { name: "b", sizeof: 16 },
    { name: "a", sizeof: 4096 },
    { name: "c", sizeof: 0 },
  ];

  it("sorts strings ascending and descending", () => {
    expect(sortRows(rows, cols[0], "asc").map((r) => r.name)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, cols[0], "desc").map((r) => r.name)).toEqual(["c", "b", "a"]);
  });

  it("sorts numbers numerically, not as text", () => {
    // "4096" < "16" as text; the whole point of sortValue is that it does not
    expect(sortRows(rows, cols[1], "asc").map((r) => r.sizeof)).toEqual([0, 16, 4096]);
    expect(sortRows(rows, cols[1], "desc").map((r) => r.sizeof)).toEqual([4096, 16, 0]);
  });

  it("leaves the input untouched", () => {
    const before = rows.map((r) => r.name);
    sortRows(rows, cols[0], "desc");
    expect(rows.map((r) => r.name)).toEqual(before);
  });

  it("returns rows unchanged for a non-sortable column", () => {
    const plain: Column<Row> = { key: "x", label: "x", render: () => "" };
    expect(sortRows(rows, plain, "asc")).toBe(rows);
  });
});
