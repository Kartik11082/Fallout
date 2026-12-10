// The dashboard's view model: the loaded data and the filters in, everything the page
// shows out (titles, numbers, chart series). Pure, so components only draw what it returns.

import { fmtCount, fmtMoney000s, fmtPercent } from "../data/format";
import type { ApplicantProfileRow, Dashboard, StateLoanRow } from "../data/types";
import { denialsConclusion, helpConclusion, moneyConclusion } from "./conclusions";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import { firstYear, type DashboardFilters } from "./filters";
import { buildStateChanges, type MapPanel, type Ranking } from "./stateChanges";
import { capitalize, change, describeChange, inPlace, type Conclusion, type Unit } from "./words";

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
  conclusions: { map: Conclusion; denials: Conclusion; help: Conclusion; money: Conclusion };
  map: MapPanel;
  ranking: { bottom: Ranking; top: Ranking };
  applications: YearPanel<{ value: number }>;
  turnedDown: YearPanel<{ value: number; country?: number }>; // country: only when a state is chosen
  income: IncomePanel;
  backed: YearPanel<{ value: number }>;
  money: YearPanel<{ purchase: number; refinancing: number; improvement: number }>;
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
export interface Period {
  from: number; // the first year
  to: number; // the chosen year
  where: string; // " in Florida", nothing for the whole country, or " nationwide" when a state is chosen but the panel can't show it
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
  return {
    title: `Applications${period.where}`,
    subtitle: `Highest in ${highest.year} at ${fmtCount(highest.value)}, lowest in ${lowest.year} at ${fmtCount(lowest.value)}.`,
    points,
  };
};

const turnedDownPanel = (rows: YearRow[], country: YearRow[] | null, { from, to, where }: Period): View["turnedDown"] => {
  const [before, after] = [denialRate(rowOf(rows, from)), denialRate(rowOf(rows, to))];
  return {
    title: `Share turned down${where}`,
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

const incomePanel = (profile: ApplicantProfileRow[], { from, to, where }: Period): IncomePanel => {
  const rate = (order: number, year: number) => {
    const rows = profile.filter((row) => row.year === year && row.income_band_order === order);
    return sum(rows, (row) => row.denials) / sum(rows, (row) => row.decided_applications);
  };
  const bands = INCOME_BANDS.filter(({ order }) => profile.some((row) => row.income_band_order === order)).map(
    ({ order, name }) => ({ name, before: rate(order, from), after: rate(order, to) }),
  );
  return {
    title: `Share turned down${where}, by yearly income`,
    subtitle: "Low earners: under $50,000 a year. High earners: over $150,000.",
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
  const { from, to, where } = period;
  const { highest } = extremes(points, period);
  const peak =
    highest.year === from || highest.year === to ? "" : `, with a peak of ${fmtPercent(highest.value)} in ${highest.year}`;
  return {
    title: `Home purchase loans the government backed${where}`,
    subtitle:
      `${fmtPercent(rowOf(points, from).value)} in ${from}${peak}. ` +
      "Backed loans protect the lender if the buyer stops paying.",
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
  return {
    title: `Money lent${period.where}, by purpose`,
    subtitle:
      `The lowest year was ${lowest.year}, at ${fmtMoney000s(lowest.value)}. ` +
      "Refinancing means swapping an old loan for a new one, usually when interest rates drop.",
    points,
  };
};

/** `stateLoans`: null until a state is chosen and they are loaded, or while they aren't published. */
export const buildView = (data: Dashboard, filters: DashboardFilters, stateLoans: StateLoanRow[] | null): View => {
  const { year: to, state } = filters;
  const from = firstYear(data.meta.years_loaded);
  const stateRows = data.stateYear.filter((row) => row.state_key === state).sort((a, b) => a.year - b.year);
  const rows: YearRow[] = state === null ? data.yearly : stateRows;
  const years = rows.map(({ year }) => year);
  const period: Period = { from, to, where: inPlace(stateRows[0]?.state_name) };
  // For a panel whose data has no states
  const nationalPeriod: Period = { from, to, where: state === null ? "" : " nationwide" };

  // The loan panels follow the state once the states' loans are there
  const [loans, loansPeriod] =
    state !== null && stateLoans !== null
      ? [stateLoans.filter((row) => row.state_key === state), period]
      : [data.loanMix, nationalPeriod];

  const { conclusion: mapConclusion, map, ranking } = buildStateChanges(data, filters);
  const applications = applicationsPanel(rows, period);
  const turnedDown = turnedDownPanel(rows, state === null ? null : data.yearly, period);
  const income = incomePanel(data.applicantProfile, nationalPeriod);
  const backed = backedPanel(loans, years, loansPeriod);
  const money = moneyPanel(loans, years, loansPeriod);

  return {
    headlines: headlineNumbers(rows, period),
    conclusions: {
      map: mapConclusion,
      denials: denialsConclusion(applications.points, turnedDown.points, period),
      help: helpConclusion(income.bands, nationalPeriod, backed.points, loansPeriod),
      money: moneyConclusion(money.points, loansPeriod),
    },
    map,
    ranking,
    applications,
    turnedDown,
    income,
    backed,
    money,
  };
};
