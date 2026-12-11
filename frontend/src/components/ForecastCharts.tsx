// The charts that set a model's predictions against what happened.
import type { BestForecast, ExpectedRates } from "../dashboard/models";
import { fmtPercent, fmtRate } from "../data/format";
import { YearChart } from "./YearChart";

interface ForecastChartProps {
  points: BestForecast["points"];
  misses: Map<number, string>;
  format: (value: number) => string;
  formatTick: (value: number) => string;
  height?: number;
}

/** One model's forecasts against what happened. */
export function ForecastChart({ points, misses, ...chart }: ForecastChartProps) {
  return (
    <YearChart
      points={points}
      series={[
        { key: "forecast", name: "Forecast", color: "var(--color-later)", kind: "dotted" },
        { key: "actual", name: "What happened", color: "var(--color-series-1)", kind: "line" },
      ]}
      years={[points[0].year, points[points.length - 1].year]} // all of them: this tab has no slider
      note={(year) => `The forecast was ${misses.get(year)}`}
      {...chart}
    />
  );
}

/** A classifier's share turned down, expected against what happened. */
export function ExpectedChart({ rates, misses, height }: ExpectedRates & { height?: number }) {
  return (
    <YearChart
      points={rates}
      series={[
        { key: "predicted", name: "Expected", color: "var(--color-later)", kind: "dotted" },
        { key: "actual", name: "What happened", color: "var(--color-series-1)", kind: "line" },
      ]}
      years={[rates[0].year, rates[rates.length - 1].year]}
      format={fmtRate}
      formatTick={fmtPercent}
      note={(year) => `What it expected was ${misses.get(year)}`}
      height={height}
    />
  );
}
