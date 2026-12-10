// Everything else that was tried: the other models, the aging of the 2007 rules, and why
// fewer people were turned down.
import { useState } from "react";
import { classifiersCompared, denialSplit, forecastsCompared, oldRules } from "../dashboard/models";
import type { Horizon } from "../data/forecast";
import { fmtCount, fmtCountTick, fmtMoney000s, fmtMoneyTick, fmtPercent } from "../data/format";
import type { Classifier, ClassifierPoolSwapRow, Forecast, ForecastTarget } from "../data/types";
import { CalibrationChart } from "./CalibrationChart";
import { ForecastChart, RateEffectChart, ScoreBars } from "./ForecastCharts";
import { Legend } from "./Legend";
import { Panel } from "./Panel";
import { Section } from "./Section";
import { Segments } from "./Segments";
import { SplitBar } from "./SplitBar";
import { TrialsChart } from "./TrialsChart";
import { YearChart } from "./YearChart";

/** The four forecasting models, for what the visitor picks. */
export function OtherForecasts({ forecast }: { forecast: Forecast }) {
  const [target, setTarget] = useState<ForecastTarget>("applications");
  const [years, setYears] = useState<"1" | "3">("1"); // how far ahead
  const horizon = Number(years) as Horizon;
  const { conclusion, charts, scores, rates } = forecastsCompared(forecast, target, horizon);
  const [format, formatTick] = target === "applications" ? [fmtCount, fmtCountTick] : [fmtMoney000s, fmtMoneyTick];

  return (
    <Section id="other-forecasts" question="Did other models forecast better?" conclusion={conclusion}>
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
      <p className="text-[15px] text-[var(--color-muted)] lg:col-span-12">Solid line: what happened nationwide. Dotted line: the forecast.</p>
      {charts.map(({ name, about, points, misses }) => (
        <Panel key={name} title={name} subtitle={about} className="lg:col-span-6">
          <ForecastChart points={points} misses={misses} format={format} formatTick={formatTick} height={210} />
        </Panel>
      ))}
      <Panel
        title="Whose misses were smallest?"
        subtitle="Across all states, against repeating the last known number. A shorter bar is better."
        className={rates ? "lg:col-span-6" : "lg:col-span-12"}
      >
        <ScoreBars scores={scores} />
      </Panel>
      {rates ? (
        <Panel title="What the interest rate model learned" subtitle={rates.subtitle} className="lg:col-span-6">
          <RateEffectChart points={rates.points} />
        </Panel>
      ) : null}
    </Section>
  );
}

export function OtherClassifiers({ classifier }: { classifier: Classifier }) {
  const { conclusion, kinds, tried } = classifiersCompared(classifier.selection);
  return (
    <Section id="other-classifiers" question="Did other models spot turned-down applications better?" conclusion={conclusion}>
      <Panel
        title={`All ${tried.length} versions tried`}
        subtitle="One dot each, further left is better. The blue dot is the one used. Point at a dot for its settings."
        className="lg:col-span-12"
      >
        <TrialsChart kinds={kinds} tried={tried} />
      </Panel>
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
          className="mt-3 min-h-10 self-start rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-[15px]"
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

export function WhyFewerDenials({ poolSwap }: { poolSwap: ClassifierPoolSwapRow[] }) {
  const split = denialSplit(poolSwap);
  if (split === null) return null;
  return (
    <Section id="why-fewer" question="Why were fewer people turned down?" conclusion={split.conclusion}>
      {split.parts.length > 0 ? (
        <Panel
          title="The change since 2007, in two parts"
          subtitle="The first part is what a model of 2007’s decisions expects for the latest applicants."
          className="lg:col-span-12"
        >
          <SplitBar parts={split.parts} />
        </Panel>
      ) : null}
    </Section>
  );
}
