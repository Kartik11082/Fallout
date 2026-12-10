// What each section's charts add up to, read from the same points the charts draw.

import { fmtPercent } from "../data/format";
import { rowOf } from "./counts";
import type { IncomePanel, Period, View } from "./view";
import { barely, change, describeChange, type Conclusion } from "./words";

/** "2.4 times …, up from 1.7 times in 2007", or "the same as in 2007" when both read the same. */
const against = (before: number, after: number, write: (value: number) => string, from: number): string =>
  write(before) === write(after) ? `the same as in ${from}` : `${after > before ? "up" : "down"} from ${write(before)} in ${from}`;

/** Did people stop applying, or did lenders say no? It never says why they stopped. */
export const denialsConclusion = (
  applications: View["applications"]["points"],
  turnedDown: View["turnedDown"]["points"],
  { from, to, where }: Period,
): Conclusion => {
  const applied = change(rowOf(applications, from).value, rowOf(applications, to).value, "percent");
  const denied = change(rowOf(turnedDown, from).value, rowOf(turnedDown, to).value, "points");
  const fewerApplied = applied < 0 && !barely(applied);
  const moreDenied = denied > 0 && !barely(denied);
  const share = barely(denied) ? "about the same" : moreDenied ? "a bigger" : "a smaller";
  return {
    answer:
      fewerApplied && moreDenied ? "Both."
      : fewerApplied ? "Fewer people applied."
      : moreDenied ? "Lenders said no more often."
      : "Neither.",
    detail: `Applications${where} ${describeChange(applied, "percent")}, and lenders turned down ${share} share of them.`,
  };
};

/** Who was turned down, and who got help? */
export const helpConclusion = (
  bands: IncomePanel["bands"],
  incomePeriod: Period,
  backed: View["backed"]["points"],
  { from, to, where }: Period,
): Conclusion => {
  const [lowest, highest] = [bands[0], bands[bands.length - 1]];
  const [gapBefore, gapAfter] = [lowest.before / highest.before, lowest.after / highest.after];
  const times = (gap: number) => `${gap.toFixed(1)} times`;
  const [backedBefore, backedAfter] = [rowOf(backed, from).value, rowOf(backed, to).value];
  return {
    answer:
      `Low earners${incomePeriod.where} were turned down ${times(gapAfter)} as often as high earners, ` +
      `${against(gapBefore, gapAfter, times, from)}.`,
    detail:
      `The government backed ${fmtPercent(backedAfter)} of home purchase loans${where}, ` +
      `${against(backedBefore, backedAfter, fmtPercent, from)}.`,
  };
};

/** What was the money for? */
export const moneyConclusion = (points: View["money"]["points"], { from, to, where }: Period): Conclusion => {
  const [before, after] = [rowOf(points, from), rowOf(points, to)];
  const purposes = [
    { name: "Buying homes", lent: after.purchase },
    { name: "Refinancing", lent: after.refinancing },
    { name: "Home improvement", lent: after.improvement },
  ].sort((a, b) => b.lent - a.lent);
  const total = after.purchase + after.refinancing + after.improvement;
  const buyers = describeChange(change(before.purchase, after.purchase, "percent"), "percent");
  const refinancing = describeChange(change(before.refinancing, after.refinancing, "percent"), "percent");
  return {
    answer: `${purposes[0].name}, more than anything else.`,
    detail:
      `It took ${fmtPercent(purposes[0].lent / total)} of the money lent${where} in ${to}. ` +
      `Since ${from}, lending to home buyers ${buyers}, and refinancing ${refinancing}.`,
  };
};
