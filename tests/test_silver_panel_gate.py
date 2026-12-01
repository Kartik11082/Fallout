"""Panel schema and gate: plain Python, runs on Windows too (no Spark needed)."""

import pytest
from hmda.silver_panel import csv_columns, load_panel_schema, panel_lineage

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
