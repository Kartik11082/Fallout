import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { fmtDollars000s, fmtMillions, fmtPp, fmtRate, fmtYears } from "../data/format";
import { BASE_YEAR, CRISIS_WINDOW, crisisSummary, funnelSeries, loanTypeSeries, rankStates, statesForYear, tercileCuts } from "../data/select";
import type { Dashboard } from "../data/types";
import { tooltipStyle } from "./styles";
import { NeedsYears, PageNav, StateMap } from "./ui";

interface ExecutiveSummaryProps {
  onPrev: () => void;
  onNext: () => void;
  data: Dashboard;
}

const THIRDS = ["var(--color-mint)", "var(--color-amber)", "var(--color-coral)"]; // low Denial Rate is good

export function ExecutiveSummary({ onPrev, onNext, data }: ExecutiveSummaryProps) {
  const loaded = data.meta.years_loaded;
  const latestYear = loaded[loaded.length - 1];
  const latest = data.yearly.find((row) => row.year === latestYear);
  const crisis = crisisSummary(data.yearly, data.eras);
  const funnel = funnelSeries(data.yearly);
  const loanTypes = loanTypeSeries(data.loanMix);
  const base = loanTypes.find((point) => point.year === BASE_YEAR); // 2007, if loaded
  const last = loanTypes[loanTypes.length - 1];

  const states = statesForYear(data.stateYear, latestYear);
  const denial = new Map(states.filter((s) => s.denialRate !== null).map((s) => [s.stateKey, s.denialRate as number]));
  const names = new Map(states.map((s) => [s.stateKey, s.name]));
  const cuts = tercileCuts([...denial.values()]);
  const fills = new Map(
    [...denial.entries()].map(([key, v]) => [key, THIRDS[cuts === null ? 1 : v < cuts[0] ? 0 : v < cuts[1] ? 1 : 2]]),
  );
  const titles = new Map([...denial.entries()].map(([key, v]) => [key, `${names.get(key)}: ${fmtRate(v)}`]));
  const ranked = rankStates(denial, names, 3);

  const donut = last
    ? [
        { label: "Conventional", value: last.conventional, color: "var(--color-accent)" },
        { label: "Government-backed", value: last.govtBacked, color: "var(--color-mint)" },
      ]
    : [];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className="rounded-[32px] border border-[var(--color-border)] bg-[var(--color-surface)] p-8 shadow-[var(--shadow-soft)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[var(--color-muted)]">Executive summary</p>
        <h2 className="mt-4 text-4xl leading-tight text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
          Closing insights
        </h2>

        <div className="mt-8 grid gap-6 xl:grid-cols-3">
          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-coral-soft)] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">The crisis</p>
            {crisis.dropPp !== null && crisis.floor ? (
              <>
                <p className="mt-4 text-6xl font-semibold text-[var(--color-coral)]">{fmtPp(crisis.dropPp)}</p>
                <p className="mt-4 text-sm leading-7 text-[var(--color-ink)]">
                  Origination Rate, {BASE_YEAR} to the floor year {crisis.floor.year}.
                </p>
              </>
            ) : (
              <NeedsYears need={`${BASE_YEAR} and ${CRISIS_WINDOW[0]}–${CRISIS_WINDOW[1]} loaded`} loaded={loaded} className="mt-4 bg-white/60" />
            )}
            <div className="mt-6 h-[170px] rounded-[20px] border border-[var(--color-border)] bg-white/80 p-4">
              {funnel.length >= 2 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={funnel}>
                    <XAxis dataKey="year" axisLine={false} tickLine={false} stroke="var(--color-muted)" tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtMillions(Number(v)), String(name)]} />
                    <Area type="monotone" dataKey="applications" name="Applications" stroke="var(--color-accent)" fill="var(--color-accent-soft)" fillOpacity={0.7} />
                    <Area type="monotone" dataKey="originations" name="Originations" stroke="var(--color-mint)" fill="var(--color-mint-soft)" fillOpacity={0.85} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <NeedsYears need="at least two years to draw a trend" loaded={loaded} />
              )}
            </div>
          </article>

          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-page)] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">Who lent, {latestYear}</p>
            <div className="mt-6 h-[220px] rounded-[20px] border border-[var(--color-border)] bg-white/80 p-4">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={donut} dataKey="value" nameKey="label" innerRadius={55} outerRadius={82} paddingAngle={4} stroke="none">
                    {donut.map((entry) => (
                      <Cell key={entry.label} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [fmtMillions(Number(v)), String(name)]} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-[var(--color-muted)]">Originated loans by loan type.</p>
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <div className="rounded-[18px] border border-[var(--color-border)] bg-white/90 p-4">
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Government-backed, {BASE_YEAR}</p>
                <p className="mt-2 text-3xl font-semibold text-[var(--color-ink)]">{fmtRate(base?.govtShare ?? null)}</p>
                {base ? null : <p className="mt-1 text-xs text-[var(--color-muted)]">needs {BASE_YEAR} loaded</p>}
              </div>
              <div className="rounded-[18px] border border-[var(--color-border)] bg-white/90 p-4">
                <p className="text-xs uppercase tracking-[0.24em] text-[var(--color-muted)]">Government-backed, {last?.year ?? latestYear}</p>
                <p className="mt-2 text-3xl font-semibold text-[var(--color-ink)]">{fmtRate(last?.govtShare ?? null)}</p>
              </div>
            </div>
          </article>

          <article className="rounded-[28px] border border-[var(--color-border)] bg-[var(--color-mint-soft)] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--color-muted)]">Denial Rate by state, {latestYear}</p>
            <div className="mt-6 rounded-[20px] border border-[var(--color-border)] bg-white/80 p-4">
              <StateMap fills={fills} titles={titles} height={220} />
            </div>
            <p className="mt-2 text-xs text-[var(--color-muted)]">Thirds of the 50 states and DC: green lowest, red highest.</p>
            <div className="mt-6 grid gap-3 text-sm text-[var(--color-ink)]">
              <p>
                <span className="font-semibold">Highest:</span> {ranked.highest.map((r) => `${r.name} ${fmtRate(r.value)}`).join(", ")}
              </p>
              <p>
                <span className="font-semibold">Lowest:</span> {ranked.lowest.map((r) => `${r.name} ${fmtRate(r.value)}`).join(", ")}
              </p>
            </div>
          </article>
        </div>

        <div className="mt-8 rounded-[28px] border border-[var(--color-border)] bg-white/85 p-8 text-center">
          <p className="text-2xl leading-[1.5] text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
            {latest
              ? `In ${latestYear}, lenders received ${fmtMillions(latest.applications)} applications, denied ${fmtRate(latest.denial_rate)} of the ones they decided, and made ${fmtMillions(latest.originations)} loans worth ${fmtDollars000s(latest.originated_amount_000s)}.`
              : "No year is loaded yet."}
          </p>
          <p className="mt-4 text-sm text-[var(--color-muted)]">
            Source: CFPB HMDA loan application register, {fmtYears(loaded)}. Every file's fingerprint and record count is on the Provenance
            page.
          </p>
        </div>
      </section>

      <PageNav onPrev={onPrev} onNext={onNext} prevLabel="Back to behavior shift" nextLabel="See the provenance" />
    </div>
  );
}
