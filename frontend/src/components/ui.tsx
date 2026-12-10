// Small building blocks shared by every page.
import type { ReactNode } from "react";
import { fmtYears } from "../data/format";
import { ALL_YEARS, missingYears } from "../data/select";
import { cardClass } from "./styles";

/** Says, instead of drawing, that a view needs years that aren't loaded yet. */
export function NeedsYears({ need, loaded, className = "" }: { need: string; loaded: number[]; className?: string }) {
  return (
    <div
      className={`flex h-full min-h-[120px] flex-col items-center justify-center gap-2 rounded-[16px] border border-dashed border-[var(--color-border)] p-6 text-center text-sm text-[var(--color-muted)] ${className}`}
    >
      <p className="font-semibold text-[var(--color-ink)]">This view needs {need}.</p>
      <p>Years loaded so far: {loaded.length > 0 ? fmtYears(loaded) : "none"}.</p>
    </div>
  );
}

/** Shown on every page while some of 2007-2017 is still missing. */
export function CoverageBanner({ loaded }: { loaded: number[] }) {
  const missing = missingYears(loaded);
  if (missing.length === 0) return null;
  return (
    <div className="rounded-[20px] border border-[var(--color-amber)] bg-[var(--color-amber-soft)] px-5 py-3 text-sm leading-6 text-[var(--color-ink)]">
      <span className="font-semibold">Some years are missing.</span> This page has data for {fmtYears(loaded)}. The story
      covers {fmtYears(ALL_YEARS)}, and {fmtYears(missing)} {missing.length === 1 ? "is" : "are"} not loaded yet. Views that
      need those years say so instead of guessing.
    </div>
  );
}

/** A tab's whole content while its results load, fail or aren't published yet. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-8">
      <p className={`${cardClass} text-sm text-[var(--color-muted)]`}>{children}</p>
    </div>
  );
}

/** A row of buttons that picks one option, like the inflation switch in the filter bar. */
export function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-2">
      <span>{label}</span>
      <div className="flex overflow-hidden rounded-md border border-[var(--color-border)]">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={`px-3 py-1 ${
              value === option.value
                ? "bg-[var(--color-ink)] text-white"
                : "bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-sand)]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
