// The four headline numbers, in one panel.
import type { Headline } from "../dashboard/view";
import { panelClass } from "./styles";

export function Headlines({ headlines }: { headlines: Headline[] }) {
  return (
    <section aria-label="Headline numbers" className={`${panelClass} grid grid-cols-2 gap-px overflow-hidden bg-[var(--color-border)] lg:grid-cols-4`}>
      {headlines.map(({ label, value, change }) => (
        <div key={label} className="bg-[var(--color-surface)] px-4 py-3 md:px-5 md:py-4">
          <p className="text-sm text-[var(--color-muted)]">{label}</p>
          <p className="mt-0.5 text-2xl font-semibold leading-tight tabular-nums md:text-[28px]">{value}</p>
          <p className="mt-0.5 text-sm">{change}</p>
        </div>
      ))}
    </section>
  );
}
