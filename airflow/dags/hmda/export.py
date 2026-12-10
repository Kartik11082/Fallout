"""Gold marts -> the published data files: JSON for the page, Parquet for DuckDB,
CSV for download.

Pure code: it asks a `fetch(sql) -> QueryResult` function for rows and column types
and returns {site_path: bytes}. The DAG passes the real Athena reader; tests pass a
fake. Nothing here uploads anything (that is publish.py's job).

Same data in, same bytes out, for every format: no timestamps inside the files,
so meta.json's sha256 changes only when the data does.
"""

import csv
import datetime as dt
import io
import json
import math
from dataclasses import dataclass

import pyarrow as pa
import pyarrow.parquet as pq

from hmda.athena import QueryResult

SCHEMA_VERSION = 1
GOLD_DATABASE = "hmda_gold"

# Site paths (keys in the site bucket)
DATA_PREFIX = "data/"
PARQUET_PREFIX = "data/parquet/"  # under data/, so the /data/* invalidation covers it
CSV_PREFIX = "exports/csv/"

# Columns that macros/funnel.sql puts on every funnel mart
FUNNEL_COLUMNS = (
    "lar_records",
    "applications",
    "decided_applications",
    "originations",
    "approvals",
    "denials",
    "approved_not_accepted",
    "withdrawn",
    "incomplete",
    "purchased_loans",
    "preapproval_requests_denied",
    "preapproval_requests_approved_not_accepted",
    "preapproval_applications",
    "preapproval_decided_applications",
    "preapproval_denials",
    "originated_amount_000s",
    "denial_rate",
    "approval_rate",
    "origination_rate",
    "preapproval_application_denial_rate",
    "originated_amount_real_000s",  # funnel_real_dollars()
)

# Counts that must add up: the states of a year, or the loan mix of a year,
# give exactly the yearly row. (Rates can't be summed, so they are not here.)
ADDITIVE_COLUMNS = (
    "lar_records",
    "applications",
    "decided_applications",
    "originations",
    "denials",
    "originated_amount_000s",
)
# Doubles add up too, but summed in another order they differ in the last bits
FLOAT_ADDITIVE_COLUMNS = ("originated_amount_real_000s",)
FLOAT_TOLERANCE = 1e-9  # relative


@dataclass(frozen=True)
class MartExport:
    table: str
    order_by: str  # Athena doesn't promise row order: fix it, so output is repeatable
    required_columns: tuple[str, ...]  # the page, workbooks and Ask rely on these
    json_name: str | None = None  # data/<name> for the React page; None = no JSON
    json_columns: tuple[str, ...] | None = None  # None = every column of the mart
    parquet: bool = False  # data/parquet/<table>.parquet for the Ask box (D44)
    # Every mart gets exports/csv/<table>.csv


YEARLY = MartExport(
    "mart_yearly_funnel",
    "year",
    ("year", *FUNNEL_COLUMNS),
    json_name="yearly.json",
    parquet=True,
)
STATE_YEAR = MartExport(
    "mart_state_year",
    "year, state_key",
    ("year", "state_key", "state_abbr", "state_name", *FUNNEL_COLUMNS),
    json_name="state_year.json",
    parquet=True,
)
LOAN_MIX = MartExport(
    "mart_loan_mix",
    "year, loan_type_code, loan_purpose_code",
    (
        "year",
        "loan_type_code",
        "loan_purpose_code",
        "loan_type_label",
        "is_government_backed",
        "loan_purpose_label",
        *FUNNEL_COLUMNS,
    ),
    json_name="loan_mix.json",
    parquet=True,
)
STATE_LOAN_MIX = MartExport(
    "mart_state_loan_mix",
    "year, state_key, loan_type_code, loan_purpose_code",
    (
        "year",
        "state_key",
        "state_abbr",
        "state_name",
        "loan_type_code",
        "loan_purpose_code",
        "loan_type_label",
        "is_government_backed",
        "loan_purpose_label",
        *FUNNEL_COLUMNS,
    ),
    json_name="state_loan_mix.json",
    json_columns=(  # what the page reads, so visitors don't download the rest
        "year",
        "state_key",
        "loan_purpose_code",
        "is_government_backed",
        "originations",
        "originated_amount_real_000s",
    ),
    parquet=True,
)
ERAS = MartExport(
    "story_eras",
    "1",  # a single row
    (
        "trough_year",
        "dollar_recovery_year",
        "volume_recovery",
    ),
    json_name="eras.json",
)
RATES = MartExport(
    "mart_rates_year",
    "year",
    ("year", "rate_10y_avg", "rate_10y_year_end", "rate_10y_yoy_change"),
    json_name="rates.json",
)
CPI = MartExport(
    "mart_cpi_year",
    "year",
    ("year", "cpi_avg", "base_year", "factor_to_base_year"),
    json_name="cpi.json",
)
APPLICANT_PROFILE = MartExport(
    "mart_applicant_profile",
    "year, income_band_order, loan_band_order",
    (
        "year",
        "income_band_order",
        "income_band",
        "loan_band_order",
        "loan_band",
        "applications",
        "denial_rate",
        "loan_to_income",
    ),
    json_name="applicant_profile.json",
)
LENDER_CONCENTRATION = MartExport(
    "mart_lender_concentration",
    "year, row_order",
    (
        "year",
        "row_order",
        "row_kind",
        "parent_lender_name",
        "applications",
        "application_share",
        "cumulative_application_share",
    ),
    json_name="lender_concentration.json",
)
DENIAL_DECOMPOSITION = MartExport(
    "mart_denial_decomposition",
    "year, loan_type_code, loan_purpose_code",
    (
        "year",
        "loan_type_code",
        "loan_purpose_code",
        "denial_rate",
        "mix_effect",
        "within_effect",
    ),
    json_name="denial_decomposition.json",
)

