// DuckDB in the browser (ADR 0011). Imported only when the first question runs a query, so
// the page alone never downloads it. The engine is served from this site (no CDN): only the
// "eh" build, which every current browser runs, to keep the deploy small.

import * as duckdb from "@duckdb/duckdb-wasm";
import wasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import workerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import { TABLE } from "./compile";

const PARQUET_URL = `/data/parquet/${TABLE}.parquet`;

export type Row = Record<string, string | number | boolean | null>;

let connection: Promise<duckdb.AsyncDuckDBConnection> | null = null;

async function connect(): Promise<duckdb.AsyncDuckDBConnection> {
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl));
  await db.instantiate(wasmUrl);
  // Sums of whole numbers come back as 64- or 128-bit integers; the page wants numbers
  await db.open({ query: { castBigIntToDouble: true, castDecimalToDouble: true } });

  // The mart is small (one file, under a megabyte): fetch it once and query it in memory
  const response = await fetch(PARQUET_URL);
  if (!response.ok) throw new Error(`${PARQUET_URL}: HTTP ${response.status}`);
  await db.registerFileBuffer(`${TABLE}.parquet`, new Uint8Array(await response.arrayBuffer()));

  const conn = await db.connect();
  await conn.query(`CREATE VIEW ${TABLE} AS SELECT * FROM read_parquet('${TABLE}.parquet')`);
  return conn;
}

/** Run one query and return its rows as plain objects. Starts DuckDB on the first call. */
export async function runQuery(sql: string): Promise<Row[]> {
  connection ??= connect().catch((error: unknown) => {
    connection = null; // let the next question try again
    throw error;
  });
  const table = await (await connection).query(sql);
  return table.toArray().map((row) => row.toJSON() as Row);
}
