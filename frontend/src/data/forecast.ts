// Shapes the forecast backtest for chapter 6. No scores are computed here: MASE, WAPE
// and coverage come from the forecast job (ml/fallout_ml/scoring.py).
import type { ForecastBacktestRow, ForecastModel, ForecastScoresRow, ForecastTarget } from "./types";

export const NATIONAL = "US"; // the sum of the 52 jurisdictions
export const ALL_JURISDICTIONS = "ALL"; // the 52 scored together

/** The four candidates in the order the page lists them, the baseline first (spec 7.1). */
export const MODELS: { id: ForecastModel; label: string; about: string }[] = [
  { id: "naive", label: "Same as last year", about: "repeats the last known value: the baseline" },
  { id: "arima", label: "ARIMA", about: "a classic time-series model, fitted to each state on its own" },
  { id: "lightgbm", label: "LightGBM", about: "one tree model for all states, on growth rates" },
  { id: "rates_ridge", label: "Rates model", about: "one regression of growth on the change in the 10-year rate" },
];

export const modelLabel = (id: ForecastModel): string => MODELS.find((model) => model.id === id)?.label ?? id;

/** The model's name inside a sentence: "ARIMA", "the rates model". */
export const modelName = (id: ForecastModel): string =>
  id === "rates_ridge" ? "the rates model" : id === "naive" ? '"same as last year"' : modelLabel(id);

export const TARGETS: { id: ForecastTarget; label: string }[] = [
  { id: "applications", label: "Applications" },
  { id: "originated_amount_real_000s", label: "Money lent" },
];

export type Horizon = 1 | 3;

export interface ForecastPoint {
  year: number; // the year forecast
  origin: number; // the last year the model saw
  actual: number;
  forecast: number;
  range: [number, number] | null; // the Empirical Interval, when earlier misses allow one
  miss: number; // forecast / actual - 1
}

/** One model's national forecasts for one target and horizon, by forecast year. */
export function nationalForecasts(
  backtest: ForecastBacktestRow[],
  target: ForecastTarget,
  horizon: Horizon,
  model: ForecastModel,
): ForecastPoint[] {
  return backtest
    .filter(
      (row) =>
        row.target === target && row.horizon === horizon && row.model === model && row.jurisdiction === NATIONAL,
    )
    .sort((a, b) => a.year - b.year)
    .map((row) => ({
      year: row.year,
      origin: row.origin,
      actual: row.actual,
      forecast: row.forecast,
      range: row.interval_low !== null && row.interval_high !== null ? [row.interval_low, row.interval_high] : null,
      miss: row.forecast / row.actual - 1,
    }));
}

/** Each model's scores for one target, horizon and scope, in MODELS order. */
export function scoresFor(
  scores: ForecastScoresRow[],
  target: ForecastTarget,
  horizon: Horizon,
  jurisdiction: string,
): ForecastScoresRow[] {
  const rows = scores.filter(
    (row) => row.target === target && row.horizon === horizon && row.jurisdiction === jurisdiction,
  );
  return MODELS.flatMap((model) => rows.filter((row) => row.model === model.id));
}

/** The candidate with the lowest MASE against naive, other than naive itself. */
export function bestChallenger(rows: ForecastScoresRow[]): ForecastScoresRow | undefined {
  return rows
    .filter((row) => row.model !== "naive")
    .reduce<ForecastScoresRow | undefined>((best, row) => (!best || row.mase_vs_naive < best.mase_vs_naive ? row : best), undefined);
}

export interface RateEffectPoint {
  year: number;
  origin: number;
  effect: number; // e.g. -0.12: 12% less over the horizon per +1 point of year-end rate
}

/** What the rates model learned in each fold: one number per Forecast Origin. */
export function rateEffects(backtest: ForecastBacktestRow[], target: ForecastTarget, horizon: Horizon): RateEffectPoint[] {
  return backtest
    .filter(
      (row) =>
        row.target === target &&
        row.horizon === horizon &&
        row.model === "rates_ridge" &&
        row.jurisdiction === NATIONAL &&
        row.rate_effect !== null,
    )
    .sort((a, b) => a.year - b.year)
    .map((row) => ({ year: row.year, origin: row.origin, effect: row.rate_effect as number }));
}
