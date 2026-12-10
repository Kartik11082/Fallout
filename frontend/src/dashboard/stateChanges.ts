// The map and the ranking: every state's change in the chosen measure from the first year to the chosen one.

import { isStateOrDC } from "../data/select";
import type { Dashboard } from "../data/types";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import { firstYear, type DashboardFilters, type Measure } from "./filters";
import { barely, change, describeChange, inPlace, signedChange, type Conclusion, type Unit } from "./words";

interface MeasureDef {
  name: string; // on a button and in a tooltip
  subject: string; // at the start of a sentence: "Lending fell"
  value: (row: Counts) => number;
  unit: Unit;
}

export const MEASURES: Record<Measure, MeasureDef> = {
  dollars: { name: "Money lent", subject: "Lending", value: dollars, unit: "percent" },
  applications: { name: "Applications", subject: "Applications", value: (row) => row.applications, unit: "percent" },
  denialRate: { name: "Turned down", subject: "The share turned down", value: denialRate, unit: "points" },
};

/** Map steps, from the biggest fall to the biggest rise: a change belongs to the first step it is below. */
const COLORS = [
  "var(--color-fell-3)",
  "var(--color-fell-2)",
  "var(--color-fell-1)",
  "var(--color-unchanged)",
  "var(--color-rose-1)",
  "var(--color-rose-2)",
  "var(--color-rose-3)",
];
const STEPS: Record<Unit, { below: number; label: string }[]> = {
  percent: [
    { below: -0.4, label: "Fell over 40%" },
    { below: -0.2, label: "20 to 40%" },
    { below: -0.05, label: "5 to 20%" },
    { below: 0.05, label: "Within 5%" },
    { below: 0.2, label: "Rose 5 to 20%" },
    { below: 0.4, label: "20 to 40%" },
    { below: Infinity, label: "Over 40%" },
  ],
  points: [
    { below: -0.12, label: "Fell over 12 points" },
    { below: -0.07, label: "7 to 12" },
    { below: -0.02, label: "2 to 7" },
    { below: 0.02, label: "Within 2" },
    { below: 0.07, label: "Rose 2 to 7" },
    { below: 0.12, label: "7 to 12" },
    { below: Infinity, label: "Over 12" },
  ],
};

const RANKING_LENGTH = 12;

export interface MapPanel {
  question: string; // the section's: it depends on the measure
  title: string;
  subtitle: string;
  legend: { color: string; label: string }[];
  states: Map<string, { color: string; label: string }>; // by state_key
}

export interface RankingRow {
  key: string;
  name: string;
  change: string;
  size: number; // the bar's length, from 0 to 1 (the biggest change of any state)
  fell: boolean;
}

export interface Ranking {
  title: string;
  rows: RankingRow[];
}

const howWidely = (share: number): string =>
  share >= 0.8 ? "Almost everywhere" : share > 0.5 ? "In most states" : "In some states";

/** The map, both ends of the ranking, and what they add up to. */
export const buildStateChanges = (data: Dashboard, filters: DashboardFilters) => {
  const [from, to] = [firstYear(data.meta.years_loaded), filters.year];
  const { name: measureName, subject, value, unit } = MEASURES[filters.measure];
  const changeIn = (rows: (Counts & { year: number })[]) => change(value(rowOf(rows, from)), value(rowOf(rows, to)), unit);
  const write = (amount: number) => signedChange(amount, unit);

  const states = data.stateYear
    .filter((row) => row.year === to && isStateOrDC(row.state_key))
    .map(({ state_key: key, state_name: name }) => ({
      key,
      name,
      amount: changeIn(data.stateYear.filter((row) => row.state_key === key)),
    }))
    .sort((a, b) => a.amount - b.amount);
  const lowest = states[0];
  const highest = states[states.length - 1];
  const anyFell = lowest.amount < 0 && !barely(lowest.amount);
  const anyRose = highest.amount > 0 && !barely(highest.amount);

  const nationalConclusion = (): Conclusion => {
    const fell = states.filter(({ amount }) => amount < 0 && !barely(amount)).length;
    const [where, count] =
      fell === states.length ? ["Everywhere", "every state"]
      : fell === 0 ? ["Nowhere", "no state"]
      : [howWidely(fell / states.length), `${fell} of ${states.length} states, counting D.C`];
    return {
      answer: `${where}.`,
      detail:
        `${subject} fell in ${count}. ` +
        `The ${anyFell ? "biggest fall" : "smallest rise"} was${inPlace(lowest.name)} (${write(lowest.amount)}), ` +
        `and the ${anyRose ? "biggest rise" : "smallest fall"}${inPlace(highest.name)} (${write(highest.amount)}).`,
    };
  };

  const rank = states.findIndex(({ key }) => key === filters.state);
  const chosen = states[rank]; // undefined for the whole country
  const conclusion = chosen
    ? {
        answer: `${subject}${inPlace(chosen.name)} ${describeChange(chosen.amount, unit)}.`,
        detail: `That ranks ${rank + 1} of ${states.length}, where 1 is the biggest fall. The whole country: ${write(changeIn(data.yearly))}.`,
      }
    : nationalConclusion();
  const map: MapPanel = {
    question: `Where did ${subject.toLowerCase()} fall?`,
    title: `Change in ${subject.toLowerCase()}`,
    subtitle: `From ${from} to ${to}. Click a state to see its story.`,
    legend: STEPS[unit].map(({ label }, i) => ({ color: COLORS[i], label })),
    states: new Map(
      states.map(({ key, name, amount }) => [
        key,
        {
          color: COLORS[STEPS[unit].findIndex(({ below }) => amount < below)],
          label: `${name}\n${measureName}: ${write(amount)}`,
        },
      ]),
    ),
  };

  const biggest = Math.max(...states.map(({ amount }) => Math.abs(amount)));
  const rows: RankingRow[] = states.map(({ key, name, amount }) => ({
    key,
    name,
    change: write(amount),
    size: barely(amount) ? 0 : Math.abs(amount) / biggest,
    fell: amount < 0,
  }));
  const bottom: Ranking = { title: anyFell ? "Biggest falls" : "Smallest rises", rows: rows.slice(0, RANKING_LENGTH) };
  const top: Ranking = { title: anyRose ? "Biggest rises" : "Smallest falls", rows: rows.slice(-RANKING_LENGTH).reverse() };

  return { conclusion, map, ranking: { bottom, top } };
};
