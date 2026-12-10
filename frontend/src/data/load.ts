import type {
  ApplicantProfileRow,
  Classifier,
  ClassifierCalibrationRow,
  ClassifierDriftRow,
  ClassifierPoolSwapRow,
  Dashboard,
  Forecast,
  ForecastBacktestRow,
  ForecastScoresRow,
  LoanMixRow,
  MartFile,
  Meta,
  ModelSelectionRow,
  StateLoanRow,
  StateYearRow,
  YearlyRow,
} from "./types";

// The page and its data share one origin (CloudFront), so a relative path works in
// production. In `npm run dev`, vite.config.ts proxies /data to CloudFront.
const DATA_BASE = `${import.meta.env.BASE_URL}data`;
const SUPPORTED_SCHEMA = 1;

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${DATA_BASE}/${path}`, init);
  if (!response.ok) {
    throw new Error(`${path.split("?")[0]}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function checkSchema(name: string, version: number): void {
  if (version !== SUPPORTED_SCHEMA) {
    throw new Error(`${name} has schema_version ${version}; this page reads version ${SUPPORTED_SCHEMA}`);
  }
}

export async function loadDashboard(): Promise<Dashboard> {
  // meta.json is served "no-cache", so this is always the latest export.
  const meta = await getJson<Meta>("meta.json", { cache: "no-cache" });
  checkSchema("meta.json", meta.schema_version);

  // The data files may sit in the browser cache for 5 minutes. Adding the export's
  // timestamp to the URL means a new export can never be read with old data files.
  const version = `?v=${encodeURIComponent(meta.generated_at)}`;
  const [yearly, stateYear, loanMix, applicantProfile] = await Promise.all([
    getJson<MartFile<YearlyRow>>(`yearly.json${version}`),
    getJson<MartFile<StateYearRow>>(`state_year.json${version}`),
    getJson<MartFile<LoanMixRow>>(`loan_mix.json${version}`),
    getJson<MartFile<ApplicantProfileRow>>(`applicant_profile.json${version}`),
  ]);
  for (const [name, file] of Object.entries({ yearly, stateYear, loanMix, applicantProfile })) {
    checkSchema(name, file.schema_version);
  }

  return {
    meta,
    yearly: [...yearly.rows].sort((a, b) => a.year - b.year),
    stateYear: stateYear.rows,
    loanMix: loanMix.rows,
    applicantProfile: applicantProfile.rows,
  };
}

/** A file's rows, or null until the export has published it: meta.json lists every
 *  published file, so the page can tell without asking for one that isn't there. */
async function loadRows<Row>(meta: Meta, name: string): Promise<Row[] | null> {
  if (!(`data/${name}` in meta.files)) return null;
  const file = await getJson<MartFile<Row>>(`${name}?v=${encodeURIComponent(meta.generated_at)}`);
  checkSchema(name, file.schema_version);
  return file.rows;
}

/** The loans by state, read the first time a state is chosen. */
export const loadStateLoans = (meta: Meta): Promise<StateLoanRow[] | null> =>
  loadRows<StateLoanRow>(meta, "state_loan_mix.json");

/** The models' results, read only when the machine learning tab opens. */
export async function loadForecast(meta: Meta): Promise<Forecast | null> {
  const [backtest, scores] = await Promise.all([
    loadRows<ForecastBacktestRow>(meta, "forecast_backtest.json"),
    loadRows<ForecastScoresRow>(meta, "forecast_scores.json"),
  ]);
  return backtest && scores && { backtest, scores };
}

export async function loadClassifier(meta: Meta): Promise<Classifier | null> {
  const [drift, calibration, selection] = await Promise.all([
    loadRows<ClassifierDriftRow>(meta, "classifier_drift.json"),
    loadRows<ClassifierCalibrationRow>(meta, "classifier_calibration.json"),
    loadRows<ModelSelectionRow>(meta, "model_selection.json"),
  ]);
  return drift && calibration && selection && { drift, calibration, selection };
}

/** The split of the change in the share turned down. Not published when its check failed. */
export const loadPoolSwap = (meta: Meta): Promise<ClassifierPoolSwapRow[] | null> =>
  loadRows<ClassifierPoolSwapRow>(meta, "classifier_pool_swap.json");
