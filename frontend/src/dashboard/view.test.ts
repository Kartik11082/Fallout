import { describe, expect, it } from "vitest";
import { defaultFilters, type DashboardFilters } from "./filters";
import { dc, florida, northDakota, ohio, puertoRico, testData } from "./fixture";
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

describe("the map", () => {
  it("counts the states that fell, and names the biggest fall and rise", () => {
    // 2007 to 2009: Florida -35%, Ohio -3%, D.C. +0.2% (barely changed), North Dakota +55%
    expect(view().map).toMatchObject({
      title: "Lending fell in 2 of 4 states, counting D.C.",
      subtitle: "From 2007 to 2009. Biggest fall: Florida, −35%. Biggest rise: North Dakota, +55%. Click a state to see its story.",
    });
  });

  it("says when every state fell, or none did", () => {
    expect(view({ measure: "applications", years: [2007, 2008] }).map).toMatchObject({
      title: "Applications fell in every state.",
      subtitle: "From 2007 to 2008. Biggest fall: Florida, −64%. Smallest fall: North Dakota, −10%. Click a state to see its story.",
    });
    expect(view({ years: [2008, 2009] }).map).toMatchObject({
      title: "Lending fell in no state.",
      subtitle: "From 2008 to 2009. Smallest rise: Ohio, +8%. Biggest rise: Florida, +141%. Click a state to see its story.",
    });
  });

  it("measures the share turned down in points", () => {
    expect(view({ measure: "denialRate" }).map).toMatchObject({
      title: "The share turned down fell in 2 of 4 states, counting D.C.",
      subtitle: "From 2007 to 2009. Biggest fall: Florida, −11 points. Biggest rise: Ohio, +2 points. Click a state to see its story.",
    });
  });

  it("ranks the chosen state and compares it with the whole country", () => {
    expect(view({ state: ohio }).map).toMatchObject({
      title: "Lending in Ohio fell 3%.",
      subtitle: "From 2007 to 2009. That ranks 2 of 4, where 1 is the biggest fall. The whole country: −21%.",
    });
    expect(view({ state: florida, measure: "denialRate" }).map.title).toBe("The share turned down in Florida fell 11 points.");
    expect(view({ state: dc }).map.title).toBe("Lending in the District of Columbia barely changed.");
  });

  it("colors falls orange and rises blue, darker for bigger changes, with a legend", () => {
    const { states, legend } = view().map;
    expect(states.get(florida)).toEqual({ color: "var(--color-fell-2)", label: "Florida\nMoney lent: −35%" });
    expect(states.get(ohio)?.color).toBe("var(--color-unchanged)");
    expect(states.get(northDakota)?.color).toBe("var(--color-rose-3)");
    expect(legend[1]).toEqual({ color: "var(--color-fell-2)", label: "20 to 40%" });
    expect(legend).toHaveLength(7);
  });

  it("uses point steps for the share turned down", () => {
    const { states, legend } = view({ measure: "denialRate" }).map;
    expect(states.get(florida)).toEqual({ color: "var(--color-fell-2)", label: "Florida\nTurned down: −11 points" });
    expect(states.get(northDakota)).toEqual({ color: "var(--color-unchanged)", label: "North Dakota\nTurned down: 0 points" });
    expect(legend[0].label).toBe("Fell over 12 points");
  });

  it("leaves out territories and records with no state", () => {
    expect([...view().map.states.keys()].sort()).toEqual([dc, florida, northDakota, ohio].sort());
    expect(view().map.states.has(puertoRico)).toBe(false);
  });
});

describe("the ranking", () => {
  it("orders the states from either end", () => {
    const { bottom, top } = view().ranking;
    expect(bottom.title).toBe("Biggest falls");
    expect(bottom.rows.map((row) => row.name)).toEqual(["Florida", "Ohio", "District of Columbia", "North Dakota"]);
    expect(top.title).toBe("Biggest rises");
    expect(top.rows.map((row) => `${row.name} ${row.change}`)).toEqual([
      "North Dakota +55%",
      "District of Columbia 0%",
      "Ohio −3%",
      "Florida −35%",
    ]);
  });

  it("draws each bar against the biggest change, orange for a fall", () => {
    const [northDakotaRow, , , floridaRow] = view().ranking.top.rows;
    expect(northDakotaRow).toMatchObject({ key: northDakota, size: 1, fell: false });
    expect(floridaRow.fell).toBe(true);
    expect(floridaRow.size).toBeCloseTo(0.35 / 0.55, 2);
  });

  it("is titled by the signs when every state moved the same way", () => {
    expect(view({ years: [2008, 2009] }).ranking.bottom.title).toBe("Smallest rises");
    expect(view({ years: [2007, 2008], measure: "applications" }).ranking.top.title).toBe("Smallest falls");
  });
});

describe("applications", () => {
  it("says how far they fell, with the highest and lowest years", () => {
    expect(view().applications).toEqual({
      title: "Applications fell 44%.",
      subtitle: "Highest in 2007 at 21.4M, lowest in 2008 at 10.1M.",
      points: [
        { year: 2007, value: 21_400_000 },
        { year: 2008, value: 10_100_000 },
        { year: 2009, value: 12_056_034 },
      ],
    });
  });

  it("looks for the highest and lowest only within the chosen years", () => {
    expect(view({ years: [2008, 2009] }).applications).toMatchObject({
      title: "Applications rose 19%.",
      subtitle: "Highest in 2009 at 12.1M, lowest in 2008 at 10.1M.",
    });
  });

  it("names the chosen state", () => {
    expect(view({ state: northDakota }).applications.title).toBe("Applications in North Dakota barely changed.");
  });
});

describe("the share turned down", () => {
  it("falls", () => {
    expect(view().turnedDown).toEqual({
      title: "Lenders turned down a smaller share of applications.",
      subtitle: "32 of every 100 applications in 2007, 21 in 2009.",
      points: [
        { year: 2007, value: 0.324 },
        { year: 2008, value: 0.3 },
        { year: 2009, value: 0.206 },
      ],
    });
  });

  it("rises or stays about the same, next to the whole country", () => {
    const inOhio = view({ state: ohio }).turnedDown;
    expect(inOhio.title).toBe("Lenders in Ohio turned down a bigger share of applications.");
    expect(inOhio.subtitle).toBe("20 of every 100 applications in 2007, 22 in 2009. Dotted line: whole country.");
    expect(inOhio.points[2]).toEqual({ year: 2009, value: 0.22, country: 0.206 });
    expect(view({ state: northDakota }).turnedDown.title).toBe("Lenders in North Dakota turned down about the same share of applications.");
  });
});
