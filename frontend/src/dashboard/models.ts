// What the models found, in plain words, for the machine learning tab. Pure, like the view model.

import { fmtCount, fmtPercent } from "../data/format";
import {
  ALL_JURISDICTIONS,
  bestChallenger,
  MODEL_NAMES,
  NATIONAL,
  nationalForecasts,
  scoresFor,
  type ForecastPoint,
  type Horizon,
} from "../data/forecast";
import type {
  ClassifierDriftRow,
  ClassifierFamily,
  ClassifierFamilyRow,
  Forecast,
  ForecastModel,
  ForecastTarget,
  ModelSelectionRow,
} from "../data/types";
import { barely, points as inPoints, type Conclusion } from "./words";

/** A model, what it showed, and its chart by year. */
interface BestModel<Point> {
  name: string;
  conclusion: Conclusion;
  points: ({ year: number } & Point)[];
}

const CLOSE = 0.15; // a forecast within 15% of what happened came close

/** By year: "47% too high". */
const describeMisses = (points: ForecastPoint[]): Map<number, string> =>
  new Map(
    points.map(({ year, miss }) => [
      year,
      barely(miss) ? "almost exactly right" : `${fmtPercent(Math.abs(miss))} too ${miss > 0 ? "high" : "low"}`,
    ]),
  );

export interface BestForecast extends BestModel<{ forecast: number; actual: number }> {
  misses: Map<number, string>;
}

/** The model that forecast Applications best one year ahead. null when none are published. */
export const bestForecast = (forecast: Forecast): BestForecast | null => {
  const best = bestChallenger(scoresFor(forecast.scores, "applications", 1, ALL_JURISDICTIONS));
  const points = best ? nationalForecasts(forecast.backtest, "applications", 1, best.model) : [];
  if (best === undefined || points.length === 0) return null;

  const missed = points.filter(({ miss }) => Math.abs(miss) > CLOSE);
  const worst = points.reduce((a, b) => (Math.abs(b.miss) > Math.abs(a.miss) ? b : a));
  return {
    name: MODEL_NAMES[best.model],
    conclusion: {
      answer:
        missed.length === 0 ? "Yes."
        : missed.length === 1 ? `Mostly, but not in ${missed[0].year}.`
        : "Only in some years.",
      detail:
        `${MODEL_NAMES[best.model]} scored best across the states. Its forecasts of the national total, one year ahead, came within ${fmtPercent(CLOSE)} in ` +
        `${points.length - missed.length} of ${points.length} years. ` +
        `In ${worst.year} it guessed ${fmtCount(worst.forecast)} applications, and ${fmtCount(worst.actual)} came in. ` +
        `The first forecast is for ${points[0].year}, so this doesn’t test the crash itself.`,
    },
    points: points.map(({ year, forecast, actual }) => ({ year, forecast, actual })),
    misses: describeMisses(points),
  };
};

export interface ForecastsCompared {
  conclusion: Conclusion;
  charts: { name: string; about: string; points: BestForecast["points"]; misses: Map<number, string> }[];
}

// In the order their charts come
const MODELS: { id: ForecastModel; about: string }[] = [
  { id: "arima", about: "Learns each state’s own pattern from earlier years." },
  { id: "lightgbm", about: "Many small decision trees that learn from every state at once." },
  { id: "rates_ridge", about: "One formula: growth from last year’s growth and the change in interest rates." },
];

/** A model's errors as a share of the baseline's: 0.891 is "11% smaller". */
const againstBaseline = (ratio: number): string =>
  barely(ratio - 1) ? "about the same size" : `${fmtPercent(Math.abs(ratio - 1))} ${ratio < 1 ? "smaller" : "bigger"}`;

/** The model's name inside a sentence. */
const inSentence = (model: ForecastModel): string =>
  model === "rates_ridge" ? "the ridge regression"
  : model === "lightgbm" ? "gradient boosting (LightGBM)"
  : MODEL_NAMES[model];

