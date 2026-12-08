import io
import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from hmda.athena import QueryResult
from hmda.export import YEARLY, count_sql, select_sql
from hmda.ml_input import (
    PANEL,
    PANEL_KEY,
    SAMPLE_COLUMNS,
    SAMPLE_ROWS_PER_YEAR,
    check_sample,
    check_sample_columns,
    export_forecast_panel,
    read_sample_files,
    sample_manifest,
    sample_sql,
)

PANEL_COLUMNS = (
    ("year", "integer"),
    ("jurisdiction", "varchar"),
    ("applications", "bigint"),
    ("originated_amount_real_000s", "double"),
    ("rate_10y_avg", "double"),
    ("rate_10y_year_end", "double"),
)
# 50 states and DC are made-up codes here; only the count of 52 matters
JURISDICTIONS = [f"S{n:02d}" for n in range(51)] + ["OT"]
YEARS = (2016, 2017)


def _panel_rows() -> list[dict]:
    return [
        {
            "year": year,
            "jurisdiction": jurisdiction,
            "applications": 100,
            "originated_amount_real_000s": 2500.5,
            "rate_10y_avg": 2.33,
            "rate_10y_year_end": 2.45,
        }
        for year in YEARS
        for jurisdiction in JURISDICTIONS
    ]


def _yearly_rows(panel: list[dict]) -> list[dict]:
    """mart_yearly_funnel rows that the panel adds up to."""
    return [
        {
            "year": year,
            "applications": sum(r["applications"] for r in panel if r["year"] == year),
            "originated_amount_real_000s": sum(
                r["originated_amount_real_000s"] for r in panel if r["year"] == year
            ),
        }
        for year in YEARS
    ]


def _fetch(panel: list[dict], yearly: list[dict] | None = None):
    """A fake Athena reader that answers the three queries the export sends."""
    yearly = _yearly_rows(panel) if yearly is None else yearly
    answers = {
        select_sql(PANEL): QueryResult(PANEL_COLUMNS, panel),
        count_sql(PANEL): QueryResult((("n", "bigint"),), [{"n": len(panel)}]),
        select_sql(YEARLY): QueryResult((), yearly),
    }
    return lambda sql: answers[sql]


def test_writes_one_parquet_file_with_every_row():
    panel = _panel_rows()

    files = export_forecast_panel(_fetch(panel))

    assert list(files) == [PANEL_KEY]
    table = pq.read_table(io.BytesIO(files[PANEL_KEY]))
    assert table.column_names == [name for name, _ in PANEL_COLUMNS]
    assert table.num_rows == 52 * len(YEARS)
    assert table.to_pylist() == panel


def test_same_data_gives_the_same_bytes():
    first = export_forecast_panel(_fetch(_panel_rows()))
    second = export_forecast_panel(_fetch(_panel_rows()))

    assert first == second


def test_a_missing_jurisdiction_fails():
    panel = [r for r in _panel_rows() if (r["year"], r["jurisdiction"]) != (2017, "OT")]

    with pytest.raises(ValueError, match="2017: 51 rows, expected 52"):
        export_forecast_panel(_fetch(panel))


def test_a_repeated_jurisdiction_fails():
    panel = _panel_rows()
    panel[1]["jurisdiction"] = panel[0]["jurisdiction"]  # still 52 rows in 2016

    with pytest.raises(ValueError, match="rows repeated"):
        export_forecast_panel(_fetch(panel))


def test_a_panel_that_does_not_add_up_to_the_nation_fails():
    panel = _panel_rows()
    yearly = _yearly_rows(panel)
    yearly[1]["applications"] += 1

    with pytest.raises(ValueError, match="2017 applications"):
        export_forecast_panel(_fetch(panel, yearly))


# --- The classifier sample ---

# Columns that must never reach the classifier: Protected Attributes, geography
# below the state, lender identity, and fields filled in only after the decision
FORBIDDEN = (
    "applicant_race_1",
    "applicant_ethnicity",
    "applicant_sex",
    "co_applicant_race_1",
    "co_applicant_ethnicity",
    "co_applicant_sex",
    "census_tract_number",
    "county_code",
    "msamd",
    "respondent_id",
    "agency_code",
    "rate_spread",
    "hoepa_status",
    "purchaser_type",
    "action_taken_code",
)
FUNNEL_RATE = 0.25


def _sample_table(rows: int = SAMPLE_ROWS_PER_YEAR, denials: int | None = None):
    """A year-2017 sample of `rows` rows, a quarter of them denied by default."""
    denials = rows // 4 if denials is None else denials
    denied = [1] * denials + [0] * (rows - denials)
    columns = {name: [0] * rows for name in SAMPLE_COLUMNS}
    columns.update(year=[2017] * rows, denied=denied, state_key=["06"] * rows)
    return pa.table(columns)


