import copy
import json

import pytest
from hmda.provenance import (
    LAR_PREFIX,
    PANEL_PREFIX,
    PUBLIC_FIELDS,
    REFERENCE_FILE_FIELDS,
    REFERENCE_PREFIX,
    REFERENCE_PUBLIC_FIELDS,
    build_provenance,
    export_provenance,
    lar_status,
    panel_status,
    read_manifests,
    reference_status,
)

# The real 2017 manifests, as read from S3 on 2026-12-02
LAR_2017 = {
    "source_url": "https://files.consumerfinance.gov/hmda-historic-loan-data/hmda_2017_nationwide_all-records_codes.zip",
    "file_variant": "codes",
    "sha256": "cb3fe691b842fe66490825667afd03edb46f557c80eb06e0f418d538a8e22dd2",
    "bytes": 182021055,
    "etag": "72c7010abe6e09f987b363fca50812b9-22",
    "last_modified": "Tue, 17 Mar 2026 19:49:28 GMT",
    "downloaded_at": "2026-12-01T22:15:12.650724+00:00",
    "published_record_count": 14285496,
    "loaded_record_count": 14285496,
    "verified": True,
    "activity_year": 2017,
    "subset": "all-records",
    "published_count_source": "consumerfinance.gov/data-research/hmda/historic-data/",
    "zip_key": "bronze/lar/variant=codes/year=2017/hmda_2017_nationwide_all-records_codes.zip",
    "csv_gz_key": "bronze/lar_csv/variant=codes/year=2017/x.csv.gz",
    "member_name": "hmda_2017_nationwide_all-records_codes.csv",
    "uncompressed_bytes": 1791438189,
    "verified_at": "2026-12-01T22:17:07.563325+00:00",
}
PANEL_2017 = {
    "source_url": "https://files.consumerfinance.gov/hmda-historic-institution-data/hmda_2017_panel.zip",
    "file_variant": None,
    "sha256": "e58e92c74576231ebedd60b7c802348aa1e746b1fc0310b7002dd9ad3e23aa39",
    "bytes": 228820,
    "etag": "aed15b9a90655c886f25a80b34181186",
    "last_modified": "Tue, 17 Mar 2026 19:43:03 GMT",
    "downloaded_at": "2026-12-01T22:14:26.870671+00:00",
    "published_record_count": None,
    "loaded_record_count": 5852,
    "verified": False,
    "activity_year": 2017,
    "subset": None,
    "published_count_source": None,
    "zip_key": "bronze/panel/year=2017/hmda_2017_panel.zip",
    "csv_gz_key": "bronze/panel_csv/year=2017/hmda_2017_panel.csv.gz",
    "member_name": "hmda_2017_panel.csv",
    "uncompressed_bytes": 802970,
    "counted_at": "2026-12-01T22:14:44.677015+00:00",
}


class FakeS3:
    """Stands in for S3Hook: a dict of key -> text."""

    def __init__(self, objects: dict[str, str]):
        self.objects = objects

    def list_keys(self, bucket_name, prefix):
        return [key for key in self.objects if key.startswith(prefix)]

    def read_key(self, key, bucket_name):
        return self.objects[key]


def _lake(*, lar=(LAR_2017,), panel=(PANEL_2017,)) -> FakeS3:
    objects = {}
    for m in lar:
        objects[f"{LAR_PREFIX}year={m['activity_year']}/manifest.json"] = json.dumps(m)
        # a zip next to it, and the CSV folder: neither may be mistaken for a manifest
        objects[f"{LAR_PREFIX}year={m['activity_year']}/data.zip"] = "zip"
    for m in panel:
        objects[f"{PANEL_PREFIX}year={m['activity_year']}/manifest.json"] = json.dumps(
            m
        )
    objects["bronze/panel_csv/year=2017/manifest.json"] = "not a manifest we want"
    objects["bronze/lar/variant=labels/year=2017/manifest.json"] = "old variant"
    return FakeS3(objects)


def test_real_2017_lar_manifest_is_verified():
    doc = build_provenance([LAR_2017], [PANEL_2017])
    row = doc["lar"][0]
    assert row["status"] == "verified"
    assert row["published_record_count"] == row["loaded_record_count"] == 14285496


def test_panel_is_counted_not_failed_even_though_verified_is_false():
    row = build_provenance([LAR_2017], [PANEL_2017])["panel"][0]
    assert row["verified"] is False
    assert row["status"] == "counted"
    assert row["loaded_record_count"] == 5852


def test_internal_fields_never_leave():
    doc = build_provenance([LAR_2017], [PANEL_2017])
    for row in doc["lar"] + doc["panel"]:
        assert set(row) == {*PUBLIC_FIELDS, "status"}
    text = json.dumps(doc)
    for private in (
        "zip_key",
        "csv_gz_key",
        "etag",
        "member_name",
        "uncompressed_bytes",
    ):
        assert private not in text


def test_a_year_with_a_count_mismatch_is_exported_not_hidden():
    bad = {
        **LAR_2017,
        "activity_year": 2016,
        "loaded_record_count": 14285000,
        "verified": False,
    }
    doc = build_provenance([LAR_2017, bad], [PANEL_2017])
    assert [r["activity_year"] for r in doc["lar"]] == [2016, 2017]  # sorted
    assert doc["lar"][0]["status"] == "mismatch"


