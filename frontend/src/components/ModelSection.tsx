// "Could anyone have seen it coming?": the forecast against what happened, and the drop in
// denials in two parts. A panel without results is left out.
import type { DenialSplit } from "../dashboard/models";
import type { View } from "../dashboard/view";
import { fmtCount, fmtCountTick } from "../data/format";
import { Panel } from "./Panel";
import { YearChart } from "./YearChart";

const PART_COLORS = ["var(--color-series-1)", "var(--color-axis)"];

/** One bar, as long as the whole change, cut into its parts. */
function SplitBar({ parts }: { parts: DenialSplit["parts"] }) {
  return (
    <div className="flex flex-1 flex-col justify-center pt-5">
      <div aria-hidden="true" className="flex h-14 gap-0.5">
        {parts.map(({ name, share }, i) => (
          <span key={name} className="rounded-sm" style={{ width: `${share * 100}%`, background: PART_COLORS[i] }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-4">
        {parts.map(({ name, points }, i) => (
          <li key={name}>
            <p className="text-[22px] font-bold leading-tight">{points}</p>
            <p className="mt-0.5 flex items-baseline gap-2 text-[15px] text-[var(--color-muted)]">
              <span className="h-3 w-3 flex-none rounded-[3px]" style={{ background: PART_COLORS[i] }} />
              {name}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ModelSection({ view, years }: { view: View; years: [number, number] }) {
  const { forecast, denialSplit } = view;
  return (
    <>
      {forecast ? (
        <Panel title={forecast.title} subtitle={forecast.subtitle} className={denialSplit ? "lg:col-span-7" : "lg:col-span-12"}>
          <YearChart
            points={forecast.points}
            series={[
              { key: "forecast", name: "Our forecast", color: "var(--color-later)", kind: "dotted" },
              { key: "actual", name: "What happened", color: "var(--color-series-1)", kind: "line" },
            ]}
            years={years}
            format={fmtCount}
            formatTick={fmtCountTick}
            note={(year) => `Our forecast was ${forecast.misses.get(year)}`}
          />
        </Panel>
      ) : null}
      {denialSplit ? (
        <Panel title={denialSplit.title} subtitle={denialSplit.subtitle} className={forecast ? "lg:col-span-5" : "lg:col-span-12"}>
          {denialSplit.parts.length > 0 ? <SplitBar parts={denialSplit.parts} /> : null}
        </Panel>
      ) : null}
    </>
  );
}
