// The models' results: big files, so they load only when the machine learning tab opens.
import { useEffect, useState } from "react";
import { loadClassifier, loadForecast } from "../data/load";
import type { Classifier, Forecast, Meta } from "../data/types";

/** A result is null when it isn't published, or didn't load: its part of the page is left out. */
export interface ModelResults {
  forecast: Forecast | null;
  classifier: Classifier | null;
}

/** null while they load. */
export function useModelResults(meta: Meta): ModelResults | null {
  const [results, setResults] = useState<ModelResults | null>(null);

  useEffect(() => {
    let cancelled = false;
    const orNull = (error: unknown) => {
      console.warn("A model result could not be loaded:", error);
      return null;
    };
    void Promise.all([loadForecast(meta).catch(orNull), loadClassifier(meta).catch(orNull)]).then(([forecast, classifier]) => {
      if (!cancelled) setResults({ forecast, classifier });
    });
    return () => {
      cancelled = true;
    };
  }, [meta]);
  return results;
}
