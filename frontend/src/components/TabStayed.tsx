// Chapter 4, who stayed: the share of applications lenders turned down, by applicant
// income, in the from-year and the to-year.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { type Filters } from "../data/filters";
import { fmtRate } from "../data/format";
import { compareIncomeBands, type IncomeComparePoint } from "../data/stayed";
import type { Dashboard } from "../data/types";
import { ChartCard, TabHeader } from "./chart";
import { axisLine, axisTick, chartMargin, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { PoolSwapPanel } from "./PoolSwapPanel";
import { NeedsYears } from "./ui";

const pct = (value: number | null) => fmtRate(value, 0);
// Short axis labels so six bands fit; the table under the chart has the full names
const shortBand = (band: string) =>
  band.replace("k–", "–").replace("Under ", "< ").replace(" and over", "+").replace("Not reported", "Not given");

export function TabStayed({ data, filters }: { data: Dashboard; filters: Filters }) {
  const [from, to] = filters.years;
  const first = data.yearly.find((row) => row.year === from);
  const last = data.yearly.find((row) => row.year === to);
  // The text and the chart read the same rows: turn-down rate by income band, `from` against `to`
  const bands = compareIncomeBands(data.applicantProfile, from, to, "denialRate");
  if (!first || !last || bands.length === 0) {
    return <NeedsYears need={`${from} and ${to}`} loaded={data.meta.years_loaded} />;
  }

  const reported = bands.filter((band) => band.band !== "Not reported");
  const lowest = reported[0];
  const highest = reported[reported.length - 1];
  const fell = reported.filter((band) => (band.b ?? 0) < (band.a ?? 0)).length;
  const title =
    fell === reported.length
      ? `Lenders turned down a smaller share of applicants at every income level in ${to} than in ${from}`
      : fell === 0
        ? `Lenders turned down a larger share of applicants at every income level in ${to} than in ${from}`
        : `The share turned down fell for ${fell} of ${reported.length} income levels`;
  const twoYears = [
    { label: String(from), color: "var(--color-earlier)" },
    { label: String(to), color: "var(--color-later)" },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={4} title={title}>
        <p>
          Lenders turned down {fmtRate(first.denial_rate)} of the applications they decided on in {from} and{" "}
          {fmtRate(last.denial_rate)} in {to}. For applicants earning {lowest.band.toLowerCase()} a year, it went from{" "}
          {pct(lowest.a)} to {pct(lowest.b)}. For those earning {highest.band.toLowerCase()}, it went from {pct(highest.a)} to{" "}
          {pct(highest.b)}. Incomes are in 2017 dollars, so each band holds the same buying power in every year.
        </p>
        <p className="mt-2 text-[var(--color-muted)]">
          The mortgage records hold no credit scores or debts, so these numbers cannot tell whether applicants had better
          credit or lenders became less strict. The model test below measures how much of the change the applicants' loans
          and incomes explain.
        </p>
      </TabHeader>

      <ChartCard<IncomeComparePoint>
        title="Applications turned down, by applicant income"
        subtitle={`Share of the applications lenders decided on that they turned down, ${from} and ${to}. Incomes are in 2017 dollars.`}
        legend={twoYears}
        height={360}
        rows={bands}
        columns={[
          { label: "Income", value: (row) => row.band },
          { label: String(from), value: (row) => fmtRate(row.a) },
          { label: String(to), value: (row) => fmtRate(row.b) },
        ]}
      >
        <ResponsiveContainer>
          <BarChart data={bands} margin={{ ...chartMargin, right: 8 }} barGap={2}>
            <CartesianGrid stroke={gridStroke} vertical={false} />
            <XAxis dataKey="band" tick={{ ...axisTick, fontSize: 11 }} axisLine={axisLine} tickLine={false} interval={0} tickFormatter={shortBand} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(value: number) => pct(value)} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} cursor={{ fill: "var(--color-sand)" }} formatter={(value) => fmtRate(Number(value))} />
            <Bar dataKey="a" name={String(from)} fill="var(--color-earlier)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="b" name={String(to)} fill="var(--color-later)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <PoolSwapPanel meta={data.meta} year={to} />
    </div>
  );
}
