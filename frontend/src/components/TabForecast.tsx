// Chapter 6, could a model have told us? The rolling-origin backtest (ADR 0006): four
// models forecast each year from the years before it, scored against "same as last year".
import { useEffect, useState, type ReactNode } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ALL_JURISDICTIONS,
  MODELS,
  NATIONAL,
  TARGETS,
  bestChallenger,
  modelLabel,
  modelName,
  nationalForecasts,
  rateEffects,
  scoresFor,
  type ForecastPoint,
  type Horizon,
  type RateEffectPoint,
} from "../data/forecast";
import { MISSING, fmtDollars000s, fmtList, fmtMillions, fmtRate } from "../data/format";
import { loadForecast } from "../data/load";
import type { Forecast, ForecastScoresRow, ForecastTarget, Meta } from "../data/types";
import { ChartCard, TabHeader } from "./chart";
import { axisLine, axisTick, cardClass, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; forecast: Forecast | null };

// Colors follow the entity: money lent is series 1, applications series 2 (index.css)
const TARGET_COLOR: Record<ForecastTarget, string> = {
  applications: "var(--color-series-2)",
  originated_amount_real_000s: "var(--color-series-1)",
};
const ACTUAL_COLOR = "var(--color-later)";

const ratio = (value: number | null) => (value === null || !Number.isFinite(value) ? MISSING : value.toFixed(2));
const signedPct = (value: number) => `${value > 0 ? "+" : ""}${fmtRate(value, 0)}`;
/** +0.39 -> "39% too high" */
const missText = (miss: number) => `${fmtRate(Math.abs(miss), 0)} too ${miss > 0 ? "high" : "low"}`;

export function TabForecast({ meta }: { meta: Meta }) {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [target, setTarget] = useState<ForecastTarget>("applications");
  const [horizon, setHorizon] = useState<Horizon>(1);

  useEffect(() => {
    let cancelled = false;
    loadForecast(meta)
      .then((forecast) => !cancelled && setLoad({ status: "ready", forecast }))
      .catch((error: unknown) => !cancelled && setLoad({ status: "error", message: String(error) }));
    return () => {
      cancelled = true;
    };
  }, [meta]);

  if (load.status === "loading") {
    return <Notice>Loading the forecast results…</Notice>;
  }
  if (load.status === "error") {
    return <Notice>The forecast results could not be loaded: {load.message}</Notice>;
  }
  if (load.forecast === null) {
    return <Notice>No forecast run has been published yet. This chapter appears after the first one.</Notice>;
  }

  const { forecast } = load;
  const fmtValue = target === "applications" ? fmtMillions : fmtDollars000s;
  const targetLabel = TARGETS.find((t) => t.id === target)?.label ?? target;
  const allScores = scoresFor(forecast.scores, target, horizon, ALL_JURISDICTIONS);
  const nationalScores = scoresFor(forecast.scores, target, horizon, NATIONAL);
  const best = bestChallenger(allScores);
  const naiveSeries = nationalForecasts(forecast.backtest, target, horizon, "naive");
  const worstNaive = naiveSeries.reduce<ForecastPoint | undefined>(
    (worst, point) => (!worst || Math.abs(point.miss) > Math.abs(worst.miss) ? point : worst),
    undefined,
  );
  const beat = allScores.filter((row) => row.model !== "naive" && row.mase_vs_naive < 1);
  const effects = rateEffects(forecast.backtest, target, horizon);
  const stamp = forecast.backtest[0];
  const ahead = horizon === 1 ? "One year ahead" : "Three years ahead";
  const years = naiveSeries.map((point) => point.year);

  const title =
    best && best.mase_vs_naive < 1
      ? `${ahead}, ${modelName(best.model)} beat "same as last year" for ${targetLabel.toLowerCase()}`
      : `${ahead}, no model beat "same as last year" for ${targetLabel.toLowerCase()}`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={6} title={title}>
        <p>
          Each model forecast {years[0]}–{years[years.length - 1]} {horizon === 1 ? "one year" : "three years"} ahead, every
          time trained only on the years before. Across the 50 states, DC and the rest,{" "}
          {beat.length > 0
            ? `${fmtList(beat.map((row) => modelName(row.model)))} made smaller errors than repeating the last value`
            : "no model made smaller errors than repeating the last value"}
          {best ? `; the best, ${modelName(best.model)}, made errors ${ratio(best.mase_vs_naive)} times as large` : ""}.
          {worstNaive
            ? ` Nationally, "same as last year" missed most in ${worstNaive.year}: its forecast was ${missText(worstNaive.miss)}.`
            : ""}
        </p>
        <p className="mt-2 text-[var(--color-muted)]">
          The first forecasts are for 2012, so this tests how predictable lending was after the crash, not whether anyone
          could have seen the crash coming. Money lent is in 2017 dollars.
        </p>
      </TabHeader>

      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm text-[var(--color-muted)]">
        <Choice
          label="Forecast"
          options={TARGETS.map((t) => ({ value: t.id, label: t.label }))}
          value={target}
          onChange={setTarget}
        />
        <Choice
          label="How far ahead"
          options={[
            { value: 1 as Horizon, label: "One year" },
            { value: 3 as Horizon, label: "Three years" },
          ]}
          value={horizon}
          onChange={setHorizon}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {MODELS.map((model) => (
          <ModelChart
            key={model.id}
            title={model.label}
            about={model.about}
            points={nationalForecasts(forecast.backtest, target, horizon, model.id)}
            color={TARGET_COLOR[target]}
            fmtValue={fmtValue}
            horizon={horizon}
          />
        ))}
      </div>

      <ScoresChart all={allScores} national={nationalScores} horizon={horizon} />

      <RateEffectChart points={effects} targetLabel={targetLabel} horizon={horizon} />

      <p className="text-xs leading-5 text-[var(--color-muted)]">
        From SageMaker job {forecast.job}, model version {stamp?.model_version}, code version {stamp?.code_version}. Each
        forecast was trained on 2007 up to its origin year; the scores compare each model with the {stamp?.baseline} forecast
        on the same folds.
      </p>
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-8">
      <p className={`${cardClass} text-sm text-[var(--color-muted)]`}>{children}</p>
    </div>
  );
}

