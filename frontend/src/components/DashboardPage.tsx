// The dashboard under the search bar: the control bar, then every panel, all drawn from
// one view of the data for the chosen filters.
import { defaultFilters, type DashboardFilters } from "../dashboard/filters";
import { buildView } from "../dashboard/view";
import { isStateOrDC } from "../data/select";
import type { Dashboard } from "../data/types";
import { ControlBar } from "./ControlBar";
import { Headlines } from "./Headlines";
import { usePlay } from "./usePlay";

interface Props {
  data: Dashboard;
  filters: DashboardFilters;
  changeFilters: (changes: Partial<DashboardFilters>) => void;
}

export function DashboardPage({ data, filters, changeFilters }: Props) {
  const start = defaultFilters(data.meta.years_loaded);
  const [firstYear, lastYear] = start.years;
  const [from, to] = filters.years;
  const { playing, setPlaying } = usePlay(filters.years, lastYear, changeFilters);

  const onPlay = () => {
    // At the end there is nothing left to step through, so start over
    if (!playing && to === lastYear) {
      const restart = from === lastYear - 1 ? firstYear : from;
      changeFilters({ years: [restart, restart + 1] });
    }
    setPlaying(!playing);
  };

  const states = data.stateYear
    .filter((row) => row.year === lastYear && isStateOrDC(row.state_key))
    .map((row) => ({ key: row.state_key, name: row.state_name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const view = buildView(data, filters);

  return (
    <>
      <ControlBar
        filters={filters}
        firstYear={firstYear}
        lastYear={lastYear}
        states={states}
        playing={playing}
        onYears={(years) => {
          setPlaying(false);
          changeFilters({ years });
        }}
        onState={(state) => changeFilters({ state })}
        onPlay={onPlay}
        onReset={() => {
          setPlaying(false);
          changeFilters(start);
        }}
      />
      <main className="mx-auto grid max-w-[1392px] grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-12">
        <Headlines headlines={view.headlines} />
      </main>
    </>
  );
}
