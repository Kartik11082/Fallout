import { describe, expect, it } from "vitest";
import { defaultFilters, type DashboardFilters } from "./filters";
import { florida, northDakota, testData } from "./fixture";
import { buildView } from "./view";

const data = testData();
const view = (changes: Partial<DashboardFilters> = {}) => buildView(data, { ...defaultFilters(data.meta.years_loaded), ...changes });

describe("the filters the page opens with", () => {
  it("are the first and last years loaded, the whole country and money lent", () => {
    expect(defaultFilters([2009, 2007, 2008])).toEqual({ years: [2007, 2009], state: null, measure: "dollars" });
  });
});

describe("the headline numbers", () => {
  it("give the to-year's value and the change since the from-year", () => {
    expect(view().headlines).toEqual([
      { label: "Applications, 2009", value: "12.1M", change: "Fell 44% since 2007" },
      { label: "Loans made, 2009", value: "7.3M", change: "Fell 30% since 2007" },
      { label: "Turned down, 2009", value: "21%", change: "Fell 12 points since 2007" },
      { label: "Money lent, 2009", value: "$1.92T", change: "Fell 21% since 2007" },
    ]);
  });

  it("follow the chosen years", () => {
    expect(view({ years: [2007, 2008] }).headlines[0]).toEqual({
      label: "Applications, 2008",
      value: "10.1M",
      change: "Fell 53% since 2007",
    });
  });

  it("follow the chosen state", () => {
    const headlines = view({ state: florida }).headlines;
    expect(headlines[0]).toEqual({ label: "Applications in Florida, 2009", value: "872K", change: "Fell 48% since 2007" });
    expect(headlines[3].value).toBe("$120B");
  });

  it("say what rose, and what barely changed", () => {
    // North Dakota: applications 10,000 to 10,040 (+0.4%), Denial Rate 20.0% to 20.4%, loans made 5,000 to 6,000
    const headlines = view({ state: northDakota }).headlines;
    expect(headlines.map((headline) => headline.change)).toEqual([
      "Barely changed since 2007",
      "Rose 20% since 2007",
      "Barely changed since 2007",
      "Rose 55% since 2007",
    ]);
  });
});
