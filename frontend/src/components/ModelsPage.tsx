// The machine learning tab: one part for each thing the models predict, the best model first.
import type { ReactNode } from "react";
import type { Meta } from "../data/types";
import { BestClassifier, BestForecast } from "./BestModels";
import { OldRules, OtherClassifiers, OtherForecasts } from "./Experiments";
import { useModelResults } from "./useModelResults";

const Message = ({ children }: { children: ReactNode }) => (
  <p className="py-16 text-center text-[var(--color-muted)]">{children}</p>
);

export function ModelsPage({ meta }: { meta: Meta }) {
  const results = useModelResults(meta);
  if (results === null) return <Message>Loading the models’ results…</Message>;

  const { forecast, classifier } = results;
  if (forecast === null && classifier === null) {
    return <Message>The models’ results couldn’t be loaded, so please try again later.</Message>;
  }
  return (
    <main className="mx-auto flex max-w-[1392px] flex-col gap-4 px-4 py-4">
      {forecast ? (
        <Part title="Time series predictions" predicts="How many people will apply for a home loan, and how much money will be lent, one and three years ahead. Each forecast uses only earlier years.">
          <BestForecast forecast={forecast} />
          <OtherForecasts forecast={forecast} />
        </Part>
      ) : null}
      {classifier ? (
        <Part
          title="Denial classification"
          predicts="Whether an application will be turned down, from what the records say about the loan, the property, the income and the state. Never race, ethnicity or sex."
        >
          <BestClassifier classifier={classifier} />
          <OtherClassifiers classifier={classifier} />
          <OldRules classifier={classifier} />
        </Part>
      ) : null}
    </main>
  );
}

function Part({ title, predicts, children }: { title: string; predicts: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 not-first:mt-10 not-first:border-t not-first:border-[var(--color-axis)] not-first:pt-4">
      <div className="mt-3">
        <h2 className="text-[28px] font-semibold leading-tight">{title}</h2>
        <p className="mt-1.5 max-w-[56rem] text-[var(--color-muted)]">
          <strong className="text-[var(--color-ink)]">What it predicts:</strong> {predicts}
        </p>
      </div>
      {children}
    </div>
  );
}
