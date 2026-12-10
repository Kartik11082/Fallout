// The Jev request and the reading of its answers. No test calls Jev (spec 12): the gateway
// is a fake fetch that returns answers in TypeSafe's documented shape.
import { describe, expect, it } from "vitest";
import { answerQuestion, buildJevRequest, GATEWAY_URL, JEV_MODEL, namedIn, readJevAnswers, type JevAnswer } from "./jev";
import { registry } from "./registry";

const choice = (value: string, confidence = 0.95): JevAnswer => ({ type: "choice", choice: value, confidence });
const noul = (probability: number): JevAnswer => ({ type: "noul", noul: probability });

/** Answers for "Which states turned down the most applicants in 2010?" */
const rankAnswers = (): Record<string, JevAnswer> => ({
  function: choice("rank_states", 0.94),
  metric: choice("denials", 0.83),
  start_year: choice("2010", 0.97),
  stated_start_year: noul(0.96),
  end_year: choice("2010", 0.9),
  stated_end_year: noul(0.7),
  order: choice("highest", 0.95),
  stated_order: noul(0.91),
  top_n: choice("20", 0.4), // low, but unstated: the default 10 is used and it doesn't count
  stated_top_n: noul(0.08),
  state: choice("TX", 0.3), // rank_states takes no state: ignored
  stated_loan_type: noul(0.02),
  stated_loan_purpose: noul(0.03),
});

describe("finding the states and years a question names", () => {
  it("finds full state names and the years 2007 to 2017", () => {
    expect(namedIn("Compare Florida and california in 2009")).toEqual({ state: ["CA", "FL"], year: ["2009"] });
    expect(namedIn("denials in 2020")).toEqual({ state: [], year: [] });
  });

  it("does not find one state's name inside another's", () => {
    expect(namedIn("West Virginia").state).toEqual(["WV"]);
    expect(namedIn("Arkansas").state).toEqual(["AR"]);
    expect(namedIn("Virginia and West Virginia").state).toEqual(["WV", "VA"]);
  });

  it("knows Washington, D.C. from Washington", () => {
    for (const text of ["Washington DC", "Washington, D.C.", "D.C.", "the District of Columbia"]) {
      expect(namedIn(text).state).toEqual(["DC"]);
    }
    expect(namedIn("Washington").state).toEqual(["WA"]);
    expect(namedIn("Washington DC and Washington").state).toEqual(["DC", "WA"]);
  });
});

describe("state abbreviations", () => {
  it("count in capitals only, as 'in' and 'or' are words", () => {
    expect(namedIn("Compare TX and FL").state).toEqual(["FL", "TX"]);
    expect(namedIn("loans in Ohio or me").state).toEqual(["OH"]);
    expect(namedIn("DC").state).toEqual(["DC"]);
    expect(namedIn("VA loans in Hawaii").state).toEqual(["HI"]); // a loan type, not Virginia
  });
});

describe("the short Jev request", () => {
  const ids = (question: string, name: string) => Object.keys(buildJevRequest(question).questions[name]?.criteria ?? {});

  it("offers only the states and years the question names", () => {
    const question = "Compare FHA and VA loans in Florida in 2009";
    expect(ids(question, "state")).toEqual(["FL"]);
    expect(ids(question, "year")).toEqual(["2009"]);
    expect(ids(question, "item_a")).toEqual(expect.arrayContaining(["state:FL", "year:2009", "loan_type:fha"]));
    expect(ids(question, "item_a")).not.toContain("state:TX");
  });

  it("compares two named states, and nothing else: not the years, and no chart of one place", () => {
    const question = "applications in texas and florida between 2009 and 2014";
    const two = ids(question, "function");
    expect(ids(question, "item_a")).toEqual(["state:FL", "state:TX"]);
    expect(two).toContain("compare");
    for (const chart of ["show_trend", "single_value", "breakdown"]) expect(two).not.toContain(chart);
    expect(ids("What happened in Florida?", "function")).toContain("show_trend");
    expect(ids("Florida, Texas and Ohio", "function")).toContain("show_trend"); // compare takes exactly two
  });

  it("leaves out a list with nothing named, but still asks whether the question stated one", () => {
    const { questions } = buildJevRequest("Denials in Califronia");
    expect(questions.state).toBeUndefined();
    expect(questions.stated_state).toBeDefined();
  });

  it("always offers every start and end year, for questions such as 'until 2012'", () => {
    expect(ids("denials until 2012", "start_year")).toHaveLength(11);
    expect(ids("denials until 2012", "end_year")).toHaveLength(11);
  });

  it("ends 'since 2010' in the last year", () => {
    expect(ids("Texas and Florida since 2010", "end_year")).toEqual(["2017"]);
    expect(ids("since 2010 until 2014", "end_year")).toHaveLength(11);
  });
});

