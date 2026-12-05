/**
 * Absence spans for the timeline view: the builds inside `range` that the
 * presence intervals do not cover, summarized as contiguous spans (a 895-build
 * gap is one line, not a list of builds).
 */

export interface Span {
  from: string;
  to: string;
}

export function absenceSpans(presence: Span[], range: string[]): Span[] {
  const idx = new Map(range.map((label, i) => [label, i]));
  const spans = presence
    .map((p) => [idx.get(p.from), idx.get(p.to)] as const)
    .filter((s): s is readonly [number, number] => s[0] != null && s[1] != null)
    .sort((a, b) => a[0] - b[0]);

  const out: Span[] = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) out.push({ from: range[cursor]!, to: range[start - 1]! });
    cursor = Math.max(cursor, end + 1);
  }
  if (cursor < range.length) {
    out.push({ from: range[cursor]!, to: range[range.length - 1]! });
  }
  return out;
}
