// Pure functions for chapter 5, the map, and the two-state comparison. Every state is
// compared with itself: a later year as a share of the same state's earlier year.

import { originatedDollars000s, type Dollars } from "./filters";
import { isStateOrDC } from "./select";
import type { StateYearRow } from "./types";

const share = (part: number | null, whole: number | null): number | null =>
  part === null || whole === null || whole === 0 ? null : part / whole;

export interface StateChange {
  stateKey: string;
  name: string;
  abbr: string;
  dollars: number | null; // money lent in yearB as a share of yearA
  applications: number | null; // applications in yearB as a share of yearA
}

/** The 50 states and DC: yearB against yearA. */
export const stateChanges = (rows: StateYearRow[], yearA: number, yearB: number, dollars: Dollars): StateChange[] => {
  const before = new Map(rows.filter((row) => row.year === yearA && isStateOrDC(row.state_key)).map((row) => [row.state_key, row]));
  return rows
    .filter((row) => row.year === yearB && before.has(row.state_key))
    .map((row) => {
      const base = before.get(row.state_key)!;
      return {
        stateKey: row.state_key,
        name: row.state_name,
        abbr: row.state_abbr ?? row.state_key,
        dollars: share(originatedDollars000s(row, dollars), originatedDollars000s(base, dollars)),
        applications: share(row.applications, base.applications),
      };
    })
    .sort((a, b) => (b.dollars ?? 0) - (a.dollars ?? 0));
};

/** Map classes for "share of the earlier year", lightest = furthest below it. */
export const MAP_BINS = [
  { below: 0.6, label: "Under 60%", color: "var(--color-map-1)" },
  { below: 0.8, label: "60% to 80%", color: "var(--color-map-2)" },
  { below: 0.95, label: "80% to 95%", color: "var(--color-map-3)" },
  { below: Infinity, label: "95% or more", color: "var(--color-map-4)" },
] as const;

export const binColor = (value: number): string => MAP_BINS.find((bin) => value < bin.below)!.color;

export interface StatePairPoint {
  year: number;
  aDollars: number | null;
  bDollars: number | null;
  aApplications: number | null;
  bApplications: number | null;
}

/** Two states, every year, each as a share of its own 2007. */
export const statePair = (rows: StateYearRow[], keyA: string, keyB: string, baseYear: number, dollars: Dollars): StatePairPoint[] => {
  const series = (key: string) => {
    const own = rows.filter((row) => row.state_key === key);
    const base = own.find((row) => row.year === baseYear);
    return new Map(
      own.map((row) => [
        row.year,
        {
          dollars: share(originatedDollars000s(row, dollars), base ? originatedDollars000s(base, dollars) : null),
          applications: share(row.applications, base?.applications ?? null),
        },
      ]),
    );
  };
  const a = series(keyA);
  const b = series(keyB);
  return [...a.keys()]
    .sort((x, y) => x - y)
    .map((year) => ({
      year,
      aDollars: a.get(year)?.dollars ?? null,
      bDollars: b.get(year)?.dollars ?? null,
      aApplications: a.get(year)?.applications ?? null,
      bApplications: b.get(year)?.applications ?? null,
    }));
};
