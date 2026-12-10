// The dashboard's view model: the loaded data and the filters in, everything the page
// shows out (titles, numbers, chart series). Pure, so components only draw what it returns.

import { fmtCount, fmtMoney000s, fmtRate } from "../data/format";
import type { Dashboard } from "../data/types";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import type { DashboardFilters } from "./filters";
import { buildStateChanges, type MapPanel, type Ranking } from "./stateChanges";
import { capitalize, change, describeChange, inPlace, type Unit } from "./words";

export interface Headline {
  label: string;
  value: string;
  change: string;
}

export interface View {
  headlines: Headline[];
  map: MapPanel;
  ranking: { bottom: Ranking; top: Ranking };
}

const pct = (rate: number): string => fmtRate(rate, 0);

const HEADLINES: { label: string; value: (row: Counts) => number; format: (value: number) => string; unit: Unit }[] = [
  { label: "Applications", value: (row) => row.applications, format: fmtCount, unit: "percent" },
  { label: "Loans made", value: (row) => row.originations, format: fmtCount, unit: "percent" },
  { label: "Turned down", value: denialRate, format: pct, unit: "points" },
  { label: "Money lent", value: dollars, format: fmtMoney000s, unit: "percent" },
];

export const buildView = (data: Dashboard, filters: DashboardFilters): View => {
  const { years: [from, to], state } = filters;
  const rows: (Counts & { year: number })[] = state === null ? data.yearly : data.stateYear.filter((row) => row.state_key === state);
  const [first, last] = [rowOf(rows, from), rowOf(rows, to)];
  const where = inPlace(data.stateYear.find((row) => row.state_key === state)?.state_name);

  const headlines = HEADLINES.map(({ label, value, format, unit }) => ({
    label: `${label}${where}, ${to}`,
    value: format(value(last)),
    change: `${capitalize(describeChange(change(value(first), value(last), unit), unit))} since ${from}`,
  }));

  return { headlines, ...buildStateChanges(data, filters) };
};
