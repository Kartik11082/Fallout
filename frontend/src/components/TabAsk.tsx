// "Ask the data" (spec 8.1, 8.2): a question becomes a Structured Chart State, its SQL runs
// with DuckDB in this tab, and the chart, the exact numbers and the SQL shown under them all
// come from that one query (ADR 0011).
//
// A question arrives three ways: typed (Jev picks the state, through /api/ask), an example
// or suggested question, or a click on the chart (click-to-ask). The answer's parameters
// can then be changed one by one, which reruns the query. When Jev can't be reached the
// box says "Ask is unavailable" and the example questions still work (D40).
import { useRef, useState, type FormEvent } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { askQuestion } from "../ask/client";
import { compileState, type Query } from "../ask/compile";
import { describeState, optionLabel } from "../ask/describe";
import type { Row } from "../ask/duckdb";
import { glossary } from "../ask/glossary";
import { MAX_QUESTION_LENGTH } from "../ask/jev";
import { completeState, findFunction, optionsFor, registry, stateProblems, type ChartState, type MetricKind } from "../ask/registry";
import { proposeFromMark, suggestions } from "../ask/suggest";
import { fmtDollars000s, fmtInt, fmtMillions, fmtRate } from "../data/format";
import { HeadlineNumber } from "./chart";
import { axisLine, axisTick, cardClass, chartMargin, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { StateMap } from "./ui";

type Answer =
  | { status: "idle" }
  | { status: "asking"; question: string } // waiting for Jev
  | { status: "running"; question: string } // waiting for DuckDB
  | { status: "cannot" | "unavailable" | "rejected"; question: string; reason: string }
  | { status: "error"; question: string; message: string }
  | { status: "term"; question: string; term: string; definition: string }
  | { status: "chart"; question: string; state: ChartState; query: Query; rows: Row[]; confidence?: number };

type OnMark = (row: Row) => void;

const formatValue = (kind: MetricKind, value: Row[string]): string => {
  const number = value === null ? null : Number(value);
  if (kind === "rate") return fmtRate(number);
  if (kind === "dollars") return fmtDollars000s(number);
  return fmtInt(number);
};

const formatAxis = (kind: MetricKind, value: number): string => {
  if (kind === "rate") return fmtRate(value, 0);
  if (kind === "dollars") return fmtDollars000s(value);
  return value >= 1_000_000 ? fmtMillions(value) : fmtInt(value);
};

// Column names for the numbers table; keys not listed (state_key, state_abbr) are not shown
const COLUMN_LABELS: Record<string, string> = { year: "Year", state_name: "State", item: "Group", value: "Value", share: "Share of total" };

function NumbersTable({ rows, kind, metricLabel }: { rows: Row[]; kind: MetricKind; metricLabel: string }) {
  const keys = Object.keys(rows[0] ?? {}).filter((key) => key in COLUMN_LABELS);
  const cell = (key: string, value: Row[string]) =>
    key === "value" ? formatValue(kind, value) : key === "share" ? fmtRate(value === null ? null : Number(value)) : String(value ?? "—");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm tabular-nums">
        <thead className="text-[var(--color-muted)]">
          <tr>
            {keys.map((key) => (
              <th key={key} className="py-1 pr-6 font-normal">
                {key === "value" ? metricLabel : COLUMN_LABELS[key]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-[var(--color-border)]">
              {keys.map((key) => (
                <td key={key} className="py-1 pr-6">
                  {cell(key, row[key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Four map colours by quartile of the values shown, since metrics have no fixed scale. */
function AskMap({ rows, kind, onMark }: { rows: Row[]; kind: MetricKind; onMark: OnMark }) {
  const values = rows.map((row) => Number(row.value)).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const cut = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  const cuts = [cut(0.25), cut(0.5), cut(0.75)];
  const colors = ["var(--color-map-1)", "var(--color-map-2)", "var(--color-map-3)", "var(--color-map-4)"];
  const colorOf = (value: number) => colors[cuts.filter((c) => value >= c).length];
  const fills = new Map(rows.filter((row) => row.value !== null).map((row) => [String(row.state_key), colorOf(Number(row.value))]));
  const titles = new Map(rows.map((row) => [String(row.state_key), `${row.state_name}: ${formatValue(kind, row.value)}`]));
  const byKey = new Map(rows.map((row) => [String(row.state_key), row]));
  const legend = [
    `Under ${formatValue(kind, cuts[0])}`,
    `${formatValue(kind, cuts[0])} to ${formatValue(kind, cuts[1])}`,
    `${formatValue(kind, cuts[1])} to ${formatValue(kind, cuts[2])}`,
    `${formatValue(kind, cuts[2])} or more`,
  ];
  return (
    <>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-[var(--color-muted)]">
        {legend.map((label, i) => (
          <li key={colors[i]} className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colors[i] }} />
            {label}
          </li>
        ))}
      </ul>
      <StateMap fills={fills} titles={titles} height={420} onSelect={(key) => byKey.has(key) && onMark(byKey.get(key)!)} />
    </>
  );
}

/** The chart for a query's shape. Clicking a mark proposes the next question. */
function AskChart({ query, rows, onMark }: { query: Query; rows: Row[]; onMark: OnMark }) {
  const { kind, label } = query.metric;
  const tick = (value: number) => formatAxis(kind, value);
  const tooltip = (value: unknown) => formatValue(kind, value as number);

  switch (query.shape) {
    case "number":
      return <HeadlineNumber label={label} value={formatValue(kind, rows[0]?.value ?? null)} note="The exact number is in the table below." />;
    case "pair":
      return (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((row) => (
            <button key={String(row.item)} type="button" onClick={() => onMark(row)} className="text-left">
              <HeadlineNumber label={String(row.item)} value={formatValue(kind, row.value)} note={label} />
            </button>
          ))}
        </div>
      );
    case "map":
      return <AskMap rows={rows} kind={kind} onMark={onMark} />;
    case "line":
      return (
        <div style={{ height: 360 }}>
          <ResponsiveContainer>
            <LineChart data={rows} margin={{ ...chartMargin, right: 24 }}>
              <CartesianGrid stroke={gridStroke} vertical={false} />
              <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
              <YAxis tick={axisTick} axisLine={false} tickLine={false} width={72} tickFormatter={tick} />
              <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} formatter={tooltip} />
              {/* The click goes on the hovered point itself: the chart's own onClick reports the
                  point hovered before the click, one step behind (Recharts 3.8) */}
              <Line
                dataKey="value"
                name={label}
                stroke="var(--color-series-1)"
                strokeWidth={2.5}
                dot={{ r: 3 }}
                isAnimationActive={false}
                activeDot={({ cx, cy, payload }) => (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={7}
                    fill="var(--color-series-1)"
                    stroke="white"
                    strokeWidth={2}
                    className="cursor-pointer"
                    onClick={() => onMark(payload as Row)}
                  />
                )}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      );
    case "ranking":
    case "parts": {
      const category = query.shape === "ranking" ? "state_name" : "item";
      return (
        <div style={{ height: 48 + rows.length * 34 }}>
          <ResponsiveContainer>
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 96, bottom: 4, left: 8 }}>
              <CartesianGrid stroke={gridStroke} horizontal={false} />
              <XAxis type="number" tick={axisTick} axisLine={axisLine} tickLine={false} tickFormatter={tick} />
              <YAxis type="category" dataKey={category} tick={axisTick} axisLine={false} tickLine={false} width={170} />
              <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} cursor={{ fill: "var(--color-sand)" }} formatter={tooltip} />
              <Bar
                dataKey="value"
                name={label}
                fill="var(--color-series-1)"
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
                className="cursor-pointer"
                onClick={(_, index) => onMark(rows[index])}
              >
                <LabelList dataKey="value" position="right" formatter={tooltip} fontSize={12} fill="var(--color-ink)" />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }
  }
}

const ALL = ""; // the "all" choice of an optional filter (no state, loan type or purpose)

/** One control per parameter of the answer: changing one reruns the query. */
function StateControls({ state, onChange }: { state: ChartState; onChange: (state: ChartState) => void }) {
  const fn = findFunction(state.function);
  if (fn === undefined) return null;
  const set = (name: string, value: string) => {
    const params = { ...state.params };
    if (value === ALL) delete params[name];
    else params[name] = value;
    onChange({ function: state.function, params });
  };
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {[...fn.required, ...fn.optional].map((name) => {
        const filter = ["state", "loan_type", "loan_purpose"].includes(name);
        return (
          <label key={name} className="flex items-center gap-2">
            <span className="text-[var(--color-muted)]">{name.replaceAll("_", " ")}</span>
            <select
              value={state.params[name] ?? ALL}
              onChange={(event) => set(name, event.target.value)}
              className="max-w-[16rem] rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1"
            >
              {filter ? <option value={ALL}>All</option> : null}
              {optionsFor(name).map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label ?? option.id}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}

function QuestionButton({ label, onClick, strong = false }: { label: string; onClick: () => void; strong?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm hover:border-[var(--color-accent)] hover:text-[var(--color-accent)] ${
        strong ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]" : "border-[var(--color-border)]"
      }`}
    >
      {label}
    </button>
  );
}

const MESSAGES = {
  cannot: "I can't answer that. Try one of the example questions below.",
  unavailable: "Ask is unavailable right now. The example questions below still work.",
  rejected: "That question could not be sent.",
};

export function TabAsk() {
  const [answer, setAnswer] = useState<Answer>({ status: "idle" });
  const [text, setText] = useState("");
  const [proposal, setProposal] = useState<ChartState | null>(null);
  const latest = useRef(0); // a slow answer must not replace a newer question's

  /** Draw the chart for a state (already checked). */
  const show = async (question: string, stated: ChartState, confidence?: number) => {
    const ticket = ++latest.current;
    setProposal(null);
    const state = completeState(stated.function, stated.params);
    if (stateProblems(state).length > 0) return setAnswer({ status: "cannot", question, reason: stateProblems(state).join("; ") });
    if (state.function === "reset_view") return setAnswer({ status: "idle" });
    if (state.function === "define_term") {
      const term = optionLabel("term", state.params.term) ?? state.params.term;
      return setAnswer({ status: "term", question, term, definition: glossary.get(term) ?? "No definition found." });
    }
    const query = compileState(state);
    if (query === null) return setAnswer({ status: "idle" });
    setAnswer({ status: "running", question });
    try {
      const { runQuery } = await import("../ask/duckdb"); // DuckDB loads on first use only
      const rows = await runQuery(query.sql);
      if (ticket === latest.current) setAnswer({ status: "chart", question, state, query, rows, confidence });
    } catch (error) {
      if (ticket === latest.current) setAnswer({ status: "error", question, message: String(error) });
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const question = text.trim();
    if (question === "") return;
    const ticket = ++latest.current;
    setAnswer({ status: "asking", question });
    const reply = await askQuestion(question);
    if (ticket !== latest.current) return;
    if (reply.status === "answer") void show(question, reply.state, reply.confidence);
    else setAnswer({ status: reply.status, question, reason: reply.reason });
  };

  const onMark = (row: Row) => {
    if (answer.status !== "chart") return;
    setProposal(proposeFromMark(answer.state, row));
  };

  const ask = (state: ChartState) => void show(describeState(state), state);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <header className="max-w-[58rem]">
        <h2 className="text-3xl font-semibold leading-tight">Ask the data</h2>
        <p className="mt-3 text-base leading-7">
          Ask about Applications, loans made, denials, the Denial, Approval and Origination Rates, money lent, Purchased Loans
          or Preapproval Requests, for any year from 2007 to 2017, nationally or by state, loan type or loan purpose. Every
          answer is a query over the published data, run in your browser, and the query is shown under the chart.
        </p>
      </header>

      <section className={cardClass}>
        <form onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-3 md:flex-row">
          <label htmlFor="ask-input" className="sr-only">
            Your question
          </label>
          <input
            id="ask-input"
            type="text"
            maxLength={MAX_QUESTION_LENGTH}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="For example: which states had the highest Denial Rate in 2010?"
            className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2"
          />
          <button
            type="submit"
            disabled={answer.status === "asking" || text.trim() === ""}
            className="rounded-md bg-[var(--color-accent)] px-4 py-2 text-white disabled:opacity-50"
          >
            Ask
          </button>
        </form>
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          The text you type is sent to TypeSafe's Jev model, through Vercel, to choose the chart. Nothing else is sent. Up to{" "}
          {MAX_QUESTION_LENGTH} characters.
        </p>
        <p className="mt-4 text-sm text-[var(--color-muted)]">Or try one of these:</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {registry.examples.map((example) => (
            <QuestionButton key={example.question} label={example.question} onClick={() => void show(example.question, example.state)} />
          ))}
        </div>
      </section>

      {answer.status === "asking" || answer.status === "running" ? (
        <p className={`${cardClass} text-sm text-[var(--color-muted)]`}>
          {answer.status === "asking"
            ? "Reading the question…"
            : "Running the query… The first answer also loads the query engine, a one-time download."}
        </p>
      ) : null}

      {answer.status === "cannot" || answer.status === "unavailable" || answer.status === "rejected" ? (
        <div className="rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-6">
          <p className="text-sm text-[var(--color-muted)]">{answer.question}</p>
          <p className="mt-2 font-semibold">{MESSAGES[answer.status]}</p>
          {answer.status === "rejected" ? <p className="mt-1 text-sm">{answer.reason}</p> : null}
        </div>
      ) : null}

      {answer.status === "error" ? (
        <div className="rounded-lg border border-[var(--color-coral)] bg-[var(--color-coral-soft)] p-6">
          <p className="font-semibold">The query could not run.</p>
          <p className="mt-2 font-mono text-xs">{answer.message}</p>
        </div>
      ) : null}

      {answer.status === "term" ? (
        <section className={cardClass}>
          <p className="text-sm text-[var(--color-muted)]">{answer.question}</p>
          <h3 className="mt-2 text-lg font-semibold">{answer.term}</h3>
          <p className="mt-2 leading-7">{answer.definition}</p>
        </section>
      ) : null}

      {answer.status === "chart" ? (
        <section className={cardClass}>
          <p className="text-sm text-[var(--color-muted)]">
            {answer.question}
            {answer.confidence !== undefined ? ` · Call Confidence ${answer.confidence.toFixed(2)}` : ""}
          </p>
          <h3 className="mt-2 text-lg font-semibold">{describeState(answer.state)}</h3>
          <div className="mt-4">
            <StateControls state={answer.state} onChange={ask} />
          </div>
          <div className="mt-4">
            {answer.rows.length > 0 ? (
              <AskChart query={answer.query} rows={answer.rows} onMark={onMark} />
            ) : (
              <p className="text-sm text-[var(--color-muted)]">The query returned no rows.</p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-[var(--color-muted)]">Next:</span>
            {proposal !== null ? <QuestionButton strong label={describeState(proposal)} onClick={() => ask(proposal)} /> : null}
            {suggestions(answer.state).map((state) => (
              <QuestionButton key={describeState(state)} label={describeState(state)} onClick={() => ask(state)} />
            ))}
          </div>
          {proposal === null && answer.query.shape !== "number" ? (
            <p className="mt-1 text-xs text-[var(--color-muted)]">Click a bar, point or state to ask about it.</p>
          ) : null}

          <h4 className="mt-6 text-sm font-semibold">The numbers</h4>
          <div className="mt-2">
            <NumbersTable rows={answer.rows} kind={answer.query.metric.kind} metricLabel={answer.query.metric.label} />
          </div>
          <h4 className="mt-6 text-sm font-semibold">The query</h4>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-[var(--color-sand)] p-4 text-xs leading-5">{answer.query.sql}</pre>
        </section>
      ) : null}
    </div>
  );
}
