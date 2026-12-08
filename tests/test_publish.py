import hashlib
import io
import json

import pytest
from hmda import publish as publish_module
from hmda.publish import build_meta, collect_files, content_type, publish

FILES = {
    "data/yearly.json": json.dumps({"years_loaded": [2016, 2017], "rows": []}).encode(),
    "data/state_year.json": b"{}",
    "data/provenance.json": b"{}",
    "data/parquet/mart_yearly_funnel.parquet": b"PAR1...PAR1",
    "exports/csv/mart_yearly_funnel.csv": b"year\n2017\n",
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


def _puts(rec: Recorder) -> dict:
    return {c[1]["Key"]: c[1] for c in rec.calls if c[0] == "put"}


def test_data_files_first_then_meta_then_invalidation():
    rec = Recorder()
    _publish(rec)
    kinds = [c[0] for c in rec.calls]
    assert kinds == ["put"] * (len(FILES) + 1) + ["invalidate"]
    keys = [c[1]["Key"] for c in rec.calls if c[0] == "put"]
    assert keys[-1] == "data/meta.json"
    assert keys[:-1] == sorted(FILES)


def test_everything_lands_in_the_site_bucket_at_its_path():
    rec = Recorder()
    keys = _publish(rec)
    assert set(keys) == {*FILES, "data/meta.json"}
    assert {c[1]["Bucket"] for c in rec.calls if c[0] == "put"} == {"site-bucket"}


def test_each_file_type_gets_its_content_type():
    rec = Recorder()
    _publish(rec)
    puts = _puts(rec)
    assert puts["data/yearly.json"]["ContentType"] == "application/json"
    assert puts["data/meta.json"]["ContentType"] == "application/json"
    assert (
        puts["data/parquet/mart_yearly_funnel.parquet"]["ContentType"]
        == "application/vnd.apache.parquet"
    )
    assert (
        puts["exports/csv/mart_yearly_funnel.csv"]["ContentType"]
        == "text/csv; charset=utf-8"
    )


def test_meta_is_never_cached_and_data_for_five_minutes():
    rec = Recorder()
    _publish(rec)
    puts = _puts(rec)
    assert puts["data/meta.json"]["CacheControl"] == "no-cache"
    assert {p["CacheControl"] for k, p in puts.items() if k != "data/meta.json"} == {
        "max-age=300"
    }


def test_body_is_sent_as_given_and_meta_as_utf8():
    rec = Recorder()
    _publish(rec, meta='{"n":"Curaçao"}')
    puts = _puts(rec)
    assert puts["data/parquet/mart_yearly_funnel.parquet"]["Body"] == b"PAR1...PAR1"
    assert puts["data/meta.json"]["Body"] == '{"n":"Curaçao"}'.encode()


def test_invalidation_covers_data_and_exports_with_a_unique_reference():
    rec = Recorder()
    _publish(rec)
    (_, args) = rec.calls[-1]
    assert args["DistributionId"] == "DIST123"
    assert args["InvalidationBatch"]["Paths"] == {
        "Quantity": 2,
        "Items": ["/data/*", "/exports/*"],
    }
    assert args["InvalidationBatch"]["CallerReference"] == "run-1"


@pytest.mark.parametrize(
    ("path", "message"),
    [
        ("data/notes.txt", "no content type"),
        ("index.html", "no content type"),
        ("csv/x.csv", "outside"),  # no invalidation would clear it
        ("data/meta.json", "meta.json"),  # only publish() writes it, and last
    ],
)
def test_a_bad_path_fails_before_anything_is_uploaded(path, message):
    rec = Recorder()
    with pytest.raises(ValueError, match=message):
        _publish(rec, files={**FILES, path: b"x"})
    assert rec.calls == []


def test_a_failed_upload_means_no_meta_and_no_invalidation():
    rec = Recorder(fail_on_key="data/state_year.json")
    with pytest.raises(RuntimeError, match="refused"):
        _publish(rec)
    assert "data/meta.json" not in _puts(rec)
    assert all(c[0] != "invalidate" for c in rec.calls)


def test_content_type_by_extension():
    assert content_type("exports/csv/a.b.csv") == "text/csv; charset=utf-8"
    with pytest.raises(ValueError):
        content_type("data/yearly")


def test_meta_lists_years_sizes_and_fingerprints_of_every_file():
    meta = json.loads(build_meta(FILES, "2026-12-02T10:00:00+00:00"))
    assert meta["schema_version"] == 1
    assert meta["generated_at"] == "2026-12-02T10:00:00+00:00"
    assert meta["years_loaded"] == [2016, 2017]
    assert list(meta["files"]) == sorted(FILES)
    body = FILES["exports/csv/mart_yearly_funnel.csv"]
    assert meta["files"]["exports/csv/mart_yearly_funnel.csv"] == {
        "bytes": len(body),
        "sha256": hashlib.sha256(body).hexdigest(),
    }


def test_meta_counts_bytes_not_characters():
    meta = json.loads(build_meta({**FILES, "data/provenance.json": "é".encode()}, "t"))
    assert meta["files"]["data/provenance.json"]["bytes"] == 2


def test_meta_is_repeatable_for_the_same_run_time():
    assert build_meta(FILES, "t") == build_meta(FILES, "t")


class FakeLake:
    """The two S3Hook calls collect_files makes to read the lake."""

    def __init__(self, objects: dict[str, bytes]):
        self.objects = objects

    def check_for_key(self, key, bucket_name):
        return key in self.objects

    def get_key(self, key, bucket_name):
        body = self.objects[key]
        return type("Object", (), {"get": lambda self: {"Body": io.BytesIO(body)}})()


YEARLY = json.dumps({"years_loaded": [2016, 2017], "rows": []}).encode()


def test_collect_files_merges_marts_provenance_and_models(monkeypatch):
    monkeypatch.setattr(
        publish_module, "export_marts", lambda fetch: {"data/yearly.json": YEARLY}
    )
    monkeypatch.setattr(
        publish_module,
        "export_provenance",
        lambda s3, bucket: {"provenance.json": f"p:{bucket}"},
    )

    def fake_models(read, years_loaded):
        return {"data/forecast_scores.json": read("k") + str(years_loaded).encode()}

    monkeypatch.setattr(publish_module, "export_models", fake_models)

    assert collect_files(None, FakeLake({"k": b"m"}), "lake") == {
        "data/yearly.json": YEARLY,
        "data/provenance.json": b"p:lake",
        "data/forecast_scores.json": b"m[2016, 2017]",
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
