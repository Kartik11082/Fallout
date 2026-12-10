import { describe, expect, it } from "vitest";
import { completeState, registry } from "../ask/registry";
import { explore } from "./explore";

const years = [2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017];
const everyYear = [2007, 2017];

/** Where an answer leads, once its unstated parameters are filled in (as the search does). */
const from = (fn: string, params: Record<string, string>) => explore(completeState(fn, params), years);
const sample = (question: string) => {
  const { state } = registry.examples.find((example) => example.question === question)!;
  return from(state.function, state.params);
};

describe("exploring an answer in the dashboard", () => {
  it("takes each sample question to its part of the dashboard", () => {
    expect(sample("What happened in Florida?")).toEqual({
      section: "top",
      filters: { years: everyYear, state: "12", measure: "applications" },
    });
    expect(sample("When did refinancing boom?")).toEqual({
      section: "money",
      filters: { years: everyYear, state: null, measure: "applications" },
    });
    expect(sample("Which states turn down the most people?")).toEqual({
      section: "map",
      filters: { years: everyYear, state: null, measure: "denialRate" },
    });
  });

  it("sets the state, the years and the map measure a question asks about", () => {
    const answer = from("show_trend", { metric: "denial_rate", state: "TX", start_year: "2010", end_year: "2014" });
    expect(answer).toEqual({ section: "top", filters: { years: [2010, 2014], state: "48", measure: "denialRate" } });
  });

  it("compares a single year with the first one", () => {
    expect(from("single_value", { metric: "applications", year: "2012" })?.filters.years).toEqual([2007, 2012]);
    expect(from("show_map", { metric: "dollars_real", year: "2007" })?.filters.years).toEqual([2007, 2008]);
  });

  it("compares two years in either order", () => {
    const answer = from("compare", { metric: "applications", item_a: "year:2014", item_b: "year:2009" });
    expect(answer).toMatchObject({ section: "top", filters: { years: [2009, 2014] } });
  });

  it("finds the section that shows the measure for the whole country", () => {
    expect(from("show_trend", { metric: "applications" })?.section).toBe("denials");
    expect(from("show_trend", { metric: "denial_rate" })?.section).toBe("denials");
    expect(from("show_trend", { metric: "dollars_real" })?.section).toBe("money");
    expect(from("show_trend", { metric: "originations" })?.section).toBe("top");
    expect(from("show_map", { metric: "applications", year: "2010" })).toMatchObject({
      section: "map",
      filters: { measure: "applications" },
    });
    expect(from("breakdown", { metric: "dollars_real", split: "loan_purpose" })?.section).toBe("money");
    expect(from("breakdown", { metric: "originations", split: "government_backed" })?.section).toBe("help");
  });

  it("leads nowhere when the dashboard doesn't show the answer", () => {
    expect(from("define_term", { term: "denial_rate" })).toBeNull();
    expect(from("reset_view", {})).toBeNull();
    expect(from("show_trend", { metric: "approval_rate" })).toBeNull();
    expect(from("show_trend", { metric: "applications", loan_type: "fha" })).toBeNull();
    expect(from("show_trend", { metric: "denial_rate", loan_purpose: "refinancing" })).toBeNull();
    expect(from("rank_states", { metric: "originations" })).toBeNull();
    expect(from("rank_states", { metric: "applications", loan_purpose: "refinancing" })).toBeNull();
    expect(from("breakdown", { metric: "applications", split: "loan_type" })).toBeNull();
    expect(from("compare", { metric: "applications", item_a: "state:TX", item_b: "state:FL" })).toBeNull();
  });
});