/** A row of buttons that picks one option, like the inflation switch in the filter bar. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-2">
      <span>{label}</span>
      <div className="flex overflow-hidden rounded-md border border-[var(--color-border)]">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={`px-3 py-1 ${
              value === option.value
                ? "bg-[var(--color-ink)] text-white"
                : "bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-sand)]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One model's national forecasts against what happened, with its range where it has one. */
function ModelChart({
  title,
  about,
  points,
  color,
  fmtValue,
  horizon,
}: {
  title: string;
  about: string;
  points: ForecastPoint[];
  color: string;
  fmtValue: (value: number | null) => string;
  horizon: Horizon;
}) {
  const withRange = points.filter((point) => point.range !== null).length;
  const rangeNote =
    withRange === 0
      ? horizon === 3
        ? "No range: three years ahead, too few earlier misses were known at each origin."
        : "No range: too few earlier misses."
      : "The band is the range of this model's earlier misses, applied to each forecast.";
  return (
    <ChartCard<ForecastPoint>
      title={title}
      subtitle={`National total; ${about}. ${rangeNote}`}
      legend={[
        { label: "What happened", color: ACTUAL_COLOR },
        { label: "Forecast", color },
      ]}
      height={260}
      rows={points}
      columns={[
        { label: "Year", value: (row) => String(row.year) },
        { label: "Trained up to", value: (row) => String(row.origin) },
        { label: "Forecast", value: (row) => fmtValue(row.forecast) },
        { label: "What happened", value: (row) => fmtValue(row.actual) },
        { label: "Forecast vs what happened", value: (row) => missText(row.miss) },
        {
          label: "Range",
          value: (row) => (row.range ? `${fmtValue(row.range[0])} to ${fmtValue(row.range[1])}` : MISSING),
        },
      ]}
    >
      <ResponsiveContainer>
        <ComposedChart data={points} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
          <YAxis
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            width={64}
            domain={["auto", "auto"]}
            tickFormatter={(value: number) => fmtValue(value)}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            itemStyle={tooltipItemStyle}
            formatter={(value) =>
              Array.isArray(value) ? `${fmtValue(Number(value[0]))} to ${fmtValue(Number(value[1]))}` : fmtValue(Number(value))
            }
          />
          <Area
            dataKey="range"
            name="Range"
            stroke="none"
            fill={color}
            fillOpacity={0.15}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="actual"
            name="What happened"
            stroke={ACTUAL_COLOR}
            strokeWidth={2}
            dot={{ r: 3, fill: ACTUAL_COLOR }}
            isAnimationActive={false}
          />
          <Line
            dataKey="forecast"
            name="Forecast"
            stroke={color}
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={{ r: 3, fill: color }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** MASE against naive per model: below 1 means smaller errors than "same as last year". */
function ScoresChart({ all, national, horizon }: { all: ForecastScoresRow[]; national: ForecastScoresRow[]; horizon: Horizon }) {
  const rows = all.map((row) => ({
    ...row,
    label: modelLabel(row.model),
    national: national.find((n) => n.model === row.model),
  }));
  return (
    <ChartCard<(typeof rows)[number]>
      title="Errors compared with “same as last year”"
      subtitle="Each model's scaled error (MASE) over the 52 jurisdictions, divided by the naive forecast's on the same folds. Below 1 is better than repeating last year."
      height={220}
      rows={rows}
      columns={[
        { label: "Model", value: (row) => row.label },
        { label: "Error vs naive, 52 jurisdictions", value: (row) => ratio(row.mase_vs_naive) },
        { label: "Error vs naive, national", value: (row) => ratio(row.national?.mase_vs_naive ?? null) },
        { label: "Share of total missed (WAPE)", value: (row) => fmtRate(row.wape) },
        {
          label: "Actual inside the range",
          value: (row) => (horizon === 1 && row.coverage !== null ? fmtRate(row.coverage, 0) : MISSING),
        },
      ]}
    >
      <ResponsiveContainer>
        <BarChart data={rows} layout="vertical" margin={{ top: 8, right: 48, bottom: 8, left: 8 }}>
          <CartesianGrid stroke={gridStroke} horizontal={false} />
          <XAxis type="number" tick={axisTick} axisLine={axisLine} tickLine={false} domain={[0, "auto"]} />
          <YAxis type="category" dataKey="label" tick={axisTick} axisLine={false} tickLine={false} width={130} />
          <ReferenceLine x={1} stroke="var(--color-ink)" strokeDasharray="4 4" />
          <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={(value) => ratio(Number(value))} />
          <Bar
            dataKey="mase_vs_naive"
            name="Error vs naive"
            fill={ACTUAL_COLOR}
            isAnimationActive={false}
            label={{ position: "right", fontSize: 12, fill: "var(--color-ink)", formatter: (v: unknown) => ratio(Number(v)) }}
          />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** What the rates model learned in each fold about the year-end 10-year rate. */
function RateEffectChart({ points, targetLabel, horizon }: { points: RateEffectPoint[]; targetLabel: string; horizon: Horizon }) {
  const effects = points.map((point) => point.effect);
  const span =
    effects.length > 0 ? `between ${signedPct(Math.min(...effects))} and ${signedPct(Math.max(...effects))}` : MISSING;
  return (
    <ChartCard<RateEffectPoint>
      title="What the rates model learned about interest rates"
      subtitle={`In each fold, a one-point rise in the year-end 10-year rate went with ${span} ${targetLabel.toLowerCase()} over the next ${horizon === 1 ? "year" : "three years"}, learned from the years up to the origin.`}
      height={220}
      rows={points}
      columns={[
        { label: "Forecast year", value: (row) => String(row.year) },
        { label: "Trained up to", value: (row) => String(row.origin) },
        { label: "Change per +1 point of rate", value: (row) => signedPct(row.effect) },
      ]}
    >
      <ResponsiveContainer>
        <BarChart data={points} margin={{ top: 16, right: 16, bottom: 8, left: 8 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
          <YAxis
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            domain={[(low: number) => Math.min(low, 0), (high: number) => Math.max(high, 0)]}
            tickFormatter={(value: number) => `${value > 0 ? "+" : ""}${fmtRate(value, 1)}`}
          />
          <ReferenceLine y={0} stroke="var(--color-axis)" />
          <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={(value) => signedPct(Number(value))} />
          <Bar dataKey="effect" name="Change per +1 point" fill={ACTUAL_COLOR} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
