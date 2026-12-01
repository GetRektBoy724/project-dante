/**
 * Symbol presence differ — presence semantics only. RVA movement is NEVER a
 * diff dimension (RVAs relocate wholesale every build; movement is noise,
 * presence is signal). A second source (rename detection, callgraph) can
 * refine "removed+added" pairs later; v1 reports presence.
 */

export interface SymbolPresence {
  name: string;
  rva: number;
  /** Section index or name; the differ never reads it. */
  section: number | string;
}

export type SymbolChangeKind = "ADDED" | "REMOVED";

export interface SymbolChange {
  name: string;
  kind: SymbolChangeKind;
  rva?: number;
}

export interface SymbolTimelineEntry {
  from: string;
  to: string;
  changes: SymbolChange[];
}

export function diffSymbols(
  from: SymbolPresence[],
  to: SymbolPresence[],
): SymbolChange[] {
  const out: SymbolChange[] = [];
  const fromNames = new Set(from.map((s) => s.name));
  const toNames = new Map(to.map((s) => [s.name, s] as const));
  for (const s of from) {
    if (!toNames.has(s.name)) {
      out.push({ name: s.name, kind: "REMOVED" });
    }
  }
  for (const s of to) {
    if (!fromNames.has(s.name)) {
      out.push({ name: s.name, kind: "ADDED", rva: s.rva });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Per-symbol presence intervals across an ordered build list. */
export interface SymbolPresenceHistory {
  name: string;
  firstSeen: string;
  lastSeen: string;
  removedIn: string | null;
}

export function symbolHistories(
  builds: { label: string; symbols: SymbolPresence[] }[],
): SymbolPresenceHistory[] {
  const byName = new Map<string, SymbolPresenceHistory>();
  for (const { label, symbols } of builds) {
    const seenNow = new Set(symbols.map((s) => s.name));
    for (const name of seenNow) {
      const h = byName.get(name);
      if (h) {
        h.lastSeen = label;
        if (h.removedIn != null) h.removedIn = null; // re-added
      } else {
        byName.set(name, { name, firstSeen: label, lastSeen: label, removedIn: null });
      }
    }
    for (const h of byName.values()) {
      if (!seenNow.has(h.name) && h.removedIn == null) {
        // absent from the current build: removed in this build (presence
        // semantics; a later re-add clears it above)
        h.removedIn = label;
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
