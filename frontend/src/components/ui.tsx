// Small building blocks shared by every page.
import { ComposableMap, Geographies, Geography } from "react-simple-maps";
import { fmtYears } from "../data/format";
import { ALL_YEARS, missingYears } from "../data/select";

// US states with 2-digit FIPS codes as feature ids, so the map joins on state_key.
const GEO_URL = "https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json";
const NO_DATA_FILL = "#e7e7e7";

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
                stroke="#ffffff"
                strokeWidth={0.8}
                style={{
                  default: { outline: "none" },
                  hover: { outline: "none", stroke: "var(--color-ink)", strokeWidth: 2 },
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
