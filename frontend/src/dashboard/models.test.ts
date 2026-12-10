import { describe, expect, it } from "vitest";
import { forecasts, poolSwap } from "./fixture";
import { denialSplitPanel, forecastPanel } from "./models";

describe("the forecast", () => {
  const oneMiss = forecasts([[2012, 14.9, 15.3], [2013, 15.0, 14.0], [2014, 14.8, 10.06]]);

  it("names the year it missed by more than 15%", () => {
    const forecast = forecastPanel(oneMiss);
    expect(forecast?.title).toBe("Our forecast came close every year except 2014.");
    expect(forecast?.subtitle).toBe(
      "Each forecast used only earlier years. In 2014 it guessed 14.8M applications, and 10.1M came in. Dotted line: our forecast.",
    );
  });

  it("gives the forecast, what happened and the miss for each year", () => {
    const forecast = forecastPanel(oneMiss);
    expect(forecast?.points[2]).toEqual({ year: 2014, forecast: 14_800_000, actual: 10_060_000 });
    expect([...forecast!.misses]).toEqual([[2012, "3% too low"], [2013, "7% too high"], [2014, "47% too high"]]);
  });

  it("counts the years when it missed several, or none", () => {
    const several = forecasts([[2012, 10, 15], [2013, 14, 14], [2014, 14.8, 10]]);
    const none = forecasts([[2012, 15, 15], [2013, 14, 13]]);
    expect(forecastPanel(several)?.title).toBe("Our forecast came close in 1 of 3 years.");
    expect(forecastPanel(none)?.title).toBe("Our forecast came close every year.");
  });

  it("is left out until its results are there", () => {
    expect(forecastPanel({ backtest: [], scores: [] })).toBeNull();
  });
});

describe("why fewer were turned down", () => {
  // Out of order: the latest year is the one shown
  const results = poolSwap([[2009, -0.0446, -0.074], [2008, -0.008, 0.006]]);

  it("splits the change since 2007 into who applied and the rest", () => {
    expect(denialSplitPanel(results)).toEqual({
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
      denialSplitPanel(poolSwap([[2009, -whoApplied, whoApplied - 0.1]]))?.title;
    expect(title(0.044)).toMatch(/explain less than half of/);
    expect(title(0.046)).toMatch(/explain about half of/);
    expect(title(0.054)).toMatch(/explain about half of/);
    expect(title(0.056)).toMatch(/explain more than half of/);
  });

  it("claims no split when the share turned down changed by less than a point", () => {
    expect(denialSplitPanel(poolSwap([[2008, -0.008, 0.006]]))).toMatchObject({
      title: "By 2008, the share turned down had barely changed.",
      subtitle: "Compared with 2007, so there is no drop to explain yet.",
      parts: [],
    });
  });

  it("is left out when no year is published", () => {
    expect(denialSplitPanel([])).toBeNull();
  });
});
