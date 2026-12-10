// The SQL templates against a small Parquet fixture (spec 12, "Ask tests"), run with
// DuckDB for Node: the same engine the browser runs, with no AWS and no Jev call.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileState } from "./compile";
import { completeState, registry, stateProblems } from "./registry";

// year, state, loan type, purpose, applications, decided, originations, approvals,
// denials, purchased, preapprovals denied (7), approved not accepted (8), $000s, real $000s
const ROWS = [
  [2016, "TX", 1, 1, 100, 80, 60, 64, 16, 5, 2, 1, 6000, 6100],
  [2016, "TX", 2, 3, 50, 40, 30, 32, 8, 0, 0, 0, 3000, 3050],
  [2016, "CA", 1, 1, 200, 160, 100, 110, 50, 10, 4, 2, 20000, 20300],
  [2016, "NA", 1, 1, 10, 10, 5, 5, 5, 0, 0, 0, 500, 508],
  [2017, "TX", 1, 1, 120, 100, 80, 85, 15, 6, 3, 1, 8000, 8000],
  [2017, "TX", 2, 3, 40, 30, 20, 22, 8, 0, 0, 0, 2000, 2000],
  [2017, "CA", 1, 1, 180, 150, 90, 100, 50, 9, 2, 2, 18000, 18000],
  [2017, "CA", 2, 3, 20, 20, 10, 12, 8, 0, 0, 0, 1000, 1000],
  [2017, "PR", 1, 1, 5, 5, 3, 3, 2, 0, 0, 0, 300, 300], // a territory: national, never ranked
  [2017, "NA", 2, 3, 15, 10, 5, 6, 4, 0, 0, 0, 400, 400], // no state reported: national only
] as const;

const STATE = { TX: ["48", "Texas"], CA: ["06", "California"], PR: ["72", "Puerto Rico"], NA: ["NA", "Unknown"] };
const LOAN_TYPE = { 1: ["Conventional", false], 2: ["FHA", true] } as const;
const LOAN_PURPOSE = { 1: "Home purchase", 3: "Refinancing" } as const;

const fixtureSql = (): string => {
  const values = ROWS.map(([year, state, type, purpose, ...counts]) => {
    const [key, name] = STATE[state];
    const [typeLabel, government] = LOAN_TYPE[type];
    return `(${year}, '${key}', '${state}', '${name}', ${type}, '${typeLabel}', ${government}, ${purpose}, '${LOAN_PURPOSE[purpose]}', ${counts.join(", ")})`;
  });
  return `CREATE TABLE fixture AS SELECT
      CAST(year AS INTEGER) AS year, state_key, state_abbr, state_name,
      CAST(loan_type_code AS INTEGER) AS loan_type_code, loan_type_label, is_government_backed,
      CAST(loan_purpose_code AS INTEGER) AS loan_purpose_code, loan_purpose_label,
      CAST(applications AS BIGINT) AS applications, CAST(decided_applications AS BIGINT) AS decided_applications,
      CAST(originations AS BIGINT) AS originations, CAST(approvals AS BIGINT) AS approvals,
      CAST(denials AS BIGINT) AS denials, CAST(purchased_loans AS BIGINT) AS purchased_loans,
      CAST(preapproval_requests_denied AS BIGINT) AS preapproval_requests_denied,
      CAST(preapproval_requests_approved_not_accepted AS BIGINT) AS preapproval_requests_approved_not_accepted,
      CAST(originated_amount_000s AS BIGINT) AS originated_amount_000s,
      CAST(originated_amount_real_000s AS DOUBLE) AS originated_amount_real_000s
    FROM (VALUES ${values.join(",\n")}) AS t(year, state_key, state_abbr, state_name,
      loan_type_code, loan_type_label, is_government_backed, loan_purpose_code, loan_purpose_label,
      applications, decided_applications, originations, approvals, denials, purchased_loans,
      preapproval_requests_denied, preapproval_requests_approved_not_accepted,
      originated_amount_000s, originated_amount_real_000s)`;
};

let folder: string;
let connection: DuckDBConnection;

beforeAll(async () => {
  // Written to Parquet and read back, as the browser reads the exported file
  folder = mkdtempSync(join(tmpdir(), "ask-fixture-"));
  const parquet = join(folder, "mart_state_loan_mix.parquet").replaceAll("\\", "/");
  connection = await (await DuckDBInstance.create(":memory:")).connect();
  await connection.run(fixtureSql());
  await connection.run(`COPY fixture TO '${parquet}' (FORMAT parquet)`);
  await connection.run(`CREATE VIEW mart_state_loan_mix AS SELECT * FROM read_parquet('${parquet}')`);
});

afterAll(() => {
  connection?.closeSync();
  rmSync(folder, { recursive: true, force: true });
});

/** Run the SQL for a question; DuckDB's 128-bit sums arrive as BigInt, so make them numbers. */
const answer = async (fn: string, stated: Record<string, string>): Promise<Record<string, unknown>[]> => {
  const state = completeState(fn, stated);
  expect(stateProblems(state)).toEqual([]);
  const [query] = compileState(state);
  if (query === undefined) throw new Error(`${fn} has no SQL`);
  const reader = await connection.runAndReadAll(query.sql);
  return reader
    .getRowObjectsJS()
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v])));
};

describe("show_trend", () => {
  it("adds up every row, territories and unknown state included, as the yearly funnel does", async () => {
    expect(await answer("show_trend", { metric: "denial_rate", start_year: "2016" })).toEqual([
      { year: 2016, value: 79 / 290 },
      { year: 2017, value: 87 / 315 },
    ]);
  });

  it("filters to one state, loan type and purpose", async () => {
    expect(await answer("show_trend", { metric: "applications", state: "TX", loan_type: "fha", loan_purpose: "refinancing" })).toEqual([
      { year: 2016, value: 50 },
      { year: 2017, value: 40 },
    ]);
  });
});

