import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtInt, fmtMillions, fmtRate } from "../data/format";
import { CRISIS_WINDOW, crisisSummary, funnelSeries, loanTypeSeries, purposeSeries } from "../data/select";
import type { Dashboard } from "../data/types";
import { cardClass, tileClass, tooltipStyle } from "./styles";
import { LegendChip, PageNav, Stat, TrendFrame } from "./ui";

interface ActTwoProps {
  onPrev: () => void;
  onNext: () => void;
  data: Dashboard;
}

export function ActTwo({ onPrev, onNext, data }: ActTwoProps) {
  const loaded = data.meta.years_loaded;
  const crisis = crisisSummary(data.yearly, data.eras);
  const funnel = funnelSeries(data.yearly);
  const purposes = purposeSeries(data.loanMix);
  const loanTypes = loanTypeSeries(data.loanMix);
  const latestPurpose = purposes[purposes.length - 1];
  const latestType = loanTypes[loanTypes.length - 1];
  const crisisNeed = `needs ${CRISIS_WINDOW[0]}–${CRISIS_WINDOW[1]} loaded`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className={cardClass}>
          <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[var(--color-muted)]">Act two</p>
          <h2 className="mt-4 text-4xl leading-tight text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
            The climb back
          </h2>
          <p className="mt-5 text-base leading-7 text-[var(--color-ink)]">
            How lending came back after the floor: volumes, refinancing, the purpose of loans, and the government-backed share.
          </p>

          <div className="mt-8 space-y-4">
            <Stat
              label="Floor year"
              value={crisis.floor ? String(crisis.floor.year) : "—"}
              sub={crisis.floor ? `lowest Origination Rate: ${fmtRate(crisis.floor.rate)}` : crisisNeed}
              tone="coral"
            />
            <Stat
              label="Recovery year"
              value={crisis.recoveryYear !== null ? String(crisis.recoveryYear) : "—"}
              sub={
                crisis.floor
                  ? "first year more than 2 points above the floor's Origination Rate"
                  : crisisNeed
              }
              tone="mint"
            />
            <Stat
              label={latestType ? `Government-backed, ${latestType.year}` : "Government-backed"}
              value={fmtRate(latestType?.govtShare ?? null)}
              sub="share of originated loans"
              tone="accent"
            />
          </div>
        </aside>

        <div className="space-y-6">
          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">Applications and originations, every loaded year</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
              X-axis: year. Y-axis: millions. Dashed lines mark the floor year (red) and the recovery year (green) when known.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm text-[var(--color-ink)]">
              <LegendChip color="var(--color-accent)" label="Applications" />
              <LegendChip color="var(--color-mint)" label="Originations" />
              <LegendChip color="var(--color-coral-soft)" label="Gap" />
            </div>
            <TrendFrame points={funnel.length} loaded={loaded} height={320}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={funnel}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                  <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={56} tickFormatter={(v) => fmtMillions(Number(v))} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtMillions(Number(v)), String(name)]} labelFormatter={(l) => `Year: ${l}`} />
                  {crisis.floor ? <ReferenceLine x={crisis.floor.year} stroke="var(--color-coral)" strokeDasharray="4 4" /> : null}
                  {crisis.recoveryYear !== null ? <ReferenceLine x={crisis.recoveryYear} stroke="var(--color-mint)" strokeDasharray="4 4" /> : null}
                  <Area type="monotone" dataKey="originations" stackId="band" stroke="none" fill="transparent" legendType="none" tooltipType="none" />
                  <Area type="monotone" dataKey="gap" name="Gap" stackId="band" stroke="none" fill="var(--color-coral-soft)" />
                  <Area type="monotone" dataKey="originations" name="Originations" stroke="var(--color-mint)" fill="var(--color-mint-soft)" fillOpacity={0.85} />
                  <Area type="monotone" dataKey="applications" name="Applications" stroke="var(--color-accent)" fill="var(--color-accent-soft)" fillOpacity={0.65} />
                </AreaChart>
              </ResponsiveContainer>
            </TrendFrame>
            <div className="mt-6 grid gap-4 md:grid-cols-4">
              {funnel.map((point) => (
                <div key={point.year} className={tileClass}>
                  <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">{point.year}</p>
                  <p className="mt-2 text-sm text-[var(--color-ink)]">{fmtInt(point.applications)} applications</p>
                  <p className="mt-1 text-sm text-[var(--color-ink)]">{fmtInt(point.originations)} originations</p>
                  <p className="mt-1 text-sm text-[var(--color-coral)]">{fmtRate(point.denialRate)} Denial Rate</p>
                  <p className="mt-1 text-sm text-[var(--color-mint)]">{fmtRate(point.originationRate)} Origination Rate</p>
                </div>
              ))}
            </div>
          </article>

          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">Refinancing originations by year</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">X-axis: year. Y-axis: millions of originated refinance loans.</p>
            <TrendFrame points={purposes.length} loaded={loaded} height={300}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={purposes}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                  <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={56} domain={[0, "auto"]} tickFormatter={(v) => fmtMillions(Number(v))} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmtMillions(Number(v)), "Refinance originations"]} labelFormatter={(l) => `Year: ${l}`} />
                  <Area type="monotone" dataKey="refinance" stroke="var(--color-amber)" fill="var(--color-amber-soft)" fillOpacity={0.9} />
                </AreaChart>
              </ResponsiveContainer>
            </TrendFrame>
            {latestPurpose ? (
              <div className="mt-6 rounded-[24px] border border-[var(--color-border)] bg-[var(--color-amber-soft)] p-5 text-sm leading-7 text-[var(--color-ink)]">
                {latestPurpose.year}: {fmtInt(latestPurpose.refinance)} refinance originations.
              </div>
            ) : null}
          </article>

          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">What the originated loans were for</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
              X-axis: year. Y-axis: share of originated loans by purpose (home purchase, refinancing, home improvement).
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm text-[var(--color-ink)]">
              <LegendChip color="var(--color-accent)" label="Home purchase" />
              <LegendChip color="var(--color-amber)" label="Refinancing" />
              <LegendChip color="var(--color-muted)" label="Home improvement" />
            </div>
            <TrendFrame points={purposes.length} loaded={loaded} height={320}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={purposes} stackOffset="expand">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                  <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={48} tickFormatter={(v) => fmtRate(Number(v), 0)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtInt(Number(v)), String(name)]} labelFormatter={(l) => `Year: ${l}`} />
                  <Area type="monotone" dataKey="purchase" name="Home purchase" stackId="1" stroke="none" fill="var(--color-accent)" fillOpacity={0.8} />
                  <Area type="monotone" dataKey="refinance" name="Refinancing" stackId="1" stroke="none" fill="var(--color-amber)" fillOpacity={0.8} />
                  <Area type="monotone" dataKey="improvement" name="Home improvement" stackId="1" stroke="none" fill="var(--color-muted)" fillOpacity={0.6} />
                </AreaChart>
              </ResponsiveContainer>
            </TrendFrame>
            <div className="mt-6 grid gap-4 md:grid-cols-4">
              {purposes.map((point) => (
                <div key={point.year} className={tileClass}>
                  <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">{point.year}</p>
                  <p className="mt-2 text-sm text-[var(--color-accent)]">{fmtRate(point.purchaseShare)} home purchase</p>
                  <p className="mt-1 text-sm text-[var(--color-amber)]">{fmtRate(point.refinanceShare)} refinancing</p>
                  <p className="mt-1 text-sm text-[var(--color-muted)]">{fmtRate(point.improvementShare)} home improvement</p>
                </div>
              ))}
            </div>
          </article>

          <article className={cardClass}>
            <h3 className="text-2xl font-semibold text-[var(--color-ink)]">Government-backed share of originations, every loaded year</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
              X-axis: year. Y-axis: share of originated loans. Government-backed = FHA, VA and FSA/RHS loans.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm text-[var(--color-ink)]">
              <LegendChip color="var(--color-accent)" label="Conventional" />
              <LegendChip color="var(--color-mint)" label="Government-backed" />
            </div>
            <TrendFrame points={loanTypes.length} loaded={loaded} height={320}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={loanTypes} stackOffset="expand">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                  <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" />
                  <YAxis axisLine={false} tickLine={false} stroke="var(--color-muted)" width={48} tickFormatter={(v) => fmtRate(Number(v), 0)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtInt(Number(v)), String(name)]} labelFormatter={(l) => `Year: ${l}`} />
                  <Area type="monotone" dataKey="conventional" name="Conventional" stackId="1" stroke="none" fill="var(--color-accent)" fillOpacity={0.86} />
                  <Area type="monotone" dataKey="govtBacked" name="Government-backed" stackId="1" stroke="none" fill="var(--color-mint)" fillOpacity={0.86} />
                </AreaChart>
              </ResponsiveContainer>
            </TrendFrame>
          </article>
        </div>
      </section>

      <PageNav onPrev={onPrev} onNext={onNext} prevLabel="Back to collapse" nextLabel="Continue to behavior shift" />
    </div>
  );
}