EXPORTS = (
    YEARLY,
    STATE_YEAR,
    LOAN_MIX,
    STATE_LOAN_MIX,
    ERAS,
    RATES,
    CPI,
    APPLICANT_PROFILE,
    LENDER_CONCENTRATION,
    DENIAL_DECOMPOSITION,
)


def select_sql(spec: MartExport) -> str:
    return f"SELECT * FROM {GOLD_DATABASE}.{spec.table} ORDER BY {spec.order_by}"


def count_sql(spec: MartExport) -> str:
    return f"SELECT COUNT(*) AS n FROM {GOLD_DATABASE}.{spec.table}"


# ---------- checks ----------


def check_rows(spec: MartExport, result: QueryResult, expected_count: int) -> None:
    """Fail unless the rows we hold are the whole mart, have the columns we publish,
    and hold no NaN or Infinity (JSON refuses them; CSV and Parquet would not)."""
    rows = result.rows
    if not rows:
        raise ValueError(f"{spec.table} is empty: nothing to publish")
    missing = set(spec.required_columns) - {name for name, _ in result.columns}
    if missing:
        raise ValueError(f"{spec.table} has lost columns {sorted(missing)}")
    if len(rows) != expected_count:
        raise ValueError(
            f"{spec.table}: read {len(rows)} rows, but COUNT(*) says {expected_count}"
        )
    for row in rows:
        for name, value in row.items():
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError(f"{spec.table}.{name} holds {value}")


def _sum_by_year(rows: list[dict], columns: tuple[str, ...]) -> dict[int, dict]:
    totals: dict[int, dict] = {}
    for row in rows:
        year_totals = totals.setdefault(row["year"], dict.fromkeys(columns, 0))
        for column in columns:
            year_totals[column] += row[column] or 0  # NULL dollars = nothing originated
    return totals


def check_totals(
    yearly: list[dict],
    breakdown: list[dict],
    name: str,
    columns: tuple[str, ...] = ADDITIVE_COLUMNS + FLOAT_ADDITIVE_COLUMNS,
) -> None:
    """Fail unless a breakdown (states, loan mix) adds up to the yearly rows:
    counts exactly, Real Dollars within FLOAT_TOLERANCE. `columns` picks which
    columns are compared, for a breakdown that carries only some of them."""
    expected = _sum_by_year(yearly, columns)
    actual = _sum_by_year(breakdown, columns)
    if expected.keys() != actual.keys():
        raise ValueError(
            f"{name}: years {sorted(actual)} differ from yearly years {sorted(expected)}"
        )
    for year, year_totals in expected.items():
        for column in columns:
            want, got = year_totals[column], actual[year][column]
            if column in FLOAT_ADDITIVE_COLUMNS:
                ok = math.isclose(got, want, rel_tol=FLOAT_TOLERANCE)
            else:
                ok = got == want
            if not ok:
                raise ValueError(
                    f"{name} {year} {column}: rows add up to {got}, yearly says {want}"
                )


# ---------- JSON (React page) ----------


def build_document(spec: MartExport, rows: list[dict], years_loaded: list[int]) -> dict:
    if spec.json_columns is not None:
        rows = [{name: row[name] for name in spec.json_columns} for row in rows]
    # No timestamp here: same data in, same bytes out. meta.json carries generated_at
    return {
        "schema_version": SCHEMA_VERSION,
        "table": spec.table,
        "years_loaded": years_loaded,
        "rows": rows,
    }


def to_json(document: dict) -> str:
    # allow_nan=False raises on NaN/Infinity, which browsers can't parse. NULL is fine: null
    return json.dumps(document, separators=(",", ":"), allow_nan=False)


# ---------- CSV (download) ----------


def _csv_cell(value) -> str:
    if value is None:
        return ""  # an empty field means NULL
    if isinstance(value, bool):  # before int: bool is a kind of int
        return "true" if value else "false"
    if isinstance(value, float):
        return repr(value)  # the shortest text that reads back as the same double
    return str(value)


