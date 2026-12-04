/**
 * Release grouping, kept pure: the corpus already publishes `family` and
 * `osname` per build, so grouping is navigation over existing data.
 */
export interface ReleaseGroup {
  family: string;
  osname: string;
  builds: string[];
  /** First build of the line, e.g. 10.0.14393.0 */
  base: string;
  /** Newest build of the line. */
  newest: string;
}

export interface ReleaseBuild {
  buildnumber: string;
  family: string;
  osname: string;
}

export function compareBuild(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** One group per (family, release), ordered by base build. */
export function releaseGroups(builds: readonly ReleaseBuild[]): ReleaseGroup[] {
  const map = new Map<string, ReleaseGroup>();
  for (const b of builds) {
    const key = `${b.family}\u0000${b.osname}`;
    const g = map.get(key) ?? {
      family: b.family,
      osname: b.osname,
      builds: [],
      base: b.buildnumber,
      newest: b.buildnumber,
    };
    g.builds.push(b.buildnumber);
    if (compareBuild(b.buildnumber, g.base) < 0) g.base = b.buildnumber;
    if (compareBuild(b.buildnumber, g.newest) > 0) g.newest = b.buildnumber;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => compareBuild(a.base, b.base));
}

/**
 * The invariant that keeps grouping honest: every build in a release shares
 * its base build number. A build labelled with the wrong release would land
 * among strangers and silently inflate that line's count.
 */
export function releaseInvariant(groups: readonly ReleaseGroup[]): string[] {
  const problems: string[] = [];
  for (const g of groups) {
    const base = g.base.split(".").slice(0, 3).join(".");
    for (const v of g.builds) {
      if (v.split(".").slice(0, 3).join(".") !== base) {
        problems.push(`${g.family} ${g.osname}: ${v} is not ${base}`);
      }
    }
  }
  return problems;
}
