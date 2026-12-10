// The search area at the top of the page: a question becomes a Structured Chart State, its
// SQL runs with DuckDB in this tab (ADR 0011), and the answer is a title and a chart.
//
// A typed question goes through /api/ask, where Jev picks the state. The sample questions
// carry their own state, so they work even when that service can't be reached (D40).
import { ArrowDown, ArrowRight, Search as SearchIcon } from "lucide-react";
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
  | { status: "working" }
  | { status: "message"; text: string }
  | { status: "term"; term: string; definition: string }
  | { status: "chart"; state: ChartState; query: Query; rows: Row[] };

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
  const show = async (stated: ChartState) => {
    const ticket = ++latest.current;
    const state = completeState(stated.function, stated.params);
    const problems = stateProblems(state);
    if (problems.length > 0) return fail("cannot", problems.join("; "));
    if (state.function === "define_term") {
      const term = optionLabel("term", state.params.term) ?? state.params.term;
      const definition = glossary.get(term);
      return definition === undefined ? fail("cannot", `no definition of ${term}`) : setAnswer({ status: "term", term, definition });
    }
    const query = compileState(state);
    if (query === null) {
      setText("");
      return setAnswer({ status: "idle" }); // "start over"
    }
    setAnswer({ status: "working" });
    try {
      const { runQuery } = await import("../ask/duckdb"); // DuckDB loads on first use only
      const rows = await runQuery(query.sql);
      if (ticket !== latest.current) return;
      if (rows.length === 0) fail("cannot", "the query returned no rows");
      else setAnswer({ status: "chart", state, query, rows });
    } catch (error) {
      if (ticket === latest.current) fail("error", error);
    }
  };

  const ask = async (question: string) => {
    if (question === "") return;
    const ticket = ++latest.current;
    setAnswer({ status: "working" });
    const reply = await askQuestion(question);
    if (ticket !== latest.current) return;
    if (reply.status === "answer") void show(reply.state);
    else fail(reply.status, reply.reason);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const question = text.trim();
    const sample = registry.examples.find((example) => example.question.toLowerCase() === question.toLowerCase());
    void (sample ? show(sample.state) : ask(question));
  };

  const destination = answer.status === "chart" ? destinationOf(answer.state) : null;

  return (
    <section aria-label="Search" className="bg-[var(--color-surface)] px-4 pb-10 pt-10 md:pb-14 md:pt-20">
      <h1 className="mb-6 text-center text-5xl font-bold leading-none tracking-tight md:text-6xl">Fallout</h1>

      <form role="search" onSubmit={onSubmit} className="relative mx-auto max-w-[640px]">
        <SearchIcon aria-hidden="true" size={20} className="absolute left-5 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
        <input
          type="text"
          aria-label="Ask about U.S. home loans"
          placeholder="Ask about U.S. home loans, 2007 to 2017"
          autoComplete="off"
          maxLength={MAX_QUESTION_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="h-[58px] w-full rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] pl-13 pr-15 text-[17px] text-ellipsis shadow-[0_1px_6px_rgba(20,24,32,0.12)] hover:shadow-[0_2px_12px_rgba(20,24,32,0.2)]"
        />
        <button
          type="submit"
          aria-label="Search"
          className="absolute right-[7px] top-[7px] flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-accent)] text-white"
        >
          <ArrowRight aria-hidden="true" size={20} />
        </button>
      </form>

      <div className="mt-5 flex flex-wrap justify-center gap-2.5">
        {registry.examples.map(({ question, state }) => (
          <button
            key={question}
            type="button"
            onClick={() => {
              setText(question);
              void show(state);
            }}
            className="min-h-11 rounded-full bg-[var(--color-sand)] px-4 text-[15px] hover:bg-[var(--color-border)]"
          >
            {question}
          </button>
        ))}
      </div>

      <div aria-live="polite" className={`mx-auto max-w-[1360px] ${answer.status === "idle" ? "" : "mt-8"}`}>
        {answer.status === "working" ? <p className="text-center text-[var(--color-muted)]">Looking that up…</p> : null}
        {answer.status === "message" ? <p className="text-center text-lg">{answer.text}</p> : null}
        {answer.status === "term" ? (
          <div className="mx-auto max-w-[640px]">
            <h2 className="text-[22px] font-bold leading-tight">{answer.term}</h2>
            <p className="mt-2">{answer.definition}</p>
          </div>
        ) : null}
        {answer.status === "chart" ? <h2 className="text-[22px] font-bold leading-tight">{describeState(answer.state)}</h2> : null}
      </div>
      {answer.status === "chart" ? (
        <div className="mx-auto mt-4 max-w-[1360px]">
          <AnswerChart query={answer.query} rows={answer.rows} />
          {destination ? (
            <button
              type="button"
              onClick={() => goTo(destination)}
              className="mt-4 flex min-h-11 items-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 text-[15px] font-medium text-white"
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
