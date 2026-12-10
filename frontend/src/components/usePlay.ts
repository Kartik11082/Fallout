// Play: step the "to" year forward, one year at a time, until the last one.
import { useEffect, useState } from "react";
import type { DashboardFilters } from "../dashboard/filters";

const STEP_MS = 900;

export function usePlay(
  years: DashboardFilters["years"],
  lastYear: number,
  changeFilters: (changes: Partial<DashboardFilters>) => void,
) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const [from, to] = years;
    if (!playing || to >= lastYear) return;
    const timer = setTimeout(() => {
      changeFilters({ years: [from, to + 1] });
      if (to + 1 === lastYear) setPlaying(false);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, years, lastYear, changeFilters]);

  return { playing, setPlaying };
}
