// From a search answer to the part of the dashboard that shows the same thing.

import { findOption, splitItem, type ChartState } from "../ask/registry";
import { defaultFilters, firstYear, type DashboardFilters, type Measure } from "./filters";

/** The id of a part of the page: "top" is the headline numbers, the others are sections. */
export type SectionId = "top" | "map" | "denials" | "help" | "money";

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

/** The last year an answer covers. Never the first one loaded, as that is what years are compared with. */
const lastYearOf = ({ start_year, end_year, year, item_a = "", item_b = "" }: ChartState["params"], first: number): number => {
  const compared = splitItem(item_a).kind === "year" ? [splitItem(item_a).id, splitItem(item_b).id] : null;
  const years = (compared ?? [start_year, end_year, year]).filter((text) => text !== undefined).map(Number);
  return Math.max(first + 1, ...years);
};

/** The section that shows an answer, or null when none does. */
const sectionOf = ({ function: fn, params }: ChartState, first: number): SectionId | null => {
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
      if (params.loan_purpose !== undefined) return null;
      // Years are only compared with the first one, and two states or loan types can't be shown at once
      return [params.item_a, params.item_b].includes(`year:${first}`) ? "top" : null;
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
  const first = firstYear(yearsLoaded);
  const section = sectionOf(answer, first);
  if (section === null) return null;
  const { params } = answer;
  return {
    section,
    filters: {
      year: lastYearOf(params, first),
      state: (params.state && findOption("state", params.state)?.key) ?? null,
      measure: METRICS[params.metric].measure ?? defaultFilters(yearsLoaded).measure,
    },
  };
};
