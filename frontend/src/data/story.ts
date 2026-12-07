// Pure functions for tabs 1-3. Like select.ts: no definitions live here (every rate
// comes from the marts); only shares of the base year, sums across mart rows, and
// "which year was highest".

import { originatedDollars000s, type Dollars } from "./filters";
import type { LoanMixRow, YearlyRow } from "./types";

const share = (part: number | null, whole: number | null): number | null =>
  part === null || whole === null || whole === 0 ? null : part / whole;

// ---------- indexed to the from-year (tab 1) ----------

export interface IndexedPoint {
  year: number;
  dollars: number | null; // originated dollars as a share of the base year's (1 = same)
  applications: number | null; // Applications as a share of the base year's
}

/** Every year against `baseYear`. Empty when that year is not loaded. */
export const indexedTo = (yearly: YearlyRow[], baseYear: number, dollars: Dollars): IndexedPoint[] => {
  const base = yearly.find((row) => row.year === baseYear);
  if (!base) return [];
  return yearly.map((row) => ({
    year: row.year,
    dollars: share(originatedDollars000s(row, dollars), originatedDollars000s(base, dollars)),
    applications: share(row.applications, base.applications),
  }));
};

/** The point after the base year with the highest (or lowest) value of `key`. */
export const extremeAfter = (
  points: IndexedPoint[],
  baseYear: number,
  key: "dollars" | "applications",
  pick: "highest" | "lowest",
): { year: number; value: number } | null => {
  let found: { year: number; value: number } | null = null;
  for (const point of points) {
    const value = point[key];
    if (point.year <= baseYear || value === null) continue;
    if (found === null || (pick === "highest" ? value > found.value : value < found.value)) found = { year: point.year, value };
  }
  return found;
};

// ---------- loan purpose, in dollars (tab 3) ----------

export const PURPOSES = [
  { code: 1, key: "purchase", label: "Home purchase" },
  { code: 3, key: "refinance", label: "Refinancing" },
  { code: 2, key: "improvement", label: "Home improvement" },
] as const;

export type PurposeKey = (typeof PURPOSES)[number]["key"];

export type PurposeDollarsPoint = { year: number; total: number } & Record<PurposeKey, number> &
  Record<`${PurposeKey}Share`, number | null>;

/** Originated dollars (thousands) by loan purpose, per year, in the chosen dollars. */
export const dollarsByPurpose = (loanMix: LoanMixRow[], dollars: Dollars): PurposeDollarsPoint[] => {
  const byYear = new Map<number, Record<PurposeKey, number>>();
  for (const row of loanMix) {
    const purpose = PURPOSES.find((p) => p.code === row.loan_purpose_code);
    if (!purpose) continue;
    const totals = byYear.get(row.year) ?? { purchase: 0, refinance: 0, improvement: 0 };
    totals[purpose.key] += originatedDollars000s(row, dollars) ?? 0; // NULL dollars = nothing originated
    byYear.set(row.year, totals);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, totals]) => {
      const total = totals.purchase + totals.refinance + totals.improvement;
      return {
        year,
        total,
        ...totals,
        purchaseShare: share(totals.purchase, total),
        refinanceShare: share(totals.refinance, total),
        improvementShare: share(totals.improvement, total),
      };
    });
};