def _parquet(table: pa.Table) -> bytes:
    sink = io.BytesIO()
    pq.write_table(table, sink)
    return sink.getvalue()


def _selected_columns(sql: str) -> list[str]:
    """The column list of the UNLOAD's final SELECT."""
    final_select = sql.rsplit("SELECT ", 1)[1].split("\n", 1)[0]
    return [name.strip() for name in final_select.split(",")]


def test_the_unload_selects_exactly_the_sample_columns():
    assert _selected_columns(sample_sql(2017, "bucket")) == list(SAMPLE_COLUMNS)


def test_no_forbidden_column_is_in_the_sample():
    assert not set(FORBIDDEN) & set(SAMPLE_COLUMNS)


def test_no_protected_attribute_is_read_by_the_unload():
    sql = sample_sql(2017, "bucket")

    for name in ("race", "ethnicity", "sex", "rate_spread", "hoepa", "purchaser"):
        assert name not in sql


def test_the_unload_writes_one_folder_per_year():
    sql = sample_sql(2009, "my-lake")

    assert "TO 's3://my-lake/ml/classifier/sample/year=2009/'" in sql
    assert "f.year = 2009 AND f.is_decided" in sql


def test_a_good_sample_passes_and_is_summarised():
    summary = check_sample(2017, _sample_table(), FUNNEL_RATE, strata=104)

    assert summary == {
        "year": 2017,
        "rows": SAMPLE_ROWS_PER_YEAR,
        "strata": 104,
        "denial_rate": 0.25,
        "funnel_denial_rate": FUNNEL_RATE,
    }


@pytest.mark.parametrize("leaky", ["rate_spread", "applicant_race_1", "msamd"])
def test_a_sample_with_a_leaky_column_fails(leaky):
    table = _sample_table(rows=8).append_column(leaky, pa.array([0] * 8))

    with pytest.raises(ValueError, match=rf"extra \['{leaky}'\]"):
        check_sample(2017, table, FUNNEL_RATE, strata=104)


def test_a_sample_missing_a_column_fails():
    with pytest.raises(ValueError, match=r"missing \['loan_to_income'\]"):
        check_sample_columns([c for c in SAMPLE_COLUMNS if c != "loan_to_income"])


def test_a_denial_rate_off_by_more_than_a_tenth_of_a_point_fails():
    off = SAMPLE_ROWS_PER_YEAR // 4 + 600  # 0.12 points too many denials

    with pytest.raises(ValueError, match="Denial Rate 0.2512"):
        check_sample(2017, _sample_table(denials=off), FUNNEL_RATE, strata=104)


def test_a_denial_rate_within_a_tenth_of_a_point_passes():
    close = SAMPLE_ROWS_PER_YEAR // 4 + 400  # 0.08 points

    check_sample(2017, _sample_table(denials=close), FUNNEL_RATE, strata=104)


def test_rounding_up_to_half_a_row_per_stratum_passes():
    check_sample(
        2017, _sample_table(SAMPLE_ROWS_PER_YEAR - 52), FUNNEL_RATE, strata=104
    )


def test_more_rows_off_than_rounding_allows_fails():
    with pytest.raises(ValueError, match="499947 rows"):
        check_sample(
            2017, _sample_table(SAMPLE_ROWS_PER_YEAR - 53), FUNNEL_RATE, strata=104
        )


def test_a_sample_holding_another_year_fails():
    table = _sample_table(rows=8)
    table = table.set_column(0, "year", pa.array([2016] + [2017] * 7))

    with pytest.raises(ValueError, match=r"holds years \[2016, 2017\]"):
        check_sample(2017, table, FUNNEL_RATE, strata=104)


def test_the_unload_files_are_read_as_one_table():
    table = _sample_table(rows=8)

    combined = read_sample_files(
        [_parquet(table.slice(0, 5)), _parquet(table.slice(5))]
    )

    assert combined.num_rows == 8
    assert combined.column_names == list(SAMPLE_COLUMNS)


def test_an_empty_sample_folder_fails():
    with pytest.raises(ValueError, match="no files"):
        read_sample_files([])


def test_the_manifest_lists_years_in_order_and_the_columns():
    summaries = [{"year": 2008, "rows": 1}, {"year": 2007, "rows": 2}]

    document = json.loads(sample_manifest(summaries, "2026-12-08T00:00:00+00:00"))

    assert [s["year"] for s in document["years"]] == [2007, 2008]
    assert document["columns"] == list(SAMPLE_COLUMNS)
    assert document["rows_per_year"] == SAMPLE_ROWS_PER_YEAR
