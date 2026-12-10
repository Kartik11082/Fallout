// The one set of filters that drives every panel of the dashboard.

export type Measure = "dollars" | "applications" | "denialRate";

export interface DashboardFilters {
  years: [number, number]; // "from" and "to", at least one year apart
  state: string | null; // a state_key, or null for the whole country
  measure: Measure; // what the map and ranking compare
}

/** What the page opens with, and what Reset returns to. */
export const defaultFilters = (yearsLoaded: number[]): DashboardFilters => ({
  years: [Math.min(...yearsLoaded), Math.max(...yearsLoaded)],
  state: null,
  measure: "dollars",
});
