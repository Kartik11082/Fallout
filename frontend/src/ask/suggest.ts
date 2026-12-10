// Suggested questions and click-to-ask (spec 8.1, D33): next questions chosen by fixed
// rules, never by a model. Every suggestion is a full Structured Chart State that passes
// the same checks as a typed question.

import { completeState, findMetric, findOption, registry, splitItem, stateProblems, type ChartState } from "./registry";

const valid = (state: ChartState): ChartState | null => (stateProblems(state).length === 0 ? state : null);

const withParams = (state: ChartState, changes: Record<string, string>): ChartState => ({
  function: state.function,
  params: { ...state.params, ...changes },
});

const nextYear = (year: string): string | null => (findOption("year", String(Number(year) + 1)) ? String(Number(year) + 1) : null);

/**
 * Up to three follow-ups: the related measure, the next year, and a neighbouring state.
 * Each rule offers something only when it fits the current chart.
 */
export const suggestions = (state: ChartState): ChartState[] => {
  const p = state.params;
  const found: (ChartState | null)[] = [];
  const metric = findMetric(p.metric);
  if (metric !== undefined) found.push(valid(withParams(state, { metric: metric.related })));

  if (p.year !== undefined) {
    const next = nextYear(p.year);
    if (next !== null) found.push(valid(withParams(state, { year: next })));
  } else if (p.start_year !== undefined && p.start_year === p.end_year && splitItem(p.item_a ?? "").kind !== "year") {
    const next = nextYear(p.start_year);
    if (next !== null) found.push(valid(withParams(state, { start_year: next, end_year: next })));
  }

  if (p.state !== undefined) {
    const neighbour = registry.neighbours[p.state]?.[0];
    if (neighbour !== undefined) found.push(valid(withParams(state, { state: neighbour })));
  }
  return found.filter((s): s is ChartState => s !== null).slice(0, 3);
};

const idForLabel = (list: string, label: string): string | undefined =>
  registry.values[list]?.find((option) => option.label === label)?.id;

/**
 * Click-to-ask: the next question a click on a chart mark proposes.
 * A year on a trend -> what that year was made of; a state -> that state's trend;
 * a loan type or purpose -> its trend.
 */
export const proposeFromMark = (state: ChartState, row: Record<string, unknown>): ChartState | null => {
  const p = state.params;
  const trend = (params: Record<string, string | undefined>) =>
    completeState("show_trend", Object.fromEntries(Object.entries({ metric: p.metric, ...params }).filter(([, v]) => v !== undefined)) as Record<string, string>);

  switch (state.function) {
    case "show_trend":
      return valid(completeState("breakdown", { metric: p.metric, split: "loan_purpose", year: String(row.year), ...(p.state ? { state: p.state } : {}) }));
    case "rank_states":
    case "show_map":
      return typeof row.state_abbr === "string" ? valid(trend({ state: row.state_abbr, loan_type: p.loan_type, loan_purpose: p.loan_purpose })) : null;
    case "breakdown": {
      const list = p.split === "government_backed" ? undefined : p.split;
      const id = list === undefined ? undefined : idForLabel(list, String(row.item));
      return list !== undefined && id !== undefined ? valid(trend({ [list]: id, state: p.state })) : null;
    }
    case "compare": {
      const kind = splitItem(p.item_a).kind;
      if (kind === "year") return valid(completeState("breakdown", { metric: p.metric, split: "loan_type", year: String(row.item) }));
      const id = idForLabel(kind, String(row.item));
      return id === undefined ? null : valid(trend({ [kind]: id }));
    }
    default:
      return null;
  }
};
