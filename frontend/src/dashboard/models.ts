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
  ClassifierPoolSwapRow,
  Forecast,
  ForecastModel,
  ForecastTarget,
  ModelSelectionRow,
} from "../data/types";
import { barely, capitalize, signedChange, type Conclusion } from "./words";

/** A model, what it showed, and its chart by year. */
interface BestModel<Point> {
  name: string;
  conclusion: Conclusion;
  points: ({ year: number } & Point)[];
}

export interface DenialSplit {
  conclusion: Conclusion;
  parts: { name: string; points: string; share: number }[]; // none when there is no change to split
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
  scores: { name: string; text: string; size: number }[]; // size: the bar's length, 0 to 1
  rates: { subtitle: string; points: { year: number; effect: number }[] } | null; // what the interest rate model learned
}

// In the order their charts come
const MODELS: { id: ForecastModel; about: string }[] = [
  { id: "arima", about: "Learns each state’s own pattern." },
  { id: "lightgbm", about: "Decision trees that learn from every state at once." },
  { id: "rates_ridge", about: "Goes by last year’s growth and the change in the 10-year interest rate." },
  { id: "naive", about: "The yardstick for the others." },
];

/** A model's errors against repeating the last known number's: 0.891 is "11% smaller". */
const againstRepeating = (ratio: number): string =>
  barely(ratio - 1) ? "about the same size" : `${fmtPercent(Math.abs(ratio - 1))} ${ratio < 1 ? "smaller" : "bigger"}`;

/** The model's name inside a sentence. */
const inSentence = (model: ForecastModel): string => (model === "rates_ridge" ? "the interest rate model" : MODEL_NAMES[model]);

/** Every forecasting model side by side, for what it forecast and how far ahead. */
export const forecastsCompared = (forecast: Forecast, target: ForecastTarget, horizon: Horizon): ForecastsCompared => {
  const headline = bestChallenger(scoresFor(forecast.scores, "applications", 1, ALL_JURISDICTIONS));
  const scores = scoresFor(forecast.scores, target, horizon, ALL_JURISDICTIONS).sort((a, b) => a.mase_vs_naive - b.mase_vs_naive);
  const challengers = scores.filter(({ model }) => model !== "naive");
  const [best] = challengers;
  const largest = Math.max(...scores.map((row) => row.mase_vs_naive));

  const rateEffects = forecast.backtest
    .filter(
      (row) =>
        row.target === target && row.horizon === horizon && row.model === "rates_ridge" && row.jurisdiction === NATIONAL,
    )
    .flatMap(({ year, rate_effect }) => (rate_effect === null ? [] : [{ year, effect: rate_effect }]))
    .sort((a, b) => a.year - b.year);
  const effects = rateEffects.map(({ effect }) => effect);
  const ratesNeverHurt = effects.length > 0 && effects.every((effect) => effect > 0 || barely(effect));

  const what = target === "applications" ? "applications" : "money lent";
  const ahead = horizon === 1 ? "one year" : "three years";

  const others = challengers.slice(1).map((row) => `${inSentence(row.model)}’s ${againstRepeating(row.mase_vs_naive)}`);
  const detail = () =>
    `Across the states, forecasting ${what} ${ahead} ahead, ${inSentence(best.model)}’s misses were ${againstRepeating(best.mase_vs_naive)} ` +
    `than if it had repeated the last known number` +
    `${others.length > 0 ? `, ${others.join(" and ")}` : ""}.` +
    (best.model === "rates_ridge" && ratesNeverHurt
      ? " That isn’t thanks to interest rates: it never learned to expect a fall after they rose."
      : "");

  return {
    conclusion: {
      answer:
        best === undefined || best.mase_vs_naive >= 1 ? "No model beat repeating the last known number."
        : best.model === headline?.model ? "No."
        : `Yes, ${inSentence(best.model)} did.`,
      detail: best === undefined ? "" : detail(),
    },
    charts: MODELS.flatMap(({ id, about }) => {
      const points = nationalForecasts(forecast.backtest, target, horizon, id);
      if (points.length === 0) return [];
      return [{
        name: MODEL_NAMES[id],
        about,
        points: points.map(({ year, forecast, actual }) => ({ year, forecast, actual })),
        misses: describeMisses(points),
      }];
    }),
    scores: scores.map(({ model, mase_vs_naive }) => ({
      name: MODEL_NAMES[model],
      text: model === "naive" ? "The yardstick" : capitalize(againstRepeating(mase_vs_naive)),
      size: mase_vs_naive / largest,
    })),
    rates:
      rateEffects.length === 0
        ? null
        : {
            subtitle:
              `For each extra point of interest rate, it expected ${what} to change by ` +
              `${signedChange(Math.min(...effects), "percent")} to ${signedChange(Math.max(...effects), "percent")} ` +
              `over the next ${horizon === 1 ? "year" : "three years"}.`,
            points: rateEffects,
          },
  };
};

