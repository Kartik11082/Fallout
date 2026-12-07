// Pure functions for chapter 4, who stayed. Sums across mart rows only: a turn-down
// rate summed over loan-size bands uses the marts' own definition, denials divided
// by decided applications.

import type { ApplicantProfileRow } from "./types";

const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

// ---------- applicants by income ----------

export interface IncomeBandPoint {
  order: number;
  band: string;
  applications: number;
  applicationShare: number | null; // of the year's applications
  denialRate: number | null; // denials / decided applications
}

/** One year's applicants by income band, summed over the loan-size bands. */
export const incomeBands = (profile: ApplicantProfileRow[], year: number): IncomeBandPoint[] => {
  const bands = new Map<number, { band: string; applications: number; denials: number; decided: number }>();
  for (const row of profile.filter((r) => r.year === year)) {
    const totals = bands.get(row.income_band_order) ?? { band: row.income_band, applications: 0, denials: 0, decided: 0 };
    totals.applications += row.applications;
    totals.denials += row.denials;
    totals.decided += row.decided_applications;
    bands.set(row.income_band_order, totals);
  }
  const all = [...bands.values()].reduce((total, b) => total + b.applications, 0);
  // "Not reported" (order 0) goes last: it is not a step on the income scale
  return [...bands.entries()]
    .sort(([a], [b]) => (a === 0 ? 99 : a) - (b === 0 ? 99 : b))
    .map(([order, b]) => ({
      order,
      band: b.band,
      applications: b.applications,
      applicationShare: share(b.applications, all),
      denialRate: share(b.denials, b.decided),
    }));
};

export interface IncomeComparePoint {
  band: string;
  a: number | null;
  b: number | null;
}

/** The same measure for two years, side by side, one row per income band. */
export const compareIncomeBands = (
  profile: ApplicantProfileRow[],
  yearA: number,
  yearB: number,
  measure: "applicationShare" | "denialRate",
): IncomeComparePoint[] => {
  const b = new Map(incomeBands(profile, yearB).map((point) => [point.order, point]));
  return incomeBands(profile, yearA).map((point) => ({
    band: point.band,
    a: point[measure],
    b: b.get(point.order)?.[measure] ?? null,
  }));
};
