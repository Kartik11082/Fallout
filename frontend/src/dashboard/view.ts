// The dashboard's view model: the loaded data and the filters in, everything the page
// shows out (titles, numbers, chart series). Pure, so components only draw what it returns.

import { fmtCount, fmtMoney000s, fmtRate } from "../data/format";
import type { Dashboard } from "../data/types";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import type { DashboardFilters } from "./filters";
import { buildStateChanges, type MapPanel, type Ranking } from "./stateChanges";
import { barely, capitalize, change, describeChange, inPlace, type Unit } from "./words";

export interface Headline {
  label: string;
  value: string;
  change: string;
}

/** A panel with a chart by year. `points` covers every loaded year, not only the chosen ones. */
export interface YearPanel<Point> {
  title: string;
  subtitle: string;
  points: ({ year: number } & Point)[];
}

export interface View {
  headlines: Headline[];
  map: MapPanel;
  ranking: { bottom: Ranking; top: Ranking };
  applications: YearPanel<{ value: number }>;
  turnedDown: YearPanel<{ value: number; country?: number }>; // country: only when a state is chosen
}

type YearRow = Counts & { year: number };

/** What every panel's words depend on. */
interface Period {
  from: number;
  to: number;
  where: string; // " in Florida", or nothing for the whole country
}

const pct = (rate: number): string => fmtRate(rate, 0);

const HEADLINES: { label: string; value: (row: Counts) => number; format: (value: number) => string; unit: Unit }[] = [
  { label: "Applications", value: (row) => row.applications, format: fmtCount, unit: "percent" },
  { label: "Loans made", value: (row) => row.originations, format: fmtCount, unit: "percent" },
  { label: "Turned down", value: denialRate, format: pct, unit: "points" },
  { label: "Money lent", value: dollars, format: fmtMoney000s, unit: "percent" },
];

const headlineNumbers = (rows: YearRow[], { from, to, where }: Period): Headline[] =>
  HEADLINES.map(({ label, value, format, unit }) => {
    const [before, after] = [value(rowOf(rows, from)), value(rowOf(rows, to))];
    return {
      label: `${label}${where}, ${to}`,
      value: format(after),
      change: `${capitalize(describeChange(change(before, after, unit), unit))} since ${from}`,
    };
  });

/** The years with the lowest and highest values, between the chosen ones. */
const extremes = (points: { year: number; value: number }[], { from, to }: Period) => {
  const chosen = points.filter(({ year }) => year >= from && year <= to).sort((a, b) => a.value - b.value);
  return { lowest: chosen[0], highest: chosen[chosen.length - 1] };
};

const applicationsPanel = (rows: YearRow[], period: Period): View["applications"] => {
  const points = rows.map((row) => ({ year: row.year, value: row.applications }));
  const { lowest, highest } = extremes(points, period);
  const moved = change(rowOf(points, period.from).value, rowOf(points, period.to).value, "percent");
  return {
    title: `Applications${period.where} ${describeChange(moved, "percent")}.`,
    subtitle: `Highest in ${highest.year} at ${fmtCount(highest.value)}, lowest in ${lowest.year} at ${fmtCount(lowest.value)}.`,
    points,
  };
};

const turnedDownPanel = (rows: YearRow[], country: YearRow[] | null, { from, to, where }: Period): View["turnedDown"] => {
  const [before, after] = [denialRate(rowOf(rows, from)), denialRate(rowOf(rows, to))];
  const moved = change(before, after, "points");
  const share = barely(moved) ? "about the same" : moved < 0 ? "a smaller" : "a bigger";
  return {
    title: `Lenders${where} turned down ${share} share of applications.`,
    subtitle:
      `${Math.round(before * 100)} of every 100 applications in ${from}, ${Math.round(after * 100)} in ${to}.` +
      (country ? " Dotted line: whole country." : ""),
    points: rows.map((row) => ({
      year: row.year,
      value: denialRate(row),
      ...(country && { country: denialRate(rowOf(country, row.year)) }),
    })),
  };
};

export const buildView = (data: Dashboard, filters: DashboardFilters): View => {
  const { years: [from, to], state } = filters;
  const stateRows = data.stateYear.filter((row) => row.state_key === state).sort((a, b) => a.year - b.year);
  const rows: YearRow[] = state === null ? data.yearly : stateRows;
  const period = { from, to, where: inPlace(stateRows[0]?.state_name) };

  return {
    headlines: headlineNumbers(rows, period),
    ...buildStateChanges(data, filters),
    applications: applicationsPanel(rows, period),
    turnedDown: turnedDownPanel(rows, state === null ? null : data.yearly, period),
  };
};