const FAMILY_NAMES: Record<ClassifierFamily, string> = {
  base_rate: "Same chance for everyone",
  logistic: "Logistic regression",
  hist_gradient_boosting: "Gradient boosting",
  random_forest: "Random forest",
};

/** The classifier chosen on 2007, retrained each year. null when none is published. */
export const bestClassifier = (drift: ClassifierDriftRow[], selection: ModelSelectionRow[]): BestModel<{ value: number }> | null => {
  const chosen = selection.find((row) => row.chosen);
  const points = drift
    .filter((row) => row.experiment === "B")
    .map((row) => ({ year: row.year, value: row.roc_auc }))
    .sort((a, b) => a.year - b.year);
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
  };
};

export interface ClassifiersCompared {
  conclusion: Conclusion;
  kinds: string[]; // a row each, simplest first
  tried: { kind: string; row: number; error: number; settings: string; chosen: boolean }[]; // row: spread out, so no dot hides another
}

const COMES_CLOSE = 0.005; // in log loss

/** 0.030760453 -> "0.0308"; whole numbers and words stay as they are. */
const fmtSetting = (value: unknown): string =>
  typeof value === "number" && !Number.isInteger(value) ? value.toPrecision(3) : String(value);

/** Every classifier tried on 2007's applications. */
export const classifiersCompared = (selection: ModelSelectionRow[]): ClassifiersCompared => {
  const best = selection.filter((row) => row.best_in_family).sort((a, b) => a.mean_log_loss - b.mean_log_loss);
  const [winner, second, ...rest] = best.filter(({ family }) => family !== "base_rate");
  const everyone = best.find(({ family }) => family === "base_rate");
  const error = (row: ModelSelectionRow) => row.mean_log_loss.toFixed(3);
  const name = (row: ModelSelectionRow) => FAMILY_NAMES[row.family].toLowerCase();
  const families = (Object.keys(FAMILY_NAMES) as ClassifierFamily[]).filter((family) => selection.some((row) => row.family === family));

  return {
    conclusion: {
      answer:
        second.mean_log_loss - winner.mean_log_loss < COMES_CLOSE ? `No, but ${name(second)} came close.` : "No.",
      detail:
        `On 2007’s applications, ${name(winner)}’s error (its log loss) was ${error(winner)}` +
        `, ${[second, ...rest].map((row) => `${name(row)}’s ${error(row)}`).join(" and ")}.` +
        (everyone ? ` Giving everyone the same chance scores ${error(everyone)}.` : ""),
    },
    kinds: families.map((family) => FAMILY_NAMES[family]),
    tried: selection.map(({ family, candidate, params, mean_log_loss, chosen }) => {
      const count = selection.filter((row) => row.family === family).length;
      const spread = count > 1 ? (candidate / (count - 1) - 0.5) * 0.6 : 0;
      const settings = Object.entries(JSON.parse(params) as Record<string, unknown>);
      return {
        kind: FAMILY_NAMES[family],
        row: families.indexOf(family) + spread,
        error: mean_log_loss,
        settings: settings.map(([setting, value]) => `${setting} ${fmtSetting(value)}`).join(", "),
        chosen,
      };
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

/** 0.119 -> "11.9 points" */
const inPoints = (value: number): string => `${Math.abs(value * 100).toFixed(1)} points`;

/** Why fewer were turned down: the Pool Swap in the latest year, against 2007. null when there are no years. */
export const denialSplit = (rows: ClassifierPoolSwapRow[]): DenialSplit | null => {
  if (rows.length === 0) return null;
  const row = rows.reduce((latest, other) => (other.year > latest.year ? other : latest));

  if (Math.abs(row.change) < 0.01) {
    const detail = `By ${row.year}, the share turned down had barely changed since 2007.`;
    return { conclusion: { answer: "There is no drop to explain.", detail }, parts: [] };
  }
  const explained = row.who_applied / row.change;
  const part = explained < 0.45 ? "less than half" : explained > 0.55 ? "more than half" : "about half";
  const drop = row.change < 0 ? "drop" : "rise";
  return {
    conclusion: {
      answer: `Different people applying explains ${part} of the ${drop}.`,
      detail:
        `The share turned down ${row.change < 0 ? "fell" : "rose"} ${inPoints(row.change)} from 2007 to ${row.year}. ` +
        `The rest of the ${drop} comes from something the records don’t show.`,
    },
    parts: [
      { name: "Different people applying", points: inPoints(row.who_applied), share: explained },
      { name: "Not explained", points: inPoints(row.unexplained), share: 1 - explained },
    ],
  };
};
