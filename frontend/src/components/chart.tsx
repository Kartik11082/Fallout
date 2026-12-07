// Building blocks every story tab uses: the chapter header, a headline number, a chart
// card, and the numbers behind a chart as a plain table.
import type { ReactNode } from "react";
import { cardClass, tileClass } from "./styles";

/** The chapter's headline sentence and its lede, built from the data by the tab. The title
 *  keeps room for two lines and the lede for three, so a new year range that makes the
 *  text wrap differently doesn't push the charts down. */
export function TabHeader({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <header className="max-w-[58rem]">
      <p className="text-sm text-[var(--color-muted)]">Chapter {number}</p>
      <h2 className="mt-1 min-h-[2.5em] text-3xl font-semibold leading-tight">{title}</h2>
      <div className="mt-3 min-h-[5.25rem] text-base leading-7">{children}</div>
    </header>
  );
}

/** One number the chapter rests on. The value stays in the text ink, never a series color. */
export function HeadlineNumber({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className={tileClass}>
      <p className="text-sm text-[var(--color-muted)]">{label}</p>
      <p className="mt-1 text-3xl font-semibold">{value}</p>
      <p className="mt-1 text-xs leading-5 text-[var(--color-muted)]">{note}</p>
    </div>
  );
}

export interface TableColumn<Row> {
  label: string;
  value: (row: Row) => string;
}

/** The numbers behind a chart, behind a "Show the numbers" toggle. */
function NumbersTable<Row>({ columns, rows }: { columns: TableColumn<Row>[]; rows: Row[] }) {
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-[var(--color-accent)]">Show the numbers</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <thead className="text-[var(--color-muted)]">
            <tr>
              {columns.map((column) => (
                <th key={column.label} className="py-1 pr-6 font-normal">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-[var(--color-border)]">
                {columns.map((column) => (
                  <td key={column.label} className="py-1 pr-6">
                    {column.value(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** A chart with its title, what it measures, a legend row, and its numbers. */
export function ChartCard<Row>({
  title,
  subtitle,
  legend,
  height,
  columns,
  rows,
  children,
}: {
  title: string;
  subtitle: string;
  legend?: { label: string; color: string }[]; // two or more series: always a legend
  height: number;
  columns: TableColumn<Row>[];
  rows: Row[];
  children: ReactNode;
}) {
  return (
    <section className={cardClass}>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-[var(--color-muted)]">{subtitle}</p>
      {legend ? (
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-[var(--color-muted)]">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: item.color }} />
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-4" style={{ height }}>
        {rows.length >= 2 ? (
          children
        ) : (
          <p className="flex h-full items-center justify-center rounded-lg border border-dashed border-[var(--color-border)] text-sm text-[var(--color-muted)]">
            Pick a range of at least two years to draw this chart.
          </p>
        )}
      </div>
      <NumbersTable columns={columns} rows={rows} />
    </section>
  );
}
