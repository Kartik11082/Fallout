// The best model for each job: forecasting the number of applications, and telling who gets turned down.
import { bestClassifier, bestForecast } from "../dashboard/models";
import { fmtCount, fmtCountTick, fmtPercent } from "../data/format";
import type { Classifier, Forecast } from "../data/types";
import { CalibrationChart } from "./CalibrationChart";
import { Panel } from "./Panel";
import { Section } from "./Section";
import { YearChart } from "./YearChart";

/** The first and last year of a chart: the models' charts show every year in color. */
const allYears = (points: { year: number }[]): [number, number] => [points[0].year, points[points.length - 1].year];

export function BestForecast({ forecast }: { forecast: Forecast }) {
  const best = bestForecast(forecast);
  if (best === null) return null;
  return (
    <Section id="forecast" question="Can a model predict next year’s applications?" conclusion={best.conclusion}>
      <Panel
        title={`${best.name}, one year ahead`}
        subtitle="Applications nationwide. Each forecast used only earlier years. Dotted line: the forecast."
        className="lg:col-span-12"
      >
        <YearChart
          points={best.points}
          series={[
            { key: "forecast", name: "Forecast", color: "var(--color-later)", kind: "dotted" },
            { key: "actual", name: "What happened", color: "var(--color-series-1)", kind: "line" },
          ]}
          years={allYears(best.points)}
          format={fmtCount}
          formatTick={fmtCountTick}
          note={(year) => `The forecast was ${best.misses.get(year)}`}
        />
      </Panel>
    </Section>
  );
}

export function BestClassifier({ classifier }: { classifier: Classifier }) {
  const best = bestClassifier(classifier.drift, classifier.selection);
  if (best === null) return null;
  const [, latest] = allYears(best.points);
  return (
    <Section id="classifier" question="Can a model tell who gets turned down?" conclusion={best.conclusion}>
      <Panel
        title={`How often ${best.name.toLowerCase()} picks the right one of two`}
        subtitle="Trained each year on the year before. The axis starts at 50%, which is guessing."
        className="lg:col-span-7"
      >
        <YearChart
          points={best.points}
          series={[{ key: "value", name: "Picked the right one", color: "var(--color-series-1)", kind: "line" }]}
          years={allYears(best.points)}
          format={fmtPercent}
          formatTick={fmtPercent}
          floor={0.5}
        />
      </Panel>
      <Panel
        title={`Share turned down, by the chance it gave, ${latest}`}
        subtitle="Dashed line: where its chances are exactly right."
        className="lg:col-span-5"
      >
        <CalibrationChart
          lines={[
            {
              name: best.name,
              color: "var(--color-series-1)",
              rows: classifier.calibration.filter((row) => row.experiment === "B" && row.year === latest),
            },
          ]}
        />
      </Panel>
    </Section>
  );
}
