// Direct labels for Recharts series. Kept apart from chart.tsx, which may only export
// components (React Fast Refresh).
import type { LabelProps } from "recharts";

/** A Line's `label`: names the series once, beside its last point. */
export const endLabel =
  (text: string, lastIndex: number) =>
  ({ x, y, index }: LabelProps) =>
    index === lastIndex ? (
      <text x={Number(x) + 8} y={Number(y)} dy={4} fontSize={12} fill="var(--color-ink)">
        {text}
      </text>
    ) : null;
