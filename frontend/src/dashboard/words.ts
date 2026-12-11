// How the dashboard words a change. Counts and dollars change in percent, rates in points.

import { fmtPercent } from "../data/format";

export type Unit = "percent" | "points";

/** 0.005 = 0.5% or 0.5 points: anything smaller is no change worth naming. */
const BARELY = 0.005;

/** The change between two values: a share of the first for "percent", a difference for "points". */
export const change = (before: number, after: number, unit: Unit): number =>
  unit === "points" ? after - before : after / before - 1;

export const barely = (value: number): boolean => Math.abs(value) < BARELY;

export const points = (value: number): string => {
  const rounded = Math.round(Math.abs(value) * 100);
  return `${rounded} ${rounded === 1 ? "point" : "points"}`;
};

/** What a section's charts add up to: the short answer to its question, and the numbers behind it. */
export interface Conclusion {
  answer: string;
  detail: string;
}

const size = (value: number, unit: Unit): string => (unit === "points" ? points(value) : fmtPercent(Math.abs(value)));

/** -0.44 is "fell 44%"; 0.02 is "rose 2%" (or "2 points"); 0.004 is "barely changed". */
export const describeChange = (value: number, unit: Unit): string =>
  barely(value) ? "barely changed" : `${value < 0 ? "fell" : "rose"} ${size(value, unit)}`;

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** -0.44 is "−44%"; 0.02 is "+2%" (or "+2 points"); 0.004 is "0%". */
export const signedChange = (value: number, unit: Unit): string =>
  barely(value) ? size(0, unit) : `${value < 0 ? "−" : "+"}${size(value, unit)}`;

/** " in Florida", for the middle of a sentence; nothing for the whole country. */
export const inPlace = (stateName: string | undefined): string => {
  if (stateName === undefined) return "";
  return ` in ${stateName === "District of Columbia" ? "the " : ""}${stateName}`;
};
