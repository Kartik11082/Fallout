// The machine learning tab.
import { denialSplitPanel, forecastPanel } from "../dashboard/models";
import type { Meta } from "../data/types";
import { ModelSection } from "./ModelSection";
import { Section } from "./Section";
import { useModelResults } from "./useModelResults";

export function ModelsPage({ meta }: { meta: Meta }) {
  const results = useModelResults(meta);
  if (results === null) return <p className="py-16 text-center text-[var(--color-muted)]">Loading the models’ results…</p>;

  const forecast = results.forecast && forecastPanel(results.forecast);
  const denialSplit = results.poolSwap && denialSplitPanel(results.poolSwap);
  if (forecast === null && denialSplit === null) {
    return <p className="py-16 text-center text-[var(--color-muted)]">The models’ results couldn’t be loaded, so please try again later.</p>;
  }
  return (
    <main className="mx-auto flex max-w-[1392px] flex-col gap-4 px-4 py-4">
      <Section id="forecast" question="Could anyone have seen it coming?">
        <ModelSection forecast={forecast} denialSplit={denialSplit} />
      </Section>
    </main>
  );
}
