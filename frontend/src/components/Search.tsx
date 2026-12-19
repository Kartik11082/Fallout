// The search area at the top of the page: a question becomes a Structured Chart State, its
// SQL runs with DuckDB in this tab (ADR 0011), and the answer is a title and a chart.
//
// A typed question goes through /api/ask, where Jev picks the state. The sample questions
// carry their own state, so they work even when that service can't be reached (D40).
import { ArrowDown, Search as SearchIcon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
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
  cannot: "I can't answer that one, but you can try one of the questions above.",
  unavailable: "Search isn't available right now, but the questions above still work.",
  rejected: `Please ask a question of up to ${MAX_QUESTION_LENGTH} characters.`,
  error: "Something went wrong, so please try again.",
};

interface Props {
  destinationOf: (answer: ChartState) => Destination | null; // null: the dashboard has nothing like it
  goTo: (destination: Destination) => void;
}

export function Search({ destinationOf, goTo }: Props) {
  const [answer, setAnswer] = useState<Answer>({ status: "idle" });
  const [text, setText] = useState("");
  const latest = useRef(0); // a slow answer must not replace a newer question's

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
    if (question === "") return;
    const ticket = ++latest.current;
    setAnswer({ status: "working", text: WORKING.reading });
    const reply = await askQuestion(question);
    if (ticket !== latest.current) return;
    if (reply.status === "answer") void show(reply.state, "typed");
    else if (reply.status === "unsure") setAnswer(reply);
    else fail(reply.status, reply.reason);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const question = text.trim();
    const sample = registry.examples.find((example) => example.question.toLowerCase() === question.toLowerCase());
    void (sample ? show(sample.state, "sample") : ask(question));
  };

  const destination = answer.status === "chart" ? destinationOf(answer.state) : null;

  return (
    <section aria-label="Search" className="bg-[var(--color-surface)] px-4 pb-6 pt-8 md:pt-12">
      <div className="mx-auto max-w-[1360px] text-center">
        <h1 className="text-3xl font-semibold leading-none">Fallout</h1>
        <p className="mt-2 text-[var(--color-muted)]">U.S. mortgage lending, 2007 to 2017</p>

        <form role="search" onSubmit={onSubmit} className="mx-auto mt-6 flex max-w-[720px]">
          <div className="relative min-w-0 flex-1">
            <SearchIcon aria-hidden="true" size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
            <input
              type="text"
              aria-label="Ask about U.S. home loans"
              placeholder="Ask about U.S. home loans"
              autoComplete="off"
              maxLength={MAX_QUESTION_LENGTH}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="h-12 w-full rounded-l-lg border border-r-0 border-[var(--color-muted)] bg-[var(--color-surface)] pl-10 pr-3 text-ellipsis -outline-offset-2"
            />
          </div>
          <button type="submit" className="h-12 rounded-r-lg bg-[var(--color-accent)] px-5 text-[15px] font-medium text-white">
            Search
          </button>
        </form>
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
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

        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-5 text-sm">
          {registry.examples.map(({ question, state }) => (
            <button
              key={question}
              type="button"
              onClick={() => {
                setText(question);
                void show(state, "sample");
              }}
              className="min-h-10 text-[var(--color-accent)] underline decoration-[var(--color-axis)] underline-offset-4 hover:decoration-current"
            >
              {question}
            </button>
          ))}
        </div>
      </div>

      <div aria-live="polite" className={`mx-auto max-w-[1360px] ${answer.status === "idle" ? "" : "mt-6"}`}>
        {answer.status === "working" ? <p className="text-center text-[var(--color-muted)]">{answer.text}</p> : null}
        {answer.status === "message" ? <p className="text-center">{answer.text}</p> : null}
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
