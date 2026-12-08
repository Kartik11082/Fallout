import io

import pyarrow.parquet as pq
import pytest
from hmda.athena import QueryResult
from hmda.export import YEARLY, count_sql, select_sql
from hmda.ml_input import PANEL, PANEL_KEY, export_forecast_panel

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
