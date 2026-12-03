import datetime as dt
from decimal import Decimal

import pytest

pytest.importorskip("pyspark")  # Spark tests run in the container; skipped on Windows

from hmda.silver import load_schema, to_silver
from pyspark.sql import SparkSession

LINEAGE = {
    "source_file": "hmda_2017_nationwide_first-lien-owner-occupied-1-4-family-records_codes.csv.gz",
    "source_sha256": "c05e109d02d68679f9d7dd5263474e05cbb1052d832fefab748779b81f00ef45",
    "ingested_at": dt.datetime(2026, 11, 30, 12, 0, 0),
}


@pytest.fixture(scope="session")
def spark():
    session = (
        SparkSession.builder.master("local[1]")
        .config("spark.ui.enabled", "false")
        .config("spark.sql.shuffle.partitions", "1")
        .getOrCreate()
    )
    yield session
    session.stop()


def bronze_row(**overrides) -> dict:
    """One valid Bronze row. Every value is a string, as read_bronze() will give it."""
    data_columns = [c["name"] for c in load_schema()["columns"][:45]]
    row = {name: "1" for name in data_columns}  # a valid code for most columns
    row.update(
        as_of_year="2017",
        respondent_id="0000451965",
        state_code="06",
        county_code="037",
        census_tract_number="5321.00",
        msamd="31080",
        loan_amount_000s="250",
        rate_spread="NA",
        minority_population="45.67",
        tract_to_msamd_income="112.30",
    )
    row.update(overrides)
    return row


def run(spark, *rows):
    return to_silver(spark.createDataFrame(list(rows)), LINEAGE)


def one(spark, **overrides):
    """to_silver() on a single row; returns that row."""
    return run(spark, bronze_row(**overrides)).collect()[0]


def test_output_matches_schema_file(spark):
    df = run(spark, bronze_row())

    actual = [(f.name, f.dataType.simpleString()) for f in df.schema.fields]
    expected = [(c["name"], c["type"]) for c in load_schema()["columns"]]
    assert actual == expected


def test_na_and_blank_become_null(spark):
    out = one(spark, state_code="NA", loan_amount_000s="")

    assert out["state_code"] is None
    assert out["loan_amount_000s"] is None


def test_spaces_only_become_null(spark):
    # The 2007 file has " " where 2017 has ""; with ANSI casting " " would fail the job
    out = one(spark, applicant_race_2=" ", edit_status="   ", respondent_id=" ")

    assert out["applicant_race_2"] is None
    assert out["edit_status"] is None
    assert out["respondent_id"] is None


def test_padded_value_is_kept_not_nulled(spark):
    # Only spaces-ONLY values are missing; a padded code still casts to its number
    assert one(spark, action_taken=" 3 ")["action_taken"] == 3


def test_codes_become_ints(spark):
    out = one(spark, action_taken="3", applicant_income_000s="85")

    assert out["action_taken"] == 3
    assert out["applicant_income_000s"] == 85


def test_leading_zeros_survive(spark):
    out = one(spark, state_code="06", county_code="037", census_tract_number="0101.00")

    assert out["state_code"] == "06"
    assert out["county_code"] == "037"
    assert out["census_tract_number"] == "0101.00"


def test_leading_dot_decimal(spark):
    # Step 1 found 25,451 values like ".89" (no leading zero)
    out = one(spark, minority_population=".89", tract_to_msamd_income=".00")

    assert out["minority_population"] == Decimal("0.89")
    assert out["tract_to_msamd_income"] == Decimal("0.00")


def test_letters_in_respondent_id(spark):
    out = one(spark, respondent_id="35-1234567")

    assert out["respondent_id"] == "35-1234567"


def test_rate_spread_decimal(spark):
    assert one(spark, rate_spread="12.34")["rate_spread"] == Decimal("12.34")
    assert one(spark, rate_spread="NA")["rate_spread"] is None


def test_lineage_columns(spark):
    out = one(spark)

    assert out["source_file"] == LINEAGE["source_file"]
    assert out["source_sha256"] == LINEAGE["source_sha256"]
    assert out["ingested_at"] == LINEAGE["ingested_at"]


def test_row_count_unchanged(spark):
    df = run(spark, bronze_row(), bronze_row(state_code="NA"), bronze_row())

    assert df.count() == 3


def test_bad_value_fails_the_job(spark):
    # ANSI mode: an impossible cast must stop the job, not quietly become null.
    # Spark is lazy, so the action (.collect) has to happen inside the `with`.
    df = run(spark, bronze_row(action_taken="abc"))

    with pytest.raises(Exception, match="CAST_INVALID_INPUT"):
        df.collect()
