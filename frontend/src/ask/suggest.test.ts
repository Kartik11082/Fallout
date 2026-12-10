import { describe, expect, it } from "vitest";
import { describeState } from "./describe";
import { completeState } from "./registry";
import { proposeFromMark, suggestions } from "./suggest";

describe("suggested questions", () => {
  it("offer the related measure, the next year and a neighbouring state", () => {
    const state = completeState("single_value", { metric: "denial_rate", year: "2010", state: "TX" });
    expect(suggestions(state).map(describeState)).toEqual([
      "Approval Rate · 2010 · Texas",
      "Denial Rate · 2011 · Texas",
      "Denial Rate · 2010 · Arkansas",
    ]);
  });

  it("offer no next year after 2017, and no neighbour without a state", () => {
    const state = completeState("show_map", { metric: "applications" });
    expect(suggestions(state).map(describeState)).toEqual(["Originations · 2017 · map of the states"]);
  });

  it("move a one-year ranking to the next year", () => {
    const state = completeState("rank_states", { metric: "dollars_real", start_year: "2012", end_year: "2012" });
    expect(suggestions(state).map(describeState)).toContain("Money lent (2017 dollars) · 2013 · top 10 states");
  });

  it("skip a neighbour for Alaska and Hawaii", () => {
    const state = completeState("show_trend", { metric: "applications", state: "HI" });
    expect(suggestions(state)).toHaveLength(1);
  });
});

describe("click-to-ask", () => {
  it("a year on a trend proposes what that year was made of", () => {
    const state = completeState("show_trend", { metric: "applications", state: "CA" });
    expect(proposeFromMark(state, { year: 2009, value: 1 })).toEqual({
      function: "breakdown",
      params: { metric: "applications", split: "loan_purpose", year: "2009", state: "CA" },
    });
  });

  it("a state on a ranking or map proposes that state's trend, keeping the loan filter", () => {
    const state = completeState("rank_states", { metric: "denial_rate", loan_type: "fha" });
    expect(proposeFromMark(state, { state_abbr: "OH", state_name: "Ohio" })).toEqual({
      function: "show_trend",
      params: { metric: "denial_rate", start_year: "2007", end_year: "2017", state: "OH", loan_type: "fha" },
    });
  });

  it("a loan purpose in a breakdown proposes its trend", () => {
    const state = completeState("breakdown", { metric: "applications", split: "loan_purpose", year: "2012" });
    expect(proposeFromMark(state, { item: "Refinancing" })?.params).toMatchObject({ loan_purpose: "refinancing" });
  });

  it("government-backed against conventional proposes nothing", () => {
    const state = completeState("breakdown", { metric: "applications", split: "government_backed" });
    expect(proposeFromMark(state, { item: "Conventional" })).toBeNull();
  });
});
