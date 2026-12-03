// Small building blocks shared by every page.
import type { ReactNode } from "react";
import { ComposableMap, Geographies, Geography } from "react-simple-maps";
import { fmtYears } from "../data/format";
import { ALL_YEARS, missingYears } from "../data/select";
import { tileClass } from "./styles";

// US states with 2-digit FIPS codes as feature ids, so the map joins on state_key.
const GEO_URL = "https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json";
const NO_DATA_FILL = "#ebe5da";


/** Says, instead of drawing, that a view needs years that aren't loaded yet. */
export function NeedsYears({ need, loaded, className = "" }: { need: string; loaded: number[]; className?: string }) {
  return (
    <div
      className={`flex h-full min-h-[120px] flex-col items-center justify-center gap-2 rounded-[16px] border border-dashed border-[var(--color-border)] p-6 text-center text-sm text-[var(--color-muted)] ${className}`}
    >
      <p className="font-semibold text-[var(--color-ink)]">Needs {need}</p>
      <p>Loaded so far: {loaded.length > 0 ? fmtYears(loaded) : "none"}.</p>
    </div>
  );
}

/** Wraps a trend chart: draws it only when there are at least two years to connect. */
export function TrendFrame({
  points,
  loaded,
  height,
  children,
}: {
  points: number;
  loaded: number[];
  height: number;
  children: ReactNode;
}) {
  return (
    <div
      className="mt-6 rounded-[24px] border border-[var(--color-border)] bg-[var(--color-page)] p-4"
      style={{ height }}
    >
      {points >= 2 ? children : <NeedsYears need="at least two years to draw a trend" loaded={loaded} />}
    </div>
  );
}

export function LegendChip({ color, label }: { color: string; label: string }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-[var(--color-border)] bg-white/80 px-3 py-2">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      <span>{label}</span>
    </div>
  );
}

export function Stat({ label, value, sub, tone = "ink" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className={tileClass}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">{label}</p>
      <p className="mt-2 text-3xl font-semibold" style={{ color: `var(--color-${tone})` }}>
        {value}
      </p>
      {sub ? <p className="mt-1 text-xs leading-5 text-[var(--color-muted)]">{sub}</p> : null}
    </div>
  );
}

/** Shown on every page while some of 2007-2017 is still missing. */
export function CoverageBanner({ loaded }: { loaded: number[] }) {
  const missing = missingYears(loaded);
  if (missing.length === 0) return null;
  return (
    <div className="rounded-[20px] border border-[var(--color-amber)] bg-[var(--color-amber-soft)] px-5 py-3 text-sm leading-6 text-[var(--color-ink)]">
      <span className="font-semibold">Partial data.</span> This page shows HMDA data for {fmtYears(loaded)} only. The story
      covers {fmtYears(ALL_YEARS)}; {fmtYears(missing)} {missing.length === 1 ? "is" : "are"} not loaded yet, so views that
      need those years say so instead of guessing.
    </div>
  );
}

/** A US map. `fills` maps a 2-digit state FIPS code to a CSS color. */
export function StateMap({ fills, titles, height }: { fills: Map<string, string>; titles: Map<string, string>; height: number }) {
  return (
    <ComposableMap projection="geoAlbersUsa" className="w-full" style={{ height }}>
      <Geographies geography={GEO_URL}>
        {({ geographies }) =>
          geographies.map((geo) => {
            const key = String(geo.id);
            return (
              <Geography
                key={geo.rsmKey}
                geography={geo}
                fill={fills.get(key) ?? NO_DATA_FILL}
                stroke="#f7f4ed"
                strokeWidth={0.8}
                style={{
                  default: { outline: "none" },
                  hover: { outline: "none", fill: "var(--color-accent)" },
                  pressed: { outline: "none" },
                }}
              >
                <title>{titles.get(key) ?? geo.properties.name}</title>
              </Geography>
            );
          })
        }
      </Geographies>
    </ComposableMap>
  );
}

export function PageNav({
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
}: {
  onPrev?: () => void;
  onNext?: () => void;
  prevLabel?: string;
  nextLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      {onPrev ? (
        <button
          type="button"
          onClick={onPrev}
          className="rounded-full border border-[var(--color-border)] bg-white/80 px-5 py-3 text-sm font-semibold text-[var(--color-ink)] transition hover:border-[var(--color-accent)]"
        >
          {prevLabel}
        </button>
      ) : (
        <span />
      )}
      {onNext ? (
        <button
          type="button"
          onClick={onNext}
          className="rounded-full bg-[var(--color-accent)] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[var(--color-ink)]"
        >
          {nextLabel}
        </button>
      ) : null}
    </div>
  );
}
