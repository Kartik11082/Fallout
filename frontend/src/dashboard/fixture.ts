// A small, made-up dashboard for the view model's tests: three years, the country and
// a few states. The numbers are chosen so that every expected text can be worked out by hand.
import type {
  ApplicantProfileRow,
  ClassifierDriftRow,
  ClassifierFamily,
  ClassifierPoolSwapRow,
  Dashboard,
  Forecast,
  ForecastBacktestRow,
  ForecastModel,
  ForecastScoresRow,
  FunnelColumns,
  LoanMixRow,
  ModelSelectionRow,
  StateLoanRow,
  StateYearRow,
  YearlyRow,
} from "../data/types";

export const florida = "12";
export const northDakota = "38";
export const ohio = "39";
export const dc = "11";
export const puertoRico = "72";

interface Funnel {
  applications: number;
  decided: number;
  denials: number;
  originations: number;
  dollars: number; // Real Dollars, in thousands
}

// The view model reads only these columns of a mart row
const funnel = ({ applications, decided, denials, originations, dollars }: Funnel) =>
  ({
    applications,
    decided_applications: decided,
    denials,
    denial_rate: denials / decided,
    originations,
    originated_amount_real_000s: dollars,
  }) as FunnelColumns;

const country = (year: number, values: Funnel): YearlyRow => ({ year, ...funnel(values) });

const state = (year: number, key: string, name: string, values: Funnel): StateYearRow => ({
  year,
  state_key: key,
  state_abbr: null,
  state_name: name,
  ...funnel(values),
});

const incomeBand = (year: number, order: number, name: string, denials: number, decided: number): ApplicantProfileRow =>
  ({ year, income_band_order: order, income_band: name, denials, decided_applications: decided }) as ApplicantProfileRow;

const loans = (year: number, purpose: number, backed: boolean, originations: number, dollars: number): LoanMixRow =>
  ({
    year,
    loan_purpose_code: purpose,
    is_government_backed: backed,
    originations,
    originated_amount_real_000s: dollars,
  }) as LoanMixRow;

/** Loans by state: Florida's, with two rows for its government-backed home purchases, and one of Ohio's. */
export const stateLoans = (): StateLoanRow[] => [
  ...[
    loans(2007, 1, false, 93, 98_000_000), loans(2007, 1, true, 3, 1_000_000), loans(2007, 1, true, 4, 1_000_000),
    loans(2008, 1, false, 50, 60_000_000), loans(2008, 1, true, 50, 40_000_000),
    loans(2009, 1, false, 66, 70_000_000), loans(2009, 1, true, 34, 24_000_000),
    loans(2007, 3, false, 80, 100_000_000), loans(2008, 3, false, 70, 50_000_000), loans(2009, 3, false, 60, 37_000_000),
  ].map((row) => ({ ...row, state_key: florida })),
  { ...loans(2009, 1, false, 900, 900_000_000), state_key: ohio },
];

/** One-year-ahead national forecasts in millions, as [year, forecast, actual]: the best-scoring model's, beside a worse one's. */
export const forecasts = (best: [number, number, number][]): Forecast => {
  const row = (model: ForecastModel, year: number, forecast: number, actual: number) =>
    ({
      target: "applications",
      horizon: 1,
      jurisdiction: "US",
      model,
      year,
      forecast: forecast * 1e6,
      actual: actual * 1e6,
    }) as ForecastBacktestRow;
  const score = (model: ForecastModel, jurisdiction: string, mase: number) =>
    ({ target: "applications", horizon: 1, jurisdiction, model, mase_vs_naive: mase }) as ForecastScoresRow;
  return {
    backtest: best.flatMap(([year, forecast, actual]) => [
      row("lightgbm", year, 99, actual),
      row("arima", year, forecast, actual),
      { ...row("arima", year, 77, 88), horizon: 3 as const },
      { ...row("arima", year, 55, 66), jurisdiction: "FL" },
    ]),
    scores: [score("naive", "ALL", 1), score("lightgbm", "ALL", 0.9), score("arima", "ALL", 0.6), score("lightgbm", "US", 0.5)],
  };
};

/** How often each kind of classifier tells a turned-down application from an approved one, as [year, trained on 2007 only, retrained]. */
export const drift = (rows: [year: number, frozen: number, retrained: number][]): ClassifierDriftRow[] =>
  rows.flatMap(([year, frozen, retrained]) => [
    { experiment: "A", year, roc_auc: frozen, log_loss: 1 - frozen } as ClassifierDriftRow,
    { experiment: "B", year, roc_auc: retrained, log_loss: 1 - retrained } as ClassifierDriftRow,
  ]);

/** The classifiers tried on 2007, as [family, error]: the first one is the winner. */
export const selection = (rows: [family: ClassifierFamily, logLoss: number][]): ModelSelectionRow[] =>
  rows.map(
    ([family, mean_log_loss], i) =>
      ({ family, candidate: 0, params: '{"depth": 4}', mean_log_loss, best_in_family: true, chosen: i === 0 }) as ModelSelectionRow,
  );

