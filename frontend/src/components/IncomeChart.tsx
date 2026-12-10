// One row per income group: a grey dot for the "from" year, an orange one for the "to" year.
import type { IncomePanel } from "../dashboard/view";
import { fmtRate } from "../data/format";

const HIGHEST = 0.5; // the end of the track: no group was ever turned down half the time

const BEFORE = "var(--color-neutral)";
const AFTER = "var(--color-series-2)";

const pct = (rate: number) => fmtRate(rate, 0);
const across = (rate: number) => `${(rate / HIGHEST) * 100}%`;

function Dot({ rate, color }: { rate: number; color: string }) {
  return (
    <span
      className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--color-surface)]"
      style={{ left: across(rate), background: color }}
    />
  );
}

export function IncomeChart({ bands, years: [from, to] }: { bands: IncomePanel["bands"]; years: [number, number] }) {
  return (
    <>
      <ul className="mt-3 flex gap-4 text-sm text-[var(--color-muted)]">
        {[{ year: from, color: BEFORE }, { year: to, color: AFTER }].map(({ year, color }) => (
          <li key={year} className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full" style={{ background: color }} />
            {year}
          </li>
        ))}
      </ul>
      <ul className="mt-2 flex flex-1 flex-col justify-around">
        {bands.map(({ name, before, after }) => (
          <li key={name} className="grid min-h-10 grid-cols-[7em_minmax(0,1fr)_5.5em] sm:grid-cols-[9.5em_minmax(0,1fr)_5.5em] items-center gap-3 text-[15px]">
            <span className="leading-tight">{name}</span>
            <span className="relative h-5" aria-hidden="true">
              <span
                className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-[var(--color-axis)]"
                style={{ left: across(Math.min(before, after)), width: across(Math.abs(after - before)) }}
              />
              <Dot rate={before} color={BEFORE} />
              <Dot rate={after} color={AFTER} />
            </span>
            <span className="whitespace-nowrap text-right">
              <span className="text-[var(--color-muted)]">{pct(before)} → </span>
              <b>{pct(after)}</b>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
