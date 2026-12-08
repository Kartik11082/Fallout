// Chapter 4's model test, the Pool Swap (spec 7.2): how much of the change in the share
// turned down since 2007 the applicants themselves explain.
import type { ReactNode } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { poolSwapPoints, type PoolSwapPoint } from "../data/classifier";
import { fmtPp, fmtRate } from "../data/format";
import type { ClassifierPoolSwapRow, Meta } from "../data/types";
import { ChartCard } from "./chart";
import { axisLine, axisTick, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { useClassifier } from "./useClassifier";

const WHO_APPLIED_COLOR = "var(--color-series-3)";
const UNEXPLAINED_COLOR = "var(--color-earlier)";
const CHANGE_COLOR = "var(--color-ink)";

/** `year` is the tab's "to" year: the text describes it when the split covers it. */
export function PoolSwapPanel({ meta, year }: { meta: Meta; year: number }) {
  const load = useClassifier(meta);
  if (load.status === "loading") return null;
  if (load.status === "error") {
    return <Note>The model test could not be loaded: {load.message}</Note>;
  }
  if (load.classifier === null) {
    return (
      <Note>A model test that splits this change will appear here once the classifier results are published.</Note>
    );
  }
  if (load.classifier.poolSwap === null) {
    return (
      <Note>
        The model test is not shown: on 2007 applications it hadn't trained on, the model's average prediction was more
        than half a point from the actual rate, so its split would not add up honestly.
      </Note>
    );
  }
  return <PoolSwap rows={load.classifier.poolSwap} year={year} />;
}

function PoolSwap({ rows, year }: { rows: ClassifierPoolSwapRow[]; year: number }) {
  const points = poolSwapPoints(rows);
  const shown = points.find((point) => point.year === year) ?? points[points.length - 1];
  const check = rows[0];
  return (
    <div className="flex flex-col gap-2">
      <ChartCard<PoolSwapPoint>
        title="How much of the change since 2007 do the applicants explain?"
        subtitle={`From 2007 to ${shown.year}, the share turned down in the sampled decisions changed by ${fmtPp(shown.change)}: ${fmtPp(
          shown.whoApplied,
        )} from who applied and ${fmtPp(shown.unexplained)} left unexplained. "Who applied" is what a model of 2007's decisions expects for each year's applicants, compared with 2007.`}
        legend={[
          { label: "Who applied", color: WHO_APPLIED_COLOR },
          { label: "Unexplained", color: UNEXPLAINED_COLOR },
          { label: "Total change", color: CHANGE_COLOR },
        ]}
        height={320}
        rows={points}
        columns={[
          { label: "Year", value: (row) => String(row.year) },
          {
            label: "Share turned down",
            value: (row) => fmtRate(row.actualRate),
          },
          {
            label: "Expected with 2007's patterns",
            value: (row) => fmtRate(row.expectedRate),
          },
          { label: "Change since 2007", value: (row) => fmtPp(row.change) },
          { label: "Who applied", value: (row) => fmtPp(row.whoApplied) },
          { label: "Unexplained", value: (row) => fmtPp(row.unexplained) },
        ]}
      >
        <ResponsiveContainer>
          <ComposedChart data={points} stackOffset="sign" margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
            <CartesianGrid stroke={gridStroke} vertical={false} />
            <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
            <YAxis
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              width={64}
              tickFormatter={(value: number) => fmtPp(value)}
            />
            <ReferenceLine y={0} stroke="var(--color-axis)" />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              formatter={(value) => fmtPp(Number(value))}
            />
            <Bar
              dataKey="whoApplied"
              name="Who applied"
              stackId="split"
              fill={WHO_APPLIED_COLOR}
              isAnimationActive={false}
            />
            <Bar
              dataKey="unexplained"
              name="Unexplained"
              stackId="split"
              fill={UNEXPLAINED_COLOR}
              isAnimationActive={false}
            />
            <Line
              dataKey="change"
              name="Total change"
              stroke="none"
              dot={{ r: 4, fill: CHANGE_COLOR }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartCard>
      <p className="px-1 text-xs leading-5 text-[var(--color-muted)]">
        The unexplained part is not proof that lending standards changed. It also holds changes in which lenders were
        active (the model doesn't know the lender) and anything the records don't hold, such as credit scores. It uses
        2007's patterns only; judging 2007's applicants by a later year's patterns could split the change differently.
        Checked first: on 2007 applications it hadn't trained on, the model predicted{" "}
        {fmtRate(check.check_mean_prediction_2007, 2)} turned down against an actual{" "}
        {fmtRate(check.check_actual_rate_2007, 2)}.
      </p>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[16px] border border-dashed border-[var(--color-border)] p-6 text-sm text-[var(--color-muted)]">
      {children}
    </p>
  );
}
