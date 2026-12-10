// Chapter 9, how we know: where the data comes from, how it is checked, what each
// measure means, and the files behind every chart.
import { fmtBytes, fmtDate, fmtInt } from "../data/format";
import type { Dashboard, ProvenanceRow, ProvenanceStatus } from "../data/types";
import { AskCatalog } from "./AskCatalog";
import { cardClass } from "./styles";

interface ProvenanceProps {
  data: Dashboard;
}

// The measures, in the words the other chapters use. CONTEXT.md in the repository
// holds the formal definitions; these say the same thing in plain language.
const MEASURES = [
  ["Applications", "Loan requests a lender received and acted on. Loans bought from other lenders and preapproval requests are left out."],
  ["Loans made", "Applications that ended with the loan being made."],
  ["Money lent", "The total amount of the loans made. Adjusted for inflation, it is restated in 2017 dollars with the consumer price index."],
  ["Share that became loans", "Loans made divided by applications. Withdrawn and incomplete applications count as not becoming loans."],
  ["Turned down", "Applications the lender turned down, divided by the applications it approved or turned down."],
  ["Lowest year for money lent", "The year from 2008 on with the least money lent, adjusted for inflation."],
  ["Back to 95% of 2007", "The first year after 2007 whose money lent, adjusted for inflation, reaches 95% of 2007's."],
] as const;

const CHECKS = [
  "Each loan file's record count must equal the count the CFPB publishes for it.",
  "Every step from the raw file to the cleaned tables keeps the same number of rows and the same missing values.",
  "Data tests check keys, links between tables, allowed codes, rates between 0 and 1, and that states and loan kinds add up to the national totals.",
  "The price index and Treasury files must match the fingerprints recorded when they were first downloaded, so changed data stops the pipeline.",
  "Before publishing, each exported file must have every row of its table, the expected columns, and no invalid numbers.",
] as const;

