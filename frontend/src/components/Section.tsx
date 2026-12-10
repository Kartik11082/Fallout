// One question and the panels that answer it, on a grid of 12 columns.
import type { ReactNode } from "react";
import type { SectionId } from "../dashboard/explore";

export function Section({ id, question, children }: { id: SectionId; question: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <h2 className="mt-4 text-balance text-[28px] font-bold leading-tight tracking-tight lg:col-span-12">{question}</h2>
      {children}
    </section>
  );
}
