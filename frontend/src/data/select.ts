/** The 50 states and DC. Leaves out "NA" (no state reported) and the territories. */
export const isStateOrDC = (stateKey: string): boolean => /^\d{2}$/.test(stateKey) && Number(stateKey) <= 56;
