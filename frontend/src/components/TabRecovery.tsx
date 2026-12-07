// Chapter 3, a partial recovery: money lent by loan purpose. With the default range, the
// years that came closest to 2007 were mostly refinancing.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { dollarsLabel, inflationNote, withinYears, type Filters } from "../data/filters";
import { fmtDollars000s, fmtRate } from "../data/format";
import { PURPOSES, dollarsByPurpose, type PurposeDollarsPoint } from "../data/story";
import type { Dashboard } from "../data/types";
import { ChartCard, HeadlineNumber, TabHeader } from "./chart";
import { axisLine, axisTick, chartMargin, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { NeedsYears } from "./ui";

const pct = (value: number | null) => fmtRate(value, 0);

export function TabRecovery({ data, filters }: { data: Dashboard; filters: Filters }) {
  const [from, to] = filters.years;
  // The text and the chart read the same rows: money lent by purpose, from `from` to `to`
  const rows = withinYears(dollarsByPurpose(data.loanMix, filters.dollars), filters.years);
  const first = rows.find((row) => row.year === from);
  const last = rows.find((row) => row.year === to);
  if (!first || !last || first.total === 0) {
    return <NeedsYears need={`${from} and ${to}`} loaded={data.meta.years_loaded} />;
  }

  // The year after `from` with the most money lent
  const best = rows.filter((row) => row.year > from).reduce((a, b) => (b.total > a.total ? b : a));
  const bestShare = best.total / first.total;
  const refiCarried = bestShare < 1 && (best.refinanceShare ?? 0) > (first.refinanceShare ?? 0);
  const title =
    bestShare >= 1
      ? `The money lent passed its ${from} level in ${best.year}`
      : refiCarried
        ? "Refinancing carried the near misses"
        : `No year after ${from} got back to the ${from} amount`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={3} title={title}>
        <p>
          After {from}, the money lent was highest in {best.year}, at {pct(bestShare)} of the {from} amount (
          {inflationNote(filters.dollars)}). Refinancing made up {pct(best.refinanceShare)} of the money lent in {best.year},
          against {pct(first.refinanceShare)} in {from}. In {to}, home purchases made up {pct(last.purchaseShare)} of the
          money lent and refinancing {pct(last.refinanceShare)}.
        </p>
      </TabHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <HeadlineNumber
          label={`Highest year after ${from}`}
          value={String(best.year)}
          note={`${pct(bestShare)} of the ${from} amount, ${inflationNote(filters.dollars)}`}
        />
        <HeadlineNumber
          label={`Refinancing in ${best.year}`}
          value={pct(best.refinanceShare)}
          note={`of the money lent, against ${pct(first.refinanceShare)} in ${from}`}
        />
        <HeadlineNumber
          label={`Home purchases in ${to}`}
          value={pct(last.purchaseShare)}
          note={`of the money lent, against ${pct(first.purchaseShare)} in ${from}`}
        />
      </div>

      <ChartCard<PurposeDollarsPoint>
        title="Money lent by loan purpose"
        subtitle={`Total amount of the loans made, ${dollarsLabel(filters.dollars)}. The table gives each purpose's share of the year.`}
        legend={PURPOSES.map((purpose) => ({ label: purpose.label, color: `var(--color-${purpose.key})` }))}
        height={360}
        rows={rows}
        columns={[
          { label: "Year", value: (row) => String(row.year) },
          { label: "Total", value: (row) => fmtDollars000s(row.total) },
          ...PURPOSES.map((purpose) => ({
            label: purpose.label,
            value: (row: PurposeDollarsPoint) => `${fmtDollars000s(row[purpose.key])} (${pct(row[`${purpose.key}Share`])})`,
          })),
        ]}
      >
        <ResponsiveContainer>
          <BarChart data={rows} margin={{ ...chartMargin, right: 8 }}>
            <CartesianGrid stroke={gridStroke} vertical={false} />
            <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} tickCount={6} tickFormatter={(value: number) => fmtDollars000s(value)} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              cursor={{ fill: "var(--color-sand)" }}
              formatter={(value) => fmtDollars000s(Number(value))}
              itemSorter={(item) => PURPOSES.findIndex((purpose) => purpose.key === item.dataKey)} // legend order
            />
            {PURPOSES.map((purpose, i) => (
              <Bar
                key={purpose.key}
                dataKey={purpose.key}
                name={purpose.label}
                stackId="purpose"
                fill={`var(--color-${purpose.key})`}
                stroke="var(--color-surface)"
                strokeWidth={2}
                radius={i === PURPOSES.length - 1 ? [4, 4, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
