// The dashboard's view model: the loaded data and the filters in, everything the page
// shows out (titles, numbers, chart series). Pure, so components only draw what it returns.
//
// Rates are always recomputed from summed counts, never averaged.

import { fmtCount, fmtMoney000s, fmtRate } from "../data/format";
import type { Dashboard, FunnelColumns } from "../data/types";
import type { DashboardFilters } from "./filters";
import { capitalize, change, describeChange, placeName, type Unit } from "./words";

export interface Headline {
  label: string;
  value: string;
  change: string;
}

export interface View {
  headlines: Headline[];
}

type Counts = Pick<FunnelColumns, "applications" | "originations" | "denials" | "decided_applications" | "originated_amount_real_000s">;

const pct = (rate: number): string => fmtRate(rate, 0);
const dollars = (row: Counts): number => row.originated_amount_real_000s ?? 0; // null: nothing was lent
const denialRate = (row: Counts): number => row.denials / row.decided_applications;

const HEADLINES: { label: string; value: (row: Counts) => number; format: (value: number) => string; unit: Unit }[] = [
  { label: "Applications", value: (row) => row.applications, format: fmtCount, unit: "percent" },
  { label: "Loans made", value: (row) => row.originations, format: fmtCount, unit: "percent" },
  { label: "Turned down", value: denialRate, format: pct, unit: "points" },
  { label: "Money lent", value: dollars, format: fmtMoney000s, unit: "percent" },
];

/** The row for a year. Every year the slider offers is loaded, so a missing one is a bug. */
const rowOf = <Row extends { year: number }>(rows: Row[], year: number): Row => {
  const row = rows.find((candidate) => candidate.year === year);
  if (row === undefined) throw new Error(`no data for ${year}`);
  return row;
};

export const buildView = (data: Dashboard, { years: [from, to], state }: DashboardFilters): View => {
  const rows: (Counts & { year: number })[] = state === null ? data.yearly : data.stateYear.filter((row) => row.state_key === state);
  const [first, last] = [rowOf(rows, from), rowOf(rows, to)];
  const name = data.stateYear.find((row) => row.state_key === state)?.state_name;
  const inPlace = name === undefined ? "" : ` in ${placeName(name)}`;

  const headlines = HEADLINES.map(({ label, value, format, unit }) => ({
    label: `${label}${inPlace}, ${to}`,
    value: format(value(last)),
    change: `${capitalize(describeChange(change(value(first), value(last), unit), unit))} since ${from}`,
  }));

  return { headlines };
};
