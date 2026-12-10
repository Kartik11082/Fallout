// How the dashboard words a change. Counts and dollars change in percent, rates in points.

import { fmtRate } from "../data/format";

export type Unit = "percent" | "points";

/** 0.005 = 0.5% or 0.5 points: anything smaller is no change worth naming. */
const BARELY = 0.005;

/** The change between two values: a share of the first for "percent", a difference for "points". */
export const change = (before: number, after: number, unit: Unit): number =>
  unit === "points" ? after - before : after / before - 1;

export const barely = (value: number): boolean => Math.abs(value) < BARELY;

const points = (value: number): string => {
  const rounded = Math.round(Math.abs(value) * 100);
  return `${rounded} ${rounded === 1 ? "point" : "points"}`;
};

const size = (value: number, unit: Unit): string => (unit === "points" ? points(value) : fmtRate(Math.abs(value), 0));

/** -0.44 is "fell 44%"; 0.02 is "rose 2%" (or "2 points"); 0.004 is "barely changed". */
export const describeChange = (value: number, unit: Unit): string =>
  barely(value) ? "barely changed" : `${value < 0 ? "fell" : "rose"} ${size(value, unit)}`;

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "the District of Columbia" reads right in a sentence; the other names need no article. */
export const placeName = (name: string): string => (name === "District of Columbia" ? `the ${name}` : name);