/** The best model against the others, and a chart for each of those, for what they forecast and how far ahead. */
export const forecastsCompared = (forecast: Forecast, target: ForecastTarget, horizon: Horizon): ForecastsCompared => {
  const headline = bestChallenger(scoresFor(forecast.scores, "applications", 1, ALL_JURISDICTIONS));
  const scores = scoresFor(forecast.scores, target, horizon, ALL_JURISDICTIONS).sort((a, b) => a.mase_vs_naive - b.mase_vs_naive);
  const challengers = scores.filter(({ model }) => model !== "naive");
  const [best] = challengers;

  const rateEffects = forecast.backtest
    .filter(
      (row) =>
        row.target === target && row.horizon === horizon && row.model === "rates_ridge" && row.jurisdiction === NATIONAL,
    )
    .flatMap(({ rate_effect }) => (rate_effect === null ? [] : [rate_effect]));
  const ratesNeverHurt = rateEffects.length > 0 && rateEffects.every((effect) => effect > 0 || barely(effect));

  const what = target === "applications" ? "applications" : "money lent";
  const ahead = horizon === 1 ? "one year" : "three years";

  const others = challengers.slice(1).map((row) => `${inSentence(row.model)}’s ${againstBaseline(row.mase_vs_naive)}`);
  const detail = () =>
    `Across the states, forecasting ${what} ${ahead} ahead, ${inSentence(best.model)}’s misses were ${againstBaseline(best.mase_vs_naive)} ` +
    `than assuming no change` +
    `${others.length > 0 ? `, ${others.join(" and ")}` : ""}.` +
    (best.model === "rates_ridge" && ratesNeverHurt
      ? " That isn’t thanks to interest rates: it never learned to expect a fall after they rose."
      : "");

  return {
    conclusion: {
      answer:
        best === undefined || best.mase_vs_naive >= 1 ? "No model beat assuming no change."
        : best.model === headline?.model ? "No."
        : `Yes, ${inSentence(best.model)} did.`,
      detail: best === undefined ? "" : detail(),
    },
    charts: MODELS.filter(({ id }) => id !== headline?.model).flatMap(({ id, about }) => {
      const points = nationalForecasts(forecast.backtest, target, horizon, id);
      if (points.length === 0) return [];
      return [{
        name: MODEL_NAMES[id],
        about,
        points: points.map(({ year, forecast, actual }) => ({ year, forecast, actual })),
        misses: describeMisses(points),
      }];
    }),
  };
};

const FAMILY_NAMES: Record<ClassifierFamily, string> = {
  base_rate: "Same chance for all",
  logistic: "Logistic regression",
  hist_gradient_boosting: "Gradient boosting",
  random_forest: "Random forest",
};

/** A classifier's share turned down, expected and real, by year. */
export interface ExpectedRates {
  rates: { year: number; predicted: number; actual: number }[];
  misses: Map<number, string>; // by year: "7 points too high"
}

const expectedRates = (rows: { year: number; mean_prediction: number; actual_rate: number }[]): ExpectedRates => {
  const sorted = [...rows].sort((a, b) => a.year - b.year);
  return {
    rates: sorted.map(({ year, mean_prediction, actual_rate }) => ({ year, predicted: mean_prediction, actual: actual_rate })),
    misses: new Map(
      sorted.map(({ year, mean_prediction, actual_rate }) => {
        const miss = mean_prediction - actual_rate;
        return [year, barely(miss) ? "almost exactly right" : `${inPoints(miss)} too ${miss > 0 ? "high" : "low"}`];
      }),
    ),
  };
};

export interface BestClassifier extends BestModel<{ value: number }>, ExpectedRates {}

/** The classifier chosen on 2007, retrained each year. null when none is published. */
export const bestClassifier = (drift: ClassifierDriftRow[], selection: ModelSelectionRow[]): BestClassifier | null => {
  const chosen = selection.find((row) => row.chosen);
  const retrained = drift.filter((row) => row.experiment === "B").sort((a, b) => a.year - b.year);
  const points = retrained.map((row) => ({ year: row.year, value: row.roc_auc }));
  if (chosen === undefined || points.length === 0) return null;

  const name = FAMILY_NAMES[chosen.family];
  const latest = points[points.length - 1];
  return {
    name,
    conclusion: {
      answer: "Partly.",
      detail:
        `${name} scored best. Given one application that was turned down and one that was approved, ` +
        `it picked out the turned-down one ${fmtPercent(latest.value)} of the time in ${latest.year}, where guessing gets 50%. ` +
        "It can’t see credit scores, which the records leave out.",
    },
    points,
    ...expectedRates(retrained),
  };
};

