// The dashboard's view model: the loaded data and the filters in, everything the page
// shows out (titles, numbers, chart series). Pure, so components only draw what it returns.

import { fmtCount, fmtMoney000s, fmtPercent } from "../data/format";
import type { ApplicantProfileRow, ClassifierPoolSwapRow, Dashboard, Forecast, StateLoanRow } from "../data/types";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import { firstYear, type DashboardFilters } from "./filters";
import { denialSplitPanel, forecastPanel, type DenialSplit, type ForecastPanel } from "./models";
import { buildStateChanges, type MapPanel, type Ranking } from "./stateChanges";
import { barely, capitalize, change, describeChange, inPlace, type Unit } from "./words";

export interface Headline {
  label: string;
  value: string;
  change: string;
}

/** A panel with a chart by year. `points` covers every loaded year, not only those up to the chosen one. */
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
  income: IncomePanel;
  backed: YearPanel<{ value: number }>;
  money: YearPanel<{ purchase: number; refinancing: number; improvement: number }>;
  forecast: ForecastPanel | null; // the last two: null until their results are loaded
  denialSplit: DenialSplit | null;
}

/** The files the page loads only when they are needed: null until then, or while they aren't published. */
export interface LaterData {
  stateLoans: StateLoanRow[] | null;
  forecast: Forecast | null;
  poolSwap: ClassifierPoolSwapRow[] | null;
}

/** Each income group's share turned down in the first year and the chosen one. */
export interface IncomePanel {
  title: string;
  subtitle: string;
  bands: { name: string; before: number; after: number }[]; // lowest income first
}

/** What the loan panels read, for one state or the whole country. A year has several rows, to add up. */
type LoanRow = Omit<StateLoanRow, "state_key">;

type YearRow = Counts & { year: number };

/** What every panel's words depend on. */
interface Period {
  from: number; // the first year
  to: number; // the chosen year
  where: string; // " in Florida", or nothing for the whole country
  nationalNote: string; // " Whole country only." when a state is chosen but the panel can't show it
}

const HEADLINES: { label: string; value: (row: Counts) => number; format: (value: number) => string; unit: Unit }[] = [
  { label: "Applications", value: (row) => row.applications, format: fmtCount, unit: "percent" },
  { label: "Loans made", value: (row) => row.originations, format: fmtCount, unit: "percent" },
  { label: "Turned down", value: denialRate, format: fmtPercent, unit: "points" },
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

/** The years with the lowest and highest values, from the first to the chosen one. */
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
      `${Math.round(before * 100)} of every 100 decided applications in ${from}, ${Math.round(after * 100)} in ${to}.` +
      (country ? " Dotted line: whole country." : ""),
    points: rows.map((row) => ({
      year: row.year,
      value: denialRate(row),
      ...(country && { country: denialRate(rowOf(country, row.year)) }),
    })),
  };
};

// The mart's order; its 0 is "Not reported", which is left out
const INCOME_BANDS = [
  { order: 1, name: "Under $50,000" },
  { order: 2, name: "$50,000 to $75,000" },
  { order: 3, name: "$75,000 to $100,000" },
  { order: 4, name: "$100,000 to $150,000" },
  { order: 5, name: "Over $150,000" },
];

const sum = <Row>(rows: Row[], value: (row: Row) => number): number =>
  rows.reduce((total, row) => total + value(row), 0);

const incomePanel = (profile: ApplicantProfileRow[], { from, to, nationalNote }: Period): IncomePanel => {
  const rate = (order: number, year: number) => {
    const rows = profile.filter((row) => row.year === year && row.income_band_order === order);
    return sum(rows, (row) => row.denials) / sum(rows, (row) => row.decided_applications);
  };
  const bands = INCOME_BANDS.filter(({ order }) => profile.some((row) => row.income_band_order === order)).map(
    ({ order, name }) => ({ name, before: rate(order, from), after: rate(order, to) }),
  );
  const [lowest, highest] = [bands[0], bands[bands.length - 1]];
  return {
    title: `Low earners were turned down ${(lowest.after / highest.after).toFixed(1)} times as often as high earners.`,
    subtitle:
      `Under $50,000 a year against over $150,000, in ${to}. ` +
      `In ${from} it was ${(lowest.before / highest.before).toFixed(1)} times.${nationalNote}`,
    bands,
  };
};

