// The Ask box on the "How we know" tab (spec 8.1 tab 9, 8.3): what it can answer, generated
// from the registry, and its spot-check log.
import spotChecksJson from "../../../ask/spot_checks.json" with { type: "json" };
import { describeState } from "../ask/describe";
import { registry, type ChartState } from "../ask/registry";

interface SpotChecks {
  agreement: { date: string; passed: number; checked: number; what: string };
  questions: { question: string; state: ChartState; right: boolean; note?: string }[];
}

const spotChecks = spotChecksJson as unknown as SpotChecks;

export function AskCatalog() {
  const { agreement, questions } = spotChecks;
  return (
    <>
      <h3 className="text-xl font-semibold">What the Ask box can answer</h3>
      <p className="mt-2 text-sm text-[var(--color-muted)]">
        A typed question is matched to one of these charts by TypeSafe's Jev model, which can only choose from the lists below.
        The chart's numbers come from a query over the published data, shown under each answer. Answers below 0.8 Call
        Confidence are not drawn.
      </p>
      <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm md:grid-cols-[14rem_1fr]">
        {registry.functions.map((fn) => (
          <div key={fn.id} className="contents">
            <dt className="font-mono">{fn.id}</dt>
            <dd className="text-[var(--color-muted)]">{fn.description}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm">
        <span className="font-semibold">Measures: </span>
        {registry.metrics.map((metric) => metric.label).join(", ")}.
      </p>

      <h3 className="mt-10 text-xl font-semibold">Ask spot checks</h3>
      <p className="mt-2 text-sm">
        {agreement.passed} of {agreement.checked} Ask answers matched the story tabs on {agreement.date}. {agreement.what}
      </p>
      {questions.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--color-muted)]">No typed questions have been checked yet.</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-[var(--color-muted)]">
            <tr>
              <th className="py-1 pr-6 font-normal">Question</th>
              <th className="py-1 pr-6 font-normal">Chart chosen</th>
              <th className="py-1 font-normal">Right?</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((row) => (
              <tr key={row.question} className="border-t border-[var(--color-border)]">
                <td className="py-1 pr-6">{row.question}</td>
                <td className="py-1 pr-6">{describeState(row.state)}</td>
                <td className="py-1">{row.right ? "Yes" : `No${row.note ? `: ${row.note}` : ""}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