def test_not_yet_counted_year_is_pending():
    fresh = {**LAR_2017, "loaded_record_count": None, "verified": False}
    assert lar_status(fresh) == "pending"


def test_verified_true_with_different_counts_is_refused():
    lying = {**LAR_2017, "loaded_record_count": 1}
    with pytest.raises(ValueError, match="verified=True"):
        lar_status(lying)


def test_verified_false_with_equal_counts_is_refused():
    odd = {**LAR_2017, "verified": False}
    with pytest.raises(ValueError, match="verified=False"):
        lar_status(odd)


def test_panel_with_no_rows_is_pending():
    assert panel_status({**PANEL_2017, "loaded_record_count": None}) == "pending"


def test_no_lar_manifests_is_refused():
    with pytest.raises(ValueError, match="No LAR manifests"):
        build_provenance([], [PANEL_2017])


def test_two_manifests_for_one_year_are_refused():
    with pytest.raises(ValueError, match="same year"):
        build_provenance([LAR_2017, copy.deepcopy(LAR_2017)], [])


def test_manifest_without_a_year_is_refused():
    with pytest.raises(ValueError, match="no activity_year"):
        build_provenance(
            [{k: v for k, v in LAR_2017.items() if k != "activity_year"}], []
        )


def test_reader_takes_only_manifest_files_under_the_right_prefix():
    s3 = _lake()
    assert read_manifests(s3, "bucket", LAR_PREFIX) == [LAR_2017]
    assert read_manifests(s3, "bucket", PANEL_PREFIX) == [PANEL_2017]


def test_years_come_from_what_is_in_the_lake():
    older = {**LAR_2017, "activity_year": 2009}
    files = export_provenance(_lake(lar=(LAR_2017, older)), "bucket")
    doc = json.loads(files["provenance.json"])
    assert [r["activity_year"] for r in doc["lar"]] == [2009, 2017]


def test_same_lake_gives_identical_bytes():
    assert export_provenance(_lake(), "bucket") == export_provenance(_lake(), "bucket")


def test_envelope():
    doc = json.loads(export_provenance(_lake(), "bucket")["provenance.json"])
    assert doc["schema_version"] == 1
    assert set(doc) == {"schema_version", "lar", "panel", "reference"}
    # A lake with no reference manifests yet still publishes: the list is empty
    assert doc["reference"] == []


# ---------- reference series (ADR 0012) ----------

# Shaped like the manifest reference.ingest_to_bronze writes
TREASURY = {
    "series_id": "treasury_10y",
    "kind": "treasury_csv",
    "title": "10-year Treasury par yield (constant maturity), daily",
    "publisher": "U.S. Department of the Treasury",
    "unit": "percent",
    "frequency": "daily",
    "citation": "U.S. Department of the Treasury, Daily Treasury Par Yield Curve Rates",
    "rights": "Works of the U.S. federal government are not under copyright",
    "pin_source": "Treasury's published manifest, read 2026-12-03",
    "value_column": "10 Yr",
    "bls_series_id": None,
    "files": [
        {
            "source_url": "https://home.treasury.gov/x/par-yield-curve-rates-2010-2019.csv",
            "bronze_key": "bronze/reference/series_id=treasury_10y/par-yield-curve-rates-2010-2019.csv",
            "years": [2010, 2019],
            "sha256": "a9278f347b48b819d68f91961e3e1a18431514ae3763ef888cc9f1bdb064b254",
            "expected_sha256": "a9278f347b48b819d68f91961e3e1a18431514ae3763ef888cc9f1bdb064b254",
            "bytes": 160256,
        }
    ],
    "bronze_row_count": 2503,
    "first_date": "2010-01-04",
    "last_date": "2019-12-31",
    "downloaded_at": "2026-12-03T12:00:00+00:00",
    "silver_row_count": None,
}


def test_reference_series_is_pinned_until_silver_is_counted():
    assert reference_status(TREASURY) == "pinned"
    assert reference_status({**TREASURY, "silver_row_count": 2503}) == "loaded"
    assert reference_status({**TREASURY, "silver_row_count": 2502}) == "mismatch"


def test_a_reference_file_off_its_pin_is_refused():
    bad = copy.deepcopy(TREASURY)
    bad["files"][0]["sha256"] = "0" * 64
    with pytest.raises(ValueError, match="not pinned"):
        reference_status(bad)


def test_reference_rows_keep_only_public_fields():
    doc = build_provenance([LAR_2017], [PANEL_2017], [TREASURY])
    [row] = doc["reference"]

    assert set(row) == {*REFERENCE_PUBLIC_FIELDS, "files", "status"}
    assert set(row["files"][0]) == set(REFERENCE_FILE_FIELDS)
    text = json.dumps(doc["reference"])
    assert "bronze_key" not in text and "bronze/" not in text


def test_reference_manifests_are_read_from_their_own_prefix():
    s3 = _lake()
    s3.objects[f"{REFERENCE_PREFIX}series_id=treasury_10y/manifest.json"] = json.dumps(
        TREASURY
    )
    doc = json.loads(export_provenance(s3, "bucket")["provenance.json"])

    assert [r["series_id"] for r in doc["reference"]] == ["treasury_10y"]
    assert [r["activity_year"] for r in doc["lar"]] == [2017]  # LAR untouched


def test_two_manifests_for_one_series_are_refused():
    with pytest.raises(ValueError, match="same series"):
        build_provenance([LAR_2017], [], [TREASURY, copy.deepcopy(TREASURY)])
