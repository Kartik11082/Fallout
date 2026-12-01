"""Panel Spark transform: runs in the container (skipped on Windows)."""

import datetime as dt

import pytest

pytest.importorskip("pyspark")  # Spark tests run in the container; skipped on Windows

from hmda.silver_panel import csv_columns, read_panel_bronze, to_silver_panel
from pyspark.sql import SparkSession

LINEAGE = {
    "source_file": "hmda_2017_panel.csv.gz",
    "source_sha256": "abc",
    "ingested_at": dt.datetime(2026, 12, 1, 12, 0, 0),
}
HEADER = [c["bronze_name"] for c in csv_columns()]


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


def panel_row(**overrides) -> dict:
    """One Bronze Panel row keyed by header text; every value a string."""
    row = {name: "" for name in HEADER}
    row.update(
        {
            "Activity Year": "2017",
            "Respondent ID": "0002736291",
            "Agency Code": "9",
            "Respondent Name (Panel)": "BANCO POPULAR NORTH AMERICA",
            "Assets": "8629295",
            "Other Lender Code": "0",
            "Respondent FIPS State Number": "36",
        }
    )
    row.update(overrides)
    return row


def one(spark, **overrides):
    """to_silver_panel() on a single row; returns that row."""
    df = spark.createDataFrame([panel_row(**overrides)])
    return to_silver_panel(df, LINEAGE).collect()[0]


# --- cleaning rules, one per thing seen in the real 2017 file ---


def test_padded_number_is_trimmed_then_cast(spark):
    # 2,781 rows look like this in Top Holder RSSD ID
    assert (
        one(spark, **{"Top Holder RSSD ID": "1129382   "}).top_holder_rssd_id == 1129382
    )


def test_single_digit_state_gets_its_zero_back(spark):
    # 848 rows: "6 " is California, which dim_state keys as "06"
    assert (
        one(spark, **{"Respondent FIPS State Number": "6 "}).respondent_fips_state
        == "06"
    )


def test_two_digit_state_is_unchanged(spark):
    assert one(spark).respondent_fips_state == "36"


def test_blank_becomes_null(spark):
    assert one(spark, Assets="").assets is None


def test_spaces_only_also_become_null(spark):
    assert one(spark, **{"Parent State (Panel)": "  "}).parent_state is None


def test_ids_with_dashes_stay_text(spark):
    assert one(spark, **{"Respondent ID": "52-7005081"}).respondent_id == "52-7005081"


def test_assets_above_int32_fit(spark):
    # 2017 max; 3% short of the int32 limit, so the schema says bigint
    assert one(spark, Assets="2082803000").assets == 2082803000


def test_columns_are_snake_case_in_schema_order(spark):
    df = to_silver_panel(spark.createDataFrame([panel_row()]), LINEAGE)

    assert df.columns[:3] == ["activity_year", "respondent_id", "agency_code"]
    assert df.columns[-3:] == ["source_file", "source_sha256", "ingested_at"]
    assert len(df.columns) == 24


def test_lineage_is_stamped_on_every_row(spark):
    row = one(spark)
    assert (row.source_file, row.source_sha256) == ("hmda_2017_panel.csv.gz", "abc")


def test_unparseable_number_fails_the_job(spark):
    # ANSI mode: "N/A" can't become a bigint, so Spark stops instead of writing null
    with pytest.raises(Exception, match="CAST_INVALID_INPUT"):
        one(spark, Assets="N/A")


# --- reading the CSV: quoting and the header check ---


def write_csv(tmp_path, header, rows) -> str:
    path = tmp_path / "panel.csv"
    path.write_text("\n".join([",".join(header), *rows]) + "\n", encoding="ascii")
    return str(path)


def test_quoted_name_with_comma_stays_one_column(spark, tmp_path):
    # A line in the shape of the real file's first data row
    values = ["2017", "0002736291", "9", "2138466", '"POPULAR NORTH AMERICA, INC."']
    values += [""] * (len(HEADER) - len(values))
    path = write_csv(tmp_path, HEADER, [",".join(values)])

    row = to_silver_panel(read_panel_bronze(spark, path), LINEAGE).collect()[0]

    assert row.parent_name == "POPULAR NORTH AMERICA, INC."
    assert row.parent_rssd_id is None


def test_renamed_header_column_fails(spark, tmp_path):
    # If the CFPB renames a column, the job must stop, not load it under the old name
    header = [("Total Assets" if h == "Assets" else h) for h in HEADER]
    path = write_csv(tmp_path, header, [",".join(["2017"] + [""] * (len(HEADER) - 1))])

    with pytest.raises(Exception, match="CSV header does not conform to the schema"):
        read_panel_bronze(spark, path).collect()
