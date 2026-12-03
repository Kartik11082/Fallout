import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDollars000s, fmtMillions, fmtPp, fmtRate } from "../data/format";
import { BASE_YEAR, CRISIS_WINDOW, crisisSummary, funnelSeries, inRange, loanTypeSeries } from "../data/select";
import type { Dashboard } from "../data/types";
import { cardClass, tileClass, tooltipStyle } from "./styles";
import { LegendChip, NeedsYears, PageNav, TrendFrame } from "./ui";

interface ActOneProps {
  onPrev: () => void;
  onNext: () => void;
  data: Dashboard;
}

// The collapse is told on 2007 (the baseline) through the end of the crisis window
const COLLAPSE_YEARS: [number, number] = [BASE_YEAR, CRISIS_WINDOW[1]];

export function ActOne({ onPrev, onNext, data }: ActOneProps) {
  const loaded = data.meta.years_loaded;
  const crisis = crisisSummary(data.yearly, data.eras);
  const funnel = funnelSeries(data.yearly).filter((point) => inRange(point.year, COLLAPSE_YEARS));
  const loanTypes = loanTypeSeries(data.loanMix).filter((point) => inRange(point.year, COLLAPSE_YEARS));
  const need = `${COLLAPSE_YEARS[0]}–${COLLAPSE_YEARS[1]} loaded`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className={cardClass}>
          <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[var(--color-muted)]">Act one</p>
          <h2 className="mt-4 text-4xl leading-tight text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
            The collapse
          </h2>
          <p className="mt-5 text-base leading-7 text-[var(--color-ink)]">
            How far the share of applications that became loans fell between the 2007 baseline and the worst crisis year.
          </p>

          <div className="mt-8 rounded-[28px] border border-[var(--color-border)] bg-[var(--color-coral-soft)] p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">Origination Rate drop</p>
            {crisis.dropPp !== null && crisis.floor !== null ? (
              <>
                <p className="mt-4 text-5xl font-semibold text-[var(--color-coral)]">{fmtPp(crisis.dropPp)}</p>
                <p className="mt-2 text-sm text-[var(--color-ink)]">
                  {fmtRate(crisis.baseRate)} in {BASE_YEAR} to {fmtRate(crisis.floor.rate)} in {crisis.floor.year}
                </p>
              </>
            ) : (
              <NeedsYears need={`${BASE_YEAR} and the crisis years ${CRISIS_WINDOW[0]}–${CRISIS_WINDOW[1]}`} loaded={loaded} className="mt-4 bg-white/60" />
            )}
            <p className="mt-3 text-xs leading-5 text-[var(--color-muted)]">
              Origination Rate = originations ÷ applications. The floor year is the crisis year with the lowest rate, computed in dbt.
            </p>
          </div>

          <div className="mt-6 space-y-3 text-sm text-[var(--color-ink)]">
            <div className="rounded-[20px] border border-[var(--color-border)] bg-[var(--color-sand)] px-4 py-3">
              Most applications in a loaded year:{" "}
              {crisis.peakApplications ? `${fmtMillions(crisis.peakApplications.value)} (${crisis.peakApplications.year})` : "—"}
            </div>
            <div className="rounded-[20px] border border-[var(--color-border)] bg-[var(--color-sand)] px-4 py-3">
              Floor year: {crisis.floor ? crisis.floor.year : `needs ${CRISIS_WINDOW[0]}–${CRISIS_WINDOW[1]}`}
            </div>
          </div>
        </aside>

        <div className="space-y-6">
          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">Applications and originations, {COLLAPSE_YEARS[0]}–{COLLAPSE_YEARS[1]}</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
              X-axis: year. Y-axis: millions of applications (action taken 1–5) and originated loans. The shaded band is the gap.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm text-[var(--color-ink)]">
              <LegendChip color="var(--color-accent)" label="Applications" />
              <LegendChip color="var(--color-mint)" label="Originations" />
              <LegendChip color="var(--color-coral-soft)" label="Gap" />
            </div>
            {funnel.length > 0 ? (
              <TrendFrame points={funnel.length} loaded={loaded} height={340}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={funnel}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                    <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={56} tickFormatter={(v) => fmtMillions(Number(v))} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtMillions(Number(v)), String(name)]} labelFormatter={(l) => `Year: ${l}`} />
                    {crisis.floor ? <ReferenceLine x={crisis.floor.year} stroke="var(--color-coral)" strokeDasharray="4 4" /> : null}
                    <Area type="monotone" dataKey="originations" stackId="band" stroke="none" fill="transparent" legendType="none" tooltipType="none" />
                    <Area type="monotone" dataKey="gap" name="Gap" stackId="band" stroke="none" fill="var(--color-coral-soft)" />
                    <Area type="monotone" dataKey="originations" name="Originations" stroke="var(--color-mint)" fill="var(--color-mint-soft)" fillOpacity={0.8} />
                    <Area type="monotone" dataKey="applications" name="Applications" stroke="var(--color-accent)" fill="var(--color-accent-soft)" fillOpacity={0.65} />
                  </AreaChart>
                </ResponsiveContainer>
              </TrendFrame>
            ) : (
              <div className="mt-6 h-[200px]">
                <NeedsYears need={need} loaded={loaded} />
              </div>
            )}
            {funnel.length > 0 ? (
              <div className="mt-6 grid gap-4 md:grid-cols-4">
                {funnel.map((point) => (
                  <div key={point.year} className={tileClass}>
                    <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">{point.year}</p>
                    <p className="mt-3 text-sm text-[var(--color-ink)]">{fmtMillions(point.applications)} applications</p>
                    <p className="mt-1 text-sm text-[var(--color-ink)]">{fmtMillions(point.originations)} originations</p>
                    <p className="mt-1 text-sm text-[var(--color-coral)]">{fmtRate(point.originationRate)} Origination Rate</p>
                  </div>
                ))}
              </div>
            ) : null}
          </article>

          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">Government-backed share of originations, {COLLAPSE_YEARS[0]}–{COLLAPSE_YEARS[1]}</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
              X-axis: year. Y-axis: share of originated loans. Government-backed = FHA, VA and FSA/RHS loans.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm text-[var(--color-ink)]">
              <LegendChip color="var(--color-accent)" label="Conventional" />
              <LegendChip color="var(--color-mint)" label="Government-backed" />
            </div>
            {loanTypes.length > 0 ? (
              <TrendFrame points={loanTypes.length} loaded={loaded} height={320}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={loanTypes} stackOffset="expand">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                    <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={48} tickFormatter={(v) => fmtRate(Number(v), 0)} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtMillions(Number(v)), String(name)]} labelFormatter={(l) => `Year: ${l}`} />
                    <Area type="monotone" dataKey="conventional" name="Conventional" stackId="1" stroke="none" fill="var(--color-accent)" fillOpacity={0.85} />
                    <Area type="monotone" dataKey="govtBacked" name="Government-backed" stackId="1" stroke="none" fill="var(--color-mint)" fillOpacity={0.85} />
                  </AreaChart>
                </ResponsiveContainer>
              </TrendFrame>
            ) : (
              <div className="mt-6 h-[200px]">
                <NeedsYears need={need} loaded={loaded} />
              </div>
            )}
            {loanTypes.length > 0 ? (
              <div className="mt-6 grid gap-4 md:grid-cols-4">
                {loanTypes.map((point) => (
                  <div key={point.year} className={tileClass}>
                    <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">{point.year}</p>
                    <p className="mt-2 text-sm text-[var(--color-mint)]">{fmtRate(point.govtShare)} government-backed</p>
                    <p className="mt-1 text-sm text-[var(--color-muted)]">{fmtDollars000s(point.govtAmount000s)} lent</p>
                  </div>
                ))}
              </div>
            ) : null}
          </article>
        </div>
      </section>

      <PageNav onPrev={onPrev} onNext={onNext} prevLabel="Back to overview" nextLabel="Continue to recovery" />
    </div>
  );
}
