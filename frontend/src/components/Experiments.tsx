// What was tried besides the best models: the other models, and how the 2007 rules aged.
import { useState } from "react";
import { classifiersCompared, forecastsCompared, oldRules } from "../dashboard/models";
import type { Horizon } from "../data/forecast";
import { fmtCount, fmtCountTick, fmtMoney000s, fmtMoneyTick, fmtPercent } from "../data/format";
import type { Classifier, Forecast, ForecastTarget } from "../data/types";
import { CalibrationChart } from "./CalibrationChart";
import { ExpectedChart, ForecastChart } from "./ForecastCharts";
import { Legend } from "./Legend";
import { Panel } from "./Panel";
import { Section } from "./Section";
import { Segments } from "./Segments";
import { YearChart } from "./YearChart";

/** The other forecasting models, for what the visitor picks. */
export function OtherForecasts({ forecast }: { forecast: Forecast }) {
  const [target, setTarget] = useState<ForecastTarget>("applications");
  const [years, setYears] = useState<"1" | "3">("1"); // how far ahead
  const horizon = Number(years) as Horizon;
  const { conclusion, charts } = forecastsCompared(forecast, target, horizon);
  const [format, formatTick] = target === "applications" ? [fmtCount, fmtCountTick] : [fmtMoney000s, fmtMoneyTick];

  return (
    <Section id="other-forecasts" question="Did other models do better?" conclusion={conclusion}>
      <div className="flex flex-wrap gap-x-4 lg:col-span-12">
        <Segments
          label="What to forecast"
          options={[
            { value: "applications", label: "Applications" },
            { value: "originated_amount_real_000s", label: "Money lent" },
          ]}
          value={target}
          onChange={setTarget}
        />
        <Segments
          label="How far ahead"
          options={[
            { value: "1", label: "One year ahead" },
            { value: "3", label: "Three years ahead" },
          ]}
          value={years}
          onChange={setYears}
        />
      </div>
      <p className="text-sm text-[var(--color-muted)] lg:col-span-12">Solid line: what happened nationwide. Dotted line: the forecast.</p>
      {charts.map(({ name, about, points, misses }) => (
        <Panel key={name} title={name} subtitle={about} className="lg:col-span-6">
          <ForecastChart points={points} misses={misses} format={format} formatTick={formatTick} height={210} />
        </Panel>
      ))}
    </Section>
  );
}

export function OtherClassifiers({ classifier }: { classifier: Classifier }) {
  const { conclusion, charts } = classifiersCompared(classifier.selection, classifier.families);
  return (
    <Section id="other-classifiers" question="Did other models do better?" conclusion={conclusion}>
      {charts.length > 0 ? (
        <p className="text-sm text-[var(--color-muted)] lg:col-span-12">
          Share turned down nationwide, each model retrained on the year before. Solid line: what happened. Dotted line: what it expected.
        </p>
      ) : null}
      {charts.map(({ name, about, rates, misses }) => (
        <Panel key={name} title={name} subtitle={about} className="lg:col-span-6">
          <ExpectedChart rates={rates} misses={misses} height={210} />
        </Panel>
      ))}
    </Section>
  );
}

const FROZEN = { key: "frozen", name: "Learned only from 2007", color: "var(--color-series-2)" };
const RETRAINED = { key: "retrained", name: "Retrained on the year before", color: "var(--color-series-1)" };

const fmtError = (value: number) => value.toFixed(2);

export function OldRules({ classifier }: { classifier: Classifier }) {
  const rules = oldRules(classifier.drift);
  const last = rules ? rules.picks[rules.picks.length - 1].year : 0;
  const [year, setYear] = useState(last); // the calibration chart's
  if (rules === null) return null;

  const years: [number, number] = [rules.picks[0].year, last];
  const series = [FROZEN, RETRAINED].map((line) => ({ ...line, kind: "line" as const }));
  const calibration = (experiment: "A" | "B") =>
    classifier.calibration.filter((row) => row.experiment === experiment && row.year === year);

  return (
    <Section id="old-rules" question="Do the 2007 rules still work?" conclusion={rules.conclusion}>
      <div className="lg:col-span-12">
        <Legend items={[FROZEN, RETRAINED]} />
      </div>
      <Panel
        title="How often it picks the right one of two"
        subtitle="Higher is better. The axis starts at 50%, which is guessing."
        className="lg:col-span-6"
      >
        <YearChart points={rules.picks} series={series} years={years} format={fmtPercent} formatTick={fmtPercent} floor={0.5} height={240} />
      </Panel>
      <Panel
        title="How far off its chances were (log loss)"
        subtitle="Lower is better. Compare the two lines, not the years: it also falls when fewer are turned down."
        className="lg:col-span-6"
      >
        <YearChart points={rules.errors} series={series} years={years} format={fmtError} formatTick={fmtError} floor={0.4} height={240} />
      </Panel>
      <Panel
        title={`Share turned down, by the chance it gave, ${year}`}
        subtitle="On the dashed line its chances are exactly right. Below it, fewer were turned down than it expected."
        className="lg:col-span-12"
      >
        <select
          aria-label="Year"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          className="mt-3 min-h-10 self-start rounded-sm border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm"
        >
          {rules.picks.map((point) => (
            <option key={point.year}>{point.year}</option>
          ))}
        </select>
        <CalibrationChart lines={[{ ...FROZEN, rows: calibration("A") }, { ...RETRAINED, rows: calibration("B") }]} />
      </Panel>
    </Section>
  );
}