describe("rank_states", () => {
  it("ranks only the 50 states and DC", async () => {
    expect(await answer("rank_states", { metric: "applications" })).toEqual([
      { state_abbr: "CA", state_name: "California", value: 200 },
      { state_abbr: "TX", state_name: "Texas", value: 160 },
    ]);
  });

  it("can rank lowest first, over a range of years, and limit the rows", async () => {
    expect(await answer("rank_states", { metric: "applications", start_year: "2016", order: "lowest", top_n: "5" })).toEqual([
      { state_abbr: "TX", state_name: "Texas", value: 310 },
      { state_abbr: "CA", state_name: "California", value: 400 },
    ]);
  });
});

describe("compare", () => {
  it("two states, recomputing each rate from its own counts", async () => {
    expect(await answer("compare", { metric: "denial_rate", item_a: "state:TX", item_b: "state:CA", start_year: "2017" })).toEqual([
      { item: "California", value: 58 / 170 },
      { item: "Texas", value: 23 / 130 },
    ]);
  });

  it("two years, ignoring the year range", async () => {
    expect(await answer("compare", { metric: "originations", item_a: "year:2017", item_b: "year:2016" })).toEqual([
      { item: "2016", value: 195 },
      { item: "2017", value: 208 },
    ]);
  });

  it("two loan types", async () => {
    expect(await answer("compare", { metric: "applications", item_a: "loan_type:fha", item_b: "loan_type:conventional", start_year: "2017" })).toEqual([
      { item: "Conventional", value: 305 },
      { item: "FHA", value: 75 },
    ]);
  });

  it("year by year, when the question covers more than one", async () => {
    expect(await answer("compare", { metric: "applications", item_a: "state:TX", item_b: "state:CA" })).toEqual([
      { year: 2016, item: "California", value: 200 },
      { year: 2016, item: "Texas", value: 150 },
      { year: 2017, item: "California", value: 200 },
      { year: 2017, item: "Texas", value: 160 },
    ]);
  });

  it("for one loan type or one state", async () => {
    const states = { item_a: "state:TX", item_b: "state:CA", start_year: "2017" };
    expect(await answer("compare", { metric: "applications", ...states, loan_type: "fha" })).toEqual([
      { item: "California", value: 20 },
      { item: "Texas", value: 40 },
    ]);
    expect(await answer("compare", { metric: "applications", item_a: "year:2016", item_b: "year:2017", state: "TX" })).toEqual([
      { item: "2016", value: 150 },
      { item: "2017", value: 160 },
    ]);
  });
});

describe("single_value", () => {
  it("one state in one year", async () => {
    expect(await answer("single_value", { metric: "originations", state: "TX" })).toEqual([{ value: 100 }]);
  });

  it("real dollars for a state, loan type and purpose", async () => {
    expect(await answer("single_value", { metric: "dollars_real", year: "2016", state: "TX", loan_type: "conventional", loan_purpose: "home_purchase" })).toEqual([{ value: 6100 }]);
  });

  it("preapproval requests add codes 7 and 8", async () => {
    expect(await answer("single_value", { metric: "preapproval_requests", year: "2016" })).toEqual([{ value: 9 }]);
  });
});

describe("breakdown", () => {
  it("counts get a share of the total", async () => {
    expect(await answer("breakdown", { metric: "applications", split: "loan_purpose" })).toEqual([
      { item: "Home purchase", value: 305, share: 305 / 380 },
      { item: "Refinancing", value: 75, share: 75 / 380 },
    ]);
  });

  it("rates get no share, and government-backed is split from conventional", async () => {
    expect(await answer("breakdown", { metric: "denial_rate", split: "government_backed" })).toEqual([
      { item: "Conventional", value: 67 / 255 },
      { item: "Government-backed", value: 20 / 60 },
    ]);
  });
});

describe("show_map", () => {
  it("one row per state with data, unknown state left out", async () => {
    expect(await answer("show_map", { metric: "origination_rate", year: "2016" })).toEqual([
      { state_key: "06", state_abbr: "CA", state_name: "California", value: 0.5 },
      { state_key: "48", state_abbr: "TX", state_name: "Texas", value: 0.6 },
    ]);
  });
});

describe("two measures", () => {
  it("get a query each", () => {
    const state = completeState("compare", { metric: "applications", metric_2: "denials", item_a: "state:TX", item_b: "state:CA" });
    expect(compileState(state).map(({ metric, shape }) => [metric.id, shape])).toEqual([
      ["applications", "lines"],
      ["denial_rate", "lines"],
    ]);
  });
});

describe("every metric in every function", () => {
  const STATED: Record<string, Record<string, string>> = {
    show_trend: {},
    rank_states: {},
    compare: { item_a: "state:TX", item_b: "state:CA" },
    single_value: {},
    breakdown: { split: "loan_type" },
    show_map: {},
  };

  it("compiles to SQL DuckDB runs", async () => {
    for (const [fn, stated] of Object.entries(STATED)) {
      for (const metric of registry.metrics) {
        await expect(answer(fn, { ...stated, metric: metric.id }), `${fn} ${metric.id}`).resolves.toBeInstanceOf(Array);
      }
    }
  });

  it("draws no data for define_term and reset_view", () => {
    expect(compileState(completeState("define_term", { term: "denial_rate" }))).toEqual([]);
    expect(compileState(completeState("reset_view", {}))).toEqual([]);
  });
});
