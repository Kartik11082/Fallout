// Every classifier tried on 2007, one dot each and a row for each kind. Further left is better.
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import type { ClassifiersCompared } from "../dashboard/models";
import { axisLine, axisTick, gridStroke, tooltipStyle } from "./styles";

type Trial = ClassifiersCompared["tried"][number];

function TrialTooltip({ active, payload }: { active?: boolean; payload?: { payload: Trial }[] }) {
  const trial = active ? payload?.[0]?.payload : undefined;
  if (trial === undefined) return null;
  return (
    <div style={tooltipStyle} className="max-w-72 bg-[var(--color-surface)] px-3 py-2">
      <p className="font-bold">{trial.kind}</p>
      <p>Error: {trial.error.toFixed(4)}</p>
      {trial.settings === "" ? null : <p className="text-[var(--color-muted)]">{trial.settings}</p>}
    </div>
  );
}

export function TrialsChart({ kinds, tried }: Pick<ClassifiersCompared, "kinds" | "tried">) {
  return (
    <div className="mt-auto pt-3.5" style={{ height: 320 }}>
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
          <CartesianGrid stroke={gridStroke} horizontal={false} />
          <XAxis
            type="number"
            dataKey="error"
            domain={["auto", "auto"]}
            tick={axisTick}
            axisLine={axisLine}
            tickLine={false}
            tickFormatter={(value: number) => value.toFixed(2)}
            label={{ value: "Error (log loss)", position: "insideBottom", offset: -12, fontSize: 13, fill: "var(--color-muted)" }}
          />
          <YAxis
            type="number"
            dataKey="row"
            domain={[-0.5, kinds.length - 0.5]}
            ticks={kinds.map((_, i) => i)}
            interval={0}
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            width={120}
            tickFormatter={(row: number) => kinds[row]}
          />
          <ZAxis range={[40, 40]} />
          <Tooltip content={<TrialTooltip />} cursor={false} />
          <Scatter data={tried.filter(({ chosen }) => !chosen)} fill="var(--color-neutral)" fillOpacity={0.7} isAnimationActive={false} />
          <Scatter data={tried.filter(({ chosen }) => chosen)} fill="var(--color-series-1)" isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
