// The frame every panel shares: a title that states the finding, what it measures, the chart.
import type { ReactNode } from "react";
import { panelClass } from "./styles";

interface Props {
  title: string;
  subtitle?: string;
  className?: string; // how many of the 12 columns it spans
  children: ReactNode;
}

export function Panel({ title, subtitle, className = "", children }: Props) {
  return (
    <section className={`${panelClass} flex flex-col bg-[var(--color-surface)] p-4 sm:p-5 ${className}`}>
      <h3 className="text-balance text-xl font-bold leading-tight tracking-tight">{title}</h3>
      {subtitle ? <p className="mt-1.5 text-[15px] text-[var(--color-muted)]">{subtitle}</p> : null}
      {children}
    </section>
  );
}