def to_csv(result: QueryResult) -> bytes:
    """UTF-8, no BOM, header row, columns in mart order, "\\n" line ends."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow([name for name, _ in result.columns])
    for row in result.rows:
        writer.writerow([_csv_cell(row[name]) for name, _ in result.columns])
    return out.getvalue().encode("utf-8")


def check_csv(spec: MartExport, result: QueryResult, body: bytes) -> None:
    """Read the CSV back: same header, same number of rows, same number of fields."""
    lines = list(csv.reader(io.StringIO(body.decode("utf-8"))))
    header, data = lines[0], lines[1:]
    if header != [name for name, _ in result.columns]:
        raise ValueError(f"{spec.table}.csv: header reads back as {header}")
    if len(data) != len(result.rows):
        raise ValueError(
            f"{spec.table}.csv: {len(data)} rows read back, {len(result.rows)} written"
        )
    if any(len(line) != len(header) for line in data):
        raise ValueError(f"{spec.table}.csv: a row reads back with the wrong width")


# ---------- Parquet (DuckDB in the browser) ----------

# Athena type -> Arrow type. Anything else fails loudly, rather than being guessed
_ARROW_TYPES = {
    "tinyint": pa.int8(),
    "smallint": pa.int16(),
    "integer": pa.int32(),
    "bigint": pa.int64(),
    "real": pa.float32(),
    "float": pa.float32(),
    "double": pa.float64(),
    "boolean": pa.bool_(),
    "varchar": pa.string(),
    "date": pa.date32(),
}


def arrow_schema(spec: MartExport, result: QueryResult) -> pa.Schema:
    fields = []
    for name, athena_type in result.columns:
        if athena_type not in _ARROW_TYPES:
            raise ValueError(
                f"{spec.table}.{name}: no Parquet type for Athena type {athena_type!r}"
            )
        fields.append(pa.field(name, _ARROW_TYPES[athena_type]))
    return pa.schema(fields)


def _arrow_rows(result: QueryResult) -> list[dict]:
    """Athena dates arrive as "2017-12-29" text: Arrow's date32 wants a date."""
    dates = [name for name, athena_type in result.columns if athena_type == "date"]
    if not dates:
        return result.rows
    rows = []
    for row in result.rows:
        row = dict(row)
        for name in dates:
            if row[name] is not None:
                row[name] = dt.date.fromisoformat(row[name])
        rows.append(row)
    return rows


def to_parquet(spec: MartExport, result: QueryResult) -> bytes:
    # Straight from the rows with an explicit schema: no pandas, so no pandas
    # metadata in the file, and an all-NULL column keeps its real type
    table = pa.Table.from_pylist(_arrow_rows(result), schema=arrow_schema(spec, result))
    out = io.BytesIO()
    pq.write_table(table, out)  # Snappy, which DuckDB-WASM reads
    return out.getvalue()


def check_parquet(spec: MartExport, result: QueryResult, body: bytes) -> None:
    """Read the Parquet back: same schema and exactly the same values."""
    table = pq.read_table(io.BytesIO(body))
    if table.schema != arrow_schema(spec, result):
        raise ValueError(f"{spec.table}.parquet: schema reads back as {table.schema}")
    if table.to_pylist() != _arrow_rows(result):
        raise ValueError(f"{spec.table}.parquet: values read back differently")


# ---------- all of it ----------


def export_marts(fetch) -> dict[str, bytes]:
    """Read every mart once, check it, and return {site_path: bytes}. Writes nothing."""
    results: dict[str, QueryResult] = {}
    for spec in EXPORTS:
        result = fetch(select_sql(spec))
        expected_count = fetch(count_sql(spec)).rows[0]["n"]
        check_rows(spec, result, expected_count)
        results[spec.table] = result

    yearly = results[YEARLY.table].rows
    check_totals(yearly, results[STATE_YEAR.table].rows, "state_year")
    check_totals(yearly, results[LOAN_MIX.table].rows, "loan_mix")
    check_totals(yearly, results[STATE_LOAN_MIX.table].rows, "state_loan_mix")
    years_loaded = sorted(row["year"] for row in yearly)

    files: dict[str, bytes] = {}
    for spec in EXPORTS:
        result = results[spec.table]
        if spec.json_name:
            document = build_document(spec, result.rows, years_loaded)
            files[DATA_PREFIX + spec.json_name] = to_json(document).encode("utf-8")
        if spec.parquet:
            body = to_parquet(spec, result)
            check_parquet(spec, result, body)
            files[f"{PARQUET_PREFIX}{spec.table}.parquet"] = body
        body = to_csv(result)
        check_csv(spec, result, body)
        files[f"{CSV_PREFIX}{spec.table}.csv"] = body
    return files
