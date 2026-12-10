// Shared Tailwind class strings and chart styles (kept out of ui.tsx so that file only
// exports components, which React Fast Refresh needs).
export const cardClass =
  "rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 md:p-8";
export const tileClass = "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4";
export const tooltipStyle = { borderRadius: 8, border: "1px solid var(--color-border)", fontSize: 13 };

// Recharts chrome: recessive axes and grid, text in the text inks (dataviz skill)
export const axisTick = { fill: "var(--color-muted)", fontSize: 12 };
export const axisLine = { stroke: "var(--color-axis)" };
export const gridStroke = "var(--color-grid)";
export const chartMargin = { top: 16, right: 120, bottom: 8, left: 8 }; // room for end labels
export const tooltipItemStyle = { color: "var(--color-ink)" }; // values in the text ink, not the series color

/** Y ticks every 25 points (0.25) from 0 up past the highest value, for "% of a base year" axes. */
export const quarterTicks = (highest: number): number[] =>
  Array.from({ length: Math.ceil(Math.max(1, highest) / 0.25) + 1 }, (_, i) => i * 0.25);

/** A dashboard panel. Padding is left to the panel. */
export const panelClass = "min-w-0 rounded-[10px] border border-[var(--color-border)]";
