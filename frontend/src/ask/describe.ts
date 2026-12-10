// A Structured Chart State in words: the title of its chart.

import { findMetric, findOption, splitItem, type ChartState } from "./registry";

export const optionLabel = (list: string, id: string | undefined): string | undefined =>
  id === undefined ? undefined : (findOption(list, id)?.label ?? id);

/** "Denial Rate · 2007–2017 · Texas · FHA, Refinancing loans" */
export const describeState = (state: ChartState): string => {
  const p = state.params;
  if (state.function === "define_term") return `What “${optionLabel("term", p.term)}” means`;
  if (state.function === "reset_view") return "Start over";
  const metric = [p.metric, p.metric_2].flatMap((id) => findMetric(id)?.label ?? []).join(" and ");
  const range = p.start_year === p.end_year ? p.start_year : `${p.start_year}–${p.end_year}`;
  const loans = [optionLabel("loan_type", p.loan_type), optionLabel("loan_purpose", p.loan_purpose)].filter(Boolean);
  const loanText = loans.length > 0 ? `${loans.join(", ")} loans` : "";
  let where = optionLabel("state", p.state) ?? "United States";
  let years = p.year ?? range;
  if (state.function === "rank_states") where = `${p.order === "lowest" ? "lowest" : "top"} ${p.top_n} states`;
  if (state.function === "show_map") where = "map of the states";
  if (state.function === "compare") {
    const [a, b] = [splitItem(p.item_a), splitItem(p.item_b)];
    const items = `${optionLabel(a.kind, a.id)} and ${optionLabel(b.kind, b.id)}`;
    where = p.state === undefined ? items : `${items} · ${where}`;
    if (a.kind === "year") years = "";
  }
  if (state.function === "breakdown") where = `${where}, by ${optionLabel("split", p.split)?.toLowerCase()}`;
  return [metric, years, where, loanText].filter(Boolean).join(" · ");
};