// loan_purpose_code
const HOME_PURCHASE = 1;
const HOME_IMPROVEMENT = 2;
const REFINANCING = 3;

const backedPanel = (loans: LoanRow[], years: number[], period: Period): View["backed"] => {
  const points = years.map((year) => {
    const purchases = loans.filter((row) => row.year === year && row.loan_purpose_code === HOME_PURCHASE);
    const backed = purchases.filter((row) => row.is_government_backed);
    return { year, value: sum(backed, (row) => row.originations) / sum(purchases, (row) => row.originations) };
  });
  const { from, to, where, nationalNote } = period;
  const { highest } = extremes(points, period);
  const peak =
    highest.year === from || highest.year === to ? "" : `, and peaked at ${fmtPercent(highest.value)} in ${highest.year}`;
  return {
    title: `The government backed ${fmtPercent(rowOf(points, to).value)} of home purchase loans${where} in ${to}.`,
    subtitle:
      `It was ${fmtPercent(rowOf(points, from).value)} in ${from}${peak}. ` +
      `Backed loans protect the lender if the buyer stops paying.${nationalNote}`,
    points,
  };
};

const moneyPanel = (loans: LoanRow[], years: number[], period: Period): View["money"] => {
  const lent = (year: number, purpose: number) =>
    sum(
      loans.filter((row) => row.year === year && row.loan_purpose_code === purpose),
      dollars,
    );
  const points = years.map((year) => ({
    year,
    purchase: lent(year, HOME_PURCHASE),
    refinancing: lent(year, REFINANCING),
    improvement: lent(year, HOME_IMPROVEMENT),
  }));
  const totals = points.map(({ year, purchase, refinancing, improvement }) => ({
    year,
    value: purchase + refinancing + improvement,
  }));
  const { lowest } = extremes(totals, period);
  const [before, after] = [rowOf(points, period.from), rowOf(points, period.to)];
  const buyers = describeChange(change(before.purchase, after.purchase, "percent"), "percent");
  const refinancing = describeChange(change(before.refinancing, after.refinancing, "percent"), "percent");
  return {
    title: `Lending to home buyers${period.where} ${buyers}. Refinancing ${refinancing}.`,
    subtitle:
      `Money lent per year. The lowest year was ${lowest.year}, at ${fmtMoney000s(lowest.value)}. ` +
      `Refinancing means swapping an old loan for a new one, usually when interest rates drop.${period.nationalNote}`,
    points,
  };
};

export const buildView = (data: Dashboard, filters: DashboardFilters, later: LaterData): View => {
  const { year: to, state } = filters;
  const from = firstYear(data.meta.years_loaded);
  const stateRows = data.stateYear.filter((row) => row.state_key === state).sort((a, b) => a.year - b.year);
  const rows: YearRow[] = state === null ? data.yearly : stateRows;
  const years = rows.map(({ year }) => year);
  const period: Period = { from, to, where: inPlace(stateRows[0]?.state_name), nationalNote: "" };
  // For a panel whose data has no states
  const nationalPeriod: Period = { from, to, where: "", nationalNote: state === null ? "" : " Whole country only." };

  // The loan panels follow the state once the states' loans are there
  const [loans, loansPeriod] =
    state !== null && later.stateLoans !== null
      ? [later.stateLoans.filter((row) => row.state_key === state), period]
      : [data.loanMix, nationalPeriod];

  return {
    headlines: headlineNumbers(rows, period),
    ...buildStateChanges(data, filters),
    applications: applicationsPanel(rows, period),
    turnedDown: turnedDownPanel(rows, state === null ? null : data.yearly, period),
    income: incomePanel(data.applicantProfile, nationalPeriod),
    backed: backedPanel(loans, years, loansPeriod),
    money: moneyPanel(loans, years, loansPeriod),
    forecast: later.forecast && forecastPanel(later.forecast, nationalPeriod.nationalNote),
    denialSplit: later.poolSwap && denialSplitPanel(later.poolSwap, to, nationalPeriod.nationalNote),
  };
};
