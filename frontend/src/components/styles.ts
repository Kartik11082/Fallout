// Shared Tailwind class strings and chart styles (kept out of ui.tsx so that file only
// exports components, which React Fast Refresh needs).
export const cardClass =
  "rounded-[32px] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-soft)] md:p-8";
export const tileClass = "rounded-[20px] border border-[var(--color-border)] bg-white/80 p-4";
export const tooltipStyle = { borderRadius: 12, border: "1px solid var(--color-border)", fontSize: 13 };
