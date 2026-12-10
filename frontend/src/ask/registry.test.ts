import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glossary, parseGlossary } from "./glossary";
import { completeState, optionsFor, registry, registryProblems, stateProblems } from "./registry";

// dbt's seed files: the registry's codes must be the codes the marts use
const seed = (name: string): string[][] =>
  readFileSync(new URL(`../../../dbt/seeds/${name}.csv`, import.meta.url), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(","));

describe("the registry file", () => {
  it("has no mistakes", () => {
    expect(registryProblems()).toEqual([]);
  });

  it("lists the 50 states and DC with dbt's state keys and names", () => {
    const seeded = new Map(seed("states").map(([key, abbr, name]) => [abbr, { key, name }]));
    expect(registry.values.state).toHaveLength(51);
    for (const state of registry.values.state) {
      expect(seeded.get(state.id)).toEqual({ key: state.key, name: state.label });
    }
  });

  it("uses dbt's loan type and loan purpose codes", () => {
    expect(registry.values.loan_type.map((option) => option.code)).toEqual(seed("loan_type").map(([code]) => Number(code)));
    expect(registry.values.loan_purpose.map((option) => option.code)).toEqual(seed("loan_purpose").map(([code]) => Number(code)));
  });

  it("offers every year loaded, 2007 to 2017", () => {
    expect(optionsFor("year").map((option) => option.id)).toEqual(
      Array.from({ length: 11 }, (_, i) => String(2007 + i)),
    );
  });

  it("defines every term it offers in CONTEXT.md", () => {
    const missing = registry.values.term.filter((term) => !glossary.has(term.label!));
    expect(missing).toEqual([]);
  });

  it("has exactly the three sample questions shown under the search bar", () => {
    expect(registry.examples.map((example) => example.question)).toEqual([
      "What happened in Florida?",
      "When did refinancing boom?",
      "Which states turn down the most people?",
    ]);
  });

  it("has the eight Ask Functions of spec 8.2", () => {
    expect(registry.functions.map((fn) => fn.id)).toEqual([
      "show_trend",
      "rank_states",
      "compare",
      "single_value",
      "breakdown",
      "show_map",
      "define_term",
      "reset_view",
    ]);
  });
});

describe("the glossary reader", () => {
  it("takes the first line after each bold term, with Windows line ends too", () => {
    const terms = parseGlossary("## Heading\r\n\r\n**Denial Rate**:\r\nDenials over decided.\r\n_Avoid_: rejection\r\n");
    expect([...terms]).toEqual([["Denial Rate", "Denials over decided."]]);
  });
});

describe("defaults for what a question did not state", () => {
  it("fills all years, national, all loans for a trend", () => {
    expect(completeState("show_trend", { metric: "denial_rate" })).toEqual({
      function: "show_trend",
      params: { metric: "denial_rate", start_year: "2007", end_year: "2017" },
    });
  });

  it("ranks the top 10, highest first, in 2017", () => {
    expect(completeState("rank_states", { metric: "applications" }).params).toEqual({
      metric: "applications",
      start_year: "2017",
      end_year: "2017",
      top_n: "10",
      order: "highest",
    });
  });

  it("never lets an unstated year cross a stated one", () => {
    expect(completeState("show_trend", { metric: "applications", start_year: "2012" }).params).toMatchObject({
      start_year: "2012",
      end_year: "2017",
    });
    expect(completeState("rank_states", { metric: "applications", end_year: "2012" }).params).toMatchObject({
      start_year: "2012",
      end_year: "2012",
    });
  });

  it("drops a parameter the function does not take", () => {
    expect(completeState("show_map", { metric: "denial_rate", state: "TX" }).params).toEqual({
      metric: "denial_rate",
      year: "2017",
    });
  });
});

describe("the business rules", () => {
  const valid = completeState("show_trend", { metric: "denial_rate" });

  it("accepts a valid state", () => {
    expect(stateProblems(valid)).toEqual([]);
  });

  it("refuses an unknown function, a missing value and a value not in the list", () => {
    expect(stateProblems({ function: "drop_table", params: {} })).toEqual(["unknown function drop_table"]);
    expect(stateProblems({ function: "show_trend", params: {} })).toEqual(["show_trend needs metric"]);
    expect(stateProblems({ ...valid, params: { ...valid.params, state: "Texas'; DROP TABLE x; --" } })).toEqual([
      "state cannot be Texas'; DROP TABLE x; --",
    ]);
    expect(stateProblems({ ...valid, params: { ...valid.params, top_n: "10" } })).toEqual(["show_trend takes no top_n"]);
  });

  it("refuses a start year after the end year", () => {
    expect(stateProblems({ ...valid, params: { ...valid.params, start_year: "2015", end_year: "2010" } })).toEqual([
      "start year 2015 is after end year 2010",
    ]);
  });

  it("compares two different things of the same kind", () => {
    const compare = (a: string, b: string) =>
      stateProblems(completeState("compare", { metric: "applications", item_a: a, item_b: b }));
    expect(compare("state:TX", "state:CA")).toEqual([]);
    expect(compare("state:TX", "state:TX")).toEqual(["compares state:TX with itself"]);
    expect(compare("state:TX", "year:2009")).toEqual(["cannot compare a state with a year"]);
  });
});
