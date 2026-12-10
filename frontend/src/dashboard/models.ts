// The two findings from the models, in plain words: how close the forecast came, and how
// much of the drop in denials comes from different people applying.

import { fmtCount, fmtPercent } from "../data/format";
import { bestChallenger, NATIONAL, nationalForecasts, scoresFor } from "../data/forecast";
import type { ClassifierPoolSwapRow, Forecast } from "../data/types";
import { barely } from "./words";

export interface ForecastPanel {
  title: string;
  subtitle: string;
  points: { year: number; forecast: number; actual: number }[];
  misses: Map<number, string>; // by year: "47% too high"
}

export interface DenialSplit {
  title: string;
  subtitle: string;
  parts: { name: string; points: string; share: number }[]; // none when there is no change to split
}

const CLOSE = 0.15; // a forecast within 15% of what happened came close

const forecastTitle = (missed: number[], years: number): string => {
  if (missed.length === 0) return "Our forecast came close every year.";
  if (missed.length === 1) return `Our forecast came close every year except ${missed[0]}.`;
  return `Our forecast came close in ${years - missed.length} of ${years} years.`;
};

/** The best-scoring model's one-year-ahead forecasts of Applications. null when none are published. */
export const forecastPanel = (forecast: Forecast, nationalNote: string): ForecastPanel | null => {
  const best = bestChallenger(scoresFor(forecast.scores, "applications", 1, NATIONAL));
  const points = best ? nationalForecasts(forecast.backtest, "applications", 1, best.model) : [];
  if (points.length === 0) return null;

  const missed = points.filter(({ miss }) => Math.abs(miss) > CLOSE).map(({ year }) => year);
  const worst = points.reduce((a, b) => (Math.abs(b.miss) > Math.abs(a.miss) ? b : a));
  return {
    title: forecastTitle(missed, points.length),
    subtitle:
      `Each forecast used only earlier years. In ${worst.year} it guessed ${fmtCount(worst.forecast)} applications, ` +
      `and ${fmtCount(worst.actual)} came in. Dotted line: our forecast.${nationalNote}`,
    points: points.map(({ year, forecast, actual }) => ({ year, forecast, actual })),
    misses: new Map(
      points.map(({ year, miss }) => [
        year,
        barely(miss) ? "almost exactly right" : `${fmtPercent(Math.abs(miss))} too ${miss > 0 ? "high" : "low"}`,
      ]),
    ),
  };
};

/** 0.119 -> "11.9 points" */
const inPoints = (value: number): string => `${Math.abs(value * 100).toFixed(1)} points`;

/** The Pool Swap in the chosen year, always against 2007. null when that year has none. */
export const denialSplitPanel = (rows: ClassifierPoolSwapRow[], to: number, nationalNote: string): DenialSplit | null => {
  const row = rows.find(({ year }) => year === to);
  if (row === undefined) return null;

  if (Math.abs(row.change) < 0.01) {
    return {
      title: `By ${to}, the share turned down had barely changed.`,
      subtitle: `Compared with 2007, so there is no drop to explain yet.${nationalNote}`,
      parts: [],
    };
  }
  const explained = row.who_applied / row.change;
  const part = explained < 0.45 ? "less than half" : explained > 0.55 ? "more than half" : "about half";
  const drop = row.change < 0 ? "drop" : "rise";
  return {
    title: `Different applicants explain ${part} of the ${drop} in denials.`,
    subtitle:
      `Compared with 2007, the share turned down ${row.change < 0 ? "fell" : "rose"} ${inPoints(row.change)} by ${to}. ` +
      `The rest of the ${drop} comes from something the records don’t show.${nationalNote}`,
    parts: [
      { name: "Different people applying", points: inPoints(row.who_applied), share: explained },
      { name: "Not explained", points: inPoints(row.unexplained), share: 1 - explained },
    ],
  };
};
