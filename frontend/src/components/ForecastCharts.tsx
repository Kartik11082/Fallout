// The charts that compare the forecasting models.
import type { BestForecast, Score } from "../dashboard/models";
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

/** How big each model's errors were. */
export function ScoreBars({ scores }: { scores: Score[] }) {
  return (
    <ul className="mt-3 flex flex-1 flex-col justify-around">
      {scores.map(({ name, text, size }) => (
        <li key={name} className="grid min-h-12 grid-cols-[8em_minmax(0,1fr)_7em] items-center gap-3 text-[15px]">
          <span className="leading-tight">{name}</span>
          <span className="h-4 rounded-r bg-[var(--color-series-1)]" style={{ width: `${size * 100}%` }} />
          <span className="text-right font-bold leading-tight">{text}</span>
        </li>
      ))}
    </ul>
  );
}
