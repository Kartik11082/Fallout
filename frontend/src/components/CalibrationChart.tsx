// Were the model's percentages right? One dot per group of applications: the chance the model
// gave them, against the share that was turned down. On the dashed line the two agree.
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { fmtPercent } from "../data/format";
import type { ClassifierCalibrationRow } from "../data/types";
import { axisLine, axisTick, gridStroke, tooltipStyle } from "./styles";

interface Props {
  lines: { name: string; color: string; rows: ClassifierCalibrationRow[] }[];
}

const TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];

const axis = { type: "number", domain: [0, 1], ticks: TICKS, tick: axisTick, tickLine: false, tickFormatter: fmtPercent } as const;

function DotTooltip({ active, payload }: { active?: boolean; payload?: { payload: ClassifierCalibrationRow }[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (row === undefined) return null;
  return (
    <div style={tooltipStyle} className="bg-[var(--color-surface)] px-3 py-2">
      <p>Model’s chance: {fmtPercent(row.mean_prediction)}</p>
      <p>Turned down: {fmtPercent(row.actual_rate)}</p>
    </div>
  );
}

export function CalibrationChart({ lines }: Props) {
  return (
    <div className="mt-auto pt-3.5" style={{ height: 290 }}>
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
          <CartesianGrid stroke={gridStroke} />
          <XAxis
            dataKey="mean_prediction"
            {...axis}
            axisLine={axisLine}
            label={{ value: "Chance the model gave", position: "insideBottom", offset: -12, fontSize: 13, fill: "var(--color-muted)" }}
          />
          <YAxis dataKey="actual_rate" {...axis} axisLine={false} width={52} />
          <ZAxis range={[50, 50]} />
          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke="var(--color-neutral)" strokeDasharray="4 4" />
          <Tooltip content={<DotTooltip />} />
          {lines.map(({ name, color, rows }) => (
            <Scatter
              key={name}
              name={name}
              data={[...rows].sort((a, b) => a.bin - b.bin)}
              fill={color}
              line={{ stroke: color, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
