// The chart under a search answer, one form per query shape.
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Query } from "../ask/compile";
import type { Row } from "../ask/duckdb";
import type { MetricKind } from "../ask/registry";
import { fmtDollars000s, fmtInt, fmtMillions, fmtRate } from "../data/format";
import { axisLine, axisTick, gridStroke, tileClass, tooltipItemStyle, tooltipStyle } from "./styles";
import { StateMap } from "./StateMap";

const formatValue = (kind: MetricKind, value: Row[string]): string => {
  const number = value === null ? null : Number(value);
  if (kind === "rate") return fmtRate(number);
  if (kind === "dollars") return fmtDollars000s(number);
  return fmtInt(number);
};

const formatAxis = (kind: MetricKind, value: number): string => {
  if (kind === "rate") return fmtRate(value, 0);
  if (kind === "dollars") return fmtDollars000s(value);
  return value >= 1_000_000 ? fmtMillions(value) : fmtInt(value);
};

function ValueTile({ label, value }: { label: string; value: string }) {
  return (
    <div className={tileClass}>
      <p className="text-sm text-[var(--color-muted)]">{label}</p>
      <p className="mt-1 text-3xl font-bold">{value}</p>
    </div>
  );
}

/** Four map colours by quartile of the values shown, since measures have no fixed scale. */
function AnswerMap({ rows, kind, label }: { rows: Row[]; kind: MetricKind; label: string }) {
  const values = rows.map((row) => Number(row.value)).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const cut = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  const cuts = [cut(0.25), cut(0.5), cut(0.75)];
  const colors = ["var(--color-map-1)", "var(--color-map-2)", "var(--color-map-3)", "var(--color-map-4)"];
  const colorOf = (value: number) => colors[cuts.filter((c) => value >= c).length];
  const states = new Map(
    rows
      .filter((row) => row.value !== null)
      .map((row) => [
        String(row.state_key),
        { color: colorOf(Number(row.value)), label: `${row.state_name}\n${formatValue(kind, row.value)}` },
      ]),
  );
  const legend = [
    `Under ${formatValue(kind, cuts[0])}`,
    `${formatValue(kind, cuts[0])} to ${formatValue(kind, cuts[1])}`,
    `${formatValue(kind, cuts[1])} to ${formatValue(kind, cuts[2])}`,
    `${formatValue(kind, cuts[2])} or more`,
  ];
  return (
    <>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-[var(--color-muted)]">
        {legend.map((label, i) => (
          <li key={colors[i]} className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colors[i] }} />
            {label}
          </li>
        ))}
      </ul>
      <StateMap description={`Map of ${label} by state`} states={states} />
    </>
  );
}

export function AnswerChart({ query, rows }: { query: Query; rows: Row[] }) {
  const { kind, label } = query.metric;
  const tick = (value: number) => formatAxis(kind, value);
  const tooltip = (value: unknown) => formatValue(kind, value as number);

  switch (query.shape) {
    case "number":
      return <ValueTile label={label} value={formatValue(kind, rows[0]?.value ?? null)} />;
    case "pair":
      return (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((row) => (
            <ValueTile key={String(row.item)} label={String(row.item)} value={formatValue(kind, row.value)} />
          ))}
        </div>
      );
    case "map":
      return <AnswerMap rows={rows} kind={kind} label={label} />;
    case "line":
      return (
        <div style={{ height: 300 }}>
          <ResponsiveContainer>
            <LineChart data={rows} margin={{ top: 8, right: 24, bottom: 8, left: 0 }}>
              <CartesianGrid stroke={gridStroke} vertical={false} />
              <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
              <YAxis tick={axisTick} axisLine={false} tickLine={false} width={64} tickFormatter={tick} />
              <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={tooltip} />
              <Line
                dataKey="value"
                name={label}
                stroke="var(--color-series-1)"
                strokeWidth={2.5}
                dot={{ r: 3 }}
                activeDot={{ r: 6 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      );
    case "ranking":
    case "parts":
      return (
        <div style={{ height: 16 + rows.length * 34 }}>
          <ResponsiveContainer>
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }}>
              {/* Every bar carries its number, so the value axis is hidden */}
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey={query.shape === "ranking" ? "state_name" : "item"}
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                width={130}
                interval={0}
              />
              <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} cursor={{ fill: "var(--color-sand)" }} formatter={tooltip} />
              <Bar dataKey="value" name={label} fill="var(--color-series-1)" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                <LabelList dataKey="value" position="right" formatter={tooltip} fontSize={13} fill="var(--color-ink)" />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
  }
}
