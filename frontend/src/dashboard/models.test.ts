import { describe, expect, it } from "vitest";
import { drift, forecasts, poolSwap, selection } from "./fixture";
import type { Forecast, ForecastBacktestRow, ForecastModel, ForecastScoresRow } from "../data/types";
import { bestClassifier, bestForecast, classifiersCompared, denialSplit, forecastsCompared, oldRules } from "./models";

describe("the best forecast", () => {
  const oneMiss = forecasts([[2012, 14.9, 15.3], [2013, 15.0, 14.0], [2014, 14.8, 10.06]]);

  it("names the model with the best score across the states, and the year it missed by more than 15%", () => {
    expect(bestForecast(oneMiss)?.conclusion).toEqual({
      answer: "Mostly, but not in 2014.",
      detail:
        "ARIMA scored best across the states. Its forecasts of the national total, one year ahead, came within 15% in 2 of 3 years. " +
        "In 2014 it guessed 14.8M applications, and 10.1M came in. " +
        "The first forecast is for 2012, so this doesn’t test the crash itself.",
    });
    expect(bestForecast(oneMiss)?.name).toBe("ARIMA");
  });

  it("gives the forecast, what happened and the miss for each year", () => {
    const best = bestForecast(oneMiss);
    expect(best?.points[2]).toEqual({ year: 2014, forecast: 14_800_000, actual: 10_060_000 });
    expect([...best!.misses]).toEqual([[2012, "3% too low"], [2013, "7% too high"], [2014, "47% too high"]]);
  });

  it("says when it missed several years, or none", () => {
    const several = forecasts([[2012, 10, 15], [2013, 14, 14], [2014, 14.8, 10]]);
    const none = forecasts([[2012, 15, 15], [2013, 14, 13]]);
    expect(bestForecast(several)?.conclusion.answer).toBe("Only in some years.");
    expect(bestForecast(several)?.conclusion.detail).toMatch(/within 15% in 1 of 3 years/);
    expect(bestForecast(none)?.conclusion.answer).toBe("Yes.");
  });

  it("is left out until its results are there", () => {
    expect(bestForecast({ backtest: [], scores: [] })).toBeNull();
  });
});

describe("the best classifier", () => {
  it("is the one chosen on 2007, with how often it is right in the latest year", () => {
    const tried = selection([["hist_gradient_boosting", 0.575], ["random_forest", 0.578]]);
    expect(bestClassifier(drift([[2009, 0.65, 0.7], [2008, 0.7, 0.7], [2010, 0.7, 0.748]]), tried)).toEqual({
      name: "Gradient boosting",
      conclusion: {
        answer: "Partly.",
        detail:
          "Gradient boosting scored best. Given one application that was turned down and one that was approved, " +
          "it picked out the turned-down one 75% of the time in 2010, where guessing gets 50%. " +
          "It can’t see credit scores, which the records leave out.",
      },
      points: [{ year: 2008, value: 0.7 }, { year: 2009, value: 0.7 }, { year: 2010, value: 0.748 }],
    });
  });

  it("is left out until its results are there", () => {
    expect(bestClassifier([], [])).toBeNull();
  });
});

describe("the forecast experiments", () => {
  // Errors against repeating the last known number, and what the interest rate model learned each year
  const published = (errors: Partial<Record<ForecastModel, number>>, effects: number[] = []): Forecast => ({
    scores: [
      { target: "applications", horizon: 1, jurisdiction: "ALL", model: "arima", mase_vs_naive: 0.9 } as ForecastScoresRow, // the best one year ahead
      ...Object.entries({ naive: 1, ...errors }).map(
        ([model, mase_vs_naive]) =>
          ({ target: "applications", horizon: 3, jurisdiction: "ALL", model, mase_vs_naive }) as ForecastScoresRow,
      ),
    ],
    backtest: effects.map(
      (rate_effect, i) =>
        ({ target: "applications", horizon: 3, jurisdiction: "US", model: "rates_ridge", year: 2014 + i, rate_effect, forecast: 10, actual: 8 }) as ForecastBacktestRow,
    ),
  });
  const compare = (forecast: Forecast) => forecastsCompared(forecast, "applications", 3);

  it("say no when ARIMA stays the best", () => {
    expect(compare(published({ arima: 0.891, rates_ridge: 0.94, lightgbm: 0.996 })).conclusion).toEqual({
      answer: "No.",
      detail:
        "Across the states, forecasting applications three years ahead, ARIMA’s misses were 11% smaller than if it had repeated the last known number, " +
        "the interest rate model’s 6% smaller and LightGBM’s about the same size.",
    });
  });

  it("name the model that did better, and what it learned from interest rates", () => {
    const better = { arima: 1.428, rates_ridge: 0.754, lightgbm: 1.09 };
    expect(compare(published(better, [0, 0.06])).conclusion).toEqual({
      answer: "Yes, the interest rate model did.",
      detail:
        "Across the states, forecasting applications three years ahead, the interest rate model’s misses were 25% smaller than if it had repeated the last known number, " +
        "LightGBM’s 9% bigger and ARIMA’s 43% bigger. " +
        "That isn’t thanks to interest rates: it never learned to expect a fall after they rose.",
    });
    expect(compare(published(better, [-0.1, 0.06])).conclusion.detail).toMatch(/43% bigger\.$/);
  });

  it("say when nothing beat repeating the last known number", () => {
    expect(compare(published({ arima: 1.2, lightgbm: 1.1 })).conclusion.answer).toBe("No model beat repeating the last known number.");
  });

  it("score every model against repeating the last known number, best first", () => {
    expect(compare(published({ arima: 0.8, lightgbm: 1.25 })).scores).toEqual([
      { name: "ARIMA", text: "20% smaller", size: 0.64 },
      { name: "Repeating the last number", text: "The yardstick", size: 0.8 },
      { name: "LightGBM", text: "25% bigger", size: 1 },
    ]);
  });

  it("give each model's chart, and the interest rate effect by year", () => {
    const { charts, rates } = compare(published({}, [-0.14, -0.08]));
    expect(charts.map(({ name }) => name)).toEqual(["Interest rate model"]); // the only one with forecasts here
    expect(charts[0].points[0]).toEqual({ year: 2014, forecast: 10, actual: 8 });
    expect(charts[0].misses.get(2014)).toBe("25% too high");
    expect(rates).toEqual({
      subtitle: "For each extra point of interest rate, it expected applications to change by −14% to −8% over the next three years.",
      points: [{ year: 2014, effect: -0.14 }, { year: 2015, effect: -0.08 }],
    });
  });

  it("call the money lent by its name", () => {
    const money = forecastsCompared(
      { backtest: [], scores: [{ target: "originated_amount_real_000s", horizon: 1, jurisdiction: "ALL", model: "arima", mase_vs_naive: 0.7 } as ForecastScoresRow] },
      "originated_amount_real_000s",
      1,
    );
    expect(money.conclusion.detail).toMatch(/^Across the states, forecasting money lent one year ahead, ARIMA’s misses/);
    expect(money.rates).toBeNull();
  });
});

