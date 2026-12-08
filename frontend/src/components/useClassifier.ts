// The classifier results, loaded when a tab that shows them opens (chapters 4 and 7).
import { useEffect, useState } from "react";
import { loadClassifier } from "../data/load";
import type { Classifier, Meta } from "../data/types";

export type ClassifierLoad =
  { status: "loading" } | { status: "error"; message: string } | { status: "ready"; classifier: Classifier | null }; // null: no run published yet

export function useClassifier(meta: Meta): ClassifierLoad {
  const [load, setLoad] = useState<ClassifierLoad>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    loadClassifier(meta)
      .then((classifier) => !cancelled && setLoad({ status: "ready", classifier }))
      .catch((error: unknown) => !cancelled && setLoad({ status: "error", message: String(error) }));
    return () => {
      cancelled = true;
    };
  }, [meta]);
  return load;
}
