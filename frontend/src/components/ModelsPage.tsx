// The machine learning tab: the best models first, then the experiments.
import type { ReactNode } from "react";
import { denialSplit } from "../dashboard/models";
import type { Meta } from "../data/types";
import { BestClassifier, BestForecast } from "./BestModels";
import { Panel } from "./Panel";
import { Section } from "./Section";
import { SplitBar } from "./SplitBar";
import { useModelResults } from "./useModelResults";

const Message = ({ children }: { children: ReactNode }) => (
  <p className="py-16 text-center text-[var(--color-muted)]">{children}</p>
);

export function ModelsPage({ meta }: { meta: Meta }) {
  const results = useModelResults(meta);
  if (results === null) return <Message>Loading the models’ results…</Message>;

  const { forecast, classifier, poolSwap } = results;
  const split = poolSwap && denialSplit(poolSwap);
  if (forecast === null && classifier === null && split === null) {
    return <Message>The models’ results couldn’t be loaded, so please try again later.</Message>;
  }
  return (
    <main className="mx-auto flex max-w-[1392px] flex-col gap-4 px-4 py-4">
      <Group title="Best models">
        {forecast ? <BestForecast forecast={forecast} /> : null}
        {classifier ? <BestClassifier classifier={classifier} /> : null}
      </Group>
      <Group title="Experiments">
        {split ? (
          <Section id="split" question="Why were fewer people turned down?" conclusion={split.conclusion}>
            {split.parts.length > 0 ? (
              <Panel title="The change since 2007, in two parts" className="lg:col-span-12">
                <SplitBar parts={split.parts} />
              </Panel>
            ) : null}
          </Section>
        ) : null}
      </Group>
    </main>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 not-first:mt-10 not-first:border-t not-first:border-[var(--color-axis)] not-first:pt-4">
      <p className="mt-3 text-[15px] font-bold uppercase tracking-wide text-[var(--color-accent)]">{title}</p>
      {children}
    </div>
  );
}
