// The dashboard under the search bar: the control bar, then every panel, all drawn from
// one view of the data for the chosen filters.
import type { ReactNode } from "react";
import type { SectionId } from "../dashboard/explore";
import { defaultFilters, type DashboardFilters } from "../dashboard/filters";
import { buildView } from "../dashboard/view";
import { isStateOrDC } from "../data/select";
import type { Dashboard } from "../data/types";
import { ControlBar } from "./ControlBar";
import { DenialSection } from "./DenialSection";
import { Headlines } from "./Headlines";
import { HelpSection } from "./HelpSection";
import { MapSection } from "./MapSection";
import { MoneySection } from "./MoneySection";
import { usePlay } from "./usePlay";
import { useStateLoans } from "./useStateLoans";

interface Props {
  data: Dashboard;
  filters: DashboardFilters;
  changeFilters: (changes: Partial<DashboardFilters>) => void;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
}

/** One question and the panels that answer it, on a grid of 12 columns. */
function Section({ id, question, children }: { id: SectionId; question: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <h2 className="mt-4 text-balance text-[28px] font-bold leading-tight tracking-tight lg:col-span-12">{question}</h2>
      {children}
    </section>
  );
}

export function DashboardPage({ data, filters, changeFilters, playing, setPlaying }: Props) {
  const start = defaultFilters(data.meta.years_loaded);
  const [firstYear, lastYear] = start.years;
  const [from, to] = filters.years;
  usePlay(playing, setPlaying, filters.years, lastYear, changeFilters);

  const stateLoans = useStateLoans(data.meta, filters.state !== null);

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
  const place = states.find(({ key }) => key === filters.state)?.name ?? null;
  const view = buildView(data, filters, stateLoans);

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
      <main id="top" tabIndex={-1} className="mx-auto flex max-w-[1392px] flex-col gap-4 px-4 py-4">
        <Headlines headlines={view.headlines} />
        <Section id="map" question="Where did lending fall?">
          <MapSection view={view} filters={filters} changeFilters={changeFilters} />
        </Section>
        <Section id="denials" question="Did people stop applying, or did lenders say no?">
          <DenialSection view={view} years={filters.years} place={place} />
        </Section>
        <Section id="help" question="Who was turned down, and who got help?">
          <HelpSection view={view} years={filters.years} />
        </Section>
        <Section id="money" question="What was the money for?">
          <MoneySection view={view} years={filters.years} />
        </Section>
      </main>
    </>
  );
}
