// The one chart by year that every yearly panel uses: lines or (stacked) columns, with the
// chosen years in color, the others grey, and a number only on the first and last chosen year.
// Charts share a syncId, so pointing at a year on one marks it on all of them.
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisLine, axisTick, gridStroke, tooltipStyle } from "./styles";

export interface Series {
  key: string;
  name: string; // in the tooltip
  color: string;
  kind: "line" | "column" | "dotted"; // dotted: a line to compare with, never in color
}

type Point = { year: number } & { [key: string]: number };

interface Props {
  points: Point[];
  series: Series[];
  years: [number, number];
  format: (value: number) => string;
  formatTick: (value: number) => string;
  note?: (year: number) => string; // one more line in the tooltip
  floor?: number; // where the value axis starts
  height?: number;
}

const OUTSIDE = "var(--color-border)"; // years outside the chosen range

/** Up to four gridlines above the floor, at round numbers. */
const roundTicks = (floor: number, highest: number): number[] => {
  const span = highest - floor;
  const power = 10 ** Math.floor(Math.log10(span / 3));
  const step = [1, 2, 2.5, 5, 10].map((multiple) => multiple * power).find((size) => span / size < 5) ?? span;
  return Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => floor + i * step);
};

/** A value drawn on the chart itself, with a white halo so it reads over lines. */
function ValueLabel({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      className="pointer-events-none fill-[var(--color-ink)] text-[15px] font-bold [paint-order:stroke]"
      stroke="var(--color-surface)"
      strokeWidth={4}
    >
      {text}
    </text>
  );
}

/** A year on the x axis: short ('07) when the chart is narrow, bold when it is a chosen end.
 *  `spare`: left out where there is no room for every year. */
function YearTick({ x, y, year, bold, spare }: { x: number; y: number; year: number; bold: boolean; spare: boolean }) {
  const style = `text-[13px] ${bold ? "fill-[var(--color-ink)] font-bold" : "fill-[var(--color-muted)]"}`;
  return (
    <>
      <text x={x} y={y + 14} textAnchor="middle" className={`${style} @max-lg:hidden`}>
        {year}
      </text>
      <text x={x} y={y + 14} textAnchor="middle" className={`${style} @lg:hidden ${spare ? "@max-xs:hidden" : ""}`}>
        {`’${String(year).slice(2)}`}
      </text>
    </>
  );
}

