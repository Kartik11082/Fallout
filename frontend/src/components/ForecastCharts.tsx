// The charts that compare the forecasting models.
import { Bar, CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BestForecast, ForecastsCompared } from "../dashboard/models";
import { signedChange } from "../dashboard/words";
import { axisLine, axisTick, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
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

/** How big each model's misses were. */
export function ScoreBars({ scores }: { scores: ForecastsCompared["scores"] }) {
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

const STEP = 0.05;
const percent = (value: number) => signedChange(value, "percent");

/** What the interest rate model learned, for each year it forecast. */
export function RateEffectChart({ points }: { points: NonNullable<ForecastsCompared["rates"]>["points"] }) {
  // A gridline every 5%, always with zero
  const effects = points.map(({ effect }) => effect);
  const [low, high] = [Math.floor(Math.min(...effects, 0) / STEP), Math.ceil(Math.max(...effects, 0) / STEP)];
  const ticks = Array.from({ length: high - low + 1 }, (_, i) => (low + i) * STEP);
  return (
    <div className="mt-auto pt-3.5" style={{ height: 230 }}>
      <ResponsiveContainer>
        <ComposedChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
          <YAxis
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            width={52}
            domain={[low * STEP, high * STEP]}
            ticks={ticks}
            tickFormatter={percent}
          />
          <ReferenceLine y={0} stroke="var(--color-axis)" />
          <Tooltip
            contentStyle={tooltipStyle}
            itemStyle={tooltipItemStyle}
            cursor={{ stroke: "var(--color-ink)" }}
            formatter={(value) => percent(Number(value))}
          />
          <Bar dataKey="effect" name="Per extra point" fill="var(--color-series-1)" maxBarSize={56} radius={2} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