describe("the full Jev request", () => {
  const request = buildJevRequest("How did the Denial Rate change?", true);

  it("sends the question as the state, to the pinned model", () => {
    expect(request.model).toBe(JEV_MODEL);
    expect(request.state).toBe("How did the Denial Rate change?");
  });

  it("asks for the function among the eight plus none", () => {
    expect(Object.keys(request.questions.function.criteria!)).toEqual([...registry.functions.map((fn) => fn.id), "none"]);
  });

  it("asks every parameter once, with only the registry's options", () => {
    for (const name of Object.keys(registry.parameters)) {
      expect(request.questions[name].type).toBe("choice");
    }
    expect(Object.keys(request.questions.state.criteria!)).toHaveLength(51);
    expect(Object.keys(request.questions.item_a.criteria!)).toContain("loan_type:fha");
  });

  it("asks a yes/no 'stated?' for each optional parameter", () => {
    expect(request.questions.stated_state).toEqual({ type: "noul", instructions: registry.parameters.state.stated });
    expect(request.questions.stated_metric).toBeUndefined(); // metric is always required
  });

  it("stays within TypeSafe's limit of 255 options per choice", () => {
    for (const question of Object.values(request.questions)) {
      expect(Object.keys(question.criteria ?? {}).length).toBeLessThanOrEqual(255);
    }
  });
});

describe("reading Jev's answers", () => {
  it("keeps the chosen function's parameters, fills defaults and takes the lowest confidence", () => {
    expect(readJevAnswers(rankAnswers())).toEqual({
      status: "answer",
      confidence: 0.83,
      state: {
        function: "rank_states",
        params: { metric: "denials", start_year: "2010", end_year: "2010", top_n: "10", order: "highest" },
      },
    });
  });

  it("answers 'none' with I can't answer that", () => {
    expect(readJevAnswers({ function: choice("none") })).toMatchObject({ status: "cannot" });
  });

  it("asks whether it understood between 0.5 and 0.7 Call Confidence", () => {
    const { state } = readJevAnswers(rankAnswers()) as { state: unknown };
    const answers = { ...rankAnswers(), metric: choice("denials", 0.55) };
    expect(readJevAnswers(answers)).toEqual({ status: "unsure", state, confidence: 0.55 });
  });

  it("refuses below 0.5 Call Confidence", () => {
    const answers = { ...rankAnswers(), metric: choice("denials", 0.45) };
    expect(readJevAnswers(answers)).toEqual({ status: "cannot", reason: "Call Confidence 0.45 is below 0.5" });
  });

  it("never doubts a second measure only because it might be the first", () => {
    const answers: Record<string, JevAnswer> = {
      function: choice("show_trend"),
      metric: choice("denials"),
      metric_2: { type: "choice", choice: "denials", confidence: 0.1, probabilities: { denials: 0.5, applications: 0.48, originations: 0.02 } },
      stated_metric_2: noul(0.97),
    };
    expect(readJevAnswers(answers)).toMatchObject({
      status: "answer",
      confidence: 0.95,
      state: { params: { metric: "denials", metric_2: "applications" } },
    });
    const same: JevAnswer = { type: "choice", choice: "denials", confidence: 0.95, probabilities: { denials: 1, applications: 0 } };
    expect(readJevAnswers({ ...answers, metric_2: same })).toMatchObject({ status: "answer", state: { params: { metric: "denials" } } });
  });

  it("reads two measures for two states", () => {
    const answers = {
      function: choice("compare"),
      metric: choice("applications"),
      metric_2: choice("denial_rate"),
      stated_metric_2: noul(0.9),
      item_a: choice("state:TX"),
      item_b: choice("state:FL"),
      state: choice("TX", 0.3),
      stated_state: noul(0.7), // it names two, so neither is a filter, and the doubt doesn't count
    };
    expect(readJevAnswers(answers)).toMatchObject({
      status: "answer",
      confidence: 0.95,
      state: { function: "compare", params: { metric: "applications", metric_2: "denial_rate", item_a: "state:TX", item_b: "state:FL" } },
    });
  });

  it("refuses a state that breaks a business rule", () => {
    const answers = {
      function: choice("compare"),
      metric: choice("applications"),
      item_a: choice("state:TX"),
      item_b: choice("year:2009"),
      stated_start_year: noul(0.1),
      stated_end_year: noul(0.1),
    };
    expect(readJevAnswers(answers)).toEqual({ status: "cannot", reason: "cannot compare a state with a year" });
  });

  it("refuses when a required answer is missing", () => {
    expect(readJevAnswers({ function: choice("show_trend") })).toEqual({ status: "cannot", reason: "Jev returned no metric" });
  });
});

