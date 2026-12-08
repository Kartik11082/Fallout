"""Gold -> the ML jobs' input files in the lake's ml/ folder (spec 7.1, 7.2, 7.6).

The SageMaker role may read only the lake's ml/ folder, not Athena, so Airflow
puts the inputs there: the forecast panel as one Parquet file, and the denial
classifier's loan-level sample as one Athena UNLOAD per year.

Pure code, like export.py: it asks a `fetch(sql) -> QueryResult` function for rows
and returns {lake_key: bytes}. The DAG passes the real Athena reader and uploads;
tests pass a fake. Same data in, same bytes out.
"""

import hashlib
import io
import json
from collections import Counter

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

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


# --- The denial classifier's training sample (spec 7.2, D25) ---
#
# For each year, 500,000 Decided Applications, stratified by state and outcome in
# proportion, so the sample keeps that year's true Denial Rate. Athena UNLOAD
# writes them as Parquet under SAMPLE_PREFIX/year=<year>/; the DAG deletes that
# folder first, because UNLOAD refuses to write into a folder that has files.

SAMPLE_ROWS_PER_YEAR = 500_000
SAMPLE_PREFIX = "ml/classifier/sample/"
# Written last, after every year passed its checks, so a half-finished run is never
# announced (the same rule as the site's meta.json). The job reads it first.
SAMPLE_MANIFEST_KEY = SAMPLE_PREFIX + "manifest.json"

# Athena's rand() takes no seed, so rows are chosen in the order of a hash. The salt
# plays the part of a seed: the same salt picks the same rows on every run, and
# another salt (S5's audit sample) picks a different, independent set.
SAMPLE_SALT = "train-v1"

# The sample's columns: the only things the classifier can ever see. Race, ethnicity
# and sex are not here (ADR 0007), nor tract, county, MSA or lender identity (D30,
# D57), nor rate_spread, hoepa_status or purchaser_type, which are filled in only
# for loans that were made or sold and would leak the outcome (spec 7.2).
SAMPLE_COLUMNS = (
    "year",
    "row_key",  # the hash rows were chosen by: the job sorts on it, never learns from it
    "denied",  # the target: 1 = Denial, 0 = Approval
    "state_key",
    "loan_type_code",
    "loan_purpose_code",
    "property_type_code",
    "lien_status_code",
    "owner_occupancy_code",
    "preapproval_code",
    "loan_amount_real_000s",
    "income_real_000s",  # null when the income is missing
    "loan_to_income",  # null when the income is missing or zero
)

# The fct_lar_record columns hashed into row_key. Every column the sample is built
# from is here, so two rows can tie on row_key only if they are identical in every
# sample column, and then it doesn't matter which is picked: the sample is the same
# on every run. (2017 has such identical rows; checked 2026-12-08.) The rest only
# spread ties. No Protected Attribute is hashed, so row_key carries none.
ROW_KEY_COLUMNS = (
    "year",
    "state_key",
    "is_denial",
    "loan_type_code",
    "loan_purpose_code",
    "property_type_code",
    "lien_status_code",
    "owner_occupancy_code",
    "preapproval_code",
    "loan_amount_000s",
    "applicant_income_000s",
    "agency_code",
    "respondent_id",
    "county_code",
    "census_tract_number",
    "msamd",
)

# Spec section 11: each year's sample Denial Rate within 0.1 points of the funnel
DENIAL_RATE_TOLERANCE = 0.001

FUNNEL_DENIAL_RATE_SQL = (
    "SELECT year, denial_rate FROM mart_yearly_funnel ORDER BY year"
)


def sample_prefix(year: int) -> str:
    return f"{SAMPLE_PREFIX}year={int(year)}/"


