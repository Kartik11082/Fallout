// Shared constants and small helpers about years and states.
// No definitions live here: every rate comes from the marts (dbt's funnel macro).

export const BASE_YEAR = 2007; // the pre-crisis baseline
export const ALL_YEARS = Array.from({ length: 11 }, (_, i) => 2007 + i);

export const missingYears = (loaded: number[], wanted: number[] = ALL_YEARS): number[] =>
  wanted.filter((year) => !loaded.includes(year));

/** The 50 states and DC. Leaves out "NA" (no state reported) and the territories. */
export const isStateOrDC = (stateKey: string): boolean => /^\d{2}$/.test(stateKey) && Number(stateKey) <= 56;
