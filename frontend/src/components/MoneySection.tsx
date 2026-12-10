// "What was the money for?": the money lent each year, stacked by purpose.
import { useState } from "react";
import type { View } from "../dashboard/view";
import { fmtMoney000s, fmtMoneyTick } from "../data/format";
import { Panel } from "./Panel";
import { YearChart } from "./YearChart";

// From the bottom of the stack up
const PURPOSES = [
  { key: "purchase", name: "Buying a home", color: "var(--color-series-1)" },
  { key: "refinancing", name: "Refinancing", color: "var(--color-series-2)" },
  { key: "improvement", name: "Home improvement", color: "var(--color-neutral)" },
];

export function MoneySection({ view, years }: { view: View; years: [number, number] }) {
  const { title, subtitle, points } = view.money;
  const [off, setOff] = useState<string[]>([]); // the purposes switched off
  const shown = PURPOSES.filter(({ key }) => !off.includes(key));
  const toggle = (key: string) =>
    setOff((keys) => (keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key]));

  return (
    <Panel title={title} subtitle={subtitle} className="lg:col-span-12">
      <div role="group" aria-label="Loan purposes shown" className="mt-2 flex flex-wrap gap-x-4">
        {PURPOSES.map(({ key, name, color }) => {
          const on = !off.includes(key);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              disabled={on && shown.length === 1} // at least one stays on
              onClick={() => toggle(key)}
              className={`flex min-h-10 items-center gap-2 px-0.5 text-sm disabled:cursor-default ${on ? "" : "text-[var(--color-muted)] line-through"}`}
            >
              <span className="h-3 w-3 rounded-[3px]" style={{ background: on ? color : "var(--color-border)" }} />
              {name}
            </button>
          );
        })}
      </div>
      <YearChart
        points={points}
        series={shown.map((purpose) => ({ ...purpose, kind: "column" }))}
        years={years}
        format={fmtMoney000s}
        formatTick={fmtMoneyTick}
        height={310}
      />
    </Panel>
  );
}
