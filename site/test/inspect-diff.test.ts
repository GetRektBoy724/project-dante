import { describe, it, expect } from "vitest";
import { diffLocal, toTypeLike, type FlatType } from "../src/inspect/diff.js";
import type { TypeLike } from "@dante/shared";

const struct = (bOffset: number): FlatType => ({
  name: "_X",
  id: 1,
  kind: "struct",
  sizeof: 16,
  data: [
    { name: "A", id: 2, offset: 0, ordinal: 0 },
    { name: "B", id: 2, offset: bOffset, ordinal: 1 },
  ],
});

const corpusX = (bOffset: number): TypeLike => ({
  kind: "struct",
  name: "_X",
  sizeof: 16,
  fields: [
    { name: "A", offset: 0, type: { kind: "base", name: "int" } },
    { name: "B", offset: bOffset, type: { kind: "base", name: "int" } },
  ],
});

/** Every local type index is a plain int in this fixture. */
const resolve = (): TypeLike => ({ kind: "base", name: "int" });

describe("diffLocal", () => {
  it("an identical corpus type yields zero changes", () => {
    expect(diffLocal(struct(8), corpusX(8), resolve)).toEqual([]);
  });

  it("one shifted offset yields exactly one MOVED change", () => {
    const changes = diffLocal(struct(8), corpusX(12), resolve);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: "MOVED", path: "B", fromOffset: 8, toOffset: 12, offsetDelta: 4 });
  });

  it("names declared types the same way on both sides", () => {
    const local: FlatType = { ...struct(8), data: [{ name: "P", id: 7, offset: 0, ordinal: 0 }] };
    const corpus: TypeLike = {
      kind: "struct", name: "_X", sizeof: 16,
      fields: [{ name: "P", offset: 0, type: { kind: "ref", name: "_Y", base: "struct", fields: [] } }],
    };
    const byRef = (): TypeLike => ({ kind: "ref", name: "_Y", base: "struct", fields: [] });
    expect(diffLocal(local, corpus, byRef)).toEqual([]);
    expect(toTypeLike(local, byRef)).toEqual(corpus);
  });
});
