import datetime as dt

import pytest
from hmda.silver import lineage_from_manifest

NOW = dt.datetime(2026, 11, 30, 12, 0, tzinfo=dt.UTC)
STEM = "hmda_2017_nationwide_first-lien-owner-occupied-1-4-family-records_codes"


def _manifest(**overrides) -> dict:
    manifest = {
        "activity_year": 2017,
        "sha256": "c05e109d02d68679f9d7dd5263474e05cbb1052d832fefab748779b81f00ef45",
        "csv_gz_key": f"bronze/lar_csv/variant=codes/year=2017/{STEM}.csv.gz",
        "loaded_record_count": 5986659,
        "verified": True,
    }
    manifest.update(overrides)
    return manifest


def test_verified_manifest_gives_lineage():
    assert lineage_from_manifest(_manifest(), NOW) == {
        "source_file": f"{STEM}.csv.gz",
        "source_sha256": "c05e109d02d68679f9d7dd5263474e05cbb1052d832fefab748779b81f00ef45",
        "ingested_at": NOW,
    }


def test_unverified_manifest_is_refused():
    with pytest.raises(ValueError, match="not verified"):
        lineage_from_manifest(_manifest(verified=False), NOW)


def test_missing_verified_key_is_refused():
    manifest = _manifest()
    del manifest["verified"]

    with pytest.raises(ValueError, match="not verified"):
        lineage_from_manifest(manifest, NOW)


def test_truthy_but_not_true_is_refused():
    # "true" (a string) or 1 must not count as verified
    with pytest.raises(ValueError, match="not verified"):
        lineage_from_manifest(_manifest(verified="true"), NOW)
