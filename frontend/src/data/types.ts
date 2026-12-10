// The shape of the files the export task writes to s3://<site bucket>/data/.
// Column names are the dbt mart names, unchanged (slice-4-plan.md, decision S5).
// Rates are fractions from 0 to 1. Money is in thousands of dollars (HMDA's unit).

/** The funnel columns that dbt's macros/funnel.sql puts on every mart. */
export interface FunnelColumns {
  lar_records: number;
  applications: number; // action_taken 1-5 (D1)
  decided_applications: number; // 1-3
  originations: number; // 1
  approvals: number; // 1, 2
  denials: number; // 3
  approved_not_accepted: number;
  withdrawn: number;
  incomplete: number;
  purchased_loans: number; // 6: kept, but never counted as demand
  preapproval_requests_denied: number;
  preapproval_requests_approved_not_accepted: number;
  preapproval_applications: number;
  preapproval_decided_applications: number;
  preapproval_denials: number;
  originated_amount_000s: number | null;
  originated_amount_real_000s: number | null; // in 2017 dollars, via the CPI (D28)
  denial_rate: number | null; // denials / decided (D2)
  approval_rate: number | null; // approvals / decided (D3)
  origination_rate: number | null; // originations / applications (D3). Never "approval rate"
  preapproval_application_denial_rate: number | null;
}

export interface YearlyRow extends FunnelColumns {
  year: number;
}

export interface StateYearRow extends FunnelColumns {
  year: number;
  state_key: string; // 2-digit Census FIPS code, or "NA" for "no state reported"
  state_abbr: string | null;
  state_name: string;
}

export interface LoanMixRow extends FunnelColumns {
  year: number;
  loan_type_code: number;
  loan_type_label: string;
  is_government_backed: boolean;
  loan_purpose_code: number; // 1 home purchase, 2 home improvement, 3 refinancing
  loan_purpose_label: string;
}

/** mart_state_loan_mix, only the columns the export publishes as JSON. */
export interface StateLoanRow extends Pick<
  LoanMixRow,
  "year" | "loan_purpose_code" | "is_government_backed" | "originations" | "originated_amount_real_000s"
> {
  state_key: string;
}

/** Every mart file has this envelope. */
export interface MartFile<Row> {
  schema_version: number;
  table: string;
  years_loaded: number[];
  rows: Row[];
}

/** mart_applicant_profile: one row per year x income band x loan-size band. */
export interface ApplicantProfileRow {
  year: number;
  income_band_order: number; // 0 = not reported
  income_band: string;
  loan_band_order: number;
  loan_band: string;
  applications: number;
  decided_applications: number;
  denials: number;
  originations: number;
  denial_rate: number | null;
}

export interface Meta {
  schema_version: number;
  generated_at: string;
  years_loaded: number[];
  files: Record<string, { bytes: number; sha256: string }>;
}

/** What the page reads as it opens. */
export interface Dashboard {
  meta: Meta;
  yearly: YearlyRow[];
  stateYear: StateYearRow[];
  loanMix: LoanMixRow[];
  applicantProfile: ApplicantProfileRow[];
}

// ---------- Model results (spec section 10), written by the forecast job ----------

/** Every model row carries what made it (spec 7.4). */
export interface ModelStamp {
  model_version: string;
  generated_at: string;
  baseline: string; // the model every score is compared with: "naive"
  code_version: string;
  train_years: string;
}

export type ForecastTarget = "applications" | "originated_amount_real_000s";
export type ForecastModel = "naive" | "arima" | "lightgbm" | "rates_ridge";

/** forecast_backtest: one forecast per fold, jurisdiction and model. "US" is the national sum. */
export interface ForecastBacktestRow extends ModelStamp {
  target: ForecastTarget;
  horizon: 1 | 3;
  origin: number; // the last year the model saw
  year: number; // the year forecast: origin + horizon
  jurisdiction: string;
  model: ForecastModel;
  forecast: number;
  actual: number;
  interval_low: number | null; // null: fewer than two earlier misses to draw a range from
  interval_high: number | null;
  interval_errors: number;
  fit_failed: boolean;
  tuned: boolean;
  detail: string;
  rate_effect: number | null; // rates_ridge only: change over the horizon per +1 point of rate
}

/** forecast_scores: one row per model and scope ("ALL" = the 52 together, "US" = national). */
export interface ForecastScoresRow extends ModelStamp {
  target: ForecastTarget;
  horizon: 1 | 3;
  model: ForecastModel;
  jurisdiction: string;
  folds: number;
  mase: number;
  mase_vs_naive: number; // below 1 beats the naive forecast
  wape: number;
  interval_folds: number;
  coverage: number | null;
}

/** The forecast job's two files. */
export interface Forecast {
  backtest: ForecastBacktestRow[];
  scores: ForecastScoresRow[];
}

// --- The denial classifier (S4): fallout_ml/drift.py and selection.py ---

export type Experiment = "A" | "B"; // A: trained on 2007 only; B: retrained on the year before
export type ClassifierFamily = "base_rate" | "logistic" | "hist_gradient_boosting" | "random_forest";

/** classifier_drift: one row per experiment and test year. */
export interface ClassifierDriftRow extends ModelStamp {
  experiment: Experiment;
  year: number; // the year scored
  roc_auc: number;
  log_loss: number;
}

/** classifier_calibration: predictions against outcomes in fixed bins of width 0.1. */
export interface ClassifierCalibrationRow extends ModelStamp {
  experiment: Experiment;
  year: number;
  bin: number; // 0 to 9; empty bins have no row
  bin_low: number;
  bin_high: number;
  rows: number;
  mean_prediction: number;
  actual_rate: number;
}

/** model_selection: every candidate of the 2007 search. */
export interface ModelSelectionRow {
  family: ClassifierFamily;
  candidate: number;
  params: string; // JSON: the searched settings
  mean_log_loss: number;
  best_in_family: boolean;
  chosen: boolean;
}

/** The classifier's files, all but the Pool Swap. */
export interface Classifier {
  drift: ClassifierDriftRow[];
  calibration: ClassifierCalibrationRow[];
  selection: ModelSelectionRow[];
}

/** classifier_pool_swap: each year's change in Denial Rate since 2007, split in two. */
export interface ClassifierPoolSwapRow extends ModelStamp {
  year: number;
  actual_rate: number;
  expected_rate: number; // the 2007 model's average prediction for this year's applicants
  actual_rate_2007: number;
  change: number; // actual_rate - actual_rate_2007 = who_applied + unexplained
  who_applied: number;
  unexplained: number;
  check_mean_prediction_2007: number; // the check: within 0.5 points of the actual 2007 rate
  check_actual_rate_2007: number;
}
