// "Who was turned down, and who got help?": income groups beside government-backed loans.
import type { View } from "../dashboard/view";
import { IncomeChart } from "./IncomeChart";
import { fmtRate } from "../data/format";
import { Panel } from "./Panel";
import { YearChart } from "./YearChart";

const pct = (rate: number) => fmtRate(rate, 0);

export function HelpSection({ view, years }: { view: View; years: [number, number] }) {
  const { income, backed } = view;
  return (
    <>
      <Panel title={income.title} subtitle={income.subtitle} className="lg:col-span-5">
        <IncomeChart bands={income.bands} years={years} />
      </Panel>
      <Panel title={backed.title} subtitle={backed.subtitle} className="lg:col-span-7">
        <YearChart
          points={backed.points}
          series={[{ key: "value", name: "Backed by the government", color: "var(--color-series-1)", kind: "column" }]}
          years={years}
          format={pct}
          formatTick={pct}
        />
      </Panel>
    </>
  );
}
