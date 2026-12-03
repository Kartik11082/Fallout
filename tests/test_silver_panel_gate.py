"""Panel schema and gate: plain Python, runs on Windows too (no Spark needed)."""

import pytest
from hmda.silver_panel import (
    csv_columns,
    header_layout,
    load_panel_schema,
    panel_lineage,
)

MANIFEST = {
    "activity_year": 2017,
    "csv_gz_key": "bronze/panel_csv/year=2017/hmda_2017_panel.csv.gz",
    "sha256": "abc",
    "loaded_record_count": 5852,
}


def test_schema_has_21_csv_columns_and_3_lineage_columns():
    assert len(csv_columns()) == 21
    assert len(load_panel_schema()["columns"]) == 24


def test_counted_fingerprinted_manifest_gives_lineage():
    lineage = panel_lineage(MANIFEST, "2026-12-01")

    assert lineage == {
        "source_file": "hmda_2017_panel.csv.gz",
        "source_sha256": "abc",
        "ingested_at": "2026-12-01",
    }


def test_unfingerprinted_manifest_is_refused():
    with pytest.raises(ValueError, match="sha256"):
        panel_lineage({**MANIFEST, "sha256": None}, None)


def test_uncounted_manifest_is_refused():
    with pytest.raises(ValueError, match="loaded_record_count"):
        panel_lineage({**MANIFEST, "loaded_record_count": None}, None)


def test_a_count_of_zero_is_still_a_count():
    # 0 is a real (bad) count that Silver's row check will catch; None means "never counted"
    assert panel_lineage({**MANIFEST, "loaded_record_count": 0}, None)


def test_2007_2009_layout_maps_13_columns_drops_3():
    schema_names = {c["name"] for c in load_panel_schema()["columns"]}
    for year in (2007, 2008, 2009):
        layout = header_layout(year)
        kept = [name for _, name in layout if name]
        assert len(layout) == 16
        assert len(kept) == 13
        assert len(set(kept)) == 13  # no Silver column fed twice
        assert set(kept) <= schema_names
        assert [h for h, name in layout if name is None] == [
            "Respondent Address",
            "Respondent Zip Code",
            "Tax ID",
        ]


def test_2010_onwards_uses_the_21_column_layout():
    for year in (2010, 2017):
        layout = header_layout(year)
        assert layout == [(c["bronze_name"], c["name"]) for c in csv_columns()]
