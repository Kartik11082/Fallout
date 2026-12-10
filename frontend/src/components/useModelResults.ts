// The models' results: big files, so they load only when the visitor scrolls near their section.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { LaterData } from "../dashboard/view";
import { loadForecast, loadPoolSwap } from "../data/load";
import type { Meta } from "../data/types";

type ModelResults = Pick<LaterData, "forecast" | "poolSwap">;

/** Put `nearby` on an element where the section goes. Results that don't load stay null, and their panel is left out. */
export function useModelResults(meta: Meta): { nearby: RefObject<HTMLDivElement>; results: ModelResults } {
  const nearby = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<ModelResults>({ forecast: null, poolSwap: null });

  useEffect(() => {
    if (nearby.current === null) return;
    const failed = (error: unknown) => console.warn("A model result could not be loaded:", error);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect(); // load once
        loadForecast(meta).then((forecast) => setResults((loaded) => ({ ...loaded, forecast })), failed);
        loadPoolSwap(meta).then((poolSwap) => setResults((loaded) => ({ ...loaded, poolSwap })), failed);
      },
      { rootMargin: "800px" }, // about a screen before it comes into view
    );
    observer.observe(nearby.current);
    return () => observer.disconnect();
  }, [meta]);
  return { nearby, results };
}
