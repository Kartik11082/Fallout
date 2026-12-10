import { describe, expect, it } from "vitest";
import { drift, forecasts, poolSwap, selection } from "./fixture";
import { bestClassifier, bestForecast, denialSplit } from "./models";

describe("the best forecast", () => {
  const oneMiss = forecasts([[2012, 14.9, 15.3], [2013, 15.0, 14.0], [2014, 14.8, 10.06]]);

  it("names the model with the best score across the states, and the year it missed by more than 15%", () => {
    expect(bestForecast(oneMiss)?.conclusion).toEqual({
      answer: "Mostly, but not in 2014.",
      detail:
        "The best forecaster was ARIMA. One year ahead, it came within 15% in 2 of 3 years. " +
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
          "The best model was gradient boosting. Given one application that was turned down and one that was approved, " +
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