describe("answering a question", () => {
  const gateway = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const post = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return { post, calls };
  };

  it("rejects text over 300 characters without calling Jev", async () => {
    const { post, calls } = gateway(200, {});
    const { reply } = await answerQuestion("x".repeat(301), "token", post);
    expect(reply).toEqual({ status: "rejected", reason: "questions are limited to 300 characters" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an empty or missing question", async () => {
    const { post } = gateway(200, {});
    expect((await answerQuestion("   ", "token", post)).reply.status).toBe("rejected");
    expect((await answerQuestion(undefined, "token", post)).reply.status).toBe("rejected");
  });

  it("sends one request with the token and reads the answers and token usage", async () => {
    const { post, calls } = gateway(200, { model: "jev-1.13.0", answers: rankAnswers(), usage: { input_tokens: 3210, output_tokens: 40 } });
    const result = await answerQuestion("Which states turned down the most applicants in 2010?", "secret", post);
    expect(result.reply.status).toBe("answer");
    expect(result.inputTokens).toBe(3210);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GATEWAY_URL);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
  });

  /** A gateway that gives each call the next set of answers. */
  const gatewayInTurn = (...replies: Record<string, JevAnswer>[]) => {
    const sent: { questions: Record<string, { criteria?: Record<string, string> }> }[] = [];
    const post = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ answers: replies[sent.length - 1], usage: { input_tokens: 1000 * sent.length } }));
    }) as typeof fetch;
    return { post, sent };
  };
  const single = { function: choice("single_value"), metric: choice("denials"), stated_state: noul(0.9) };

  it("asks again with every option when Jev sees a state our match missed", async () => {
    const { post, sent } = gatewayInTurn(single, { ...single, state: choice("CA") });
    const { reply, inputTokens } = await answerQuestion("Denials in Califronia", "token", post);
    expect(reply).toMatchObject({ status: "answer", state: { params: { state: "CA" } } });
    expect(Object.keys(sent[1].questions.state.criteria!)).toHaveLength(51);
    expect(inputTokens).toBe(3000); // both calls
  });

  it("asks again when only one of the two compared states was found", async () => {
    const compare = { function: choice("compare"), metric: choice("denials"), item_a: choice("state:TX") };
    const { post, sent } = gatewayInTurn({ ...compare, item_b: choice("loan_type:fha") }, { ...compare, item_b: choice("state:CA") });
    const { reply } = await answerQuestion("Compare denials in Texas and Califronia", "token", post);
    expect(reply.status).toBe("answer");
    expect(sent).toHaveLength(2);
  });

  it("does not ask again when nothing fits or Jev is unsure", async () => {
    const unsure = { function: choice("single_value", 0.4), metric: choice("denials") };
    for (const answers of [{ ...unsure, function: choice("none") }, unsure]) {
      const { post, sent } = gatewayInTurn(answers);
      expect((await answerQuestion("Who is the president?", "token", post)).reply.status).toBe("cannot");
      expect(sent).toHaveLength(1);
    }
  });

  it("says unavailable when the budget is spent (402), rate limited (429) or the gateway fails", async () => {
    for (const status of [402, 429, 500]) {
      const { post } = gateway(status, { error: { message: "no" } });
      expect((await answerQuestion("Denial Rate in 2010?", "token", post)).reply).toEqual({
        status: "unavailable",
        reason: `gateway answered HTTP ${status}`,
      });
    }
  });

  it("says unavailable when the gateway can't be reached", async () => {
    const post = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect((await answerQuestion("Denial Rate in 2010?", "token", post)).reply.status).toBe("unavailable");
  });
});
