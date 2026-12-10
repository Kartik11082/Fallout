// Reading the measures off a mart row. Rates come from counts, never from averaging rates.

import type { FunnelColumns } from "../data/types";

export type Counts = Pick<
  FunnelColumns,
  "applications" | "originations" | "denials" | "decided_applications" | "originated_amount_real_000s"
>;

export const dollars = (row: Pick<Counts, "originated_amount_real_000s">): number => row.originated_amount_real_000s ?? 0; // null: nothing was lent
export const denialRate = (row: Counts): number => row.denials / row.decided_applications;

/** The row for a year. Every year the slider offers is loaded, so a missing one is a bug. */
export const rowOf = <Row extends { year: number }>(rows: Row[], year: number): Row => {
  const row = rows.find((candidate) => candidate.year === year);
  if (row === undefined) throw new Error(`no data for ${year}`);
  return row;
};
