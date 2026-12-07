// The filters every tab shares. They live in App and are passed down as props, so
// every chart on a tab reads the same slice and the numbers agree.
//
// Only filters that every S2 tab can honor are here. There is no state filter:
// loan mix, applicant profile and lender concentration have no state column.
// States are compared side by side instead (S2 step 5).

import type { FunnelColumns } from "./types";
import { ALL_YEARS } from "./select";

export type Dollars = "real" | "nominal";

export interface Filters {
  dollars: Dollars; // real = 2017 prices (the default, D28); nominal = as reported
  years: [number, number]; // inclusive range for trend charts
}

export const DEFAULT_FILTERS: Filters = {
  dollars: "real",
  years: [ALL_YEARS[0], ALL_YEARS[ALL_YEARS.length - 1]],
};

/** Originated dollars (thousands) in the chosen terms. */
export const originatedDollars000s = (row: FunnelColumns, dollars: Dollars): number | null =>
  dollars === "real" ? row.originated_amount_real_000s : row.originated_amount_000s;

export const dollarsLabel = (dollars: Dollars): string =>
  dollars === "real" ? "in 2017 dollars (adjusted for inflation)" : "in each year's dollars (not adjusted for inflation)";

/** Keep the rows whose year is inside the chosen range. */
export const withinYears = <T extends { year: number }>(rows: T[], [from, to]: [number, number]): T[] =>
  rows.filter((row) => row.year >= from && row.year <= to);

/** For sentences: "adjusted for inflation" or "not adjusted for inflation". */
export const inflationNote = (dollars: Dollars): string =>
  dollars === "real" ? "adjusted for inflation" : "not adjusted for inflation";
