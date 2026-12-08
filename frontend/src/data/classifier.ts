// Shapes the classifier results for chapter 7 and the Pool Swap panel in chapter 4.
// No score is computed here: AUC, log loss, the bins and the split come from
// ml/fallout_ml/drift.py.
import type {
  ClassifierCalibrationRow,
  ClassifierDriftRow,
  ClassifierFamily,
  ClassifierPoolSwapRow,
  Experiment,
  ModelSelectionRow,
} from "./types";

/** The four candidates, simplest first, as selection.py breaks a tie. */
export const FAMILIES: { id: ClassifierFamily; label: string }[] = [
  { id: "base_rate", label: "Base rate" },
  { id: "logistic", label: "Logistic regression" },
  { id: "hist_gradient_boosting", label: "Gradient boosting" },
  { id: "random_forest", label: "Random forest" },
];

export const familyLabel = (id: ClassifierFamily): string => FAMILIES.find((family) => family.id === id)?.label ?? id;

export const EXPERIMENTS: { id: Experiment; label: string; color: string }[] = [
  { id: "A", label: "Trained on 2007 only", color: "var(--color-series-2)" },
  {
    id: "B",
    label: "Retrained on the year before",
    color: "var(--color-series-1)",
  },
];

export type DriftMetric = "roc_auc" | "log_loss";

export interface DriftPoint {
  year: number;
  a: number; // experiment A's score that year
  b: number; // experiment B's
  bTrainedOn: string; // the year B's model learned from
  actualRate: number;
}

/** A against B, one point per test year. */
export function driftSeries(drift: ClassifierDriftRow[], metric: DriftMetric): DriftPoint[] {
  const a = drift.filter((row) => row.experiment === "A");
  return a
    .map((rowA) => {
      const rowB = drift.find((row) => row.experiment === "B" && row.year === rowA.year);
      return rowB
        ? {
            year: rowA.year,
            a: rowA[metric],
            b: rowB[metric],
            bTrainedOn: rowB.train_years,
            actualRate: rowA.actual_rate,
          }
        : null;
    })
    .filter((point): point is DriftPoint => point !== null)
    .sort((p, q) => p.year - q.year);
}

export interface CalibrationPoint {
  bin: string; // "20–30%"
  predicted: number;
  actual: number;
  rows: number;
}

/** One experiment's calibration in one year: predicted against actual, per bin. */
export function calibrationFor(
  calibration: ClassifierCalibrationRow[],
  experiment: Experiment,
  year: number,
): CalibrationPoint[] {
  return calibration
    .filter((row) => row.experiment === experiment && row.year === year)
    .sort((p, q) => p.bin - q.bin)
    .map((row) => ({
      bin: `${Math.round(row.bin_low * 100)}–${Math.round(row.bin_high * 100)}%`,
      predicted: row.mean_prediction,
      actual: row.actual_rate,
      rows: row.rows,
    }));
}

export interface TrialPoint {
  family: ClassifierFamily;
  x: number; // the family's position, simplest first, spread by candidate so none hide
  logLoss: number;
  settings: string; // "C 0.131" or "learning_rate 0.031, max_leaf_nodes 64, …"
  chosen: boolean;
  bestInFamily: boolean;
}

const fmtSetting = (value: unknown): string =>
  typeof value === "number" && !Number.isInteger(value) ? value.toPrecision(3) : String(value);

/** Every candidate of the 2007 search, ready to draw by family. */
export function trialPoints(selection: ModelSelectionRow[]): TrialPoint[] {
  return selection.map((row) => {
    const params = JSON.parse(row.params) as Record<string, unknown>;
    const settings = Object.entries(params)
      .map(([name, value]) => `${name} ${fmtSetting(value)}`)
      .join(", ");
    // Candidates spread across 60% of the family's slot, in candidate order
    const tried = selection.filter((other) => other.family === row.family).length;
    const spread = tried > 1 ? (row.candidate / (tried - 1) - 0.5) * 0.6 : 0;
    return {
      family: row.family,
      x: FAMILIES.findIndex((family) => family.id === row.family) + spread,
      logLoss: row.mean_log_loss,
      settings: settings || "no settings",
      chosen: row.chosen,
      bestInFamily: row.best_in_family,
    };
  });
}

export interface PoolSwapPoint {
  year: number;
  whoApplied: number; // percentage points
  unexplained: number;
  change: number;
  actualRate: number;
  expectedRate: number;
}

/** The Pool Swap in percentage points, by year. */
export function poolSwapPoints(rows: ClassifierPoolSwapRow[]): PoolSwapPoint[] {
  return [...rows]
    .sort((p, q) => p.year - q.year)
    .map((row) => ({
      year: row.year,
      whoApplied: row.who_applied * 100,
      unexplained: row.unexplained * 100,
      change: row.change * 100,
      actualRate: row.actual_rate,
      expectedRate: row.expected_rate,
    }));
}
