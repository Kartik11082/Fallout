import { describe, expect, it } from "vitest";
import { completeState, registry } from "../ask/registry";
import { explore } from "./explore";

const years = [2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017];

/** Where an answer leads, once its unstated parameters are filled in (as the search does). */
const from = (fn: string, params: Record<string, string>) => explore(completeState(fn, params), years);
const sample = (question: string) => {
  const { state } = registry.examples.find((example) => example.question === question)!;
  return from(state.function, state.params);
};

describe("exploring an answer in the dashboard", () => {
  it("takes each sample question to its part of the dashboard, if it has one", () => {
    expect(sample("What were loans in 2012 used for?")).toEqual({
      section: "money",
      filters: { year: 2012, state: null, measure: "dollars" },
    });
    expect(sample("How did denial rates look across the country in 2008?")).toEqual({
      section: "map",
      filters: { year: 2008, state: null, measure: "denialRate" },
    });
    // The dashboard has no loan type filter
    expect(sample("How have FHA applications and denials in Ohio changed since 2010?")).toBeNull();
  });

  it("sets the state, the last year and the map measure a question asks about", () => {
    const answer = from("show_trend", { metric: "denial_rate", state: "TX", start_year: "2010", end_year: "2014" });
    expect(answer).toEqual({ section: "top", filters: { year: 2014, state: "48", measure: "denialRate" } });
  });

  it("shows a single year, or the next one for the year everything is compared with", () => {
    expect(from("single_value", { metric: "applications", year: "2012" })?.filters.year).toBe(2012);
    expect(from("show_map", { metric: "dollars_real", year: "2007" })?.filters.year).toBe(2008);
  });

  it("compares a year with the first one, in either order, but no other two", () => {
    const compare = (item_a: string, item_b: string) => from("compare", { metric: "applications", item_a, item_b });
    expect(compare("year:2014", "year:2007")).toMatchObject({ section: "top", filters: { year: 2014 } });
    expect(compare("year:2007", "year:2014")).toMatchObject({ section: "top", filters: { year: 2014 } });
    expect(compare("year:2009", "year:2014")).toBeNull();
  });

  it("compares years for one state, but not for one loan purpose", () => {
    const years = { metric: "applications", item_a: "year:2007", item_b: "year:2014" };
    expect(from("compare", { ...years, state: "TX" })).toMatchObject({ section: "top", filters: { year: 2014, state: "48" } });
    expect(from("compare", { ...years, loan_purpose: "refinancing" })).toBeNull();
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
