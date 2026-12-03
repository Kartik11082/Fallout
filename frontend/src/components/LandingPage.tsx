import { motion } from "framer-motion";
import { fmtInt, fmtYears } from "../data/format";
import type { Dashboard } from "../data/types";

interface LandingPageProps {
  onBegin: () => void;
  data: Dashboard;
  isTransitioning: boolean;
}

const NARRATIVE_ARC = ["Collapse", "Recovery", "Behavior Shift", "Summary", "Provenance"];

export function LandingPage({ onBegin, data, isTransitioning }: LandingPageProps) {
  // Every LAR Record in the loaded files, including Purchased Loans (the provenance count)
  const larRecords = data.yearly.reduce((total, row) => total + row.lar_records, 0);

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1400px] items-center justify-center px-4 py-8 md:px-8 md:py-10">
      <motion.section
        initial={{ opacity: 0, scale: 0.96, y: 18 }}
        animate={
          isTransitioning
            ? { opacity: 0, scale: 1.22, y: -18, filter: "blur(8px)" }
            : { opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }
        }
        transition={{ duration: isTransitioning ? 0.95 : 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-[980px]"
      >
        <div className="mx-auto flex max-w-[760px] flex-col items-center text-center">
          <h2
            className="max-w-[13ch] text-4xl leading-tight text-[var(--color-ink)] md:text-6xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Fallout
          </h2>
          <p className="mt-4 text-lg text-[var(--color-muted)]">U.S. mortgage lending through the 2008 crisis, from the public HMDA records</p>

          <div className="mt-10 flex w-full flex-wrap items-center justify-center gap-3">
            {NARRATIVE_ARC.map((step, index) => (
              <div key={step} className="flex items-center gap-3">
                {index > 0 ? <span className="hidden h-px w-10 bg-[var(--color-border)] md:block" /> : null}
                <span className="rounded-full border border-[var(--color-border)] bg-white/45 px-4 py-2 text-sm text-[var(--color-ink)] backdrop-blur-sm">
                  {step}
                </span>
              </div>
            ))}
          </div>

          <p className="mt-6 text-sm italic text-[var(--color-muted)]">
            Based on {fmtInt(larRecords)} HMDA loan application records ({fmtYears(data.meta.years_loaded)}).
          </p>

          <button
            type="button"
            onClick={onBegin}
            disabled={isTransitioning}
            className="mt-10 rounded-full bg-[var(--color-accent)] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[var(--color-ink)] disabled:cursor-default disabled:opacity-80"
          >
            {isTransitioning ? "Entering story..." : "Begin"}
          </button>
        </div>
      </motion.section>
    </div>
  );
}
