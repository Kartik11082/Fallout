import { describe, expect, it } from "vitest";
import type { StateLoanRow } from "../data/types";
import { defaultFilters, type DashboardFilters } from "./filters";
import { dc, florida, northDakota, ohio, puertoRico, stateLoans, testData } from "./fixture";
import { buildView } from "./view";

const data = testData();
const view = (changes: Partial<DashboardFilters> = {}, loans: StateLoanRow[] | null = null, loaded = data) =>
  buildView(loaded, { ...defaultFilters(data.meta.years_loaded), ...changes }, loans);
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
  it("is titled by the chosen measure", () => {
    expect(view().map).toMatchObject({
      question: "Where did lending fall?",
      title: "Change in lending",
      subtitle: "From 2007 to 2009. Click a state to see its story.",
    });
    expect(view({ measure: "denialRate", year: 2008 }).map).toMatchObject({
      question: "Where did the share turned down fall?",
      title: "Change in the share turned down",
      subtitle: "From 2007 to 2008. Click a state to see its story.",
    });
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
    expect(view({}, null, since2008).ranking.bottom.title).toBe("Smallest rises");
    expect(view({ year: 2008, measure: "applications" }).ranking.top.title).toBe("Smallest falls");
  });
});

describe("applications", () => {
  it("names the highest and lowest years", () => {
    expect(view().applications).toEqual({
      title: "Applications",
      subtitle: "Highest in 2007 at 21.4M, lowest in 2008 at 10.1M.",
      points: [
        { year: 2007, value: 21_400_000 },
        { year: 2008, value: 10_100_000 },
        { year: 2009, value: 12_056_034 },
      ],
    });
  });

  it("looks for the highest and lowest only from the first year to the chosen one", () => {
    expect(view({}, null, since2008).applications.subtitle).toBe(
      "Highest in 2009 at 12.1M, lowest in 2008 at 10.1M.",
    );
  });

  it("names the chosen state", () => {
    expect(view({ state: northDakota }).applications.title).toBe("Applications in North Dakota");
  });
});

describe("the share turned down", () => {
  it("is counted out of every 100 decided applications", () => {
    expect(view().turnedDown).toEqual({
      title: "Share turned down",
      subtitle: "32 of every 100 decided applications in 2007, 21 in 2009.",
      points: [
        { year: 2007, value: 0.324 },
        { year: 2008, value: 0.3 },
        { year: 2009, value: 0.206 },
      ],
    });
  });

  it("is next to the whole country when a state is chosen", () => {
    const inOhio = view({ state: ohio }).turnedDown;
    expect(inOhio.title).toBe("Share turned down in Ohio");
    expect(inOhio.subtitle).toBe("20 of every 100 decided applications in 2007, 22 in 2009. Dotted line: whole country.");
    expect(inOhio.points[2]).toEqual({ year: 2009, value: 0.22, country: 0.206 });
  });
});

describe("the share turned down by income", () => {
  it("says who counts as a low and a high earner", () => {
    const { income } = view();
    expect(income.title).toBe("Share turned down, by yearly income");
    expect(income.subtitle).toBe("Low earners: under $50,000 a year. High earners: over $150,000.");
  });

  it("adds up the loan sizes, lowest income first, without those not reported", () => {
    const { bands } = view().income;
    expect(bands.map(({ name }) => name)).toEqual(["Under $50,000", "Over $150,000"]);
    expect(bands[0].before).toBe(0.43);
    expect(bands[0].after).toBeCloseTo(38 / 120);
  });

  it("says it is for the whole country when a state is chosen", () => {
    expect(view({ state: florida }).income.title).toBe("Share turned down nationwide, by yearly income");
  });
});

describe("the share the government backed", () => {
  it("covers home purchase loans, with the peak in between", () => {
    const { backed } = view();
    expect(backed.title).toBe("Home purchase loans the government backed");
    expect(backed.subtitle).toBe(
      "9% in 2007, with a peak of 47% in 2008. Backed loans protect the lender if the buyer stops paying.",
    );
    expect(backed.points.map(({ value }) => value)).toEqual([0.09, 0.47, 0.31]);
  });

  it("leaves out the peak when it is the first or the chosen year", () => {
    expect(view({ year: 2008 }).backed.subtitle).toMatch(/^9% in 2007\. Backed/);
    expect(view({}, null, since2008).backed.subtitle).toMatch(/^47% in 2008\. Backed/);
  });

  it("says it is for the whole country when a state is chosen", () => {
    expect(view({ state: florida }).backed.title).toBe("Home purchase loans the government backed nationwide");
  });
});

