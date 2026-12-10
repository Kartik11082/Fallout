// The Ask box's registry (ask/functions.json, spec 8.2) with its types, and the rules
// every Structured Chart State must pass before SQL is built from it. Used by the
// browser and by the Vercel function, so both accept exactly the same questions.

// The import attribute lets plain Node (the Vercel function) load the JSON as well as Vite
import registryJson from "../../../ask/functions.json" with { type: "json" };

export type MetricKind = "count" | "rate" | "dollars";

export interface Metric {
  id: string;
  label: string;
  kind: MetricKind;
  sql: string; // an aggregate over mart_state_loan_mix rows; written by us, never by a visitor
  description: string;
}

export interface Option {
  id: string;
  label?: string;
  description?: string;
  key?: string; // state: state_key in the mart
  code?: number; // loan type and purpose: their HMDA code
}

export interface Parameter {
  values: string; // a list in `values`, "metric" or "compare_item"
  question: string; // what Jev is asked to choose
  stated?: string; // optional parameters: the yes/no "did the question say?"
}

export interface AskFunction {
  id: string;
  description: string; // sent to Jev
  hint?: string; // extra guidance for Jev only
  required: string[];
  optional: string[];
  defaults?: Record<string, string>;
}

/** An Ask Function and its parameter values: every value is an option's id. */
export interface ChartState {
  function: string;
  params: Record<string, string>;
}

export interface Registry {
  version: number;
  metrics: Metric[];
  values: Record<string, Option[]>;
  parameters: Record<string, Parameter>;
  compare_item: string[];
  defaults: Record<string, string>;
  functions: AskFunction[];
  none: string;
  examples: { question: string; state: ChartState }[];
}

// TypeScript reads the JSON's shape too loosely to check it ("rate" becomes string, the
// examples' params become unions), so the shape is checked by registryProblems() in the tests
export const registry = registryJson as unknown as Registry;

export const findFunction = (id: string): AskFunction | undefined => registry.functions.find((fn) => fn.id === id);

export const findMetric = (id: string): Metric | undefined => registry.metrics.find((metric) => metric.id === id);

/** A compare item's id is "<kind>:<id>", e.g. "state:TX" or "year:2009". */
export const splitItem = (item: string): { kind: string; id: string } => {
  const at = item.indexOf(":");
  return { kind: item.slice(0, at), id: item.slice(at + 1) };
};

/** The options a parameter can take. */
export const optionsFor = (parameter: string): Option[] => {
  const list = registry.parameters[parameter]?.values;
  if (list === "metric") return registry.metrics;
  if (list === "compare_item") {
    return registry.compare_item.flatMap((kind) =>
      registry.values[kind].map((option) => ({ ...option, id: `${kind}:${option.id}`, label: option.label ?? option.id })),
    );
  }
  return list === undefined ? [] : (registry.values[list] ?? []);
};

export const findOption = (list: string, id: string): Option | undefined =>
  registry.values[list]?.find((option) => option.id === id);

/**
 * The parameters that mean nothing in a question: a filter on the very thing being compared
 * (two states are named, so neither is a filter), and a second measure that is the first.
 */
export const pointlessIn = (params: Record<string, string>): string[] => {
  const kind = params.item_a && splitItem(params.item_a).kind; // what is compared
  const filters = kind === "year" ? ["start_year", "end_year"] : kind ? [kind] : [];
  return params.metric_2 === params.metric ? [...filters, "metric_2"] : filters;
};

/**
 * Fill in the optional parameters a question did not state (spec 8.2 "Defaults").
 * An unstated start or end year never crosses a stated one: "since 2012" runs
 * 2012-2017, and "in 2012" for a ranking (default start 2017) becomes 2012-2012.
 */
