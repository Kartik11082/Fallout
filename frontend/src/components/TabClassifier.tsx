// Chapter 7, do the old rules still work? A denial model chosen on 2007 (spec 7.5),
// scored on every later year as it was (A) and retrained each year (B), spec 7.2.
import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import {
  EXPERIMENTS,
  FAMILIES,
  calibrationFor,
  driftSeries,
  familyLabel,
  trialPoints,
  type DriftMetric,
  type DriftPoint,
  type TrialPoint,
} from "../data/classifier";
import { MISSING, fmtInt, fmtRate } from "../data/format";
import type { Classifier, Meta } from "../data/types";
import { ChartCard, TabHeader } from "./chart";
import { axisLine, axisTick, gridStroke, tooltipItemStyle, tooltipStyle } from "./styles";
import { Choice, Notice } from "./ui";
import { useClassifier } from "./useClassifier";

const [A, B] = EXPERIMENTS;
const CHOSEN_COLOR = "var(--color-ink)";
const TRIAL_COLOR = "var(--color-earlier)";

const score = (value: number | null | undefined) =>
  value === null || value === undefined ? MISSING : value.toFixed(3);

export function TabClassifier({ meta }: { meta: Meta }) {
  const load = useClassifier(meta);
  if (load.status === "loading") return <Notice>Loading the classifier results…</Notice>;
  if (load.status === "error") return <Notice>The classifier results could not be loaded: {load.message}</Notice>;
  if (load.classifier === null) {
    return <Notice>No classifier run has been published yet. This chapter appears after the first one.</Notice>;
  }
  return <ClassifierChapter classifier={load.classifier} />;
}

function ClassifierChapter({ classifier }: { classifier: Classifier }) {
  const auc = driftSeries(classifier.drift, "roc_auc");
  const years = auc.map((point) => point.year);
  const [calibrationYear, setCalibrationYear] = useState(years[years.length - 1]);

  const first = auc[0];
  const last = auc[auc.length - 1];
  // In the first test year both models learned from the same year, so they agree
  const later = auc.slice(1);
  const bAhead = later.filter((point) => point.b > point.a).length;
  const lowestA = auc.reduce((low, point) => (point.a < low.a ? point : low), first);
  const chosen = classifier.selection.find((row) => row.chosen);
  const stamp = classifier.drift[0];

  const title =
    bAhead === later.length
      ? "A model retrained every year beat one frozen in 2007 in every later year"
      : `A model retrained every year beat one frozen in 2007 in ${bAhead} of ${later.length} later years`;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-8 md:px-8">
      <TabHeader number={7} title={title}>
        <p>
          A model learned from {first.year - 1}'s decided applications which ones lenders turned down, then scored every
          later year as it was. Its AUC went from {score(first.a)} in {first.year} to {score(lowestA.a)} in{" "}
          {lowestA.year}, and was {score(last.a)} in {last.year}. Retrained each year on the year before, the same kind
          of model reached {score(last.b)} in {last.year}. AUC is the chance the model ranks a turned-down application
          above an approved one: 0.5 is a coin toss, 1 is perfect.
        </p>
        <p className="mt-2 text-[var(--color-muted)]">
          The model sees ten facts about each application: the loan amount and income in 2017 dollars, loan-to-income,
          the loan's type and purpose, the property, the lien, whether the owner lives there, preapproval and the state.
          Never the applicant's race, ethnicity or sex. Credit scores and debts are not in the records, so no model here
          can see them.
        </p>
      </TabHeader>

      <DriftChart
        metric="roc_auc"
        points={auc}
        title="How well the model ranks applications (AUC)"
        subtitle="Each year's 500,000 sampled decisions, scored by a model that never saw that year. Higher is better."
      />

      <DriftChart
        metric="log_loss"
        points={driftSeries(classifier.drift, "log_loss")}
        title="How far off the predicted chances were (log loss)"
        subtitle="Lower is better. Log loss also falls when denials become rarer, so compare the two lines in the same year, not one line across years."
      />

      <CalibrationChart
        classifier={classifier}
        years={years}
        year={calibrationYear}
        onYearChange={setCalibrationYear}
      />

      <SelectionChart classifier={classifier} />

      <p className="text-xs leading-5 text-[var(--color-muted)]">
        From run {classifier.job}: {chosen ? familyLabel(chosen.family) : stamp?.family}, model version{" "}
        {stamp?.model_version}, code version {stamp?.code_version}. Chosen on 2007 only, by the lowest mean log loss
        over five folds; experiments A and B use its settings unchanged.
      </p>
    </div>
  );
}

