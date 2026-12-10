// The loans by state: a file of its own, loaded the first time a state is chosen.
import { useEffect, useState } from "react";
import { loadStateLoans } from "../data/load";
import type { Meta, StateLoanRow } from "../data/types";

/** null until a state has been chosen and the file is here. Until then the loan panels show the whole country. */
export function useStateLoans(meta: Meta, stateChosen: boolean): StateLoanRow[] | null {
  const [loans, setLoans] = useState<StateLoanRow[] | null>(null);

  useEffect(() => {
    if (!stateChosen || loans !== null) return;
    let cancelled = false;
    loadStateLoans(meta)
      .then((rows) => !cancelled && setLoans(rows))
      .catch((error: unknown) => console.warn("The loans by state could not be loaded:", error));
    return () => {
      cancelled = true;
    };
  }, [meta, stateChosen, loans]);
  return loans;
}