const STATUS: Record<ProvenanceStatus, { label: string; tone: string; meaning: string }> = {
  verified: { label: "Verified", tone: "mint", meaning: "We loaded exactly as many records as the CFPB says the file holds." },
  mismatch: { label: "Count mismatch", tone: "coral", meaning: "We loaded a different number of records from the CFPB's count." },
  pending: { label: "Pending", tone: "amber", meaning: "Downloaded but not counted yet." },
  counted: { label: "Counted", tone: "accent", meaning: "Fingerprinted and counted. The CFPB publishes no count to check against." },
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
            {showPublished ? <th className="py-2 pr-4 text-right">CFPB count</th> : null}
            <th className="py-2 pr-4 text-right">Records loaded</th>
            <th className="py-2 pr-4">Source file</th>
            <th className="py-2 pr-4 text-right">Size</th>
            <th className="py-2 pr-4">SHA-256 fingerprint</th>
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

export function Provenance({ data }: ProvenanceProps) {
  const { lar, panel } = data.provenance;
  const verifiedYears = lar.filter((row) => row.status === "verified").length;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-4 py-8 md:px-8 md:py-10">
      <section className={cardClass}>
        <p className="text-sm text-[var(--color-muted)]">Chapter 9</p>
        <h2 className="mt-1 text-3xl font-semibold leading-tight">Where every number comes from</h2>
        <p className="mt-3 max-w-[52rem] text-base leading-7">
          The pipeline downloads each year's file from the CFPB, records its SHA-256 fingerprint, and counts its records. A
          year counts as verified only when that count equals the count the CFPB publishes for the file. {verifiedYears} of{" "}
          {lar.length} loaded {lar.length === 1 ? "year is" : "years are"} verified.
        </p>

        <h3 className="mt-10 text-xl font-semibold text-[var(--color-ink)]">Loan records</h3>
        <FileTable rows={lar} showPublished />

        <h3 className="mt-10 text-xl font-semibold text-[var(--color-ink)]">Lender lists</h3>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          The CFPB publishes no record count for lender lists, so the pipeline fingerprints and counts them but cannot verify
          them.
        </p>
        <FileTable rows={panel} showPublished={false} />

        <p className="mt-10 text-xs text-[var(--color-muted)]">
          The pipeline exported these numbers on {fmtDate(data.meta.generated_at)}, after all its data tests passed.
        </p>
      </section>

      <section className={cardClass}>
        <h3 className="text-xl font-semibold">Other sources</h3>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          Not mortgage records. The price index restates dollars in 2017 prices. The Treasury yield is loaded for the planned
          forecasting chapter and is not on any chart yet.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-[var(--color-muted)]">
              <tr>
                <th className="py-2 pr-4 font-normal">Series</th>
                <th className="py-2 pr-4 font-normal">Publisher</th>
                <th className="py-2 pr-4 font-normal">Dates</th>
                <th className="py-2 pr-4 font-normal">Fingerprint check</th>
                <th className="py-2 font-normal">Downloaded</th>
              </tr>
            </thead>
            <tbody>
              {data.provenance.reference.map((series) => {
                const matches = series.files.every((file) => file.sha256 === file.expected_sha256);
                return (
                  <tr key={series.series_id} className="border-t border-[var(--color-border)] align-top">
                    <td className="py-3 pr-4">
                      {series.title}
                      <p className="text-xs text-[var(--color-muted)]">{series.citation}</p>
                    </td>
                    <td className="py-3 pr-4">{series.publisher}</td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      {series.first_date} to {series.last_date}
                    </td>
                    <td className="py-3 pr-4" title={series.pin_source}>
                      {matches ? "Matches" : "Does not match"} ({series.files.length} {series.files.length === 1 ? "file" : "files"})
                    </td>
                    <td className="py-3">{fmtDate(series.downloaded_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <h3 className="mt-10 text-xl font-semibold">How dollars are adjusted for inflation</h3>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          Each year's dollars are multiplied by that year's factor, which is the 2017 average of the price index divided by that year's average.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="text-left text-sm tabular-nums">
            <thead className="text-[var(--color-muted)]">
              <tr>
                <th className="py-1 pr-8 font-normal">Year</th>
                <th className="py-1 pr-8 font-normal">Price index, yearly average</th>
                <th className="py-1 font-normal">Factor to 2017 dollars</th>
              </tr>
            </thead>
            <tbody>
              {data.cpi.map((row) => (
                <tr key={row.year} className="border-t border-[var(--color-border)]">
                  <td className="py-1 pr-8">{row.year}</td>
                  <td className="py-1 pr-8">{row.cpi_avg.toFixed(3)}</td>
                  <td className="py-1">{row.factor_to_base_year.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={cardClass}>
        <h3 className="text-xl font-semibold">What each measure means</h3>
        <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm md:grid-cols-[14rem_1fr]">
          {MEASURES.map(([term, meaning]) => (
            <div key={term} className="contents">
              <dt className="font-semibold">{term}</dt>
              <dd className="text-[var(--color-muted)]">{meaning}</dd>
            </div>
          ))}
        </dl>

        <h3 className="mt-10 text-xl font-semibold">What is checked</h3>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-sm">
          {CHECKS.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>

        <h3 className="mt-10 text-xl font-semibold">Download the tables</h3>
        <p className="mt-2 text-sm text-[var(--color-muted)]">Every table behind the charts, as CSV.</p>
        <ul className="mt-3 grid gap-1 text-sm md:grid-cols-2">
          {Object.entries(data.meta.files)
            .filter(([path]) => path.startsWith("exports/csv/"))
            .map(([path, file]) => (
              <li key={path}>
                <a href={`${import.meta.env.BASE_URL}${path}`} className="text-[var(--color-accent)] underline-offset-2 hover:underline">
                  {path.split("/").pop()}
                </a>{" "}
                <span className="text-[var(--color-muted)]">{fmtBytes(file.bytes)}</span>
              </li>
            ))}
        </ul>
      </section>

      <section className={cardClass}>
        <AskCatalog />
      </section>
    </div>
  );
}
