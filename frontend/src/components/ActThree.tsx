import { useMemo, useState } from "react";
import { fmtDollars000s, fmtInt, fmtRate } from "../data/format";
import {
  BASE_YEAR,
  applicationsOffMap,
  largestBy,
  loanTypeSeries,
  purposeSeries,
  rankStates,
  recoveryIndex,
  statesForYear,
  tercileCuts,
} from "../data/select";
import type { Dashboard } from "../data/types";
import { cardClass, tileClass } from "./styles";
import { NeedsYears, PageNav, StateMap } from "./ui";

interface ActThreeProps {
  onPrev: () => void;
  onNext: () => void;
  data: Dashboard;
}

type MapMetric = "denial" | "recovery";

// Low / middle / high third. For Denial Rate, high is bad (coral); for recovery, high is good.
const LOW_MID_HIGH = {
  denial: ["var(--color-mint)", "var(--color-amber)", "var(--color-coral)"],
  recovery: ["var(--color-coral)", "var(--color-amber)", "var(--color-mint)"],
} as const;

function ShareBar({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-sm text-[var(--color-ink)]">
        <span>{label}</span>
        <span>{fmtRate(value)}</span>
      </div>
      <div className="h-3 rounded-full bg-white/80">
        <div className="h-3 rounded-full transition-all duration-500" style={{ width: `${(value ?? 0) * 100}%`, background: color }} />
      </div>
    </div>
  );
}

