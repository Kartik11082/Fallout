// The map and the ranking: every state's change in the chosen measure from the first year to the chosen one.

import { isStateOrDC } from "../data/select";
import type { Dashboard } from "../data/types";
import { denialRate, dollars, rowOf, type Counts } from "./counts";
import { firstYear, type DashboardFilters, type Measure } from "./filters";
import { barely, change, describeChange, inPlace, signedChange, type Unit } from "./words";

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

/** The map and both ends of the ranking. */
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

  const nationalTitle = () => {
    const fell = states.filter(({ amount }) => amount < 0 && !barely(amount)).length;
    if (fell === states.length) return `${subject} fell in every state.`;
    if (fell === 0) return `${subject} fell in no state.`;
    return `${subject} fell in ${fell} of ${states.length} states, counting D.C.`;
  };
  const nationalDetail =
    `${anyFell ? "Biggest fall" : "Smallest rise"}: ${lowest.name}, ${write(lowest.amount)}. ` +
    `${anyRose ? "Biggest rise" : "Smallest fall"}: ${highest.name}, ${write(highest.amount)}. Click a state to see its story.`;

  const rank = states.findIndex(({ key }) => key === filters.state);
  const chosen = states[rank]; // undefined for the whole country
  const map: MapPanel = {
    title: chosen ? `${subject}${inPlace(chosen.name)} ${describeChange(chosen.amount, unit)}.` : nationalTitle(),
    subtitle:
      `From ${from} to ${to}. ` +
      (chosen
        ? `That ranks ${rank + 1} of ${states.length}, where 1 is the biggest fall. The whole country: ${write(changeIn(data.yearly))}.`
        : nationalDetail),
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

  return { map, ranking: { bottom, top } };
};
