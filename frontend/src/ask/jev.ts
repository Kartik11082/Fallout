// A typed question -> a Structured Chart State, through TypeSafe's Jev model on Vercel AI
// Gateway (spec 8.2 steps 2-4, ADR 0010). Runs in the Vercel function (api/ask.ts), never
// in the browser, so the gateway token stays on the server.
//
// One request (two when the short one leaves something out) asks Jev everything at once: which Ask Function fits (or none), a value for
// every parameter, and for each optional parameter whether the question stated it. Our code
// then keeps the chosen function's answers, fills defaults, validates, and computes Call
// Confidence. Jev can only return options written in ask/functions.json.
//
// Relative imports end in .js so plain Node can load this file once Vercel compiles it.

import { completeState, findFunction, optionsFor, pointlessIn, registry, splitItem, stateProblems, type ChartState, type Option } from "./registry.js";

export const GATEWAY_URL = "https://ai-gateway.vercel.sh/typesafe/v1/systemone";
export const JEV_MODEL = "typesafe-ai/jev";
export const MAX_QUESTION_LENGTH = 300; // spec 8.2 step 1
// spec 8.2: starting points, tuned in spot checks
export const CALL_CONFIDENCE_THRESHOLD = 0.7; // answer from here up
export const UNSURE_THRESHOLD = 0.5; // ask "did you mean" from here up

const NO_FUNCTION_FITS = "no Ask Function fits";
const LOW_CONFIDENCE = "Call Confidence";
const ONE_PLACE = ["show_trend", "single_value", "breakdown"]; // charts of the nation or one state
const STATED_PREFIX = "stated_"; // "stated_state": did the question name a state?

interface JevQuestion {
  type: "choice" | "noul";
  instructions: string;
  criteria?: Record<string, string>;
}

export interface JevRequest {
  model: string;
  state: string;
  questions: Record<string, JevQuestion>;
}

export type JevAnswer =
  | { type: "choice"; choice: string; confidence: number; probabilities?: Record<string, number> }
  | { type: "noul"; noul: number };

/** What the function sends back to the browser. */
export type AskReply =
  | { status: "answer"; state: ChartState; confidence: number }
  | { status: "unsure"; state: ChartState; confidence: number } // "Did you mean ...?"
  | { status: "cannot"; reason: string } // "I can't answer that"
  | { status: "rejected"; reason: string } // the question itself was not acceptable
  | { status: "unavailable"; reason: string }; // Jev, the gateway or the budget failed

/** The states and years a question names, as option ids ("TX", "2010"). A state's abbreviation counts only in capitals. */
export const namedIn = (question: string): { state: string[]; year: string[] } => {
  // "Washington, D.C." is the District, not the state
  let text = question.toLowerCase().replace(/\b(washington,?\s+)?d\.?c\b/g, "district of columbia");
  const state: string[] = [];
  // Longest name first, and removed once found, so "West Virginia" is not also "Virginia"
  for (const option of [...registry.values.state].sort((a, b) => b.label!.length - a.label!.length)) {
    const name = new RegExp(`\\b${option.label!.toLowerCase()}\\b`, "g");
    const isLoanType = registry.values.loan_type.some(({ label }) => label === option.id); // "VA loans"
    const abbreviated = !isLoanType && new RegExp(`\\b${option.id}\\b`).test(question);
    if (!abbreviated && text.search(name) === -1) continue;
    state.push(option.id);
    text = text.replace(name, " ");
  }
  const year = registry.values.year.map((option) => option.id).filter((id) => new RegExp(`\\b${id}\\b`).test(question));
  return { state, year };
};

/**
 * The Jev request for a question, built from the registry. To save tokens it offers only the
 * states and years the question names; `allOptions` offers every one. The start and end year
 * get the full list, as "until 2012" starts in a year the question doesn't name, but "since
 * 2012" can only end in the last one.
 */
export const buildJevRequest = (question: string, allOptions = false): JevRequest => {
  const named = namedIn(question);
  // Two states are what the question compares, whether or not it says "compare"
  const twoStates = !allOptions && named.state.length === 2;
  const functions = registry.functions.filter(({ id }) => !(twoStates && ONE_PLACE.includes(id)));
  const offered = (name: string): Option[] => {
    const options = optionsFor(name);
    if (allOptions) return options;
    if (name === "end_year" && named.year.length === 1 && /\bsince\b/i.test(question)) return options.slice(-1);
    if (name === "state" || name === "year") return options.filter(({ id }) => named[name].includes(id));
    if (name === "item_a" || name === "item_b") {
      return options.filter(({ id }) => {
        const item = splitItem(id);
        if (twoStates) return item.kind === "state" && named.state.includes(item.id);
        return item.kind === "state" || item.kind === "year" ? named[item.kind].includes(item.id) : true;
      });
    }
    return options;
  };

  const questions: Record<string, JevQuestion> = {
    function: {
      type: "choice",
      instructions: "Which kind of chart answers this question about U.S. mortgage lending, 2007-2017?",
      criteria: {
        ...Object.fromEntries(functions.map((fn) => [fn.id, fn.hint ? `${fn.description}. ${fn.hint}` : fn.description])),
        none: registry.none,
      },
    },
  };
  for (const [name, parameter] of Object.entries(registry.parameters)) {
    const options = offered(name);
    if (options.length > 0) {
      questions[name] = {
        type: "choice",
        instructions: parameter.question,
        criteria: Object.fromEntries(options.map((option) => [option.id, option.description ?? option.label ?? option.id])),
      };
    }
    if (parameter.stated !== undefined) {
      questions[STATED_PREFIX + name] = { type: "noul", instructions: parameter.stated };
    }
  }
  return { model: JEV_MODEL, state: question, questions };
};

