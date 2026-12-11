// Picks rows out of the forecast backtest. No scores are computed here: they come from
// the forecast job (ml/fallout_ml/scoring.py).
import type { ForecastBacktestRow, ForecastModel, ForecastScoresRow, ForecastTarget } from "./types";

export const NATIONAL = "US"; // the sum of the 52 jurisdictions
export const ALL_JURISDICTIONS = "ALL"; // the 52 scored together: what decides which model is best

export const MODEL_NAMES: Record<ForecastModel, string> = {
  naive: "No change",
  arima: "ARIMA",
  lightgbm: "Gradient boosting (LightGBM)",
  rates_ridge: "Ridge regression",
};

export type Horizon = 1 | 3;

export interface ForecastPoint {
  year: number; // the year forecast
  actual: number;
  forecast: number;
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
      actual: row.actual,
      forecast: row.forecast,
      miss: row.forecast / row.actual - 1,
    }));
}

/** Each model's scores for one target, horizon and scope. */
export function scoresFor(
  scores: ForecastScoresRow[],
  target: ForecastTarget,
  horizon: Horizon,
  jurisdiction: string,
): ForecastScoresRow[] {
  return scores.filter(
    (row) => row.target === target && row.horizon === horizon && row.jurisdiction === jurisdiction,
  );
}

/** The candidate with the lowest MASE against naive, other than naive itself. */
export function bestChallenger(rows: ForecastScoresRow[]): ForecastScoresRow | undefined {
  return rows
    .filter((row) => row.model !== "naive")
    .reduce<ForecastScoresRow | undefined>((best, row) => (!best || row.mase_vs_naive < best.mase_vs_naive ? row : best), undefined);
}