describe("the classifier experiments", () => {
  it("compare the best of each kind", () => {
    const tried = selection([
      ["hist_gradient_boosting", 0.575],
      ["logistic", 0.5934],
      ["base_rate", 0.6303],
      ["random_forest", 0.5776],
    ]);
    expect(classifiersCompared(tried).conclusion).toEqual({
      answer: "No, but random forest came close.",
      detail:
        "On 2007’s applications, gradient boosting’s error (its log loss) was 0.575, random forest’s 0.578 and logistic regression’s 0.593. " +
        "Giving everyone the same chance scores 0.630.",
    });
    expect(classifiersCompared(selection([["random_forest", 0.5], ["logistic", 0.6]])).conclusion.answer).toBe("No.");
  });

  it("give every version tried, in a row for its kind", () => {
    const { tried, kinds } = classifiersCompared(selection([["random_forest", 0.5], ["logistic", 0.6]]));
    expect(kinds).toEqual(["Logistic regression", "Random forest"]);
    expect(tried[0]).toEqual({ kind: "Random forest", row: 1, error: 0.5, settings: "depth 4", chosen: true });
    expect(tried[1]).toMatchObject({ kind: "Logistic regression", row: 0, chosen: false });
  });
});

describe("whether the 2007 rules still work", () => {
  it("compares the model that learned only from 2007 with the one retrained each year", () => {
    const rules = oldRules(drift([[2008, 0.7, 0.7], [2010, 0.7, 0.75], [2009, 0.65, 0.7]]));
    expect(rules?.conclusion).toEqual({
      answer: "Not as well as fresh ones.",
      detail:
        "A model that learned only from 2007 picked the right application 70% of the time in 2010, and one retrained on the year before 75%. " +
        "Retraining did better in every year after 2008.",
    });
    expect(rules?.picks[1]).toEqual({ year: 2009, frozen: 0.65, retrained: 0.7 });
    expect(rules?.errors[1]).toEqual({ year: 2009, frozen: 0.35, retrained: expect.closeTo(0.3) });
  });

  it("counts the years when retraining did not always do better", () => {
    const rules = oldRules(drift([[2008, 0.7, 0.7], [2009, 0.7, 0.65], [2010, 0.7, 0.75]]));
    expect(rules?.conclusion.detail).toMatch(/Retraining did better in 1 of the 2 years after 2008\.$/);
  });

  it("is left out until its results are there", () => {
    expect(oldRules([])).toBeNull();
  });
});

describe("why fewer were turned down", () => {
  // Out of order: the latest year is the one shown
  const results = poolSwap([[2009, -0.0446, -0.074], [2008, -0.008, 0.006]]);

  it("splits the change since 2007 into who applied and the rest", () => {
    expect(denialSplit(results)).toEqual({
      conclusion: {
        answer: "Different people applying explains less than half of the drop.",
        detail:
          "The share turned down fell 11.9 points from 2007 to 2009. " +
          "The rest of the drop comes from something the records don’t show.",
      },
      parts: [
        { name: "Different people applying", points: "4.5 points", share: expect.closeTo(0.376, 2) },
        { name: "Not explained", points: "7.4 points", share: expect.closeTo(0.624, 2) },
      ],
    });
  });

  it("says about half, or more than half", () => {
    const answer = (whoApplied: number) =>
      denialSplit(poolSwap([[2009, -whoApplied, whoApplied - 0.1]]))?.conclusion.answer;
    expect(answer(0.044)).toMatch(/explains less than half of/);
    expect(answer(0.046)).toMatch(/explains about half of/);
    expect(answer(0.054)).toMatch(/explains about half of/);
    expect(answer(0.056)).toMatch(/explains more than half of/);
  });

  it("claims no split when the share turned down changed by less than a point", () => {
    expect(denialSplit(poolSwap([[2008, -0.008, 0.006]]))).toEqual({
      conclusion: {
        answer: "There is no drop to explain.",
        detail: "By 2008, the share turned down had barely changed since 2007.",
      },
      parts: [],
    });
  });

  it("is left out when no year is published", () => {
    expect(denialSplit([])).toBeNull();
  });
});
