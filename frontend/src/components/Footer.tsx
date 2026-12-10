// The one-line source note, with where a typed question goes behind a "Privacy" link.
import { MAX_QUESTION_LENGTH } from "../ask/jev";

export function Footer() {
  return (
    <footer className="mx-auto max-w-[1400px] px-4 py-8 text-sm text-[var(--color-muted)] md:px-8">
      <p>
        Source: home loan records that U.S. lenders reported to the government, 2007 to 2017. Money is in 2017 dollars.
      </p>
      <details className="mt-1">
        <summary className="inline-block cursor-pointer list-none py-1 text-[var(--color-accent)] underline underline-offset-2">
          Privacy
        </summary>
        <p className="mt-1">
          A question you type is sent to TypeSafe's Jev model, through Vercel, to choose the chart. Nothing else is sent. Up
          to {MAX_QUESTION_LENGTH} characters.
        </p>
      </details>
    </footer>
  );
}
