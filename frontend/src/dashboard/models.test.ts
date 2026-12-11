import { describe, expect, it } from "vitest";
import { drift, forecasts, selection } from "./fixture";
import type { ClassifierFamily, ClassifierFamilyRow, Forecast, ForecastBacktestRow, ForecastModel, ForecastScoresRow } from "../data/types";
import { bestClassifier, bestForecast, classifiersCompared, forecastsCompared, oldRules } from "./models";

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
  const tried = selection([["hist_gradient_boosting", 0.575], ["random_forest", 0.578]]);

  it("is the one chosen on 2007, with how often it is right in the latest year", () => {
    expect(bestClassifier(drift([[2009, 0.65, 0.7], [2008, 0.7, 0.7], [2010, 0.7, 0.748]]), tried)).toMatchObject({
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

  it("gives the share it expected to be turned down, what happened and the miss in points, by year", () => {
    const expected: Record<number, number> = { 2008: 0.317, 2009: 0.308, 2010: 0.2 }; // 2010: what happened
    const rows = drift([[2009, 0.65, 0.7], [2008, 0.7, 0.7], [2010, 0.7, 0.75]]).map((row) => ({ ...row, mean_prediction: expected[row.year] }));
    const best = bestClassifier(rows, tried);
    expect(best?.rates[1]).toEqual({ year: 2009, predicted: 0.308, actual: 0.2 });
    expect([...best!.misses]).toEqual([[2008, "12 points too high"], [2009, "11 points too high"], [2010, "almost exactly right"]]);
  });

  it("is left out until its results are there", () => {
    expect(bestClassifier([], [])).toBeNull();
  });
});

describe("the forecast experiments", () => {
  // Errors against assuming no change, and what the interest rate model learned each year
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
        "Across the states, forecasting applications three years ahead, ARIMA’s misses were 11% smaller than assuming no change, " +
        "the ridge regression’s 6% smaller and gradient boosting (LightGBM)’s about the same size.",
    });
  });

  it("name the model that did better, and what it learned from interest rates", () => {
    const better = { arima: 1.428, rates_ridge: 0.754, lightgbm: 1.09 };
    expect(compare(published(better, [0, 0.06])).conclusion).toEqual({
      answer: "Yes, the ridge regression did.",
      detail:
        "Across the states, forecasting applications three years ahead, the ridge regression’s misses were 25% smaller than assuming no change, " +
        "gradient boosting (LightGBM)’s 9% bigger and ARIMA’s 43% bigger. " +
        "That isn’t thanks to interest rates: it never learned to expect a fall after they rose.",
    });
    expect(compare(published(better, [-0.1, 0.06])).conclusion.detail).toMatch(/43% bigger\.$/);
  });

  it("say when nothing beat assuming no change", () => {
    expect(compare(published({ arima: 1.2, lightgbm: 1.1 })).conclusion.answer).toBe("No model beat assuming no change.");
  });

  it("chart every model but the best one, which has a chart of its own, and the no-change baseline", () => {
    const row = (model: ForecastModel) =>
      ({ target: "applications", horizon: 3, jurisdiction: "US", model, year: 2014, forecast: 10, actual: 8 }) as ForecastBacktestRow;
    const { charts } = compare({ ...published({}), backtest: [row("naive"), row("arima"), row("rates_ridge")] });
    expect(charts.map(({ name }) => name)).toEqual(["Ridge regression"]);
    expect(charts[0].points[0]).toEqual({ year: 2014, forecast: 10, actual: 8 });
    expect(charts[0].misses.get(2014)).toBe("25% too high");
  });

  it("call the money lent by its name", () => {
    const money = forecastsCompared(
      { backtest: [], scores: [{ target: "originated_amount_real_000s", horizon: 1, jurisdiction: "ALL", model: "arima", mase_vs_naive: 0.7 } as ForecastScoresRow] },
      "originated_amount_real_000s",
      1,
    );
    expect(money.conclusion.detail).toMatch(/^Across the states, forecasting money lent one year ahead, ARIMA’s misses/);
  });
});

describe("the other classifiers", () => {
  const tried = selection([
    ["hist_gradient_boosting", 0.575],
    ["logistic", 0.5934],
    ["base_rate", 0.6303],
    ["random_forest", 0.5776],
  ]);

  it("are compared with giving everyone the same chance", () => {
    expect(classifiersCompared(tried, []).conclusion).toEqual({
      answer: "No, but random forest came close.",
      detail:
        "On 2007’s applications, gradient boosting’s errors were 9% smaller than giving everyone the same chance, " +
        "random forest’s 8% smaller and logistic regression’s 6% smaller.",
    });
    const apart = selection([["random_forest", 0.5], ["logistic", 0.6], ["base_rate", 0.7]]);
    expect(classifiersCompared(apart, []).conclusion.answer).toBe("No.");
  });

  it("chart each model that lost, best first, with what it expected", () => {
    const row = (family: ClassifierFamily, year: number, mean_prediction: number) =>
      ({ family, year, mean_prediction, actual_rate: 0.2 }) as ClassifierFamilyRow;
    const families = [row("logistic", 2009, 0.25), row("random_forest", 2009, 0.2), row("logistic", 2008, 0.3)];
    const { charts } = classifiersCompared(tried, families);
    expect(charts.map(({ name }) => name)).toEqual(["Random forest", "Logistic regression"]);
    expect(charts[1].rates).toEqual([{ year: 2008, predicted: 0.3, actual: 0.2 }, { year: 2009, predicted: 0.25, actual: 0.2 }]);
    expect(charts[1].misses.get(2009)).toBe("5 points too high");
  });

  it("chart nothing until the yearly results are published", () => {
    expect(classifiersCompared(tried, []).charts).toEqual([]);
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
