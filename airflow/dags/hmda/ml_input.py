"""Gold -> the forecasting job's input file in the lake's ml/ folder (spec 7.1, 7.6).

The SageMaker role may read only the lake's ml/ folder, not Athena, so Airflow
reads the panel mart and writes it there as one Parquet file.

Pure code, like export.py: it asks a `fetch(sql) -> QueryResult` function for rows
and returns {lake_key: bytes}. The DAG passes the real Athena reader and uploads;
tests pass a fake. Same data in, same bytes out.
"""

from collections import Counter

from hmda.export import (
    YEARLY,
    MartExport,
    check_parquet,
    check_rows,
    check_totals,
    count_sql,
    select_sql,
    to_parquet,
)

PANEL_KEY = "ml/forecast/input/state_year.parquet"

# The 50 states, DC and 'OT' (spec D26)
JURISDICTIONS_PER_YEAR = 52

PANEL = MartExport(
    "mart_ml_state_year",
    "year, jurisdiction",
    (
        "year",
        "jurisdiction",
        "applications",
        "originated_amount_real_000s",
        "rate_10y_avg",
        "rate_10y_year_end",
    ),
)

# What the panel must add up to, per year, in mart_yearly_funnel
PANEL_TOTALS = ("applications", "originated_amount_real_000s")


def check_complete(rows: list[dict]) -> None:
    """Fail unless every year has exactly one row per jurisdiction, 52 in all."""
    per_year = Counter(row["year"] for row in rows)
    for year, count in sorted(per_year.items()):
        if count != JURISDICTIONS_PER_YEAR:
            raise ValueError(
                f"{PANEL.table} {year}: {count} rows, expected {JURISDICTIONS_PER_YEAR}"
            )
    keys = Counter((row["year"], row["jurisdiction"]) for row in rows)
    repeated = sorted(key for key, n in keys.items() if n > 1)
    if repeated:
        raise ValueError(f"{PANEL.table}: rows repeated for {repeated}")


def export_forecast_panel(fetch) -> dict[str, bytes]:
    """Read and check the panel, and return {lake_key: parquet bytes}. Writes nothing."""
    panel = fetch(select_sql(PANEL))
    check_rows(PANEL, panel, fetch(count_sql(PANEL)).rows[0]["n"])
    check_complete(panel.rows)
    yearly = fetch(select_sql(YEARLY)).rows
    check_totals(yearly, panel.rows, PANEL.table, columns=PANEL_TOTALS)

    body = to_parquet(PANEL, panel)
    check_parquet(PANEL, panel, body)
    return {PANEL_KEY: body}
