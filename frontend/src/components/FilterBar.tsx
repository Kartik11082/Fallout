// One row of filters above the tab content. They scope the text and chart on every tab.
import * as Slider from "@radix-ui/react-slider";
import { DEFAULT_FILTERS, type Dollars, type Filters } from "../data/filters";
import { ALL_YEARS } from "../data/select";

const FIRST = ALL_YEARS[0];
const LAST = ALL_YEARS[ALL_YEARS.length - 1];
const thumbClass =
  "block h-4 w-4 rounded-full border-2 border-[var(--color-accent)] bg-[var(--color-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]";

export function FilterBar({ filters, onChange }: { filters: Filters; onChange: (filters: Filters) => void }) {
  // The tabs update live as a handle moves. TabHeader keeps fixed room for the text,
  // so the charts don't shift when the new years make it wrap differently.
  const [from, to] = filters.years;
  const isDefault =
    filters.dollars === DEFAULT_FILTERS.dollars &&
    filters.years[0] === DEFAULT_FILTERS.years[0] &&
    filters.years[1] === DEFAULT_FILTERS.years[1];

  const setDollars = (dollars: Dollars) => onChange({ ...filters, dollars });

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm text-[var(--color-muted)]">
      <div role="radiogroup" aria-label="Inflation" className="flex items-center gap-2">
        <span>Inflation</span>
        <div className="flex overflow-hidden rounded-md border border-[var(--color-border)]">
          {(["real", "nominal"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={filters.dollars === option}
              onClick={() => setDollars(option)}
              className={`px-3 py-1 ${
                filters.dollars === option
                  ? "bg-[var(--color-ink)] text-white"
                  : "bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-sand)]"
              }`}
            >
              {option === "real" ? "Adjusted to 2017 dollars" : "Not adjusted"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-w-[280px] flex-1 items-center gap-3 sm:max-w-[460px]">
        <span>Years</span>
        <span className="w-10 text-right font-semibold tabular-nums text-[var(--color-ink)]">{from}</span>
        {/* Two handles on one track. minStepsBetweenThumbs keeps at least two years
            selected, so every comparison has a "from" and a different "to". */}
        <Slider.Root
          className="relative flex h-5 flex-1 touch-none select-none items-center"
          min={FIRST}
          max={LAST}
          step={1}
          minStepsBetweenThumbs={1}
          value={[from, to]}
          onValueChange={([a, b]) => onChange({ ...filters, years: [a, b] })}
        >
          <Slider.Track className="relative h-1 flex-1 rounded-full bg-[var(--color-border)]">
            <Slider.Range className="absolute h-full rounded-full bg-[var(--color-accent)]" />
          </Slider.Track>
          <Slider.Thumb aria-label="From year" className={thumbClass} />
          <Slider.Thumb aria-label="To year" className={thumbClass} />
        </Slider.Root>
        <span className="w-10 font-semibold tabular-nums text-[var(--color-ink)]">{to}</span>
      </div>

      {isDefault ? null : (
        <button
          type="button"
          onClick={() => onChange(DEFAULT_FILTERS)}
          className="text-[var(--color-accent)] underline-offset-2 hover:underline"
        >
          Reset
        </button>
      )}
    </div>
  );
}
