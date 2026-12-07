// Chapter 2, the collapse: applications and loans made, from the from-year to the to-year.
// The default range starts in 2007, before the crash.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { withinYears, type Filters } from "../data/filters";
import { fmtMillions, fmtRate } from "../data/format";
import type { Dashboard, YearlyRow } from "../data/types";
import { ChartCard, HeadlineNumber, TabHeader } from "./chart";
import { axisLine, axisTick, chartMargin, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { NeedsYears } from "./ui";

const pct = (value: number | null) => fmtRate(value, 0);
/** "fell 39%" or "rose 12%" */
const moved = (before: number, after: number) => `${after < before ? "fell" : "rose"} ${pct(Math.abs(after / before - 1))}`;

export function TabCollapse({ data, filters }: { data: Dashboard; filters: Filters }) {
  const [from, to] = filters.years;
  const rows = withinYears(data.yearly, filters.years);
  const first = rows.find((row) => row.year === from);
  const last = rows.find((row) => row.year === to);
  if (!first || !last) {
    return <NeedsYears need={`${from} and ${to}`} loaded={data.meta.years_loaded} />;
  }

  // Share of applications that became loans: loans made / applications, as the mart defines it
  const rateFirst = first.origination_rate;
  const rateLast = last.origination_rate;
  const fewer = last.applications < first.applications;
  const largerShare = (rateLast ?? 0) > (rateFirst ?? 0);
  const title = `${fewer ? "Fewer" : "More"} people applied in ${to} than in ${from}, and a ${
    largerShare ? "larger" : "smaller"
  } share got loans`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={2} title={title}>
        <p>
          From {from} to {to}, loan applications {moved(first.applications, last.applications)} and the number of loans made{" "}
          {moved(first.originations, last.originations)}. Because applications {fewer ? "fell" : "rose"}{" "}
          {largerShare === fewer ? "faster" : "more slowly"} than loans made, the share of applications that became loans
          went from {fmtRate(rateFirst)} to {fmtRate(rateLast)}.
        </p>
      </TabHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <HeadlineNumber
          label={`Applications in ${to}`}
          value={fmtMillions(last.applications)}
          note={`${fmtMillions(first.applications)} in ${from}`}
        />
        <HeadlineNumber
          label={`Loans made in ${to}`}
          value={fmtMillions(last.originations)}
          note={`${fmtMillions(first.originations)} in ${from}`}
        />
        <HeadlineNumber
          label={`Became loans in ${to}`}
          value={fmtRate(rateLast)}
          note={`of applications, against ${fmtRate(rateFirst)} in ${from}`}
        />
      </div>

      <ChartCard<YearlyRow>
        title="Applications and loans made"
        subtitle="Applications are loan requests a lender acted on. Loans bought from other lenders and preapproval requests are left out. The gap between the bars is the applications that did not become loans."
        legend={[
          { label: "Applications", color: "var(--color-series-2)" },
          { label: "Loans made", color: "var(--color-series-3)" },
        ]}
        height={360}
        rows={rows}
        columns={[
          { label: "Year", value: (row) => String(row.year) },
          { label: "Applications", value: (row) => row.applications.toLocaleString("en-US") },
          { label: "Loans made", value: (row) => row.originations.toLocaleString("en-US") },
          { label: "Became loans", value: (row) => fmtRate(row.origination_rate) },
        ]}
      >
        <ResponsiveContainer>
          <BarChart data={rows} margin={{ ...chartMargin, right: 8 }} barGap={2}>
            <CartesianGrid stroke={gridStroke} vertical={false} />
            <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} tickCount={6} tickFormatter={(value: number) => fmtMillions(value)} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} cursor={{ fill: "var(--color-sand)" }} formatter={(value) => fmtMillions(Number(value))} />
            <Bar dataKey="applications" name="Applications" fill="var(--color-series-2)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="originations" name="Loans made" fill="var(--color-series-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
