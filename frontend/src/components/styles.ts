// Shared Tailwind class strings and chart styles.

/** A dashboard panel. Padding is left to the panel. */
export const panelClass = "min-w-0 rounded-[10px] border border-[var(--color-border)]";
export const tileClass = "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4";
export const tooltipStyle = { borderRadius: 8, border: "1px solid var(--color-border)", fontSize: 13 };

// Recharts chrome: recessive axes and grid, text in the text inks (dataviz skill)
export const axisTick = { fill: "var(--color-muted)", fontSize: 12 };
export const axisLine = { stroke: "var(--color-axis)" };
export const gridStroke = "var(--color-grid)";
export const tooltipItemStyle = { color: "var(--color-ink)" }; // values in the text ink, not the series color