describe("the money lent by purpose", () => {
  const explained = "Refinancing means swapping an old loan for a new one, usually when interest rates drop.";

  it("names the lowest year", () => {
    const { money } = view();
    expect(money.title).toBe("Money lent, by purpose");
    expect(money.subtitle).toBe(`The lowest year was 2009, at $1.63T. ${explained}`);
    expect(money.points[0]).toEqual({
      year: 2007,
      purchase: 1_000_000_000,
      refinancing: 1_000_000_000,
      improvement: 60_000_000,
    });
  });

  it("follows the chosen year", () => {
    const { money } = view({ year: 2008 });
    expect(money.subtitle).toBe(`The lowest year was 2008, at $1.68T. ${explained}`);
  });

  it("says it is for the whole country when a state is chosen", () => {
    expect(view({ state: florida }).money.title).toBe("Money lent nationwide, by purpose");
  });
});

describe("the loan panels, once the states' loans are loaded", () => {
  const inFlorida = view({ state: florida }, stateLoans());

  it("show the chosen state, adding up its rows", () => {
    expect(inFlorida.backed.title).toBe("Home purchase loans the government backed in Florida");
    expect(inFlorida.backed.subtitle).toBe(
      "7% in 2007, with a peak of 50% in 2008. Backed loans protect the lender if the buyer stops paying.",
    );
    expect(inFlorida.money.title).toBe("Money lent in Florida, by purpose");
    expect(inFlorida.money.subtitle).toMatch(/The lowest year was 2009, at \$131B\..*drop\.$/);
  });

  it("leave the income panel on the whole country", () => {
    expect(inFlorida.income.title).toBe("Share turned down nationwide, by yearly income");
  });

  it("stay on the whole country when no state is chosen", () => {
    const { backed, money } = view({}, stateLoans());
    expect(backed).toEqual(view().backed);
    expect(money).toEqual(view().money);
  });
});

describe("the conclusion about where lending fell", () => {
  const map = (...args: Parameters<typeof view>) => view(...args).conclusions.map;

  it("counts the states that fell, and names the biggest fall and rise", () => {
    // 2007 to 2009: Florida -35%, Ohio -3%, D.C. +0.2% (barely changed), North Dakota +55%
    expect(map()).toEqual({
      answer: "In some states.",
      detail:
        "Lending fell in 2 of 4 states, counting D.C. The biggest fall was in Florida (−35%), and the biggest rise in North Dakota (+55%).",
    });
  });

  it("says in most states, or almost everywhere", () => {
    // 2007 to 2008: 3 of 4, or 5 of 6 with two more states like Ohio
    const sixStates = {
      ...data,
      stateYear: [...data.stateYear, ...["40", "41"].flatMap((key) =>
        data.stateYear.filter((row) => row.state_key === ohio).map((row) => ({ ...row, state_key: key })),
      )],
    };
    expect(map({ year: 2008 }).answer).toBe("In most states.");
    expect(map({ year: 2008 }, null, sixStates).answer).toBe("Almost everywhere.");
  });

  it("says when every state fell, or none did", () => {
    expect(map({ measure: "applications", year: 2008 })).toEqual({
      answer: "Everywhere.",
      detail: "Applications fell in every state. The biggest fall was in Florida (−64%), and the smallest fall in North Dakota (−10%).",
    });
    expect(map({}, null, since2008)).toEqual({
      answer: "Nowhere.",
      detail: "Lending fell in no state. The smallest rise was in Ohio (+8%), and the biggest rise in Florida (+141%).",
    });
  });

  it("measures the share turned down in points", () => {
    expect(map({ measure: "denialRate" }).detail).toBe(
      "The share turned down fell in 2 of 4 states, counting D.C. The biggest fall was in Florida (−11 points), and the biggest rise in Ohio (+2 points).",
    );
  });

  it("ranks the chosen state and compares it with the whole country", () => {
    expect(map({ state: ohio })).toEqual({
      answer: "Lending in Ohio fell 3%.",
      detail: "That ranks 2 of 4, where 1 is the biggest fall. The whole country: −21%.",
    });
    expect(map({ state: florida, measure: "denialRate" }).answer).toBe("The share turned down in Florida fell 11 points.");
    expect(map({ state: dc }).answer).toBe("Lending in the District of Columbia barely changed.");
  });
});

