// Play: step the chosen year forward, one year at a time, until the last one.
import { useEffect } from "react";
import type { DashboardFilters } from "../dashboard/filters";

const STEP_MS = 900;

export function usePlay(
  playing: boolean,
  setPlaying: (playing: boolean) => void,
  year: number,
  lastYear: number,
  changeFilters: (changes: Partial<DashboardFilters>) => void,
) {
  useEffect(() => {
    if (!playing || year >= lastYear) return;
    const timer = setTimeout(() => {
      changeFilters({ year: year + 1 });
      if (year + 1 === lastYear) setPlaying(false);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, setPlaying, year, lastYear, changeFilters]);
}
