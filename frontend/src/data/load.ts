import type {
  ApplicantProfileRow,
  Classifier,
  ClassifierCalibrationRow,
  ClassifierDriftRow,
  ClassifierPoolSwapRow,
  CpiRow,
  Dashboard,
  ErasRow,
  Forecast,
  ForecastBacktestRow,
  ForecastScoresRow,
  LoanMixRow,
  MartFile,
  Meta,
  ModelFile,
  ModelSelectionRow,
  ProvenanceFile,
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
  const [yearly, stateYear, loanMix, eras, provenance, applicantProfile, cpi] =
    await Promise.all([
      getJson<MartFile<YearlyRow>>(`yearly.json${version}`),
      getJson<MartFile<StateYearRow>>(`state_year.json${version}`),
      getJson<MartFile<LoanMixRow>>(`loan_mix.json${version}`),
      getJson<MartFile<ErasRow>>(`eras.json${version}`),
      getJson<ProvenanceFile>(`provenance.json${version}`),
      getJson<MartFile<ApplicantProfileRow>>(`applicant_profile.json${version}`),
      getJson<MartFile<CpiRow>>(`cpi.json${version}`),
    ]);

  const files = { yearly, stateYear, loanMix, eras, provenance, applicantProfile, cpi };
  for (const [name, file] of Object.entries(files)) {
    checkSchema(name, file.schema_version);
  }
  if (eras.rows.length !== 1) {
    throw new Error(`eras.json must hold exactly one row, found ${eras.rows.length}`);
  }

  return {
    meta,
    yearly: [...yearly.rows].sort((a, b) => a.year - b.year),
    stateYear: stateYear.rows,
    loanMix: loanMix.rows,
    eras: eras.rows[0],
    provenance,
    applicantProfile: applicantProfile.rows,
    cpi: [...cpi.rows].sort((a, b) => a.year - b.year),
  };
}

const STATE_LOANS_FILE = "data/state_loan_mix.json";

/** The loans by state, read the first time a state is chosen. null until the export has
 *  published them: meta.json lists every published file, so the page can tell without
 *  asking for a file that isn't there. */
export async function loadStateLoans(meta: Meta): Promise<StateLoanRow[] | null> {
  if (!(STATE_LOANS_FILE in meta.files)) return null;
  const file = await getJson<MartFile<StateLoanRow>>(
    `state_loan_mix.json?v=${encodeURIComponent(meta.generated_at)}`,
  );
  checkSchema("state_loan_mix.json", file.schema_version);
  return file.rows;
}

const FORECAST_FILES = ["data/forecast_backtest.json", "data/forecast_scores.json"];

/** The forecast results, read only when the forecast tab opens. null until a forecast
 *  run has been published: meta.json lists every published file, so the page can
 *  tell without asking for a file that isn't there. */
export async function loadForecast(meta: Meta): Promise<Forecast | null> {
  if (!FORECAST_FILES.every((path) => path in meta.files)) return null;
  const version = `?v=${encodeURIComponent(meta.generated_at)}`;
  const [backtest, scores] = await Promise.all([
    getJson<ModelFile<ForecastBacktestRow>>(`forecast_backtest.json${version}`),
    getJson<ModelFile<ForecastScoresRow>>(`forecast_scores.json${version}`),
  ]);
  checkSchema("forecast_backtest.json", backtest.schema_version);
  checkSchema("forecast_scores.json", scores.schema_version);
  return { job: backtest.job, backtest: backtest.rows, scores: scores.rows };
}

const CLASSIFIER_FILES = ["data/classifier_drift.json", "data/classifier_calibration.json", "data/model_selection.json"];
const POOL_SWAP_FILE = "data/classifier_pool_swap.json"; // absent when its check failed

/** The split of the change in the share turned down, read only when the visitor scrolls near it.
 *  null until it has been published (see loadForecast). */
export async function loadPoolSwap(meta: Meta): Promise<ClassifierPoolSwapRow[] | null> {
  if (!(POOL_SWAP_FILE in meta.files)) return null;
  const file = await getJson<ModelFile<ClassifierPoolSwapRow>>(
    `classifier_pool_swap.json?v=${encodeURIComponent(meta.generated_at)}`,
  );
  checkSchema("classifier_pool_swap.json", file.schema_version);
  return file.rows;
}

/** The classifier results, read only when a tab that shows them opens. null until a
 *  classifier run has been published (see loadForecast). */
export async function loadClassifier(meta: Meta): Promise<Classifier | null> {
  if (!CLASSIFIER_FILES.every((path) => path in meta.files)) return null;
  const version = `?v=${encodeURIComponent(meta.generated_at)}`;
  const [drift, calibration, selection, poolSwap] = await Promise.all([
    getJson<ModelFile<ClassifierDriftRow>>(`classifier_drift.json${version}`),
    getJson<ModelFile<ClassifierCalibrationRow>>(`classifier_calibration.json${version}`),
    getJson<ModelFile<ModelSelectionRow>>(`model_selection.json${version}`),
    POOL_SWAP_FILE in meta.files
      ? getJson<ModelFile<ClassifierPoolSwapRow>>(`classifier_pool_swap.json${version}`)
      : Promise.resolve(null),
  ]);
  for (const [name, file] of Object.entries({ drift, calibration, selection, poolSwap })) {
    if (file) checkSchema(name, file.schema_version);
  }
  return {
    job: drift.job,
    drift: drift.rows,
    calibration: calibration.rows,
    poolSwap: poolSwap ? poolSwap.rows : null,
    selection: selection.rows,
  };
}
