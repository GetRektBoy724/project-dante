import { compareVersions } from "@dante/shared";

/**
 * Pure helpers for the symbol RVA view: the runs table renders each presence
 * interval as a group, with an explicit absence row between intervals, so
 * absence is visible rather than inherited from the previous run.
 */

export interface RvaRunRow {
  from: string;
  to: string;
  rva: number;
  section: string | number;
}

export interface PresenceRow {
  from: string;
  to: string;
}

export interface RunGroup {
  interval: PresenceRow;
  runs: RvaRunRow[];
}

export function groupRunsByPresence(runs: RvaRunRow[], presence: PresenceRow[]): RunGroup[] {
  return presence
    .map((interval) => ({
      interval,
      runs: runs.filter(
        (r) =>
          compareVersions(r.from, interval.from) >= 0 &&
          compareVersions(interval.to, r.to) >= 0,
      ),
    }))
    .filter((g) => g.runs.length > 0);
}

export function rvaHex(rva: number): string {
  return `0x${rva.toString(16)}`;
}
