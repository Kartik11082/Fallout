// Chapter 5, the map: which states got their money lent back to the from-year, and a
// side-by-side comparison of any two states.
import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { dollarsLabel, inflationNote, withinYears, type Filters } from "../data/filters";
import { fmtList, fmtRate } from "../data/format";
import { MAP_BINS, binColor, stateChanges, statePair, type StateChange, type StatePairPoint } from "../data/states";
import type { Dashboard } from "../data/types";
import { ChartCard, TabHeader } from "./chart";
import { endLabel } from "./chartLabels";
import { axisLine, axisTick, cardClass, chartMargin, gridStroke, quarterTicks, tooltipItemStyle, tooltipStyle } from "./styles";
import { StateMap } from "./StateMap";
import { NeedsYears } from "./ui";

const pct = (value: number | null) => fmtRate(value, 0);
const selectClass =
  "rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm text-[var(--color-ink)]";

export function TabMap({ data, filters }: { data: Dashboard; filters: Filters }) {
  const [from, to] = filters.years;
  const threshold = data.eras.dollar_recovery_threshold;
  // The headline and the map read the same rows: each state's `to` against its own `from`
  const changes = stateChanges(data.stateYear, from, to, filters.dollars);
  // The comparison starts on the states that came back most and least over the default range
  const [keyA, setKeyA] = useState(() => changes[0]?.stateKey ?? "");
  const [keyB, setKeyB] = useState(() => changes[changes.length - 1]?.stateKey ?? "");

  if (changes.length === 0) {
    return <NeedsYears need={`${from} and ${to}`} loaded={data.meta.years_loaded} />;
  }

  const dollarsBack = changes.filter((state) => (state.dollars ?? 0) >= threshold);
  const applicationsBack = changes.filter((state) => (state.applications ?? 0) >= threshold);
  const byApplications = [...changes].sort((a, b) => (b.applications ?? 0) - (a.applications ?? 0));
  const count = (states: StateChange[]) => (states.length === 0 ? "none" : states.length);
  const title = `Money lent in ${to} reached ${pct(threshold)} of ${from} in ${count(dollarsBack)} states, and applications in ${count(applicationsBack)}`;

  const mapStates = new Map(
    changes
      .filter((s) => s.dollars !== null)
      .map((s) => [s.stateKey, { color: binColor(s.dollars!), label: `${s.name}: money lent ${pct(s.dollars)} of ${from}` }]),
  );

  // Two states side by side
  const names = new Map(changes.map((state) => [state.stateKey, state.name]));
  const states = [...changes].sort((a, b) => a.name.localeCompare(b.name));
  const nameA = names.get(keyA) ?? keyA;
  const nameB = names.get(keyB) ?? keyB;
  const pair = withinYears(statePair(data.stateYear, keyA, keyB, from, filters.dollars), filters.years);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={5} title={title}>
        <p>
          Each state's {to} against its own {from}, {inflationNote(filters.dollars)}, with DC counted as a state.{" "}
          {dollarsBack.length > 0 && dollarsBack.length <= 12
            ? `Money lent in ${fmtList(dollarsBack.map((s) => s.name))} reached at least ${pct(threshold)} of each state's ${from} amount. `
            : ""}
          Applications came closest to {from} in {byApplications[0].name} ({pct(byApplications[0].applications)}) and fell
          furthest in {byApplications[byApplications.length - 1].name} (
          {pct(byApplications[byApplications.length - 1].applications)}).
        </p>
      </TabHeader>

      <ChartCard<StateChange>
        title={`Money lent in ${to}, compared with ${from}`}
        subtitle={`Each state against its own ${from}, ${dollarsLabel(filters.dollars)}. Point at a state for its number.`}
        legend={MAP_BINS.map((bin) => ({ label: bin.label, color: bin.color }))}
        height={460}
        rows={changes}
        columns={[
          { label: "State", value: (row) => row.name },
          { label: `Money lent, % of ${from}`, value: (row) => fmtRate(row.dollars) },
          { label: `Applications, % of ${from}`, value: (row) => fmtRate(row.applications) },
        ]}
      >
        <StateMap description={title} states={mapStates} />
      </ChartCard>

      <section className={cardClass}>
        <h3 className="text-lg font-semibold">Compare two states</h3>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Each state as a share of its own {from}, over the years the slider sets.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <select aria-label="First state" className={selectClass} value={keyA} onChange={(e) => setKeyA(e.target.value)}>
            {states.map((state) => (
              <option key={state.stateKey} value={state.stateKey}>
                {state.name}
              </option>
            ))}
          </select>
          <span className="text-[var(--color-muted)]">and</span>
          <select aria-label="Second state" className={selectClass} value={keyB} onChange={(e) => setKeyB(e.target.value)}>
            {states.map((state) => (
              <option key={state.stateKey} value={state.stateKey}>
                {state.name}
              </option>
            ))}
          </select>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <PairChart
          title={`Money lent, compared with ${from}`}
          subtitle={`Total amount of the loans made, ${dollarsLabel(filters.dollars)}.`}
          rows={pair}
          keys={["aDollars", "bDollars"]}
          names={[nameA, nameB]}
        />
        <PairChart
          title={`Applications, compared with ${from}`}
          subtitle="Loan requests a lender acted on."
          rows={pair}
          keys={["aApplications", "bApplications"]}
          names={[nameA, nameB]}
        />
      </div>
    </div>
  );
}

/** Two states on one chart: the first solid and dark, the second dashed and light. */
function PairChart({
  title,
  subtitle,
  rows,
  keys,
  names,
}: {
  title: string;
  subtitle: string;
  rows: StatePairPoint[];
  keys: [keyof StatePairPoint, keyof StatePairPoint];
  names: [string, string];
}) {
  const styles = [
    { color: "var(--color-later)", dash: undefined },
    { color: "var(--color-earlier)", dash: "6 4" },
  ];
  const ticks = quarterTicks(Math.max(...rows.flatMap((row) => [row[keys[0]] ?? 0, row[keys[1]] ?? 0])));
  return (
    <ChartCard<StatePairPoint>
      title={title}
      subtitle={subtitle}
      legend={names.map((name, i) => ({ label: name, color: styles[i].color }))}
      height={300}
      rows={rows}
      columns={[
        { label: "Year", value: (row) => String(row.year) },
        { label: names[0], value: (row) => fmtRate(row[keys[0]]) },
        { label: names[1], value: (row) => fmtRate(row[keys[1]]) },
      ]}
    >
      <ResponsiveContainer>
        <LineChart data={rows} margin={chartMargin}>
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
          <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={(value) => fmtRate(Number(value))} />
          {keys.map((key, i) => (
            <Line
              key={key}
              dataKey={key}
              name={names[i]}
              stroke={styles[i].color}
              strokeDasharray={styles[i].dash}
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 2, stroke: "var(--color-surface)", fill: styles[i].color }}
              label={endLabel(names[i], rows.length - 1)}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
