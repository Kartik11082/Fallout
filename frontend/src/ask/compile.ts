// A Structured Chart State -> the SQL that answers it (spec 8.2 step 5, ADR 0011).
// Every query reads one table, mart_state_loan_mix, the finest grain the Ask box needs.
// Rates are recomputed from summed counts (the metric's sql), never averaged across rows.
//
// Only values from the registry reach the SQL: callers pass a state that passed
// stateProblems(), and every value is looked up again here and written as a number
// or a state key, never as the visitor's text.

import { findMetric, findOption, splitItem, type ChartState, type Metric } from "./registry";

export const TABLE = "mart_state_loan_mix";

// The 50 states and DC: keys "01" to "56". Leaves out "NA" (no state reported) and the
// territories ("60" and up), as the dashboard does (isStateOrDC)
const STATES_AND_DC = "state_key BETWEEN '01' AND '56'";

export type Shape = "line" | "lines" | "ranking" | "pair" | "number" | "parts" | "map";

export interface Query {
  sql: string;
  shape: Shape;
  metric: Metric;
}

const stateKey = (id: string): string => {
  const key = findOption("state", id)?.key;
  if (key === undefined || !/^\d{2}$/.test(key)) throw new Error(`no state ${id}`);
  return `'${key}'`;
};

const code = (list: "loan_type" | "loan_purpose", id: string): number => {
  const value = findOption(list, id)?.code;
  if (value === undefined) throw new Error(`no ${list} ${id}`);
  return value;
};

const year = (id: string): number => {
  if (findOption("year", id) === undefined) throw new Error(`no year ${id}`);
  return Number(id);
};

/** WHERE conditions for the optional state, loan type and loan purpose filters. */
const filters = (params: Record<string, string>): string[] => {
  const where: string[] = [];
  if (params.state !== undefined) where.push(`state_key = ${stateKey(params.state)}`);
  if (params.loan_type !== undefined) where.push(`loan_type_code = ${code("loan_type", params.loan_type)}`);
  if (params.loan_purpose !== undefined) where.push(`loan_purpose_code = ${code("loan_purpose", params.loan_purpose)}`);
  return where;
};

const yearRange = (params: Record<string, string>): string => {
  const [start, end] = [year(params.start_year), year(params.end_year)];
  return start === end ? `year = ${start}` : `year BETWEEN ${start} AND ${end}`;
};

const lines = (...parts: (string | false)[]): string => parts.filter(Boolean).join("\n");

const whereClause = (conditions: string[]): string => `WHERE ${conditions.join("\n  AND ")}`;

/** How the two compared things are named in the answer, and the WHERE condition that keeps them. */
const comparedItems = (params: Record<string, string>): { label: string; where: string } => {
  const a = splitItem(params.item_a);
  const b = splitItem(params.item_b);
  switch (a.kind) {
    case "state":
      return { label: "state_name", where: `state_key IN (${stateKey(a.id)}, ${stateKey(b.id)})` };
    case "year":
      return { label: "CAST(year AS VARCHAR)", where: `year IN (${year(a.id)}, ${year(b.id)})` };
    case "loan_type":
    case "loan_purpose":
      return { label: `${a.kind}_label`, where: `${a.kind}_code IN (${code(a.kind, a.id)}, ${code(a.kind, b.id)})` };
    default:
      throw new Error(`cannot compare ${a.kind}`);
  }
};

/** Two values side by side, or year by year when the question covers more than one year. */
const compareQuery = (params: Record<string, string>, value: string): { shape: Shape; sql: string } => {
  const { label, where } = comparedItems(params);
  const betweenYears = params.start_year === undefined; // the years are what is compared
  const byYear = params.start_year !== params.end_year;
  return {
    shape: byYear ? "lines" : "pair",
    sql: lines(
      `SELECT ${byYear ? "year, " : ""}${label} AS item, ${value} AS value`,
      `FROM ${TABLE}`,
      whereClause([...(betweenYears ? [] : [yearRange(params)]), where, ...filters(params)]),
      `GROUP BY ${byYear ? "year, " : ""}${label}`,
      `ORDER BY ${byYear ? "year, " : ""}item`,
    ),
  };
};

const BREAKDOWN_ITEM: Record<string, { item: string; groupBy: string }> = {
  loan_type: { item: "loan_type_label", groupBy: "loan_type_code, loan_type_label" },
  loan_purpose: { item: "loan_purpose_label", groupBy: "loan_purpose_code, loan_purpose_label" },
  government_backed: {
    item: "CASE WHEN is_government_backed THEN 'Government-backed' ELSE 'Conventional' END",
    groupBy: "is_government_backed",
  },
};

/** The SQL for each measure's chart: none for the functions that draw no data (define_term, reset_view). */
export const compileState = (state: ChartState): Query[] => {
  if (state.function === "define_term" || state.function === "reset_view") return [];
  return [state.params.metric, state.params.metric_2].filter((id) => id !== undefined).map((id) => compileMetric(state, id));
};

const compileMetric = (state: ChartState, metricId: string): Query => {
  const { params } = state;
  const metric = findMetric(metricId);
  if (metric === undefined) throw new Error(`no metric ${metricId}`);
  const value = metric.sql;

  switch (state.function) {
    case "show_trend":
      return {
        shape: "line",
        metric,
        sql: lines(
          `SELECT year, ${value} AS value`,
          `FROM ${TABLE}`,
          whereClause([yearRange(params), ...filters(params)]),
          "GROUP BY year",
          "ORDER BY year",
        ),
      };
    case "rank_states":
      return {
        shape: "ranking",
        metric,
        sql: lines(
          `SELECT state_abbr, state_name, ${value} AS value`,
          `FROM ${TABLE}`,
          whereClause([yearRange(params), `${STATES_AND_DC}  -- the 50 states and DC`, ...filters(params)]),
          "GROUP BY state_abbr, state_name",
          `ORDER BY value ${params.order === "lowest" ? "ASC" : "DESC"} NULLS LAST, state_name`,
          `LIMIT ${Number(params.top_n)}`,
        ),
      };
    case "compare":
      return { metric, ...compareQuery(params, value) };
    case "single_value":
      return {
        shape: "number",
        metric,
        sql: lines(`SELECT ${value} AS value`, `FROM ${TABLE}`, whereClause([`year = ${year(params.year)}`, ...filters(params)])),
      };
    case "breakdown": {
      const split = BREAKDOWN_ITEM[params.split];
      if (split === undefined) throw new Error(`no split ${params.split}`);
      // A share of the total makes sense for counts and dollars, not for rates
      const share = metric.kind === "rate" ? "" : `,\n       ${value} / SUM(${value}) OVER () AS share`;
      return {
        shape: "parts",
        metric,
        sql: lines(
          `SELECT ${split.item} AS item, ${value} AS value${share}`,
          `FROM ${TABLE}`,
          whereClause([`year = ${year(params.year)}`, ...filters(params)]),
          `GROUP BY ${split.groupBy}`,
          `ORDER BY ${split.groupBy.split(",")[0]}`,
        ),
      };
    }
    case "show_map":
      return {
        shape: "map",
        metric,
        sql: lines(
          `SELECT state_key, state_abbr, state_name, ${value} AS value`,
          `FROM ${TABLE}`,
          whereClause([`year = ${year(params.year)}`, `${STATES_AND_DC}  -- the 50 states and DC`]),
          "GROUP BY state_key, state_abbr, state_name",
          "ORDER BY state_key",
        ),
      };
    default:
      throw new Error(`no SQL for ${state.function}`);
  }
};
