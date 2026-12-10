// The one set of filters that drives every panel of the dashboard.

export type Measure = "dollars" | "applications" | "denialRate";

export interface DashboardFilters {
  year: number; // compared with the first year loaded, so never that one
  state: string | null; // a state_key, or null for the whole country
  measure: Measure; // what the map and ranking compare
}

/** The year every change is measured from: 2007, the last before the crisis. */
export const firstYear = (yearsLoaded: number[]): number => Math.min(...yearsLoaded);

/** What the page opens with, and what Reset returns to. */
export const defaultFilters = (yearsLoaded: number[]): DashboardFilters => ({
  year: Math.max(...yearsLoaded),
  state: null,
  measure: "dollars",
});
