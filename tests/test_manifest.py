import pytest
from hmda.manifest import (
    MANIFEST_FIELDS,
    apply_count,
    apply_panel_count,
    build_manifest,
)


def _source() -> dict:
    """A source dict as it looks when it reaches write_manifest (after extract)."""
    return {
        "source_url": "https://example.test/hmda_2017_codes.zip",
        "file_variant": "codes",
        "sha256": "c05e109d02d68679f9d7dd5263474e05cbb1052d832fefab748779b81f00ef45",
        "bytes": 77467733,
        "etag": "67a4-10",
        "last_modified": "Tue, 17 Mar 2026 00:00:00 GMT",
        "downloaded_at": "2026-11-30T00:00:00+00:00",
        "published_record_count": 5986659,
        "activity_year": 2017,
    }


def test_matching_count_sets_verified():
    manifest = {
        "published_record_count": 5986659,
        "loaded_record_count": None,
        "verified": False,
    }

    result = apply_count(manifest, 5986659, "2026-11-30T00:00:00Z")

    assert result["verified"] is True
    assert result["loaded_record_count"] == 5986659


def test_mismatched_count_is_not_verified():
    manifest = {"published_record_count": 5986659, "verified": False}

    result = apply_count(manifest, 5986658, "2026-11-30T00:00:00Z")

    assert result["verified"] is False
    assert result["loaded_record_count"] == 5986658


def test_apply_count_does_not_change_its_input():
    manifest = {"published_record_count": 5986659, "verified": False}

    apply_count(manifest, 5986659, "2026-11-30T00:00:00Z")

    assert manifest == {"published_record_count": 5986659, "verified": False}


def test_build_manifest_has_every_design_field_and_starts_unverified():
    manifest = build_manifest(_source())

    assert set(MANIFEST_FIELDS) <= manifest.keys()
    assert manifest["loaded_record_count"] is None
    assert manifest["verified"] is False


def test_build_manifest_raises_when_a_field_is_missing():
    source = _source()
    del source["sha256"]

    with pytest.raises(ValueError, match="sha256"):
        build_manifest(source)


def test_build_manifest_accepts_a_panel_source():
    # Panel: file_variant and published_record_count are None ("doesn't apply"), not missing
    source = {
        "dataset": "panel",
        "activity_year": 2017,
        "source_url": "https://files.consumerfinance.gov/hmda-historic-institution-data/hmda_2017_panel.zip",
        "file_variant": None,
        "sha256": "abc",
        "bytes": 228820,
        "etag": "e",
        "last_modified": "lm",
        "downloaded_at": "2026-12-01T00:00:00Z",
        "published_record_count": None,
    }
    manifest = build_manifest(source)

    assert manifest["published_record_count"] is None
    assert manifest["verified"] is False


def test_panel_count_is_recorded_but_never_verified():
    manifest = {
        "published_record_count": None,
        "loaded_record_count": None,
        "verified": False,
    }

    result = apply_panel_count(manifest, 5852, "2026-12-01T00:00:00Z")

    assert result["loaded_record_count"] == 5852
    assert result["verified"] is False
    assert result["counted_at"] == "2026-12-01T00:00:00Z"
    assert "verified_at" not in result


def test_panel_count_does_not_change_its_input():
    manifest = {"loaded_record_count": None, "verified": False}

    apply_panel_count(manifest, 5852, "2026-12-01T00:00:00Z")

    assert manifest == {"loaded_record_count": None, "verified": False}


def test_panel_count_of_zero_fails():
    # Zero rows would sail through Spark's "rows in = rows out" check
    with pytest.raises(ValueError, match="0 rows"):
        apply_panel_count({"activity_year": 2017}, 0, "2026-12-01T00:00:00Z")
