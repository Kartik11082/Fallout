// Pure functions that turn mart rows into what a chart or card shows.
// No definitions live here: every rate comes from the marts (dbt's funnel macro).
// What does live here: sums and shares across mart rows, and "is this year loaded?".

import type { ErasRow, LoanMixRow, StateYearRow, YearlyRow } from "./types";

export const BASE_YEAR = 2007; // the pre-crisis baseline
export const CRISIS_WINDOW: [number, number] = [2008, 2010]; // same as dbt's story_eras
export const ALL_YEARS = Array.from({ length: 11 }, (_, i) => 2007 + i);

export const missingYears = (loaded: number[], wanted: number[] = ALL_YEARS): number[] =>
  wanted.filter((year) => !loaded.includes(year));

export const inRange = (year: number, [from, to]: [number, number]): boolean => year >= from && year <= to;

// ---------- the funnel, one point per year ----------

export interface FunnelPoint {
  year: number;
  applications: number;
  originations: number;
  gap: number; // applications that did not become a loan
  originationRate: number | null;
  denialRate: number | null;
  approvalRate: number | null;
}

export const funnelSeries = (yearly: YearlyRow[]): FunnelPoint[] =>
  yearly.map((row) => ({
    year: row.year,
    applications: row.applications,
    originations: row.originations,
    gap: Math.max(row.applications - row.originations, 0),
    originationRate: row.origination_rate,
    denialRate: row.denial_rate,
    approvalRate: row.approval_rate,
  }));

// ---------- loan type and purpose: shares of ORIGINATIONS ----------

const groupByYear = <T extends { year: number }>(rows: T[]): Map<number, T[]> => {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    groups.set(row.year, [...(groups.get(row.year) ?? []), row]);
  }
  return new Map([...groups.entries()].sort(([a], [b]) => a - b));
};

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

export interface LoanTypePoint {
  year: number;
  originations: number;
  govtBacked: number;
  conventional: number;
  govtShare: number | null; // of originations
  conventionalShare: number | null;
  govtAmount000s: number;
  conventionalAmount000s: number;
  govtAmountShare: number | null; // of originated dollars
}

export const loanTypeSeries = (loanMix: LoanMixRow[]): LoanTypePoint[] =>
  [...groupByYear(loanMix).entries()].map(([year, rows]) => {
    const govt = rows.filter((row) => row.is_government_backed);
    const conv = rows.filter((row) => !row.is_government_backed);
    const originations = sum(rows.map((row) => row.originations));
    const govtBacked = sum(govt.map((row) => row.originations));
    const govtAmount000s = sum(govt.map((row) => row.originated_amount_000s ?? 0));
    const conventionalAmount000s = sum(conv.map((row) => row.originated_amount_000s ?? 0));
    return {
      year,
      originations,
      govtBacked,
      conventional: originations - govtBacked,
      govtShare: share(govtBacked, originations),
      conventionalShare: share(originations - govtBacked, originations),
      govtAmount000s,
      conventionalAmount000s,
      govtAmountShare: share(govtAmount000s, govtAmount000s + conventionalAmount000s),
    };
  });

export interface PurposePoint {
  year: number;
  purchase: number;
  improvement: number;
  refinance: number;
  purchaseShare: number | null; // of originations
  improvementShare: number | null;
  refinanceShare: number | null;
}

export const purposeSeries = (loanMix: LoanMixRow[]): PurposePoint[] =>
  [...groupByYear(loanMix).entries()].map(([year, rows]) => {
    const count = (code: number) =>
      sum(rows.filter((row) => row.loan_purpose_code === code).map((row) => row.originations));
    const purchase = count(1);
    const improvement = count(2);
    const refinance = count(3);
    const total = purchase + improvement + refinance;
    return {
      year,
      purchase,
      improvement,
      refinance,
      purchaseShare: share(purchase, total),
      improvementShare: share(improvement, total),
      refinanceShare: share(refinance, total),
    };
  });

