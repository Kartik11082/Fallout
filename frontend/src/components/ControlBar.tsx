// The bar that stays at the top of the screen: the years, Play, the state and Reset.
import * as Slider from "@radix-ui/react-slider";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { DashboardFilters } from "../dashboard/filters";

const buttonClass =
  "h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-[15px] hover:border-[var(--color-muted)]";
const thumbClass =
  "block h-[22px] w-[22px] cursor-grab rounded-full border-[3px] border-[var(--color-accent)] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(0,0,0,0.2)]";

interface Props {
  filters: DashboardFilters;
  firstYear: number;
  lastYear: number;
  states: { key: string; name: string }[];
  playing: boolean;
  onYears: (years: [number, number]) => void;
  onState: (state: string | null) => void;
  onPlay: () => void;
  onReset: () => void;
}

export function ControlBar({ filters, firstYear, lastYear, states, playing, onYears, onState, onPlay, onReset }: Props) {
  const [from, to] = filters.years;
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i);

  return (
    <div className="sticky top-0 z-40 border-y border-[var(--color-border)] bg-[var(--color-surface)]">
      <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-2 sm:gap-x-3 px-4 py-2 lg:gap-x-6">
        <p className="whitespace-nowrap font-bold tabular-nums sm:text-lg lg:text-xl">
          {from} to {to}
        </p>
        <button type="button" onClick={onPlay} className={`${buttonClass} flex items-center justify-center gap-2 sm:min-w-[96px]`}>
          {playing ? <Pause aria-hidden="true" size={16} /> : <Play aria-hidden="true" size={16} />}
          <span className="max-sm:sr-only">{playing ? "Pause" : "Play"}</span>
        </button>

        {/* On narrow screens the slider takes a row of its own, last */}
        <div className="order-last basis-full lg:order-none lg:flex-1 lg:basis-0">
          {/* minStepsBetweenThumbs keeps the two handles at least a year apart */}
          <Slider.Root
            className="relative flex h-[30px] w-full touch-none select-none items-center"
            min={firstYear}
            max={lastYear}
            step={1}
            minStepsBetweenThumbs={1}
            value={[from, to]}
            onValueChange={([a, b]) => onYears([a, b])}
          >
            <Slider.Track className="relative h-1 flex-1 rounded-full bg-[var(--color-border)]">
              <Slider.Range className="absolute h-full rounded-full bg-[var(--color-accent)]" />
            </Slider.Track>
            <Slider.Thumb aria-label="From year" className={thumbClass} />
            <Slider.Thumb aria-label="To year" className={thumbClass} />
          </Slider.Root>
          {/* Inset by half a handle, so each label sits under the handle's resting place */}
          <div aria-hidden="true" className="relative mx-[11px] h-[18px] text-[13px] text-[var(--color-muted)]">
            {years.map((year, i) => (
              <span
                key={year}
                style={{ left: `${(i / (years.length - 1)) * 100}%` }}
                className={`absolute -translate-x-1/2 ${year === from || year === to ? "font-bold text-[var(--color-ink)]" : ""} ${
                  i % 2 === 1 ? "max-sm:hidden" : ""
                }`}
              >
                {year}
              </span>
            ))}
          </div>
        </div>

        <select
          aria-label="State"
          value={filters.state ?? ""}
          onChange={(event) => onState(event.target.value || null)}
          className={`${buttonClass} max-sm:w-auto max-sm:min-w-0 max-sm:flex-1`}
        >
          <option value="">All states</option>
          {states.map(({ key, name }) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <button type="button" onClick={onReset} className={buttonClass}>
          <RotateCcw aria-hidden="true" size={16} className="sm:hidden" />
          <span className="max-sm:sr-only">Reset</span>
        </button>
      </div>
    </div>
  );
}