describe("the conclusion about applying and being turned down", () => {
  const denials = (...args: Parameters<typeof view>) => view(...args).conclusions.denials;

  it("is fewer applications when only they fell", () => {
    expect(denials()).toEqual({
      answer: "Fewer people applied.",
      detail: "Applications fell 44%, and lenders turned down a smaller share of them.",
    });
  });

  it("is both when applications fell and the share turned down rose", () => {
    expect(denials({ state: florida, year: 2008 })).toEqual({
      answer: "Both.",
      detail: "Applications in Florida fell 64%, and lenders turned down a bigger share of them.",
    });
  });

  it("is the lenders when only the share turned down rose", () => {
    const [first, second, third] = data.yearly;
    const worse = { ...data, yearly: [first, second, { ...third, applications: 23_540_000, denials: 400 }] };
    expect(denials({}, null, worse)).toEqual({
      answer: "Lenders said no more often.",
      detail: "Applications rose 10%, and lenders turned down a bigger share of them.",
    });
  });

  it("is neither when applications held up and the share turned down did not rise", () => {
    expect(denials({ state: northDakota })).toEqual({
      answer: "Neither.",
      detail: "Applications in North Dakota barely changed, and lenders turned down about the same share of them.",
    });
  });
});

describe("the conclusion about who was turned down and who got help", () => {
  const help = (...args: Parameters<typeof view>) => view(...args).conclusions.help;

  it("compares low earners with high earners, and gives the share the government backed", () => {
    expect(help()).toEqual({
      answer: "Low earners were turned down 2.4 times as often as high earners, up from 1.7 times in 2007.",
      detail: "The government backed 31% of home purchase loans, up from 9% in 2007.",
    });
    expect(help({}, null, since2008).detail).toBe("The government backed 31% of home purchase loans, down from 47% in 2008.");
  });

  it("says which parts are about the chosen state", () => {
    expect(help({ state: florida })).toEqual({
      answer: "Low earners nationwide were turned down 2.4 times as often as high earners, up from 1.7 times in 2007.",
      detail: "The government backed 31% of home purchase loans nationwide, up from 9% in 2007.",
    });
    expect(help({ state: florida }, stateLoans()).detail).toBe(
      "The government backed 34% of home purchase loans in Florida, up from 7% in 2007.",
    );
  });
});

describe("the conclusion about what the money was for", () => {
  const money = (...args: Parameters<typeof view>) => view(...args).conclusions.money;

  it("names the biggest purpose in the chosen year", () => {
    expect(money()).toEqual({
      answer: "Buying homes, more than anything else.",
      detail: "It took 63% of the money lent in 2009. Since 2007, lending to home buyers rose 2%, and refinancing fell 44%.",
    });
    const refinancingBoom = {
      ...data,
      loanMix: data.loanMix.map((row) =>
        row.loan_purpose_code === 3 ? { ...row, originated_amount_real_000s: 3_210_000_000 } : row,
      ),
    };
    expect(money({}, null, refinancingBoom)).toEqual({
      answer: "Refinancing, more than anything else.",
      detail: "It took 75% of the money lent in 2009. Since 2007, lending to home buyers rose 2%, and refinancing barely changed.",
    });
  });

  it("says where", () => {
    expect(money({ state: florida }).detail).toMatch(/^It took 63% of the money lent nationwide in 2009\. Since/);
    expect(money({ state: florida }, stateLoans()).detail).toBe(
      "It took 72% of the money lent in Florida in 2009. Since 2007, lending to home buyers fell 6%, and refinancing fell 63%.",
    );
  });
});
