// "Did people stop applying, or did lenders say no?": applications beside the share turned down.
import type { View } from "../dashboard/view";
import { fmtCount, fmtCountTick, fmtRate } from "../data/format";
import { Panel } from "./Panel";
import { YearChart } from "./YearChart";

const pct = (rate: number) => fmtRate(rate, 0);

export function DenialSection({ view, years, place }: { view: View; years: [number, number]; place: string | null }) {
  const { applications, turnedDown } = view;
  return (
    <>
      <Panel title={applications.title} subtitle={applications.subtitle} className="lg:col-span-7">
        <YearChart
          points={applications.points}
          series={[{ key: "value", name: "Applications", color: "var(--color-series-1)", kind: "line" }]}
          years={years}
          format={fmtCount}
          formatTick={fmtCountTick}
        />
      </Panel>
      <Panel title={turnedDown.title} subtitle={turnedDown.subtitle} className="lg:col-span-5">
        <YearChart
          points={turnedDown.points}
          series={[
            ...(place === null ? [] : [{ key: "country", name: "Whole country", color: "var(--color-neutral)", kind: "dotted" as const }]),
            { key: "value", name: place ?? "Turned down", color: "var(--color-series-1)", kind: "line" },
          ]}
          years={years}
          format={pct}
          formatTick={pct}
        />
      </Panel>
    </>
  );
}
