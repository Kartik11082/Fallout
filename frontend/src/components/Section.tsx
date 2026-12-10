// One question, the conclusion the data gives, and the panels behind it, on a grid of 12 columns.
import type { ReactNode } from "react";
import type { Conclusion } from "../dashboard/words";

interface Props {
  id: string;
  question: string;
  conclusion?: Conclusion;
  children: ReactNode;
}

export function Section({ id, question, conclusion, children }: Props) {
  return (
    <section id={id} tabIndex={-1} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="mt-5 max-w-[56rem] lg:col-span-12">
        <h2 className="text-balance text-[28px] font-bold leading-tight tracking-tight">{question}</h2>
        {conclusion ? (
          <p className="mt-2 text-pretty text-lg leading-snug">
            <strong>{conclusion.answer}</strong> {conclusion.detail}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}
