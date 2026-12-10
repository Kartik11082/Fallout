// "Where did lending fall?": the map, and the states at either end of the ranking.
import { useState } from "react";
import type { DashboardFilters, Measure } from "../dashboard/filters";
import { MEASURES } from "../dashboard/stateChanges";
import type { View } from "../dashboard/view";
import { Panel } from "./Panel";
import { Segments } from "./Segments";
import { StateMap } from "./StateMap";

interface Props {
  view: View;
  filters: DashboardFilters;
  changeFilters: (changes: Partial<DashboardFilters>) => void;
}

export function MapSection({ view, filters, changeFilters }: Props) {
  const [end, setEnd] = useState<"bottom" | "top">("bottom");
  const { map } = view;
  const ranking = view.ranking[end];
  // Choosing the chosen state again goes back to the whole country
  const toggleState = (key: string) => changeFilters({ state: key === filters.state ? null : key });

  return (
    <>
      <Panel title={map.title} subtitle={map.subtitle} className="lg:col-span-8">
        <Segments
          label="Color the map by"
          options={(Object.keys(MEASURES) as Measure[]).map((value) => ({ value, label: MEASURES[value].name }))}
          value={filters.measure}
          onChange={(measure) => changeFilters({ measure })}
        />
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--color-muted)]">
          {map.legend.map(({ color, label }) => (
            <li key={color} className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-[3px]" style={{ background: color }} />
              {label}
            </li>
          ))}
        </ul>
        <div className="mt-2">
          <StateMap
            description="Map of the change in each state. To choose a state, use the State menu."
            states={map.states}
            selected={filters.state}
            onSelect={toggleState}
          />
        </div>
      </Panel>

      <Panel title={ranking.title} className="lg:col-span-4">
        <Segments
          label="Which end of the ranking"
          options={[
            { value: "bottom", label: "Bottom states" },
            { value: "top", label: "Top states" },
          ]}
          value={end}
          onChange={setEnd}
        />
        <ol className="mt-2.5 flex flex-1 flex-col justify-between">
          {ranking.rows.map(({ key, name, change, size, fell }) => (
            <li key={key}>
              <button
                type="button"
                aria-pressed={key === filters.state}
                onClick={() => toggleState(key)}
                className={`grid min-h-10 w-full grid-cols-[8.2em_minmax(0,1fr)_5.2em] items-center gap-2.5 rounded-md px-1.5 text-left text-[15px] hover:bg-[var(--color-sand)] ${
                  key === filters.state ? "bg-[var(--color-sand)] font-bold" : ""
                }`}
              >
                <span className="leading-tight">{name}</span>
                <span
                  className="h-4 rounded-r"
                  style={{ width: `${size * 100}%`, background: fell ? "var(--color-fell-2)" : "var(--color-series-1)" }}
                />
                <span className="whitespace-nowrap text-right font-bold">{change}</span>
              </button>
            </li>
          ))}
        </ol>
      </Panel>
    </>
  );
}
