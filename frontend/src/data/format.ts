// Number formatting in one place.

const MISSING = "—";

/** 12056034 -> "12,056,034" */
export const fmtInt = (value: number | null): string =>
  value === null ? MISSING : value.toLocaleString("en-US");

/** 12056034 -> "12.1M" */
export const fmtMillions = (value: number | null): string =>
  value === null ? MISSING : `${(value / 1_000_000).toFixed(1)}M`;

/** A rate stored as a 0-1 fraction: 0.2059 -> "20.6%" */
export const fmtRate = (rate: number | null, digits = 1): string =>
  rate === null || Number.isNaN(rate) ? MISSING : `${(rate * 100).toFixed(digits)}%`;

/** The same, as a whole percent: 0.2059 -> "21%" */
export const fmtPercent = (rate: number): string => fmtRate(rate, 0);

/** HMDA money is in thousands of dollars: 1924816887 -> "$1.92T" */
export const fmtDollars000s = (thousands: number | null): string => {
  if (thousands === null) return MISSING;
  const dollars = thousands * 1000;
  const abs = Math.abs(dollars);
  if (abs >= 1e12) return `$${(dollars / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(dollars / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(dollars / 1e6).toFixed(1)}M`;
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
};

/** 12056034 -> "12.1M"; 872345 -> "872K" */
export const fmtCount = (value: number): string => {
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${Math.round(value / 1e3)}K`;
  return String(Math.round(value));
};

/** Money in thousands of dollars, short: 1924816887 -> "$1.92T"; 120300000 -> "$120B" */
export const fmtMoney000s = (thousands: number): string => {
  if (thousands >= 1e9) return `$${(thousands / 1e9).toFixed(2)}T`;
  if (thousands >= 1e6) return `$${(thousands / 1e6).toFixed(thousands < 1e7 ? 1 : 0)}B`;
  return `$${Math.round(thousands / 1e3)}M`;
};

/** fmtCount and fmtMoney000s for a chart's axis, without needless zeros: "10M", "$1.5T", "$0" */
export const fmtCountTick = (value: number): string => fmtCount(value).replace(".0", "");
export const fmtMoneyTick = (thousands: number): string => {
  if (thousands === 0) return "$0";
  if (thousands >= 1e9) return `$${(thousands / 1e9).toFixed(1)}T`.replace(".0", "");
  return fmtMoney000s(thousands).replace(".0", "");
};