export const completeState = (functionId: string, stated: Record<string, string>): ChartState => {
  const fn = findFunction(functionId);
  if (fn === undefined) return { function: functionId, params: { ...stated } };
  const defaults = { ...registry.defaults, ...fn.defaults };
  const params: Record<string, string> = {};
  for (const name of [...fn.required, ...fn.optional]) {
    const value = stated[name] ?? defaults[name];
    if (value !== undefined) params[name] = value;
  }
  if (params.start_year !== undefined && params.end_year !== undefined) {
    if (stated.start_year === undefined && stated.end_year !== undefined && params.start_year > params.end_year) {
      params.start_year = params.end_year;
    }
    if (stated.end_year === undefined && stated.start_year !== undefined && params.end_year < params.start_year) {
      params.end_year = params.start_year;
    }
  }
  // A trend of one year is a single dot: "since 2012" is often read as 2012 alone
  if (functionId === "show_trend" && params.start_year === params.end_year) {
    if (params.start_year === defaults.end_year) params.start_year = defaults.start_year;
    params.end_year = defaults.end_year;
  }
  // Two states' counts of denials mostly show which state is bigger, so show the share turned down
  if (params.item_a?.startsWith("state:")) {
    for (const name of ["metric", "metric_2"]) {
      if (params[name] === "denials") params[name] = "denial_rate";
    }
  }
  for (const name of pointlessIn(params)) delete params[name];
  return { function: functionId, params };
};

/** Why a Structured Chart State can't be answered; empty when it can. */
export const stateProblems = (state: ChartState): string[] => {
  const fn = findFunction(state.function);
  if (fn === undefined) return [`unknown function ${state.function}`];

  const problems: string[] = [];
  const allowed = new Set([...fn.required, ...fn.optional]);
  for (const name of fn.required) {
    if (state.params[name] === undefined) problems.push(`${fn.id} needs ${name}`);
  }
  for (const [name, value] of Object.entries(state.params)) {
    if (!allowed.has(name)) problems.push(`${fn.id} takes no ${name}`);
    else if (!optionsFor(name).some((option) => option.id === value)) problems.push(`${name} cannot be ${value}`);
  }
  if (problems.length > 0) return problems;

  // Business rules (spec 8.2 step 3)
  const { start_year: start, end_year: end, item_a: a, item_b: b } = state.params;
  if (start !== undefined && end !== undefined && start > end) problems.push(`start year ${start} is after end year ${end}`);
  if (a !== undefined && b !== undefined) {
    if (splitItem(a).kind !== splitItem(b).kind) problems.push(`cannot compare a ${splitItem(a).kind} with a ${splitItem(b).kind}`);
    else if (a === b) problems.push(`compares ${a} with itself`);
  }
  return problems;
};

/** Mistakes in the registry itself: run by the tests, so a bad edit fails CI, not a visitor. */
export const registryProblems = (): string[] => {
  const problems: string[] = [];
  const kinds: MetricKind[] = ["count", "rate", "dollars"];
  for (const metric of registry.metrics) {
    if (!kinds.includes(metric.kind)) problems.push(`metric ${metric.id}: unknown kind ${metric.kind}`);
  }
  for (const kind of registry.compare_item) {
    if (registry.values[kind] === undefined) problems.push(`compare_item: no value list ${kind}`);
  }
  for (const [name, parameter] of Object.entries(registry.parameters)) {
    if (optionsFor(name).length === 0) problems.push(`parameter ${name}: no values from ${parameter.values}`);
  }
  for (const [name, value] of Object.entries(registry.defaults)) {
    if (!optionsFor(name).some((option) => option.id === value)) problems.push(`default ${name}=${value} is not an option`);
  }
  for (const fn of registry.functions) {
    for (const name of [...fn.required, ...fn.optional]) {
      if (registry.parameters[name] === undefined) problems.push(`${fn.id}: unknown parameter ${name}`);
    }
    for (const name of fn.optional) {
      if (registry.parameters[name]?.stated === undefined) problems.push(`${fn.id}: optional ${name} has no "stated" question`);
      if ({ ...registry.defaults, ...fn.defaults }[name] === undefined && !["metric_2", "state", "loan_type", "loan_purpose"].includes(name)) {
        problems.push(`${fn.id}: optional ${name} has no default`);
      }
    }
  }
  for (const example of registry.examples) {
    const state = completeState(example.state.function, example.state.params);
    for (const problem of stateProblems(state)) problems.push(`example "${example.question}": ${problem}`);
  }
  return problems;
};