export interface ClassifiersCompared {
  conclusion: Conclusion;
  charts: ({ name: string; about: string } & ExpectedRates)[]; // the families that lost, best first
}

const FAMILY_ABOUT: Partial<Record<ClassifierFamily, string>> = {
  logistic: "One formula: a weighted sum of the application’s details.",
  random_forest: "Hundreds of decision trees, each grown on part of the data, that vote.",
};

const COMES_CLOSE = 0.005; // in log loss

/** The best version of each kind of classifier, by its errors (log loss) on 2007's applications, and a
 *  chart for each one that lost, retrained each year like the winner. */
export const classifiersCompared = (selection: ModelSelectionRow[], families: ClassifierFamilyRow[]): ClassifiersCompared => {
  const best = selection.filter((row) => row.best_in_family).sort((a, b) => a.mean_log_loss - b.mean_log_loss);
  const everyone = best.find(({ family }) => family === "base_rate")!; // the baseline is always tried
  const models = best.filter((row) => row !== everyone);
  const [winner, second] = models;
  const against = (row: ModelSelectionRow) => againstBaseline(row.mean_log_loss / everyone.mean_log_loss);
  const name = (row: ModelSelectionRow) => FAMILY_NAMES[row.family].toLowerCase();
  const others = models.slice(1).map((row) => `${name(row)}’s ${against(row)}`);
  return {
    conclusion: {
      answer: second.mean_log_loss - winner.mean_log_loss < COMES_CLOSE ? `No, but ${name(second)} came close.` : "No.",
      detail: `On 2007’s applications, ${name(winner)}’s errors were ${against(winner)} than giving everyone the same chance, ${others.join(" and ")}.`,
    },
    charts: models.slice(1).flatMap(({ family }) => {
      const rows = families.filter((row) => row.family === family);
      return rows.length === 0 ? [] : [{ name: FAMILY_NAMES[family], about: FAMILY_ABOUT[family] ?? "", ...expectedRates(rows) }];
    }),
  };
};

type RulesPoint = { year: number; frozen: number; retrained: number };

export interface OldRules {
  conclusion: Conclusion;
  picks: RulesPoint[]; // how often each picks the turned-down application of two
  errors: RulesPoint[]; // log loss
}

/** The model that learned only from 2007 against the one retrained each year. null when neither is published. */
export const oldRules = (drift: ClassifierDriftRow[]): OldRules | null => {
  const series = (metric: "roc_auc" | "log_loss"): RulesPoint[] =>
    drift
      .filter((row) => row.experiment === "A")
      .flatMap((frozen) => {
        const retrained = drift.find((row) => row.experiment === "B" && row.year === frozen.year);
        return retrained ? [{ year: frozen.year, frozen: frozen[metric], retrained: retrained[metric] }] : [];
      })
      .sort((a, b) => a.year - b.year);
  const picks = series("roc_auc");
  if (picks.length === 0) return null;

  const [first, ...later] = picks; // in the first year both learned from the same year, so they agree
  const latest = picks[picks.length - 1];
  const better = later.filter(({ frozen, retrained }) => retrained > frozen).length;
  return {
    conclusion: {
      answer: "Not as well as fresh ones.",
      detail:
        `A model that learned only from 2007 picked the right application ${fmtPercent(latest.frozen)} of the time in ${latest.year}, ` +
        `and one retrained on the year before ${fmtPercent(latest.retrained)}. ` +
        `Retraining did better in ${better === later.length ? "every year" : `${better} of the ${later.length} years`} after ${first.year}.`,
    },
    picks,
    errors: series("log_loss"),
  };
};

