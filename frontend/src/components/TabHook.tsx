// Chapter 1, the hook: money lent against applications, both as a share of the from-year.
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { dollarsLabel, inflationNote, withinYears, type Filters } from "../data/filters";
import { fmtRate } from "../data/format";
import { extremeAfter, indexedTo, type IndexedPoint } from "../data/story";
import type { Dashboard } from "../data/types";
import { ChartCard, HeadlineNumber, TabHeader } from "./chart";
import { endLabel } from "./chartLabels";
import { axisLine, axisTick, chartMargin, gridStroke, quarterTicks, tooltipItemStyle, tooltipStyle } from "./styles";
import { NeedsYears } from "./ui";

const pct = (value: number | null) => fmtRate(value, 0);

export function TabHook({ data, filters }: { data: Dashboard; filters: Filters }) {
  const [from, to] = filters.years;
  // The text and the chart read the same points: every year from `from` to `to`, against `from`
  const shown = withinYears(indexedTo(data.yearly, from, filters.dollars), filters.years);
  const last = shown.find((point) => point.year === to);
  if (shown.length < 2 || !last) {
    return <NeedsYears need={`${from} and ${to}`} loaded={data.meta.years_loaded} />;
  }

  const lowest = extremeAfter(shown, from, "dollars", "lowest");
  const highest = extremeAfter(shown, from, "dollars", "highest");
  const ticks = quarterTicks(Math.max(...shown.flatMap((p) => [p.dollars ?? 0, p.applications ?? 0])));
  const dollarsShare = last.dollars ?? 0;
  const applicationsShare = last.applications ?? 0;
  const side = (value: number) => (value >= 1 ? "above" : "below");
  const title =
    dollarsShare < 1 && applicationsShare < 1
      ? applicationsShare < dollarsShare
        ? `In ${to}, applications were further below ${from} than the money lent`
        : `In ${to}, the money lent was further below ${from} than applications`
      : `In ${to}, the money lent was ${side(dollarsShare)} ${from} and applications were ${side(applicationsShare)}`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={1} title={title}>
        <p>
          In {to}, the money lent was {pct(last.dollars)} of the {from} level ({inflationNote(filters.dollars)}), and loan
          applications were {pct(last.applications)} of the {from} level. Between the two years, the money lent was highest in{" "}
          {highest?.year} ({pct(highest?.value ?? null)}) and lowest in {lowest?.year} ({pct(lowest?.value ?? null)}).
        </p>
      </TabHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <HeadlineNumber
          label={`Money lent in ${to}`}
          value={pct(last.dollars)}
          note={`of the ${from} level, ${inflationNote(filters.dollars)}`}
        />
        <HeadlineNumber label={`Applications in ${to}`} value={pct(last.applications)} note={`of the ${from} level`} />
        <HeadlineNumber
          label="Lowest year for money lent"
          value={String(lowest?.year ?? "—")}
          note={`${pct(lowest?.value ?? null)} of the ${from} level`}
        />
      </div>

      <ChartCard<IndexedPoint>
        title={`Money lent and applications, compared with ${from}`}
        subtitle={`100% is the ${from} level. Money lent is the total amount of the loans made, ${dollarsLabel(filters.dollars)}.`}
        legend={[
          { label: "Money lent", color: "var(--color-series-1)" },
          { label: "Applications", color: "var(--color-series-2)" },
        ]}
        height={360}
        rows={shown}
        columns={[
          { label: "Year", value: (row) => String(row.year) },
          { label: `Money lent, % of ${from}`, value: (row) => fmtRate(row.dollars, 1) },
          { label: `Applications, % of ${from}`, value: (row) => fmtRate(row.applications, 1) },
        ]}
      >
        <ResponsiveContainer>
          <LineChart data={shown} margin={chartMargin}>
            <CartesianGrid stroke={gridStroke} vertical={false} />
            <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
            <YAxis
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              domain={[0, ticks[ticks.length - 1]]}
              ticks={ticks}
              tickFormatter={(value: number) => pct(value)}
            />
            <ReferenceLine y={1} stroke="var(--color-axis)" strokeDasharray="4 4" />
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={(value) => fmtRate(Number(value), 1)} />
            <Line
              dataKey="dollars"
              name="Money lent"
              stroke="var(--color-series-1)"
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 2, stroke: "var(--color-surface)", fill: "var(--color-series-1)" }}
              label={endLabel("Money lent", shown.length - 1)}
              isAnimationActive={false}
            />
            <Line
              dataKey="applications"
              name="Applications"
              stroke="var(--color-series-2)"
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 2, stroke: "var(--color-surface)", fill: "var(--color-series-2)" }}
              label={endLabel("Applications", shown.length - 1)}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
