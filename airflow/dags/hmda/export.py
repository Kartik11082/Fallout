"""Gold marts -> JSON documents for the dashboard.

Pure code: it asks a `fetch(sql) -> list[dict]` function for rows and returns
{filename: json_text}. The DAG passes the real Athena reader; tests pass a fake.
Nothing here uploads anything (that is the export task's job).
"""

import json
from dataclasses import dataclass

SCHEMA_VERSION = 1
GOLD_DATABASE = "hmda_gold"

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


@dataclass(frozen=True)
class MartExport:
    filename: str
    table: str
    order_by: str  # Athena doesn't promise row order: fix it, so output is repeatable
    required_columns: tuple[str, ...]  # the frontend relies on these


YEARLY = MartExport(
    "yearly.json",
    "mart_yearly_funnel",
    "year",
    ("year", *FUNNEL_COLUMNS),
)
STATE_YEAR = MartExport(
    "state_year.json",
    "mart_state_year",
    "year, state_key",
    ("year", "state_key", "state_abbr", "state_name", *FUNNEL_COLUMNS),
)
LOAN_MIX = MartExport(
    "loan_mix.json",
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
)
ERAS = MartExport(
    "eras.json",
    "story_eras",
    "1",  # a single row
    (
        "floor_year",
        "floor_origination_rate",
        "recovery_year",
        "crisis_window_years_loaded",
    ),
)

EXPORTS = (YEARLY, STATE_YEAR, LOAN_MIX, ERAS)


def select_sql(spec: MartExport) -> str:
    return f"SELECT * FROM {GOLD_DATABASE}.{spec.table} ORDER BY {spec.order_by}"


def count_sql(spec: MartExport) -> str:
    return f"SELECT COUNT(*) AS n FROM {GOLD_DATABASE}.{spec.table}"


def check_rows(spec: MartExport, rows: list[dict], expected_count: int) -> None:
    """Fail unless the rows we hold are the whole mart and have the columns we publish."""
    if not rows:
        raise ValueError(f"{spec.table} is empty: nothing to publish")
    missing = set(spec.required_columns) - rows[0].keys()
    if missing:
        raise ValueError(f"{spec.table} has lost columns {sorted(missing)}")
    if len(rows) != expected_count:
        raise ValueError(
            f"{spec.table}: read {len(rows)} rows, but COUNT(*) says {expected_count}"
        )


def _sum_by_year(rows: list[dict]) -> dict[int, dict[str, int]]:
    totals: dict[int, dict[str, int]] = {}
    for row in rows:
        year_totals = totals.setdefault(row["year"], dict.fromkeys(ADDITIVE_COLUMNS, 0))
        for column in ADDITIVE_COLUMNS:
            year_totals[column] += row[column] or 0  # NULL dollars = nothing originated
    return totals


def check_totals(yearly: list[dict], breakdown: list[dict], name: str) -> None:
    """Fail unless a breakdown (states, loan mix) adds up to the yearly rows."""
    expected = _sum_by_year(yearly)
    actual = _sum_by_year(breakdown)
    if expected.keys() != actual.keys():
        raise ValueError(
            f"{name}: years {sorted(actual)} differ from yearly years {sorted(expected)}"
        )
    for year, year_totals in expected.items():
        for column in ADDITIVE_COLUMNS:
            if year_totals[column] != actual[year][column]:
                raise ValueError(
                    f"{name} {year} {column}: rows add up to {actual[year][column]}, "
                    f"yearly says {year_totals[column]}"
                )


def build_document(spec: MartExport, rows: list[dict], years_loaded: list[int]) -> dict:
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


def export_marts(fetch) -> dict[str, str]:
    """Read every mart, check it, and return {filename: json_text}. Writes nothing."""
    rows_by_file: dict[str, list[dict]] = {}
    for spec in EXPORTS:
        rows = fetch(select_sql(spec))
        expected_count = fetch(count_sql(spec))[0]["n"]
        check_rows(spec, rows, expected_count)
        rows_by_file[spec.filename] = rows

    yearly = rows_by_file[YEARLY.filename]
    check_totals(yearly, rows_by_file[STATE_YEAR.filename], "state_year")
    check_totals(yearly, rows_by_file[LOAN_MIX.filename], "loan_mix")

    years_loaded = sorted(row["year"] for row in yearly)
    return {
        spec.filename: to_json(
            build_document(spec, rows_by_file[spec.filename], years_loaded)
        )
        for spec in EXPORTS
    }
