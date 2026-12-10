// From a search answer to the part of the dashboard that shows the same thing.

import { findOption, splitItem, type ChartState } from "../ask/registry";
import { defaultFilters, type DashboardFilters, type Measure } from "./filters";

/** The id of a part of the page: "top" is the headline numbers, the others are sections. */
export type SectionId = "top" | "map" | "denials" | "help" | "money" | "models";

export interface Destination {
  filters: DashboardFilters;
  section: SectionId;
}

/** The Ask measures the dashboard shows: where for the whole country, and as which measure on the map. */
const METRICS: Record<string, { section: SectionId; measure?: Measure }> = {
  applications: { section: "denials", measure: "applications" },
  denial_rate: { section: "denials", measure: "denialRate" },
  dollars_real: { section: "money", measure: "dollars" },
  originations: { section: "top" },
};

/** The years an answer covers. A single year is compared with the first one, or the first with the next. */
const yearsOf = ({ start_year, end_year, year, item_a = "", item_b = "" }: ChartState["params"], firstYear: number): [number, number] => {
  const compared = splitItem(item_a).kind === "year" ? [splitItem(item_a).id, splitItem(item_b).id] : null;
  const years = (compared ?? [start_year, end_year, year]).filter((text) => text !== undefined).map(Number);
  const [from, to] = [Math.min(...years), Math.max(...years)];
  if (from < to) return [from, to];
  return to > firstYear ? [firstYear, to] : [firstYear, firstYear + 1];
};

/** The section that shows an answer, or null when none does. */
const sectionOf = ({ function: fn, params }: ChartState): SectionId | null => {
  const metric = METRICS[params.metric];
  if (metric === undefined) return null; // also a definition, which has no measure
  if (params.loan_type !== undefined) return null; // the dashboard never splits by loan type

  const isRate = params.metric === "denial_rate"; // by purpose, it only shows money
  switch (fn) {
    case "show_trend":
    case "single_value":
      if (params.loan_purpose !== undefined) return isRate ? null : "money";
      return params.state === undefined ? metric.section : "top";
    case "rank_states":
    case "show_map":
      return metric.measure === undefined || params.loan_purpose !== undefined ? null : "map";
    case "compare": {
      const { kind } = splitItem(params.item_a);
      if (kind === "loan_purpose") return isRate ? null : "money";
      return kind === "year" ? "top" : null; // two states or two loan types can't be shown at once
    }
    case "breakdown":
      if (isRate) return null;
      if (params.split === "loan_purpose") return "money";
      return params.split === "government_backed" ? "help" : null;
    default:
      return null;
  }
};

/** Where in the dashboard to see more of a (completed) answer, or null when it has no match there. */
export const explore = (answer: ChartState, yearsLoaded: number[]): Destination | null => {
  const section = sectionOf(answer);
  if (section === null) return null;
  const { params } = answer;
  const start = defaultFilters(yearsLoaded);
  return {
    section,
    filters: {
      years: yearsOf(params, start.years[0]),
      state: (params.state && findOption("state", params.state)?.key) ?? null,
      measure: (section === "map" && METRICS[params.metric].measure) || start.measure,
    },
  };
};
