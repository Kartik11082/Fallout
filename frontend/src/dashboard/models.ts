// What the models found, in plain words, for the machine learning tab. Pure, like the view model.

import { fmtCount, fmtPercent } from "../data/format";
import { ALL_JURISDICTIONS, bestChallenger, MODEL_NAMES, nationalForecasts, scoresFor, type ForecastPoint } from "../data/forecast";
import type { ClassifierDriftRow, ClassifierFamily, ClassifierPoolSwapRow, Forecast, ModelSelectionRow } from "../data/types";
import { barely, type Conclusion } from "./words";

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
        `The best forecaster was ${MODEL_NAMES[best.model]}. One year ahead, it came within ${fmtPercent(CLOSE)} in ` +
        `${points.length - missed.length} of ${points.length} years. ` +
        `In ${worst.year} it guessed ${fmtCount(worst.forecast)} applications, and ${fmtCount(worst.actual)} came in. ` +
        `The first forecast is for ${points[0].year}, so this doesn’t test the crash itself.`,
    },
    points: points.map(({ year, forecast, actual }) => ({ year, forecast, actual })),
    misses: describeMisses(points),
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
        `The best model was ${name.toLowerCase()}. Given one application that was turned down and one that was approved, ` +
        `it picked out the turned-down one ${fmtPercent(latest.value)} of the time in ${latest.year}, where guessing gets 50%. ` +
        "It can’t see credit scores, which the records leave out.",
    },
    points,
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