def sample_sql(year: int, bucket: str) -> str:
    """The UNLOAD statement that writes one year's sample."""
    year = int(year)  # keeps anything but digits out of the SQL
    row_key_text = ", ".join(
        f"coalesce(cast(f.{column} AS varchar), '')" for column in ROW_KEY_COLUMNS
    )
    return f"""UNLOAD (
    WITH decided AS (
        SELECT
            f.year,
            xxhash64(to_utf8(concat_ws('|', '{SAMPLE_SALT}', {row_key_text}))) AS row_key,
            cast(f.is_denial AS integer) AS denied,
            f.state_key,
            f.loan_type_code,
            f.loan_purpose_code,
            f.property_type_code,
            f.lien_status_code,
            f.owner_occupancy_code,
            f.preapproval_code,
            f.loan_amount_000s * c.factor_to_base_year AS loan_amount_real_000s,
            f.applicant_income_000s * c.factor_to_base_year AS income_real_000s,
            cast(f.loan_amount_000s AS double) / nullif(f.applicant_income_000s, 0) AS loan_to_income
        FROM fct_lar_record f
        JOIN mart_cpi_year c ON c.year = f.year
        WHERE f.year = {year} AND f.is_decided
    ),
    ranked AS (
        SELECT
            *,
            row_number() OVER (PARTITION BY state_key, denied ORDER BY row_key) AS rn,
            count(*) OVER (PARTITION BY state_key, denied) AS stratum_rows,
            count(*) OVER () AS year_rows
        FROM decided
    )
    SELECT {", ".join(SAMPLE_COLUMNS)}
    FROM ranked
    WHERE rn <= round({SAMPLE_ROWS_PER_YEAR}.0 * stratum_rows / year_rows)
)
TO 's3://{bucket}/{sample_prefix(year)}'
WITH (format = 'PARQUET', compression = 'SNAPPY')"""


def strata_sql(year: int) -> str:
    """How many state-by-outcome strata the year has: each can round by half a row."""
    return f"""SELECT count(*) AS strata FROM (
    SELECT DISTINCT state_key, is_denial
    FROM fct_lar_record
    WHERE year = {int(year)} AND is_decided
)"""


def read_sample_files(bodies: list[bytes]) -> pa.Table:
    """One year's UNLOAD files (in any order) as one table."""
    if not bodies:
        raise ValueError("the sample folder has no files")
    return pa.concat_tables(pq.read_table(io.BytesIO(body)) for body in bodies)


def check_sample_columns(columns: list[str]) -> None:
    """Fail unless the sample holds exactly SAMPLE_COLUMNS: an extra column is how a
    Protected Attribute or an outcome-only field would reach the model."""
    if list(columns) != list(SAMPLE_COLUMNS):
        extra = sorted(set(columns) - set(SAMPLE_COLUMNS))
        missing = sorted(set(SAMPLE_COLUMNS) - set(columns))
        raise ValueError(
            f"sample columns differ from SAMPLE_COLUMNS: extra {extra}, "
            f"missing {missing}, order {list(columns)}"
        )


def check_sample(
    year: int, table: pa.Table, funnel_denial_rate: float, strata: int
) -> dict:
    """Check one year's sample and return its summary for the manifest."""
    check_sample_columns(table.column_names)
    rows = table.num_rows

    years = set(table.column("year").unique().to_pylist())
    if years != {year}:
        raise ValueError(f"sample for {year} holds years {sorted(years)}")

    outcomes = set(table.column("denied").unique().to_pylist())
    if not outcomes <= {0, 1}:
        raise ValueError(f"sample for {year}: denied holds {sorted(outcomes)}")

    # Each stratum takes round(500,000 x its share), so it is off by half a row at most
    if abs(rows - SAMPLE_ROWS_PER_YEAR) > strata / 2:
        raise ValueError(
            f"sample for {year}: {rows} rows, expected {SAMPLE_ROWS_PER_YEAR} "
            f"give or take {strata / 2} ({strata} strata)"
        )

    denial_rate = pc.sum(table.column("denied")).as_py() / rows
    if abs(denial_rate - funnel_denial_rate) > DENIAL_RATE_TOLERANCE:
        raise ValueError(
            f"sample for {year}: Denial Rate {denial_rate:.4f}, but "
            f"mart_yearly_funnel has {funnel_denial_rate:.4f}"
        )

    return {
        "year": year,
        "rows": rows,
        "strata": strata,
        "denial_rate": denial_rate,
        "funnel_denial_rate": funnel_denial_rate,
    }


def sample_manifest(summaries: list[dict], generated_at: str) -> bytes:
    """The manifest the job reads first: what was sampled, how, and the checks' numbers."""
    document = {
        "schema_version": 1,
        "generated_at": generated_at,
        "rows_per_year": SAMPLE_ROWS_PER_YEAR,
        "stratified_by": ["state_key", "denied"],
        "salt": SAMPLE_SALT,
        "columns": list(SAMPLE_COLUMNS),
        "years": sorted(summaries, key=lambda s: s["year"]),
    }
    return json.dumps(document, indent=2, sort_keys=True).encode()


def sql_sha256(sql: str) -> str:
    return hashlib.sha256(sql.encode()).hexdigest()