const choiceOf = (answers: Record<string, JevAnswer>, key: string) => {
  const answer = answers[key];
  return answer?.type === "choice" ? answer : undefined;
};

/**
 * The answer with one option ruled out: the likeliest of the rest. Jev often gives the second
 * of two measures as the first one again ("denials and applications"), or can't decide.
 */
const rulingOut = (option: string, answer: { choice: string; confidence: number; probabilities?: Record<string, number> }) => {
  const rest = Object.entries(answer.probabilities ?? {}).filter(([id]) => id !== option);
  const left = rest.reduce((sum, [, probability]) => sum + probability, 0);
  if (left < 0.1) return answer; // Jev is sure it is that option
  const [choice, probability] = rest.reduce((best, next) => (next[1] > best[1] ? next : best));
  return { choice, confidence: probability / left };
};

/**
 * Jev's answers -> a checked Structured Chart State, or why not. An optional parameter is
 * used only when Jev thinks the question stated it (above 0.5); otherwise the default
 * applies. Call Confidence is the lowest confidence among the function choice and the
 * parameter values the state uses (spec 8.2); unstated parameters don't count.
 */
export const readJevAnswers = (answers: Record<string, JevAnswer>): AskReply => {
  const picked = choiceOf(answers, "function");
  if (picked === undefined) return { status: "cannot", reason: "Jev returned no function" };
  if (picked.choice === "none") return { status: "cannot", reason: NO_FUNCTION_FITS };
  const fn = findFunction(picked.choice);
  if (fn === undefined) return { status: "cannot", reason: `unknown function ${picked.choice}` };

  const stated: Record<string, string> = {};
  const confidences = [picked.confidence];
  for (const name of [...fn.required, ...fn.optional]) {
    if (pointlessIn(stated).includes(name)) continue;
    const optional = fn.optional.includes(name);
    const statedAnswer = answers[STATED_PREFIX + name];
    if (optional && !(statedAnswer?.type === "noul" && statedAnswer.noul > 0.5)) continue;
    const given = choiceOf(answers, name);
    if (given === undefined) return { status: "cannot", reason: `Jev returned no ${name}` };
    const answer = name === "metric_2" ? rulingOut(stated.metric, given) : given;
    stated[name] = answer.choice;
    confidences.push(answer.confidence);
  }

  const state = completeState(fn.id, stated);
  const problems = stateProblems(state);
  if (problems.length > 0) return { status: "cannot", reason: problems.join("; ") };
  const confidence = Math.min(...confidences);
  if (confidence < UNSURE_THRESHOLD) {
    return { status: "cannot", reason: `${LOW_CONFIDENCE} ${confidence.toFixed(2)} is below ${UNSURE_THRESHOLD}` };
  }
  return { status: confidence < CALL_CONFIDENCE_THRESHOLD ? "unsure" : "answer", state, confidence };
};

/** Send one request to Jev and read its answers. */
const askJev = async (request: JevRequest, token: string, post: typeof fetch): Promise<{ reply: AskReply; inputTokens?: number }> => {
  let response: Response;
  try {
    response = await post(GATEWAY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(request),
    });
  } catch (error) {
    return { reply: { status: "unavailable", reason: `gateway unreachable: ${String(error)}` } };
  }
  // 402: the daily budget is spent; 429: rate limited; 5xx: Jev or the gateway failed
  if (!response.ok) return { reply: { status: "unavailable", reason: `gateway answered HTTP ${response.status}` } };
  const body = (await response.json()) as { answers?: Record<string, JevAnswer>; usage?: { input_tokens?: number } };
  if (body.answers === undefined) return { reply: { status: "unavailable", reason: "gateway sent no answers" } };
  return { reply: readJevAnswers(body.answers), inputTokens: body.usage?.input_tokens };
};

/**
 * Did the short request leave out something the question needs? Jev saw a state or year that
 * our text match missed ("Califronia", "TX"), so a value is missing or the two things being
 * compared don't match. The full lists can't help when nothing fits or Jev is unsure.
 */
const needsAllOptions = (reply: AskReply): boolean =>
  reply.status === "cannot" && reply.reason !== NO_FUNCTION_FITS && !reply.reason.startsWith(LOW_CONFIDENCE);

/** Check the question, ask Jev, read the answers. `post` is fetch, replaced in tests. */
export const answerQuestion = async (
  question: unknown,
  token: string,
  post: typeof fetch,
): Promise<{ reply: AskReply; inputTokens?: number }> => {
  if (typeof question !== "string" || question.trim() === "") {
    return { reply: { status: "rejected", reason: "send a question" } };
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return { reply: { status: "rejected", reason: `questions are limited to ${MAX_QUESTION_LENGTH} characters` } };
  }
  const text = question.trim();
  const first = await askJev(buildJevRequest(text), token, post);
  if (!needsAllOptions(first.reply)) return first;
  const second = await askJev(buildJevRequest(text, true), token, post);
  return { reply: second.reply, inputTokens: (first.inputTokens ?? 0) + (second.inputTokens ?? 0) };
};
