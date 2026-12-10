import { describe, expect, it } from "vitest";
import { describeState } from "./describe";
import { completeState } from "./registry";

const title = (fn: string, params: Record<string, string>) => describeState(completeState(fn, params));

describe("the title of an answer", () => {
  it("names both measures and both states", () => {
    expect(title("compare", { metric: "applications", metric_2: "denials", item_a: "state:TX", item_b: "state:FL" })).toBe(
      "Applications and Denial Rate · 2007–2017 · Texas and Florida",
    );
  });

  it("names the filters of a comparison", () => {
    expect(title("compare", { metric: "applications", item_a: "year:2009", item_b: "year:2017", state: "TX", loan_type: "fha" })).toBe(
      "Applications · 2009 and 2017 · Texas · FHA loans",
    );
  });

  it("has words for the questions that draw no chart", () => {
    expect(title("define_term", { term: "denial_rate" })).toBe("What “Denial Rate” means");
    expect(title("reset_view", {})).toBe("Start over");
  });
});
