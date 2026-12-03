import pytest
from hmda.silver_checks import (
    bronze_missing_sql,
    data_columns,
    null_mismatches,
    silver_count_sql,
    silver_null_sql,
)


def test_45_data_columns_without_lineage():
    columns = data_columns()

    assert len(columns) == 45
    assert "source_sha256" not in columns


@pytest.mark.parametrize("build_sql", [bronze_missing_sql, silver_null_sql])
def test_null_sql_covers_every_column(build_sql):
    sql = build_sql(2017)

    for column in data_columns():
        # Bronze trims before comparing (count_if(trim(col) ...)); Silver doesn't
        assert f"count_if({column} " in sql or f"count_if(trim({column}) " in sql
        assert f"AS {column}" in sql


def test_bronze_uses_string_year_and_missing_tokens():
    sql = bronze_missing_sql(2017)

    assert "FROM hmda_bronze.lar_codes_csv WHERE year = '2017'" in sql
    # trim(): " " (spaces only, seen in 2007) is missing too, as in to_silver()
    assert "count_if(trim(state_code) IN ('NA', '')) AS state_code" in sql


def test_silver_uses_int_year():
    assert silver_null_sql(2017).endswith("FROM hmda_silver.lar WHERE year = 2017")
    assert silver_count_sql(2017) == (
        "SELECT COUNT(*) AS n FROM hmda_silver.lar WHERE year = 2017"
    )


def test_matching_counts_have_no_mismatches():
    # Athena returns every value as a string
    counts = {c: "0" for c in data_columns()} | {"state_code": "6827"}

    assert null_mismatches(counts, dict(counts)) == {}


def test_a_differing_column_is_named():
    bronze = {c: "0" for c in data_columns()} | {"state_code": "6827"}
    silver = dict(bronze) | {"state_code": "6828"}

    assert null_mismatches(bronze, silver) == {"state_code": (6827, 6828)}