export function YearChart({ points, series, years: [from, to], format, formatTick, note, floor = 0, height = 270 }: Props) {
  const inRange = ({ year }: Point) => year >= from && year <= to;
  const chosen = (key: string) => (point: Point) => (inRange(point) ? point[key] : null);
  const isEnd = ({ year }: Point) => year === from || year === to;
  const columns = series.filter(({ kind }) => kind === "column");
  const lines = series.filter(({ kind }) => kind === "line");
  const dotted = series.filter(({ kind }) => kind === "dotted");
  const total = (point: Point) => columns.reduce((sum, { key }) => sum + point[key], 0);

  const highest = Math.max(
    ...points.flatMap((point) => [total(point), ...[...lines, ...dotted].map(({ key }) => point[key])]),
  );

  /** A dot and a number at each chosen end: below the line where it dips (or where another line is above it), above it otherwise. */
  const endDot = ({ key, color }: Series) =>
    function EndDot({ cx, cy, index }: { cx?: number; cy?: number | null; index?: number }) {
      const point = points[index ?? -1];
      if (cx == null || cy == null || point === undefined || !isEnd(point)) return <g key={index} />;
      // The chart may start or end at a chosen year
      const neighbour = points[index! + (point.year === to ? -1 : 1)];
      const dips = neighbour !== undefined && point[key] < neighbour[key];
      const below = lines.length > 1 ? lines.some((line) => point[key] < point[line.key]) : dips;
      return (
        <g key={index}>
          <circle cx={cx} cy={cy} r={6} fill={color} stroke="var(--color-surface)" strokeWidth={2} />
          <ValueLabel x={cx} y={cy + (below ? 25 : -13)} text={format(point[key])} />
        </g>
      );
    };

  /** The total on top of each chosen end's column. */
  const columnTotal = ({ x, y, width, index }: { x?: number | string; y?: number | string; width?: number | string; index?: number }) => {
    const point = points[index ?? -1];
    if (point === undefined || !isEnd(point)) return null;
    return <ValueLabel x={Number(x) + Number(width) / 2} y={Number(y) - 8} text={format(total(point))} />;
  };

  /** Everything the chart shows for one year, top of the stack first. */
  const tooltip = ({ active, label }: { active?: boolean; label?: string | number }) => {
    const point = points.find(({ year }) => year === Number(label));
    if (!active || point === undefined) return null;
    return (
      <div style={tooltipStyle} className="bg-[var(--color-surface)] px-3 py-2">
        <p className="font-bold">{point.year}</p>
        {[...dotted, ...lines, ...[...columns].reverse()].map(({ key, name }) => (
          <p key={key}>
            {name}: {format(point[key])}
          </p>
        ))}
        {columns.length > 1 ? <p>Total: {format(total(point))}</p> : null}
        {note ? <p>{note(point.year)}</p> : null}
      </div>
    );
  };

  return (
    <div className="year-chart @container mt-auto box-content pt-3.5" style={{ height }}>
      <ResponsiveContainer>
        <ComposedChart data={points} syncId="years" syncMethod="value" margin={{ top: 28, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis
            dataKey="year"
            interval={0}
            axisLine={axisLine}
            tickLine={false}
            padding={columns.length > 0 ? undefined : { left: 26, right: 26 }}
            tick={({ x, y, index, payload }: { x: number | string; y: number | string; index: number; payload: { value: number } }) => {
              const bold = payload.value === from || payload.value === to;
              return <YearTick x={Number(x)} y={Number(y)} year={payload.value} bold={bold} spare={!bold && points.length > 8 && index % 2 === 1} />;
            }}
          />
          <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} domain={[floor, highest]} ticks={roundTicks(floor, highest)} tickFormatter={formatTick} />
          <Tooltip content={tooltip} cursor={{ stroke: "var(--color-ink)" }} />

          {dotted.flatMap(({ key, color }) =>
            [{ dataKey: key, stroke: OUTSIDE }, { dataKey: chosen(key), stroke: color }].map((line) => (
              <Line key={key + line.stroke} {...line} strokeWidth={2} strokeDasharray="1 5" strokeLinecap="round" dot={false} activeDot={false} isAnimationActive={false} />
            )),
          )}
          {lines.map((line) => {
            return [
              lines.length === 1 && <Area key="fill" dataKey={chosen(line.key)} type="linear" stroke="none" fill={line.color} fillOpacity={0.09} activeDot={false} isAnimationActive={false} />,
              <Line key="outside" dataKey={line.key} stroke={OUTSIDE} strokeWidth={2} dot={false} activeDot={false} isAnimationActive={false} />,
              <Line key="chosen" dataKey={chosen(line.key)} stroke={line.color} strokeWidth={3} dot={endDot(line)} activeDot={{ r: 5 }} isAnimationActive={false} />,
            ];
          })}
          {columns.map(({ key, color }, i) => (
            <Bar
              key={key}
              dataKey={key}
              stackId="total"
              maxBarSize={56}
              radius={2}
              stroke="var(--color-surface)" // the gap between stacked parts
              label={i === columns.length - 1 ? columnTotal : undefined}
              isAnimationActive={false}
            >
              {points.map((point) => (
                <Cell key={point.year} fill={inRange(point) || columns.length > 1 ? color : OUTSIDE} fillOpacity={inRange(point) || columns.length === 1 ? 1 : 0.22} />
              ))}
            </Bar>
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
