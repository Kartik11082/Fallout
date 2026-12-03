import { fmtBytes, fmtDate, fmtInt } from "../data/format";
import type { Dashboard, ProvenanceRow, ProvenanceStatus } from "../data/types";
import { cardClass } from "./styles";
import { PageNav } from "./ui";

interface ProvenanceProps {
  onPrev: () => void;
  data: Dashboard;
}

const STATUS: Record<ProvenanceStatus, { label: string; tone: string; meaning: string }> = {
  verified: { label: "Verified", tone: "mint", meaning: "Loaded record count equals the CFPB's published count." },
  mismatch: { label: "Count mismatch", tone: "coral", meaning: "Loaded and published counts differ. Not a Verified Year." },
  pending: { label: "Pending", tone: "amber", meaning: "Downloaded, not counted yet." },
  counted: { label: "Counted", tone: "accent", meaning: "Fingerprinted and counted. The CFPB publishes no count to verify against." },
};

function StatusChip({ status }: { status: ProvenanceStatus }) {
  const { label, tone, meaning } = STATUS[status];
  return (
    <span
      title={meaning}
      className="inline-block rounded-full px-3 py-1 text-xs font-semibold"
      style={{ color: `var(--color-${tone})`, background: `var(--color-${tone}-soft, var(--color-sand))` }}
    >
      {label}
    </span>
  );
}

function FileTable({ rows, showPublished }: { rows: ProvenanceRow[]; showPublished: boolean }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm text-[var(--color-ink)]">
        <thead className="text-[11px] uppercase tracking-[0.18em] text-[var(--color-muted)]">
          <tr>
            <th className="py-2 pr-4">Year</th>
            <th className="py-2 pr-4">Status</th>
            {showPublished ? <th className="py-2 pr-4 text-right">Published</th> : null}
            <th className="py-2 pr-4 text-right">Loaded</th>
            <th className="py-2 pr-4">Source file</th>
            <th className="py-2 pr-4 text-right">Size</th>
            <th className="py-2 pr-4">SHA-256</th>
            <th className="py-2">Downloaded</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.activity_year} className="border-t border-[var(--color-border)] align-top">
              <td className="py-3 pr-4 font-semibold">{row.activity_year}</td>
              <td className="py-3 pr-4">
                <StatusChip status={row.status} />
              </td>
              {showPublished ? <td className="py-3 pr-4 text-right tabular-nums">{fmtInt(row.published_record_count)}</td> : null}
              <td className="py-3 pr-4 text-right tabular-nums">{fmtInt(row.loaded_record_count)}</td>
              <td className="py-3 pr-4">
                <a href={row.source_url} className="text-[var(--color-accent)] underline-offset-2 hover:underline">
                  {row.source_url.split("/").pop()}
                </a>
                {row.subset || row.file_variant ? (
                  <p className="text-xs text-[var(--color-muted)]">{[row.subset, row.file_variant].filter(Boolean).join(" · ")}</p>
                ) : null}
              </td>
              <td className="py-3 pr-4 text-right tabular-nums">{fmtBytes(row.bytes)}</td>
              <td className="py-3 pr-4 font-mono text-xs" title={row.sha256}>
                {row.sha256.slice(0, 12)}…
              </td>
              <td className="py-3">{fmtDate(row.downloaded_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Provenance({ onPrev, data }: ProvenanceProps) {
  const { lar, panel } = data.provenance;
  const verifiedYears = lar.filter((row) => row.status === "verified").length;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className={cardClass}>
        <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[var(--color-muted)]">Provenance</p>
        <h2 className="mt-4 text-4xl leading-tight text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
          Where every number comes from
        </h2>
        <p className="mt-5 max-w-[52rem] text-base leading-7 text-[var(--color-ink)]">
          Each year's file is downloaded from the CFPB, fingerprinted with SHA-256, and counted. A year is a{" "}
          <span className="font-semibold">Verified Year</span> only when the number of records loaded equals the number the CFPB
          publishes for that file. {verifiedYears} of {lar.length} loaded {lar.length === 1 ? "year is" : "years are"} verified.
        </p>

        <h3 className="mt-10 text-xl font-semibold text-[var(--color-ink)]">Loan application records (LAR)</h3>
        <FileTable rows={lar} showPublished />

        <h3 className="mt-10 text-xl font-semibold text-[var(--color-ink)]">Lender lists (Panel)</h3>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          The CFPB publishes no record count for Panel files, so they are fingerprinted and counted, never "verified".
        </p>
        <FileTable rows={panel} showPublished={false} />

        <p className="mt-10 text-xs text-[var(--color-muted)]">
          Data exported {fmtDate(data.meta.generated_at)} from the Gold tables, after every dbt test passed.
        </p>
      </section>

      <PageNav onPrev={onPrev} prevLabel="Back to summary" />
    </div>
  );
}