/** The Denial Rate's change since 2007 (fractions), split in two. */
export const poolSwap = (rows: [year: number, whoApplied: number, unexplained: number][]): ClassifierPoolSwapRow[] =>
  rows.map(
    ([year, who_applied, unexplained]) =>
      ({ year, who_applied, unexplained, change: who_applied + unexplained }) as ClassifierPoolSwapRow,
  );

export const testData = (): Dashboard =>
  ({
    meta: { schema_version: 1, generated_at: "2026-12-09T00:00:00Z", years_loaded: [2007, 2008, 2009], files: {} },
    yearly: [
      country(2007, { applications: 21_400_000, decided: 1000, denials: 324, originations: 10_400_000, dollars: 2_440_000_000 }),
      country(2008, { applications: 10_100_000, decided: 1000, denials: 300, originations: 6_000_000, dollars: 1_440_000_000 }),
      country(2009, { applications: 12_056_034, decided: 1000, denials: 206, originations: 7_300_000, dollars: 1_924_816_887 }),
    ],
    stateYear: [
      state(2007, florida, "Florida", { applications: 1_677_000, decided: 100, denials: 36, originations: 736_000, dollars: 185_000_000 }),
      state(2008, florida, "Florida", { applications: 600_000, decided: 100, denials: 40, originations: 300_000, dollars: 50_000_000 }),
      state(2009, florida, "Florida", { applications: 872_000, decided: 100, denials: 25, originations: 493_000, dollars: 120_300_000 }),
      state(2007, northDakota, "North Dakota", { applications: 10_000, decided: 1000, denials: 200, originations: 5000, dollars: 1_000_000 }),
      state(2008, northDakota, "North Dakota", { applications: 9000, decided: 1000, denials: 250, originations: 4000, dollars: 1_100_000 }),
      state(2009, northDakota, "North Dakota", { applications: 10_040, decided: 1000, denials: 204, originations: 6000, dollars: 1_550_000 }),
      // Ohio's lending falls 3%, D.C.'s barely changes
      state(2007, ohio, "Ohio", { applications: 100_000, decided: 100, denials: 20, originations: 50_000, dollars: 100_000_000 }),
      state(2008, ohio, "Ohio", { applications: 80_000, decided: 100, denials: 25, originations: 40_000, dollars: 90_000_000 }),
      state(2009, ohio, "Ohio", { applications: 90_000, decided: 100, denials: 22, originations: 45_000, dollars: 97_000_000 }),
      state(2007, dc, "District of Columbia", { applications: 20_000, decided: 100, denials: 20, originations: 10_000, dollars: 10_000_000 }),
      state(2008, dc, "District of Columbia", { applications: 15_000, decided: 100, denials: 20, originations: 8000, dollars: 9_000_000 }),
      state(2009, dc, "District of Columbia", { applications: 18_000, decided: 100, denials: 15, originations: 9000, dollars: 10_020_000 }),
      // Neither a state nor D.C.: never on the map or in the ranking
      state(2007, puertoRico, "Puerto Rico", { applications: 1000, decided: 100, denials: 90, originations: 100, dollars: 1_000_000 }),
      state(2008, puertoRico, "Puerto Rico", { applications: 1000, decided: 100, denials: 50, originations: 100, dollars: 500_000 }),
      state(2009, puertoRico, "Puerto Rico", { applications: 100, decided: 100, denials: 10, originations: 10, dollars: 100_000 }),
      state(2007, "NA", "Unknown", { applications: 1000, decided: 100, denials: 90, originations: 100, dollars: 100_000 }),
      state(2009, "NA", "Unknown", { applications: 9000, decided: 100, denials: 10, originations: 900, dollars: 9_000_000 }),
    ],
    loanMix: [
      // Home purchase (1): 9% government-backed, then 47%, then 31%. A purpose has several rows a year
      loans(2007, 1, false, 91, 910_000_000), loans(2007, 1, true, 4, 40_000_000), loans(2007, 1, true, 5, 50_000_000),
      loans(2008, 1, false, 53, 500_000_000), loans(2008, 1, true, 47, 300_000_000),
      loans(2009, 1, false, 69, 700_000_000), loans(2009, 1, true, 31, 320_000_000),
      // Home improvement (2)
      loans(2007, 2, false, 10, 60_000_000), loans(2008, 2, false, 10, 100_000_000), loans(2009, 2, false, 10, 50_000_000),
      // Refinancing (3): its government backing is not a home purchase's
      loans(2007, 3, false, 80, 1_000_000_000), loans(2008, 3, false, 70, 780_000_000), loans(2009, 3, true, 60, 560_000_000),
    ],
    applicantProfile: [
      incomeBand(2007, 0, "Not reported", 90, 100),
      incomeBand(2007, 1, "Under $50k", 43, 100),
      incomeBand(2007, 5, "$150k and over", 25, 100),
      incomeBand(2009, 0, "Not reported", 90, 100),
      // Two loan sizes: 38 of 120 turned down, not the average of 50% and 28%
      incomeBand(2009, 1, "Under $50k", 10, 20),
      incomeBand(2009, 1, "Under $50k", 28, 100),
      incomeBand(2009, 5, "$150k and over", 132, 1000),
    ],
  }) as unknown as Dashboard;
