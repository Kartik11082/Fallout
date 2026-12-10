import { describe, expect, it } from "vitest";
import { defaultFilters, type DashboardFilters } from "./filters";
import { dc, florida, forecasts, northDakota, ohio, poolSwap, puertoRico, stateLoans, testData } from "./fixture";
import { buildView, type LaterData } from "./view";

const data = testData();
const view = (changes: Partial<DashboardFilters> = {}, later: Partial<LaterData> = {}, loaded = data) =>
  buildView(loaded, { ...defaultFilters(data.meta.years_loaded), ...changes }, { stateLoans: null, forecast: null, poolSwap: null, ...later });
// The same data if 2008 were the first year loaded, so the year everything is compared with
const since2008 = { ...data, meta: { ...data.meta, years_loaded: [2008, 2009] } };

describe("the filters the page opens with", () => {
  it("are the last year loaded, the whole country and money lent", () => {
    expect(defaultFilters([2009, 2007, 2008])).toEqual({ year: 2009, state: null, measure: "dollars" });
  });
});

describe("the headline numbers", () => {
  it("give the chosen year's value and the change since the first year", () => {
    expect(view().headlines).toEqual([
      { label: "Applications, 2009", value: "12.1M", change: "Fell 44% since 2007" },
      { label: "Loans made, 2009", value: "7.3M", change: "Fell 30% since 2007" },
      { label: "Turned down, 2009", value: "21%", change: "Fell 12 points since 2007" },
      { label: "Money lent, 2009", value: "$1.92T", change: "Fell 21% since 2007" },
    ]);
  });

  it("follow the chosen year", () => {
    expect(view({ year: 2008 }).headlines[0]).toEqual({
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
    expect(view({ measure: "applications", year: 2008 }).map).toMatchObject({
      title: "Applications fell in every state.",
      subtitle: "From 2007 to 2008. Biggest fall: Florida, −64%. Smallest fall: North Dakota, −10%. Click a state to see its story.",
    });
    expect(view({}, {}, since2008).map).toMatchObject({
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

  it("colors falls blue and rises gold, darker for bigger changes, with a legend", () => {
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

  it("draws each bar against the biggest change, and says which fell", () => {
    const [northDakotaRow, , , floridaRow] = view().ranking.top.rows;
    expect(northDakotaRow).toMatchObject({ key: northDakota, size: 1, fell: false });
    expect(floridaRow.fell).toBe(true);
    expect(floridaRow.size).toBeCloseTo(0.35 / 0.55, 2);
  });

  it("draws no bar for a state that barely changed", () => {
    expect(view().ranking.bottom.rows[2]).toMatchObject({ key: dc, change: "0%", size: 0 });
  });

  it("is titled by the signs when every state moved the same way", () => {
    expect(view({}, {}, since2008).ranking.bottom.title).toBe("Smallest rises");
    expect(view({ year: 2008, measure: "applications" }).ranking.top.title).toBe("Smallest falls");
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

  it("looks for the highest and lowest only from the first year to the chosen one", () => {
    expect(view({}, {}, since2008).applications).toMatchObject({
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
      subtitle: "32 of every 100 decided applications in 2007, 21 in 2009.",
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
    expect(inOhio.subtitle).toBe("20 of every 100 decided applications in 2007, 22 in 2009. Dotted line: whole country.");
    expect(inOhio.points[2]).toEqual({ year: 2009, value: 0.22, country: 0.206 });
    expect(view({ state: northDakota }).turnedDown.title).toBe("Lenders in North Dakota turned down about the same share of applications.");
  });
});

describe("the share turned down by income", () => {
  it("compares the lowest income group with the highest, in both years", () => {
    const { income } = view();
    expect(income.title).toBe("Low earners were turned down 2.4 times as often as high earners.");
    expect(income.subtitle).toBe("Under $50,000 a year against over $150,000, in 2009. In 2007 it was 1.7 times.");
  });

  it("adds up the loan sizes, lowest income first, without those not reported", () => {
    const { bands } = view().income;
    expect(bands.map(({ name }) => name)).toEqual(["Under $50,000", "Over $150,000"]);
    expect(bands[0].before).toBe(0.43);
    expect(bands[0].after).toBeCloseTo(38 / 120);
  });

  it("says it is for the whole country when a state is chosen", () => {
    expect(view({ state: florida }).income.subtitle).toMatch(/ Whole country only\.$/);
  });
});

describe("the share the government backed", () => {
  it("covers home purchase loans, with the peak in between", () => {
    const { backed } = view();
    expect(backed.title).toBe("The government backed 31% of home purchase loans in 2009.");
    expect(backed.subtitle).toBe(
      "It was 9% in 2007, and peaked at 47% in 2008. Backed loans protect the lender if the buyer stops paying.",
    );
    expect(backed.points.map(({ value }) => value)).toEqual([0.09, 0.47, 0.31]);
  });

  it("leaves out the peak when it is the first or the chosen year", () => {
    expect(view({ year: 2008 }).backed.subtitle).toMatch(/^It was 9% in 2007\. Backed/);
    expect(view({}, {}, since2008).backed.subtitle).toMatch(/^It was 47% in 2008\. Backed/);
  });

  it("says it is for the whole country when a state is chosen", () => {
    const { backed } = view({ state: florida });
    expect(backed.title).toBe("The government backed 31% of home purchase loans in 2009.");
    expect(backed.subtitle).toMatch(/ Whole country only\.$/);
  });
});

describe("the money lent by purpose", () => {
  const explained = "Refinancing means swapping an old loan for a new one, usually when interest rates drop.";

  it("says how lending to home buyers and refinancing changed, and names the lowest year", () => {
    const { money } = view();
    expect(money.title).toBe("Lending to home buyers rose 2%. Refinancing fell 44%.");
    expect(money.subtitle).toBe(`Money lent per year. The lowest year was 2009, at $1.63T. ${explained}`);
    expect(money.points[0]).toEqual({
      year: 2007,
      purchase: 1_000_000_000,
      refinancing: 1_000_000_000,
      improvement: 60_000_000,
    });
  });

  it("follows the chosen year", () => {
    const { money } = view({ year: 2008 });
    expect(money.title).toBe("Lending to home buyers fell 20%. Refinancing fell 22%.");
    expect(money.subtitle).toBe(`Money lent per year. The lowest year was 2008, at $1.68T. ${explained}`);
  });

  it("says it is for the whole country when a state is chosen", () => {
    const { money } = view({ state: florida });
    expect(money.title).toBe("Lending to home buyers rose 2%. Refinancing fell 44%.");
    expect(money.subtitle).toMatch(/ Whole country only\.$/);
  });
});

describe("the loan panels, once the states' loans are loaded", () => {
  const inFlorida = view({ state: florida }, { stateLoans: stateLoans() });

  it("show the chosen state, adding up its rows", () => {
    expect(inFlorida.backed.title).toBe("The government backed 34% of home purchase loans in Florida in 2009.");
    expect(inFlorida.backed.subtitle).toBe(
      "It was 7% in 2007, and peaked at 50% in 2008. Backed loans protect the lender if the buyer stops paying.",
    );
    expect(inFlorida.money.title).toBe("Lending to home buyers in Florida fell 6%. Refinancing fell 63%.");
    expect(inFlorida.money.subtitle).toMatch(/The lowest year was 2009, at \$131B\..*drop\.$/);
  });

  it("leave the income panel on the whole country", () => {
    expect(inFlorida.income.subtitle).toMatch(/ Whole country only\.$/);
  });

  it("stay on the whole country when no state is chosen", () => {
    const { backed, money } = view({}, { stateLoans: stateLoans() });
    expect(backed).toEqual(view().backed);
    expect(money).toEqual(view().money);
  });
});

describe("the forecast", () => {
  const oneMiss = forecasts([[2012, 14.9, 15.3], [2013, 15.0, 14.0], [2014, 14.8, 10.06]]);

  it("names the year it missed by more than 15%", () => {
    const { forecast } = view({}, { forecast: oneMiss });
    expect(forecast?.title).toBe("Our forecast came close every year except 2014.");
    expect(forecast?.subtitle).toBe(
      "Each forecast used only earlier years. In 2014 it guessed 14.8M applications, and 10.1M came in. Dotted line: our forecast.",
    );
  });

  it("gives the forecast, what happened and the miss for each year", () => {
    const { forecast } = view({}, { forecast: oneMiss });
    expect(forecast?.points[2]).toEqual({ year: 2014, forecast: 14_800_000, actual: 10_060_000 });
    expect([...forecast!.misses]).toEqual([[2012, "3% too low"], [2013, "7% too high"], [2014, "47% too high"]]);
  });

  it("counts the years when it missed several, or none", () => {
    const several = forecasts([[2012, 10, 15], [2013, 14, 14], [2014, 14.8, 10]]);
    const none = forecasts([[2012, 15, 15], [2013, 14, 13]]);
    expect(view({}, { forecast: several }).forecast?.title).toBe("Our forecast came close in 1 of 3 years.");
    expect(view({}, { forecast: none }).forecast?.title).toBe("Our forecast came close every year.");
  });

  it("is about the whole country and every year, whatever is chosen", () => {
    const { forecast } = view({ state: florida, year: 2008 }, { forecast: oneMiss });
    expect(forecast?.title).toBe("Our forecast came close every year except 2014.");
    expect(forecast?.subtitle).toMatch(/ Whole country only\.$/);
  });

  it("is left out until its results are there", () => {
    expect(view().forecast).toBeNull();
    expect(view({}, { forecast: { backtest: [], scores: [] } }).forecast).toBeNull();
  });
});

describe("why fewer were turned down", () => {
  const results = poolSwap([[2008, -0.008, 0.006], [2009, -0.0446, -0.074]]);

  it("splits the change since 2007 into who applied and the rest", () => {
    expect(view({}, { poolSwap: results }).denialSplit).toEqual({
      title: "Different applicants explain less than half of the drop in denials.",
      subtitle:
        "Compared with 2007, the share turned down fell 11.9 points by 2009. " +
        "The rest of the drop comes from something the records don’t show.",
      parts: [
        { name: "Different people applying", points: "4.5 points", share: expect.closeTo(0.376, 2) },
        { name: "Not explained", points: "7.4 points", share: expect.closeTo(0.624, 2) },
      ],
    });
  });

  it("says about half, or more than half", () => {
    const title = (whoApplied: number) =>
      view({}, { poolSwap: poolSwap([[2009, -whoApplied, whoApplied - 0.1]]) }).denialSplit?.title;
    expect(title(0.044)).toMatch(/explain less than half of/);
    expect(title(0.046)).toMatch(/explain about half of/);
    expect(title(0.054)).toMatch(/explain about half of/);
    expect(title(0.056)).toMatch(/explain more than half of/);
  });

  it("claims no split when the share turned down changed by less than a point", () => {
    expect(view({ year: 2008 }, { poolSwap: results }).denialSplit).toMatchObject({
      title: "By 2008, the share turned down had barely changed.",
      subtitle: "Compared with 2007, so there is no drop to explain yet.",
      parts: [],
    });
  });

  it("always compares with 2007, for the whole country", () => {
    const { denialSplit } = view({}, { poolSwap: results }, since2008);
    expect(denialSplit).toEqual(view({}, { poolSwap: results }).denialSplit);
    expect(view({ state: florida }, { poolSwap: results }).denialSplit?.subtitle).toMatch(/ Whole country only\.$/);
  });

  it("is left out until its results are there", () => {
    expect(view().denialSplit).toBeNull();
    expect(view({}, { poolSwap: poolSwap([[2008, -0.05, -0.05]]) }).denialSplit).toBeNull();
  });
});
