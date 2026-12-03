import hashlib
import json

import pytest
from hmda import publish as publish_module
from hmda.publish import build_meta, collect_files, publish

FILES = {
    "yearly.json": json.dumps({"years_loaded": [2016, 2017], "rows": []}),
    "state_year.json": "{}",
    "provenance.json": "{}",
}


class Recorder:
    """One shared call log, so a test can check the ORDER of S3 and CloudFront calls."""

    def __init__(self, fail_on_key: str | None = None):
        self.calls: list[tuple] = []
        self.fail_on_key = fail_on_key

    def put_object(self, **kwargs):
        if kwargs["Key"] == self.fail_on_key:
            raise RuntimeError("S3 refused the upload")
        self.calls.append(("put", kwargs))

    def create_invalidation(self, **kwargs):
        self.calls.append(("invalidate", kwargs))


def _publish(rec: Recorder, files=FILES, meta="{meta}"):
    return publish(files, meta, rec, "site-bucket", rec, "DIST123", "run-1")


def test_data_files_first_then_meta_then_invalidation():
    rec = Recorder()
    _publish(rec)
    kinds = [c[0] for c in rec.calls]
    assert kinds == ["put", "put", "put", "put", "invalidate"]
    keys = [c[1]["Key"] for c in rec.calls if c[0] == "put"]
    assert keys[-1] == "data/meta.json"
    assert keys[:-1] == sorted(f"data/{n}" for n in FILES)


def test_everything_lands_in_the_site_bucket_under_data():
    rec = Recorder()
    keys = _publish(rec)
    assert all(k.startswith("data/") for k in keys)
    assert {c[1]["Bucket"] for c in rec.calls if c[0] == "put"} == {"site-bucket"}


def test_headers_json_everywhere_and_meta_is_never_cached():
    rec = Recorder()
    _publish(rec)
    puts = {c[1]["Key"]: c[1] for c in rec.calls if c[0] == "put"}
    assert all(p["ContentType"] == "application/json" for p in puts.values())
    assert puts["data/meta.json"]["CacheControl"] == "no-cache"
    assert puts["data/yearly.json"]["CacheControl"] == "max-age=300"


def test_body_is_the_utf8_bytes_of_the_text():
    rec = Recorder()
    _publish(rec, files={**FILES, "state_year.json": '{"n":"Curaçao"}'})
    puts = {c[1]["Key"]: c[1] for c in rec.calls if c[0] == "put"}
    assert puts["data/state_year.json"]["Body"] == '{"n":"Curaçao"}'.encode()


def test_one_wildcard_invalidation_with_a_unique_reference():
    rec = Recorder()
    _publish(rec)
    (_, args) = rec.calls[-1]
    assert args["DistributionId"] == "DIST123"
    assert args["InvalidationBatch"]["Paths"] == {"Quantity": 1, "Items": ["/data/*"]}
    assert args["InvalidationBatch"]["CallerReference"] == "run-1"


def test_a_failed_upload_means_no_meta_and_no_invalidation():
    rec = Recorder(fail_on_key="data/state_year.json")
    with pytest.raises(RuntimeError, match="refused"):
        _publish(rec)
    keys = [c[1]["Key"] for c in rec.calls if c[0] == "put"]
    assert "data/meta.json" not in keys
    assert all(c[0] != "invalidate" for c in rec.calls)


def test_meta_lists_years_sizes_and_fingerprints():
    meta = json.loads(build_meta(FILES, "2026-12-02T10:00:00+00:00"))
    assert meta["schema_version"] == 1
    assert meta["generated_at"] == "2026-12-02T10:00:00+00:00"
    assert meta["years_loaded"] == [2016, 2017]
    assert list(meta["files"]) == sorted(FILES)
    text = FILES["state_year.json"]
    assert meta["files"]["state_year.json"] == {
        "bytes": len(text),
        "sha256": hashlib.sha256(text.encode()).hexdigest(),
    }


def test_meta_counts_bytes_not_characters():
    meta = json.loads(build_meta({**FILES, "provenance.json": "é"}, "t"))
    assert meta["files"]["provenance.json"]["bytes"] == 2


def test_meta_is_repeatable_for_the_same_run_time():
    assert build_meta(FILES, "t") == build_meta(FILES, "t")


def test_collect_files_merges_marts_and_provenance(monkeypatch):
    monkeypatch.setattr(
        publish_module, "export_marts", lambda fetch: {"yearly.json": "y"}
    )
    monkeypatch.setattr(
        publish_module,
        "export_provenance",
        lambda s3, bucket: {"provenance.json": f"p:{bucket}"},
    )
    assert collect_files(None, object(), "lake") == {
        "yearly.json": "y",
        "provenance.json": "p:lake",
    }


def test_a_failing_guard_stops_collection(monkeypatch):
    def broken(fetch):
        raise ValueError("state_year 2017 applications: rows add up to 79")

    monkeypatch.setattr(publish_module, "export_marts", broken)
    monkeypatch.setattr(
        publish_module,
        "export_provenance",
        lambda s3, bucket: pytest.fail("provenance must not run after a failed guard"),
    )
    with pytest.raises(ValueError, match="add up to 79"):
        collect_files(None, object(), "lake")