/** The loan purpose or loan type with the most originations in a year. */
export const largestBy = (
  loanMix: LoanMixRow[],
  year: number,
  key: "loan_purpose_label" | "loan_type_label",
): { label: string; share: number | null } | null => {
  const rows = loanMix.filter((row) => row.year === year);
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row[key], (totals.get(row[key]) ?? 0) + row.originations);
  }
  const all = sum([...totals.values()]);
  const [label, count] = [...totals.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  return label === undefined ? null : { label, share: share(count, all) };
};

// ---------- states ----------

/** The 50 states and DC. Leaves out "NA" (no state reported) and the territories. */
export const isStateOrDC = (stateKey: string): boolean => /^\d{2}$/.test(stateKey) && Number(stateKey) <= 56;

export interface StatePoint {
  stateKey: string;
  abbr: string;
  name: string;
  applications: number;
  originations: number;
  denialRate: number | null;
  originationRate: number | null;
}

export const statesForYear = (stateYear: StateYearRow[], year: number): StatePoint[] =>
  stateYear
    .filter((row) => row.year === year && isStateOrDC(row.state_key))
    .map((row) => ({
      stateKey: row.state_key,
      abbr: row.state_abbr ?? row.state_key,
      name: row.state_name,
      applications: row.applications,
      originations: row.originations,
      denialRate: row.denial_rate,
      originationRate: row.origination_rate,
    }));

/** Applications in the year that left out the map: no state reported, or a territory. */
export const applicationsOffMap = (stateYear: StateYearRow[], year: number): number =>
  sum(stateYear.filter((row) => row.year === year && !isStateOrDC(row.state_key)).map((row) => row.applications));

/** Originations in `year` as a share of the same state's originations in 2007. */
export const recoveryIndex = (stateYear: StateYearRow[], year: number): Map<string, number> | null => {
  const base = new Map(
    stateYear.filter((row) => row.year === BASE_YEAR && isStateOrDC(row.state_key)).map((row) => [row.state_key, row.originations]),
  );
  if (base.size === 0) return null; // 2007 not loaded
  const index = new Map<string, number>();
  for (const row of stateYear) {
    const before = base.get(row.state_key);
    if (row.year === year && before) index.set(row.state_key, row.originations / before);
  }
  return index.size > 0 ? index : null;
};

export interface Ranked {
  stateKey: string;
  name: string;
  value: number;
}

/** Highest and lowest `n` states for a metric. States with no value are left out. */
export const rankStates = (values: Map<string, number>, names: Map<string, string>, n = 5) => {
  const ranked: Ranked[] = [...values.entries()]
    .map(([stateKey, value]) => ({ stateKey, name: names.get(stateKey) ?? stateKey, value }))
    .sort((a, b) => b.value - a.value);
  return { highest: ranked.slice(0, n), lowest: ranked.slice(-n).reverse() };
};

/** Cut points that split the values into three equal-sized groups (terciles). */
export const tercileCuts = (values: number[]): [number, number] | null => {
  if (values.length < 3) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return [sorted[Math.floor(sorted.length / 3)], sorted[Math.floor((2 * sorted.length) / 3)]];
};

// ---------- the crisis, as far as the loaded years can tell it ----------

export interface CrisisSummary {
  peakApplications: { year: number; value: number } | null; // highest among LOADED years
  floor: { year: number; rate: number } | null; // from dbt's story_eras
  recoveryYear: number | null;
  baseRate: number | null; // 2007 Origination Rate, if 2007 is loaded
  dropPp: number | null; // 2007 -> floor, percentage points
}

export const crisisSummary = (yearly: YearlyRow[], eras: ErasRow): CrisisSummary => {
  const peak = [...yearly].sort((a, b) => b.applications - a.applications)[0];
  const base = yearly.find((row) => row.year === BASE_YEAR)?.origination_rate ?? null;
  const floor =
    eras.floor_year !== null && eras.floor_origination_rate !== null
      ? { year: eras.floor_year, rate: eras.floor_origination_rate }
      : null;
  return {
    peakApplications: peak ? { year: peak.year, value: peak.applications } : null,
    floor,
    recoveryYear: eras.recovery_year,
    baseRate: base,
    dropPp: base !== null && floor !== null ? (floor.rate - base) * 100 : null,
  };
};