/** A against B by test year, for one score. */
function DriftChart({
  metric,
  points,
  title,
  subtitle,
}: {
  metric: DriftMetric;
  points: DriftPoint[];
  title: string;
  subtitle: string;
}) {
  return (
    <ChartCard<DriftPoint>
      title={title}
      subtitle={subtitle}
      legend={EXPERIMENTS.map((experiment) => ({
        label: experiment.label,
        color: experiment.color,
      }))}
      height={280}
      rows={points}
      columns={[
        { label: "Year scored", value: (row) => String(row.year) },
        { label: A.label, value: (row) => score(row.a) },
        { label: B.label, value: (row) => score(row.b) },
        { label: "B learned from", value: (row) => row.bTrainedOn },
        { label: "Share turned down", value: (row) => fmtRate(row.actualRate) },
      ]}
    >
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis dataKey="year" tick={axisTick} axisLine={axisLine} tickLine={false} />
          <YAxis
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            width={48}
            domain={["auto", "auto"]}
            tickFormatter={(value: number) => value.toFixed(2)}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            itemStyle={tooltipItemStyle}
            formatter={(value) => score(Number(value))}
          />
          {metric === "roc_auc" ? <ReferenceLine y={0.5} stroke="var(--color-axis)" strokeDasharray="4 4" /> : null}
          <Line
            dataKey="a"
            name={A.label}
            stroke={A.color}
            strokeWidth={2}
            dot={{ r: 3, fill: A.color }}
            isAnimationActive={false}
          />
          <Line
            dataKey="b"
            name={B.label}
            stroke={B.color}
            strokeWidth={2}
            dot={{ r: 3, fill: B.color }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** Predicted chance against the share actually turned down, per 10-point bin. */
function CalibrationChart({
  classifier,
  years,
  year,
  onYearChange,
}: {
  classifier: Classifier;
  years: number[];
  year: number;
  onYearChange: (year: number) => void;
}) {
  const a = calibrationFor(classifier.calibration, "A", year);
  const b = calibrationFor(classifier.calibration, "B", year);
  const bins = [...new Set([...a, ...b].map((point) => point.bin))].sort((p, q) => parseFloat(p) - parseFloat(q));
  const rows = bins.map((bin) => ({
    bin,
    a: a.find((p) => p.bin === bin),
    b: b.find((p) => p.bin === bin),
  }));
  return (
    <section className="flex flex-col gap-3">
      <div className="text-sm text-[var(--color-muted)]">
        <Choice
          label="Year scored"
          options={years.map((y) => ({ value: y, label: String(y) }))}
          value={year}
          onChange={onYearChange}
        />
      </div>
      <ChartCard<(typeof rows)[number]>
        title={`When the model said a chance of denial, how often were applications turned down? (${year})`}
        subtitle="Applications grouped by their predicted chance, in steps of 10 points. On the dashed line, predictions match what happened; below it, the model expected more denials than there were."
        legend={EXPERIMENTS.map((experiment) => ({
          label: experiment.label,
          color: experiment.color,
        }))}
        height={320}
        rows={rows}
        columns={[
          { label: "Predicted chance", value: (row) => row.bin },
          {
            label: "2007 model: predicted",
            value: (row) => fmtRate(row.a?.predicted ?? null),
          },
          {
            label: "2007 model: turned down",
            value: (row) => fmtRate(row.a?.actual ?? null),
          },
          {
            label: "2007 model: applications",
            value: (row) => fmtInt(row.a?.rows ?? null),
          },
          {
            label: "Retrained: predicted",
            value: (row) => fmtRate(row.b?.predicted ?? null),
          },
          {
            label: "Retrained: turned down",
            value: (row) => fmtRate(row.b?.actual ?? null),
          },
          {
            label: "Retrained: applications",
            value: (row) => fmtInt(row.b?.rows ?? null),
          },
        ]}
      >
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 8, right: 16, bottom: 16, left: 8 }}>
            <CartesianGrid stroke={gridStroke} />
            <XAxis
              type="number"
              dataKey="predicted"
              name="Predicted"
              domain={[0, 1]}
              ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
              tick={axisTick}
              axisLine={axisLine}
              tickLine={false}
              tickFormatter={(value: number) => fmtRate(value, 0)}
              label={{
                value: "Predicted chance of denial",
                position: "insideBottom",
                offset: -8,
                fontSize: 12,
                fill: "var(--color-muted)",
              }}
            />
            <YAxis
              type="number"
              dataKey="actual"
              name="Turned down"
              domain={[0, 1]}
              ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              width={48}
              tickFormatter={(value: number) => fmtRate(value, 0)}
            />
            <ZAxis range={[40, 40]} />
            <ReferenceLine
              segment={[
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ]}
              stroke="var(--color-axis)"
              strokeDasharray="4 4"
            />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              formatter={(value) => fmtRate(Number(value))}
            />
            <Scatter name={A.label} data={a} fill={A.color} line={{ stroke: A.color }} isAnimationActive={false} />
            <Scatter name={B.label} data={b} fill={B.color} line={{ stroke: B.color }} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </ChartCard>
    </section>
  );
}

/** Every candidate of the 2007 search by family, the winner marked (spec 7.5). */
function SelectionChart({ classifier }: { classifier: Classifier }) {
  const trials = trialPoints(classifier.selection);
  const chosen = trials.filter((trial) => trial.chosen);
  const others = trials.filter((trial) => !trial.chosen);
  const baseRate = trials.find((trial) => trial.family === "base_rate");
  const bests = FAMILIES.map((family) =>
    trials.find((trial) => trial.family === family.id && trial.bestInFamily),
  ).filter((trial): trial is TrialPoint => trial !== undefined);
  const winner = chosen[0];
  return (
    <ChartCard<TrialPoint>
      title="How the model was chosen"
      subtitle={`Every setting tried on 2007, scored by log loss over the same five folds (lower is better). The dashed line is the base rate, which predicts the same chance for everyone. ${
        winner ? `${familyLabel(winner.family)} scored lowest and was frozen before any later year was looked at.` : ""
      }`}
      legend={[
        { label: "A setting tried", color: TRIAL_COLOR },
        { label: "Chosen", color: CHOSEN_COLOR },
      ]}
      height={300}
      rows={bests}
      columns={[
        { label: "Family", value: (row) => familyLabel(row.family) },
        {
          label: "Settings tried",
          value: (row) => String(trials.filter((t) => t.family === row.family).length),
        },
        { label: "Best log loss", value: (row) => row.logLoss.toFixed(4) },
        { label: "Best settings", value: (row) => row.settings },
        { label: "Chosen", value: (row) => (row.chosen ? "Yes" : "") },
      ]}
    >
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis
            type="number"
            dataKey="x"
            domain={[-0.5, FAMILIES.length - 0.5]}
            ticks={FAMILIES.map((_, i) => i)}
            tick={axisTick}
            axisLine={axisLine}
            tickLine={false}
            tickFormatter={(value: number) => FAMILIES[value]?.label ?? ""}
          />
          <YAxis
            type="number"
            dataKey="logLoss"
            domain={["auto", "auto"]}
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            width={56}
            tickFormatter={(value: number) => value.toFixed(3)}
          />
          <ZAxis range={[36, 36]} />
          {baseRate ? <ReferenceLine y={baseRate.logLoss} stroke="var(--color-axis)" strokeDasharray="4 4" /> : null}
          <Tooltip contentStyle={tooltipStyle} content={<TrialTooltip />} />
          <Scatter name="A setting tried" data={others} fill={TRIAL_COLOR} isAnimationActive={false} />
          <Scatter name="Chosen" data={chosen} fill={CHOSEN_COLOR} isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

function TrialTooltip({ active, payload }: { active?: boolean; payload?: { payload: TrialPoint }[] }) {
  const trial = active ? payload?.[0]?.payload : undefined;
  if (!trial) return null;
  return (
    <div className="max-w-[22rem] rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs leading-5">
      <p className="font-semibold">
        {familyLabel(trial.family)}
        {trial.chosen ? " (chosen)" : ""}
      </p>
      <p>Log loss {trial.logLoss.toFixed(4)}</p>
      <p className="text-[var(--color-muted)]">{trial.settings}</p>
    </div>
  );
}
