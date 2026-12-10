// The machine learning tab: the best models first, then the experiments.
import type { ReactNode } from "react";
import type { Meta } from "../data/types";
import { BestClassifier, BestForecast } from "./BestModels";
import { OldRules, OtherClassifiers, OtherForecasts, WhyFewerDenials } from "./Experiments";
import { useModelResults } from "./useModelResults";

const Message = ({ children }: { children: ReactNode }) => (
  <p className="py-16 text-center text-[var(--color-muted)]">{children}</p>
);

export function ModelsPage({ meta }: { meta: Meta }) {
  const results = useModelResults(meta);
  if (results === null) return <Message>Loading the models’ results…</Message>;

  const { forecast, classifier, poolSwap } = results;
  if (forecast === null && classifier === null && poolSwap === null) {
    return <Message>The models’ results couldn’t be loaded, so please try again later.</Message>;
  }
  return (
    <main className="mx-auto flex max-w-[1392px] flex-col gap-4 px-4 py-4">
      <Group title="Best models">
        {forecast ? <BestForecast forecast={forecast} /> : null}
        {classifier ? <BestClassifier classifier={classifier} /> : null}
      </Group>
      <Group title="Experiments">
        {forecast ? <OtherForecasts forecast={forecast} /> : null}
        {classifier ? <OtherClassifiers classifier={classifier} /> : null}
        {classifier ? <OldRules classifier={classifier} /> : null}
        {poolSwap ? <WhyFewerDenials poolSwap={poolSwap} /> : null}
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