export function ActThree({ onPrev, onNext, data }: ActThreeProps) {
  const loaded = data.meta.years_loaded;
  const [selectedYear, setSelectedYear] = useState(loaded[loaded.length - 1]);
  const [metric, setMetric] = useState<MapMetric>("denial");

  const yearly = data.yearly.find((row) => row.year === selectedYear);
  const loanType = loanTypeSeries(data.loanMix).find((point) => point.year === selectedYear);
  const purpose = purposeSeries(data.loanMix).find((point) => point.year === selectedYear);
  const topPurpose = largestBy(data.loanMix, selectedYear, "loan_purpose_label");
  const topType = largestBy(data.loanMix, selectedYear, "loan_type_label");

  const states = useMemo(() => statesForYear(data.stateYear, selectedYear), [data.stateYear, selectedYear]);
  const names = useMemo(() => new Map(states.map((s) => [s.stateKey, s.name])), [states]);
  const recovery = useMemo(() => recoveryIndex(data.stateYear, selectedYear), [data.stateYear, selectedYear]);
  const offMap = applicationsOffMap(data.stateYear, selectedYear);

  // The values the map colors by, keyed by 2-digit state FIPS code
  const values = useMemo(() => {
    if (metric === "recovery") return recovery ?? new Map<string, number>();
    return new Map(states.filter((s) => s.denialRate !== null).map((s) => [s.stateKey, s.denialRate as number]));
  }, [metric, recovery, states]);

  const cuts = tercileCuts([...values.values()]);
  const fills = new Map(
    [...values.entries()].map(([key, value]) => {
      const third = cuts === null ? 1 : value < cuts[0] ? 0 : value < cuts[1] ? 1 : 2;
      return [key, LOW_MID_HIGH[metric][third]];
    }),
  );
  const fmtValue = (value: number) => (metric === "denial" ? fmtRate(value) : `${(value * 100).toFixed(0)}% of ${BASE_YEAR}`);
  const titles = new Map([...values.entries()].map(([key, value]) => [key, `${names.get(key) ?? key}: ${fmtValue(value)}`]));
  const ranked = rankStates(values, names);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className={cardClass}>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[var(--color-muted)]">Act three</p>
            <h2 className="mt-4 text-4xl leading-tight text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
              The behavior shift
            </h2>
            <p className="mt-5 max-w-[42rem] text-base leading-7 text-[var(--color-ink)]">
              Who lent, who borrowed, and where, for one year at a time.
            </p>
          </div>

          <div className="rounded-[18px] border border-[var(--color-border)] bg-white/85 p-4 text-sm text-[var(--color-muted)] lg:min-w-[320px]">
            {loaded.length > 1 ? (
              <>
                <label htmlFor="year-slider" className="text-xs uppercase tracking-[0.22em]">
                  Year: <span className="font-semibold text-[var(--color-ink)]">{selectedYear}</span>
                </label>
                <input
                  id="year-slider"
                  type="range"
                  min={0}
                  max={loaded.length - 1}
                  value={loaded.indexOf(selectedYear)}
                  onChange={(event) => setSelectedYear(loaded[Number(event.target.value)])}
                  className="mt-2 w-full accent-[var(--color-accent)]"
                />
              </>
            ) : (
              <p>
                Year: <span className="font-semibold text-[var(--color-ink)]">{selectedYear}</span> (the only year loaded, so there is
                no slider yet)
              </p>
            )}
          </div>
        </div>

        <div className="mt-8 grid gap-6 xl:grid-cols-[0.95fr_1.2fr_0.95fr]">
          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-sand)] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">Lending, {selectedYear}</p>
            <p className="mt-2 text-xs text-[var(--color-muted)]">Shares of originated loans.</p>
            <div className="mt-6 space-y-5">
              <ShareBar label="Conventional" value={loanType?.conventionalShare ?? null} color="var(--color-accent)" />
              <ShareBar label="Government-backed" value={loanType?.govtShare ?? null} color="var(--color-mint)" />
              <ShareBar label="Home purchase" value={purpose?.purchaseShare ?? null} color="var(--color-accent)" />
              <ShareBar label="Refinancing" value={purpose?.refinanceShare ?? null} color="var(--color-amber)" />
            </div>
            <div className="mt-8 rounded-[20px] border border-[var(--color-border)] bg-white/85 p-4 text-sm leading-6 text-[var(--color-ink)]">
              {fmtDollars000s(yearly?.originated_amount_000s ?? null)} lent across {fmtInt(yearly?.originations ?? null)} originated
              loans; government-backed loans were {fmtRate(loanType?.govtAmountShare ?? null)} of the dollars.
            </div>
          </article>

          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-page)] p-6">
            <div className="flex flex-wrap gap-2">
              {(["denial", "recovery"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setMetric(option)}
                  className={`rounded-full border px-4 py-2 text-sm transition ${
                    metric === option
                      ? "border-[var(--color-accent)] bg-[var(--color-accent)] text-white"
                      : "border-[var(--color-border)] bg-white/80 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {option === "denial" ? "Denial Rate" : `Originations vs ${BASE_YEAR}`}
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm leading-6 text-[var(--color-muted)]">
              {metric === "denial"
                ? `Denied ÷ decided applications in each state, ${selectedYear}. Colors split the states into thirds: green lowest, red highest.`
                : `Each state's originations in ${selectedYear} as a share of its ${BASE_YEAR} originations. Green = closest to (or above) ${BASE_YEAR}.`}
            </p>

            <div className="mt-4 rounded-[24px] border border-[var(--color-border)] bg-white/80 p-4">
              {metric === "recovery" && recovery === null ? (
                <NeedsYears need={`${BASE_YEAR} loaded, to compare each state against it`} loaded={loaded} className="min-h-[300px]" />
              ) : (
                <StateMap fills={fills} titles={titles} height={320} />
              )}
            </div>
            {cuts ? (
              <p className="mt-3 text-xs text-[var(--color-muted)]">
                Thirds split at {fmtValue(cuts[0])} and {fmtValue(cuts[1])}. 50 states and DC; {fmtInt(offMap)} applications with no state
                or in a territory are left off the map but stay in national totals.
              </p>
            ) : null}

            {values.size > 0 ? (
              <div className="mt-6 grid gap-4 md:grid-cols-2">
                {(
                  [
                    ["Highest", ranked.highest],
                    ["Lowest", ranked.lowest],
                  ] as const
                ).map(([title, rows]) => (
                  <div key={title} className="rounded-[20px] border border-[var(--color-border)] bg-white/85 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">{title}</p>
                    <div className="mt-4 space-y-3">
                      {rows.map((row) => (
                        <div key={row.stateKey} className="flex items-center justify-between text-sm text-[var(--color-ink)]">
                          <span>{row.name}</span>
                          <span className="font-semibold">{fmtValue(row.value)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </article>

          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-surface)] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">Borrowers, {selectedYear}</p>
            <div className="mt-6 space-y-4">
              <div className={tileClass}>
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Denial Rate</p>
                <p className="mt-2 text-3xl font-semibold text-[var(--color-ink)]">{fmtRate(yearly?.denial_rate ?? null)}</p>
                <p className="mt-1 text-xs text-[var(--color-muted)]">denied ÷ decided applications</p>
              </div>
              <div className={tileClass}>
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Approval Rate</p>
                <p className="mt-2 text-3xl font-semibold text-[var(--color-ink)]">{fmtRate(yearly?.approval_rate ?? null)}</p>
                <p className="mt-1 text-xs text-[var(--color-muted)]">approved ÷ decided applications</p>
              </div>
              <div className={tileClass}>
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Origination Rate</p>
                <p className="mt-2 text-3xl font-semibold text-[var(--color-ink)]">{fmtRate(yearly?.origination_rate ?? null)}</p>
                <p className="mt-1 text-xs text-[var(--color-muted)]">loans made ÷ all applications</p>
              </div>
              <div className={tileClass}>
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Most common purpose</p>
                <p className="mt-2 text-lg font-semibold text-[var(--color-ink)]">
                  {topPurpose ? `${topPurpose.label} (${fmtRate(topPurpose.share)})` : "—"}
                </p>
              </div>
              <div className={tileClass}>
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Most common loan type</p>
                <p className="mt-2 text-sm font-semibold leading-6 text-[var(--color-ink)]">
                  {topType ? `${topType.label} (${fmtRate(topType.share)})` : "—"}
                </p>
              </div>
            </div>
            <p className="mt-6 text-xs leading-5 text-[var(--color-muted)]">
              Borrower income and second-lien loans are not in the marts yet, so they are not shown.
            </p>
          </article>
        </div>
      </section>

      <PageNav onPrev={onPrev} onNext={onNext} prevLabel="Back to recovery" nextLabel="Continue to summary" />
    </div>
  );
}
