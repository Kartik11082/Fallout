// The search area at the top of the page: a question becomes a Structured Chart State, its
// SQL runs with DuckDB in this tab (ADR 0011), and the answer is a title and a chart.
//
// A typed question goes through /api/ask, where Jev picks the state. The sample questions
// carry their own state, so they work even when that service can't be reached (D40).
import { ArrowDown, ArrowRight, Search as SearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { askQuestion } from "../ask/client";
import { compileState, type Query } from "../ask/compile";
import { describeState, optionLabel } from "../ask/describe";
import type { Row } from "../ask/duckdb";
import { glossary } from "../ask/glossary";
import { MAX_QUESTION_LENGTH } from "../ask/jev";
import { completeState, registry, stateProblems, type ChartState } from "../ask/registry";
import type { Destination } from "../dashboard/explore";
import { AnswerChart } from "./AnswerChart";

type Answer =
  | { status: "idle" }
  | { status: "working"; text: string } // which step is running
  | { status: "message"; text: string }
  | { status: "prompt"; text: string; choices: { label: string; question: string }[] }
  | { status: "term"; term: string; definition: string }
  | { status: "unsure"; state: ChartState } // Jev's best guess
  | { status: "chart"; state: ChartState; source: Source; charts: { query: Query; rows: Row[] }[] }; // one per measure

type Source = "typed" | "sample"; // typed: Jev chose the state; sample: it came with the question

const WORKING = {
  reading: "Jev is reading your question…",
  building: "Building the chart from the HMDA records…",
};

// Under the chart's title: where the chart came from. A sample never reaches Jev, so it doesn't say Jev read it
const SOURCES: Record<Source, string> = {
  typed: "Jev turned your question into this chart. The numbers are queried live from the HMDA records, in your browser.",
  sample: "A ready-made question, in the same form Jev turns questions into. The numbers are queried live from the HMDA records, in your browser.",
};

const MESSAGES = {
  cannot: "I couldn’t answer that question. Try asking about applications, denial rates, or loans made in a state or year.",
  unavailable: "Search is temporarily unavailable. You can still try an example.",
  rejected: `Please ask a question of up to ${MAX_QUESTION_LENGTH} characters.`,
  error: "Something went wrong, so please try again.",
};

const { start_year: firstYear, end_year: lastYear } = registry.defaults;
const secondsUntil = (time: number) => Math.max(0, Math.ceil((time - Date.now()) / 1000));
const suggestions = [
  ...registry.examples.map(({ question }) => question),
  ...registry.values.state.flatMap(({ label }) => [
    `Denial rate in ${label} in ${lastYear}`,
    `Denial rates in ${label}`,
    `Applications in ${label} in ${lastYear}`,
    `Mortgage applications in ${label} in ${lastYear}`,
    `Loans made in ${label} in ${lastYear}`,
  ]),
];

function questionPrompt(question: string): Extract<Answer, { status: "prompt" }> | undefined {
  // Look for years in date phrases so a loan amount is not treated as a year.
  const periods = [...question.matchAll(/(?:^|\b(?:in|from|since|until|before|after|between|through|to|during)\s+)([12]\d{3})\b(?:\s*(?:[-–—]|\b(?:and|to|through)\b)\s*([12]\d{3})\b)?/gi)];
  const years = periods.flatMap(([, start, end]) => end ? [start, end] : [start]);
  const outsideYear = years.find((year) => year < firstYear || year > lastYear);
  if (outsideYear) {
    const availableYear = outsideYear < firstYear ? firstYear : lastYear;
    const choices = years.length === 1 && /\bin\s+[12]\d{3}[?.]?$/i.test(question)
      ? [{ label: `Use ${availableYear}`, question: question.replace(/([12]\d{3})([?.]?)$/, `${availableYear}$2`) }]
      : [];
    return { status: "prompt", text: `Fallout covers ${firstYear}–${lastYear}.`, choices };
  }

  const loans = /^loans in (.+?)(?: in ([12]\d{3}))?[?.]?$/i.exec(question);
  if (!loans) return;
  const [, place, year] = loans;
  const state = registry.values.state.find(({ id, label }) => id === place || label?.toLowerCase() === place.toLowerCase());
  if (!state) return;
  const location = `in ${state.label}${year ? ` in ${year}` : ""}`;
  return {
    status: "prompt",
    text: `Which measure for ${state.label}?`,
    choices: [
      { label: "Applications", question: `Mortgage applications ${location}` },
      { label: "Loans made", question: `Loans made ${location}` },
    ],
  };
}

interface Props {
  destinationOf: (answer: ChartState) => Destination | null; // null: the dashboard has nothing like it
  goTo: (destination: Destination) => void;
}

export function Search({ destinationOf, goTo }: Props) {
  const [answer, setAnswer] = useState<Answer>({ status: "idle" });
  const [text, setText] = useState("");
  const [completionDismissed, setCompletionDismissed] = useState(true);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [rateLimit, setRateLimit] = useState<{ retryAt: number | null; seconds: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0); // a slow answer must not replace a newer question's
  const question = text.trim();
  const sample = registry.examples.find((example) => example.question.toLowerCase() === question.toLowerCase());
  const reading = answer.status === "working" && answer.text === WORKING.reading;
  const prefix = text.trimStart();
  const suggestion = !completionDismissed && caretAtEnd && prefix.length >= 3
    ? suggestions.find((question) => question.length > prefix.length && question.toLowerCase().startsWith(prefix.toLowerCase()))
    : undefined;
  const completion = suggestion?.slice(prefix.length);

  const retryAt = rateLimit?.retryAt;
  useEffect(() => {
    if (retryAt == null) return;
    const timer = window.setInterval(() => {
      const seconds = secondsUntil(retryAt);
      setRateLimit((current) => current?.retryAt === retryAt ? { retryAt, seconds } : current);
      if (seconds === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  const fillQuestion = (question: string) => {
    setText(question);
    setCompletionDismissed(true);
    setAnswer({ status: "idle" });
    input.current?.focus();
  };

  /** Say what went wrong in one plain sentence. The details are for the console only. */
  const fail = (kind: keyof typeof MESSAGES, reason: unknown) => {
    console.warn(`Search (${kind}):`, reason);
    setAnswer({ status: "message", text: MESSAGES[kind] });
  };

  /** Draw the chart for a state. */
  const show = async (stated: ChartState, source: Source) => {
    const ticket = ++latest.current;
    const state = completeState(stated.function, stated.params);
    const problems = stateProblems(state);
    if (problems.length > 0) return fail("cannot", problems.join("; "));
    if (state.function === "define_term") {
      const term = optionLabel("term", state.params.term) ?? state.params.term;
      const definition = glossary.get(term);
      return definition === undefined ? fail("cannot", `no definition of ${term}`) : setAnswer({ status: "term", term, definition });
    }
    const queries = compileState(state);
    if (queries.length === 0) {
      setText("");
      return setAnswer({ status: "idle" }); // "start over"
    }
    setAnswer({ status: "working", text: WORKING.building });
    try {
      const { runQuery } = await import("../ask/duckdb"); // DuckDB loads on first use only
      const charts = await Promise.all(queries.map(async (query) => ({ query, rows: await runQuery(query.sql) })));
      if (ticket !== latest.current) return;
      if (charts.some(({ rows }) => rows.length === 0)) fail("cannot", "the query returned no rows");
      else setAnswer({ status: "chart", state, source, charts });
    } catch (error) {
      if (ticket === latest.current) fail("error", error);
    }
  };

  const ask = async (question: string) => {
    const ticket = ++latest.current;
    setRateLimit(null);
    setAnswer({ status: "working", text: WORKING.reading });
    const reply = await askQuestion(question);
    if (ticket !== latest.current) return;
    if (reply.status === "answer") void show(reply.state, "typed");
    else if (reply.status === "unsure") setAnswer(reply);
    else if (reply.status === "rate_limited") {
      setRateLimit({ retryAt: reply.retryAt, seconds: reply.retryAt === null ? 0 : secondsUntil(reply.retryAt) });
      setAnswer({ status: "idle" });
    } else fail(reply.status, reply.reason);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (question === "") return;
    setCompletionDismissed(true);
    if (sample) return void show(sample.state, "sample");
    if (reading || (retryAt != null && retryAt > Date.now())) return;
    const prompt = questionPrompt(question);
    if (prompt) {
      latest.current++;
      return setAnswer(prompt);
    }
    void ask(question);
  };

  const destination = answer.status === "chart" ? destinationOf(answer.state) : null;

  return (
    <section aria-label="Search" className="bg-[var(--color-surface)] px-4 pb-6 pt-8 md:pt-12">
      <div className="mx-auto max-w-[1360px] text-center">
        <h1 className="text-3xl font-semibold leading-none">Fallout</h1>
        <p className="mt-2 text-[var(--color-muted)]">U.S. mortgage lending, {firstYear} to {lastYear}</p>

        <form
          role="search"
          onSubmit={onSubmit}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setCompletionDismissed(true);
          }}
          className="mx-auto mt-6 max-w-[720px]"
        >
          <div className="flex">
            <div className="relative min-w-0 flex-1 rounded-l-lg bg-[var(--color-surface)]">
              <SearchIcon aria-hidden="true" size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
              {completion && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center border border-transparent border-r-0 pl-10 pr-3 text-[var(--color-muted)]">
                  <span className="min-w-0 truncate whitespace-pre"><span className="invisible">{text}</span>{completion}</span>
                </div>
              )}
              <input
                ref={input}
                type="text"
                aria-label="Ask about U.S. home loans"
                aria-autocomplete="inline"
                placeholder="e.g. Denial rate in Ohio"
                autoComplete="off"
                maxLength={MAX_QUESTION_LENGTH}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setCompletionDismissed(false);
                  if (answer.status === "prompt" || answer.status === "message") setAnswer({ status: "idle" });
                }}
                onSelect={({ currentTarget }) => setCaretAtEnd(currentTarget.selectionStart === currentTarget.value.length)}
                onKeyDown={(event) => {
                  if (!completion || event.nativeEvent.isComposing) return;
                  if (event.key === "Escape") setCompletionDismissed(true);
                  if (event.key === "ArrowRight" && event.currentTarget.selectionStart === text.length &&
                      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                    event.preventDefault();
                    fillQuestion(text + completion);
                  }
                }}
                className="relative h-12 w-full rounded-l-lg border border-r-0 border-[var(--color-muted)] bg-transparent pl-10 pr-3 text-ellipsis focus-visible:-outline-offset-2! placeholder:text-[var(--color-muted)]"
              />
            </div>
            <button
              type="submit"
              disabled={!question || (!sample && (reading || (rateLimit !== null && rateLimit.seconds > 0)))}
              className="h-12 rounded-r-lg bg-[var(--color-accent)] px-5 text-[15px] font-medium text-white enabled:hover:brightness-90 disabled:bg-[var(--color-border)] disabled:text-[var(--color-muted)]"
            >
              Search
            </button>
          </div>
          <div className="flex min-h-9 items-center justify-center">
            {completion ? (
              <button
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => fillQuestion(text + completion)}
                aria-label={`Use suggestion: ${text + completion}`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2 text-sm text-[var(--color-accent)] hover:bg-[var(--color-sand)]"
              >
                Use suggestion
                <kbd aria-hidden="true" className="hidden rounded-sm border border-[var(--color-border)] px-1 py-0.5 pointer-fine:inline-flex">
                  <ArrowRight size={12} />
                </kbd>
              </button>
            ) : (
              <p className="text-xs text-[var(--color-muted)]">
                Powered by{" "}
                <a
                  href="https://typesafe.ai/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Jev (opens in a new tab)"
                  className="text-[var(--color-accent)] underline underline-offset-2"
                >
                  Jev
                </a>
              </p>
            )}
            <span className="sr-only" role="status">{suggestion && `Suggestion: ${suggestion}. Press Right Arrow to complete.`}</span>
          </div>
        </form>

        <div className="mx-auto max-w-[720px] space-y-2 text-left text-sm" aria-live="polite">
          {rateLimit && (
            <p className="rounded-lg border border-[var(--color-border)] bg-[var(--color-sand)] px-3.5 py-3">
              {rateLimit.retryAt === null ? "You’ve reached the search limit. Try again shortly." : rateLimit.seconds > 0 ? (
                <>
                  You’ve reached the search limit.{" "}
                  <span aria-hidden="true" className="tabular-nums">Try again in {rateLimit.seconds}s.</span>
                  <span className="sr-only">Try again when the countdown ends.</span>
                </>
              ) : "You can search again."}
            </p>
          )}
          {(answer.status === "prompt" || answer.status === "message") && (
            <div className="flex flex-wrap items-center gap-x-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-sand)] px-3.5 py-2">
              <p className="py-1">{answer.text}</p>
              {answer.status === "prompt" && answer.choices.map(({ label, question }) => (
                <button key={label} type="button" onClick={() => fillQuestion(question)} className="min-h-10 rounded-sm px-1 font-medium text-[var(--color-accent)] underline underline-offset-4">
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-5 text-sm">
          {registry.examples.map(({ question, state }) => (
            <button
              key={question}
              type="button"
              onClick={() => {
                setText(question);
                setCompletionDismissed(true);
                void show(state, "sample");
              }}
              className="min-h-10 text-[var(--color-accent)] underline decoration-[var(--color-axis)] underline-offset-4 hover:decoration-current"
            >
              {question}
            </button>
          ))}
        </div>
      </div>

      <div aria-live="polite" className="mx-auto max-w-[1360px] empty:hidden [&:not(:empty)]:mt-6">
        {answer.status === "working" ? <p className="text-center text-[var(--color-muted)]">{answer.text}</p> : null}
        {answer.status === "unsure" ? (
          <p className="text-center">
            Did you mean{" "}
            <button type="button" onClick={() => void show(answer.state, "typed")} className="text-[var(--color-accent)] underline underline-offset-4">
              {describeState(answer.state)}
            </button>
            ?
          </p>
        ) : null}
        {answer.status === "term" ? (
          <div className="mx-auto max-w-[720px]">
            <h2 className="text-lg font-semibold leading-tight">{answer.term}</h2>
            <p className="mt-2">{answer.definition}</p>
          </div>
        ) : null}
        {answer.status === "chart" ? (
          <>
            <h2 className="text-lg font-semibold leading-tight">{describeState(answer.state)}</h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">{SOURCES[answer.source]}</p>
          </>
        ) : null}
      </div>
      {answer.status === "chart" ? (
        <div className="mx-auto mt-4 max-w-[1360px]">
          <div className={`grid grid-cols-1 gap-6 ${answer.charts.length > 1 ? "lg:grid-cols-2" : ""}`}>
            {answer.charts.map(({ query, rows }) => (
              <div key={query.metric.id} className="min-w-0">
                {answer.charts.length > 1 ? <h3 className="mb-2 font-semibold">{query.metric.label}</h3> : null}
                <AnswerChart query={query} rows={rows} />
              </div>
            ))}
          </div>
          {destination ? (
            <button
              type="button"
              onClick={() => goTo(destination)}
              className="mt-4 flex min-h-11 items-center gap-2 rounded-sm bg-[var(--color-accent)] px-4 text-sm font-medium text-white"
            >
              Explore this in the dashboard
              <ArrowDown aria-hidden="true" size={18} />
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
