/**
 * Symbol differ.
 *
 * Presence is the DEFAULT dimension: across two adjacent builds thousands of
 * symbols come and go, while RVAs relocate wholesale (code layout shifts
 * every build), so unrestricted RVA movement drowns the signal.
 *
 * RVA movement is opt-in (`includeRva`), and it is what matters for a
 * developer hardcoding a data-symbol offset (KiServiceTable,
 * PspNotifyEnableMask). With a whitelist (`only`) every requested symbol gets
 * a row — MOVED / UNCHANGED / ADDED / REMOVED / NOT_FOUND — because
 * "unchanged" is itself the answer they need. Without `includeRva` a symbol
 * present in both is UNCHANGED and carries no RVA: the whitelist decides what
 * is reported, the flag decides whether movement is part of it.
 */

export interface SymbolPresence {
  name: string;
  rva: number;
  /** Section index or name; the differ never reads it. */
  section: number | string;
}

export type SymbolChangeKind =
  | "ADDED"
  | "REMOVED"
  | "MOVED"
  | "UNCHANGED"
  | "NOT_FOUND";

export interface SymbolChange {
  name: string;
  kind: SymbolChangeKind;
  /** RVA in the target build (ADDED / MOVED / UNCHANGED). */
  rva?: number;
  fromRva?: number;
  toRva?: number;
  /** toRva - fromRva (MOVED). */
  rvaDelta?: number;
  isFunction?: boolean;
}

export interface SymbolDiffOptions {
  /** Report RVA movement as MOVED (default false: presence only). */
  includeRva?: boolean;
  /** Whitelist: only these names are considered, each reported. */
  only?: string[];
}

export interface SymbolTimelineEntry {
  from: string;
  to: string;
  changes: SymbolChange[];
}

export function diffSymbols(
  from: SymbolPresence[],
  to: SymbolPresence[],
  options: SymbolDiffOptions = {},
): SymbolChange[] {
  const { includeRva = false, only } = options;

  if (only && only.length > 0) {
    const wanted = new Set(only);
    const fromMap = new Map(from.filter((s) => wanted.has(s.name)).map((s) => [s.name, s] as const));
    const toMap = new Map(to.filter((s) => wanted.has(s.name)).map((s) => [s.name, s] as const));
    const out: SymbolChange[] = [];
    for (const name of [...wanted].sort()) {
      const a = fromMap.get(name);
      const b = toMap.get(name);
      if (!a && !b) {
        out.push({ name, kind: "NOT_FOUND" });
      } else if (!a && b) {
        out.push({ name, kind: "ADDED", rva: b.rva, toRva: b.rva });
      } else if (a && !b) {
        out.push({ name, kind: "REMOVED", rva: a.rva, fromRva: a.rva });
      } else if (includeRva && a!.rva !== b!.rva) {
        out.push({
          name, kind: "MOVED",
          rva: b!.rva, fromRva: a!.rva, toRva: b!.rva,
          rvaDelta: b!.rva - a!.rva,
        });
      } else if (includeRva) {
        out.push({ name, kind: "UNCHANGED", rva: b!.rva, fromRva: a!.rva, toRva: b!.rva, rvaDelta: 0 });
      } else {
        // presence-only: the symbol exists in both builds. Reporting an RVA
        // here is what the flag exists to suppress.
        out.push({ name, kind: "UNCHANGED", rva: b!.rva });
      }
    }
    return out;
  }

  const out: SymbolChange[] = [];
  const fromNames = new Set(from.map((s) => s.name));
  const toNames = new Map(to.map((s) => [s.name, s] as const));
  for (const s of from) {
    if (!toNames.has(s.name)) {
      out.push(
        includeRva
          ? { name: s.name, kind: "REMOVED", fromRva: s.rva }
          : { name: s.name, kind: "REMOVED" },
      );
    }
  }
  for (const s of to) {
    if (!fromNames.has(s.name)) {
      out.push(
        includeRva
          ? { name: s.name, kind: "ADDED", rva: s.rva, toRva: s.rva }
          : { name: s.name, kind: "ADDED", rva: s.rva },
      );
    }
  }
  if (includeRva) {
    for (const s of to) {
      if (!fromNames.has(s.name)) continue;
      const before = from.find((f) => f.name === s.name)!;
      if (before.rva === s.rva) continue;
      out.push({
        name: s.name, kind: "MOVED",
        rva: s.rva, fromRva: before.rva, toRva: s.rva,
        rvaDelta: s.rva - before.rva,
      });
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
