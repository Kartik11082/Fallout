import copy
import datetime as dt
import io
import json
from pathlib import Path

import pyarrow.parquet as pq
import pytest
from hmda import reference as r

FIXTURES = Path(__file__).parent / "fixtures" / "reference"
# Trimmed from the real Treasury decade files and a real BLS answer (2026-12-03)
TSY_2000S = (FIXTURES / "treasury_2000-2009_trimmed.csv").read_bytes()
TSY_2010S = (FIXTURES / "treasury_2010-2019_trimmed.csv").read_bytes()
BLS_2017 = json.loads((FIXTURES / "bls_CUUR0000SA0_2017.json").read_text())

URL_2000S = "https://treasury.test/par-yield-curve-rates-2000-2009.csv"
URL_2010S = "https://treasury.test/par-yield-curve-rates-2010-2019.csv"
BLS_URL = "https://bls.test/api/"
BUCKET = "lake"
NOW = "2026-12-03T12:00:00+00:00"


class FakeResponse:
    def __init__(self, content: bytes):
        self.content = content

    def raise_for_status(self):
        pass


class FakeHttp:
    """Stands in for `requests`: serves fixed bytes, records what was asked."""

    def __init__(self, get=None, post=None):
        self.pages, self.answers = get or {}, list(post or [])
        self.posted = []

    def get(self, url, headers, timeout):
        assert "@" not in headers["User-Agent"]  # no personal contact details
        return FakeResponse(self.pages[url])

    def post(self, url, json, headers, timeout):
        self.posted.append(json)
        return FakeResponse(self.answers.pop(0))


class FakeS3:
    """Stands in for a boto3 S3 client: a dict of key -> bytes."""

    def __init__(self):
        self.objects: dict[str, bytes] = {}

    def put_object(self, Bucket, Key, Body, **kwargs):
        self.objects[Key] = Body

    def get_object(self, Bucket, Key):
        return {"Body": io.BytesIO(self.objects[Key])}

    def list_objects_v2(self, Bucket, Prefix):
        return {"Contents": [{"Key": k} for k in self.objects if k.startswith(Prefix)]}

    def delete_objects(self, Bucket, Delete):
        for obj in Delete["Objects"]:
            del self.objects[obj["Key"]]


def treasury_source() -> dict:
    return {
        "series_id": "treasury_10y",
        "kind": "treasury_csv",
        "title": "10-year Treasury par yield",
        "value_column": "10 Yr",
        "files": [
            {
                "source_url": URL_2000S,
                "years": [2000, 2009],
                "expected_sha256": r.sha256_hex(TSY_2000S),
            },
            {
                "source_url": URL_2010S,
                "years": [2010, 2019],
                "expected_sha256": r.sha256_hex(TSY_2010S),
            },
        ],
    }


def bls_source(expected_sha256: str) -> dict:
    return {
        "series_id": "cpi_u",
        "kind": "bls_api",
        "bls_series_id": "CUUR0000SA0",
        "api_url": BLS_URL,
        "year_ranges": [[2017, 2017]],
        "expected_sha256": expected_sha256,
    }


def bls_2017_pin() -> str:
    rows = r.parse_bls_response(BLS_2017, "CUUR0000SA0", 2017, 2017)
    return r.sha256_hex(r.canonical_csv(rows))


def treasury_http() -> FakeHttp:
    return FakeHttp(get={URL_2000S: TSY_2000S, URL_2010S: TSY_2010S})


# ---------- reference_sources.yaml ----------


def test_the_real_sources_file_loads_with_real_pins():
    sources = {s["series_id"]: s for s in r.load_reference_sources()}

    assert set(sources) == {"treasury_10y", "cpi_u"}
    treasury = sources["treasury_10y"]
    assert [f["years"] for f in treasury["files"]] == [[2000, 2009], [2010, 2019]]
    # The pins equal the hashes Treasury lists in its own manifest (2026-12-03)
    assert treasury["files"][0]["expected_sha256"].startswith("260156356f50")
    assert sources["cpi_u"]["bls_series_id"] == "CUUR0000SA0"
    # Every BLS request stays inside the keyless API's 10-year limit
    for start, end in sources["cpi_u"]["year_ranges"]:
        r.bls_request_body("CUUR0000SA0", start, end)


def test_an_unpinned_source_is_refused(tmp_path, monkeypatch):
    text = r.SOURCES_FILE.read_text(encoding="utf-8")
    pin = r.load_reference_sources()[1]["expected_sha256"]
    bad = tmp_path / "reference_sources.yaml"
    bad.write_text(text.replace(pin, "null"), encoding="utf-8")
    monkeypatch.setattr(r, "SOURCES_FILE", bad)

    with pytest.raises(ValueError, match="cpi_u: expected_sha256 None"):
        r.load_reference_sources()


@pytest.mark.parametrize("bad", ["x'; DROP TABLE lar; --", "CPI", "a/b", ""])
def test_series_id_that_could_reach_sql_or_s3_is_refused(bad):
    with pytest.raises(ValueError, match="Bad series_id"):
        r.check_series_id(bad)


def test_count_sql_reads_one_series_of_the_silver_table():
    assert r.silver_count_sql("cpi_u") == (
        "SELECT COUNT(*) AS n FROM hmda_silver.reference_series "
        "WHERE series_id = 'cpi_u'"
    )


# ---------- Treasury parsing ----------


def test_treasury_rows_keep_the_holiday_blank_as_none():
    rows = r.parse_treasury_csv(TSY_2010S.decode(), "10 Yr", (2010, 2019))

    assert rows == [
        (dt.date(2010, 1, 4), 3.85),
        (dt.date(2010, 10, 8), 2.41),
        (dt.date(2010, 10, 11), None),  # Columbus Day: a row of blanks
        (dt.date(2010, 10, 12), 2.44),
        (dt.date(2017, 12, 29), 2.4),
    ]


def test_treasury_column_is_found_by_name_not_position():
    # The 2000s file has no "2 Mo" column, so "10 Yr" sits one place earlier
    rows = r.parse_treasury_csv(TSY_2000S.decode(), "10 Yr", (2000, 2009))

    assert rows[0] == (dt.date(2000, 1, 3), 6.58)
    assert (dt.date(2007, 1, 3), 4.67) in rows


def test_two_digit_year_outside_the_files_decade_fails():
    with pytest.raises(ValueError, match="outside 2010-2019"):
        r.parse_treasury_csv(TSY_2000S.decode(), "10 Yr", (2010, 2019))


def test_treasury_file_without_the_column_fails():
    with pytest.raises(ValueError, match="'10 Yr' column"):
        r.parse_treasury_csv("Date,1 Mo\n1/3/00,5.1\n", "10 Yr", (2000, 2009))


def test_treasury_dates_out_of_order_fail():
    text = "Date,10 Yr\n1/4/00,6.4\n1/3/00,6.5\n"
    with pytest.raises(ValueError, match="is not after"):
        r.parse_treasury_csv(text, "10 Yr", (2000, 2009))


def test_treasury_row_with_an_extra_field_fails():
    text = "Date,10 Yr\n1/3/00,6.5,9\n"
    with pytest.raises(ValueError, match="field count"):
        r.parse_treasury_csv(text, "10 Yr", (2000, 2009))


# ---------- BLS parsing ----------


def test_bls_answer_becomes_twelve_months_with_the_text_unchanged():
    rows = r.parse_bls_response(BLS_2017, "CUUR0000SA0", 2017, 2017)

    assert len(rows) == 12
    assert rows[0][0] == dt.date(2017, 1, 1)
    assert rows[-1] == (dt.date(2017, 12, 1), "246.524")


def test_a_truncated_range_is_caught_by_its_message():
    # What BLS really sends for 2007-2017: success, 10 years, and one message
    doc = copy.deepcopy(BLS_2017)
    doc["message"] = [
        "Year range has been reduced to the system-allowed limit of 10 years."
    ]
    with pytest.raises(ValueError, match="reduced"):
        r.parse_bls_response(doc, "CUUR0000SA0", 2017, 2017)


def test_a_missing_month_fails():
    doc = copy.deepcopy(BLS_2017)
    doc["Results"]["series"][0]["data"].pop(0)  # drop December
    with pytest.raises(ValueError, match="missing months"):
        r.parse_bls_response(doc, "CUUR0000SA0", 2017, 2017)


def test_years_other_than_requested_fail():
    with pytest.raises(ValueError, match="unexpected months"):
        r.parse_bls_response(BLS_2017, "CUUR0000SA0", 2016, 2016)


def test_an_annual_average_row_is_skipped():
    doc = copy.deepcopy(BLS_2017)
    doc["Results"]["series"][0]["data"].append(
        {"year": "2017", "period": "M13", "value": "245.120"}
    )
    assert len(r.parse_bls_response(doc, "CUUR0000SA0", 2017, 2017)) == 12


def test_the_wrong_series_fails():
    with pytest.raises(ValueError, match="got series"):
        r.parse_bls_response(BLS_2017, "CUSR0000SA0", 2017, 2017)


def test_a_request_over_ten_years_is_never_sent():
    with pytest.raises(ValueError, match="1 to 10 years"):
        r.bls_request_body("CUUR0000SA0", 2007, 2017)


def test_canonical_csv_is_exact_and_round_trips():
    rows = [(dt.date(2007, 1, 1), "202.416"), (dt.date(2007, 2, 1), "203.499")]
    data = r.canonical_csv(rows)

    assert data == b"observation_date,value\n2007-01-01,202.416\n2007-02-01,203.499\n"
    assert r.parse_canonical_csv(data.decode()) == [
        (dt.date(2007, 1, 1), 202.416),
        (dt.date(2007, 2, 1), 203.499),
    ]


def test_canonical_csv_refuses_repeated_months():
    rows = [(dt.date(2007, 1, 1), "1"), (dt.date(2007, 1, 1), "2")]
    with pytest.raises(ValueError, match="no repeats"):
        r.canonical_csv(rows)


# ---------- download -> Bronze ----------


def test_treasury_ingest_uploads_both_files_and_a_manifest():
    s3 = FakeS3()
    manifest = r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)

    prefix = "bronze/reference/series_id=treasury_10y/"
    assert set(s3.objects) == {
        prefix + "par-yield-curve-rates-2000-2009.csv",
        prefix + "par-yield-curve-rates-2010-2019.csv",
        prefix + "manifest.json",
    }
    assert s3.objects[prefix + "par-yield-curve-rates-2010-2019.csv"] == TSY_2010S
    assert manifest["bronze_row_count"] == 6 + 5
    assert (manifest["first_date"], manifest["last_date"]) == (
        "2000-01-03",
        "2017-12-29",
    )
    assert manifest["silver_row_count"] is None
    assert json.loads(s3.objects[prefix + "manifest.json"]) == manifest


def test_a_changed_treasury_file_uploads_nothing():
    source = treasury_source()
    source["files"][1]["expected_sha256"] = "0" * 64
    s3 = FakeS3()

    with pytest.raises(ValueError, match="does not match pinned"):
        r.ingest_to_bronze(source, treasury_http(), s3, BUCKET, NOW)
    # The first file passed its pin, but nothing goes up until every check passed
    assert s3.objects == {}


def test_bls_ingest_keeps_the_raw_answer_and_pins_the_canonical_csv():
    s3 = FakeS3()
    http = FakeHttp(post=[json.dumps(BLS_2017).encode()])
    manifest = r.ingest_to_bronze(bls_source(bls_2017_pin()), http, s3, BUCKET, NOW)

    prefix = "bronze/reference/series_id=cpi_u/"
    assert http.posted == [
        {"seriesid": ["CUUR0000SA0"], "startyear": "2017", "endyear": "2017"}
    ]
    assert prefix + "CUUR0000SA0_2017-2017.json" in s3.objects  # audit copy
    [file] = manifest["files"]
    assert file["bronze_key"] == prefix + "CUUR0000SA0.csv"
    assert file["sha256"] == r.sha256_hex(s3.objects[file["bronze_key"]])
    assert manifest["bronze_row_count"] == 12


def test_bls_answer_that_differs_from_the_pin_uploads_nothing():
    s3 = FakeS3()
    http = FakeHttp(post=[json.dumps(BLS_2017).encode()])

    with pytest.raises(ValueError, match="CUUR0000SA0.csv: SHA-256"):
        r.ingest_to_bronze(bls_source("f" * 64), http, s3, BUCKET, NOW)
    assert s3.objects == {}


# ---------- Bronze -> Silver ----------

INGESTED_AT = dt.datetime(2026, 12, 3, 12, 0, tzinfo=dt.UTC)


def _silver_rows(s3, series_id):
    key = r.silver_folder(series_id) + "part-0.parquet"
    return pq.read_table(io.BytesIO(s3.objects[key]))


def test_treasury_silver_has_every_bronze_row_and_the_schema_columns():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    result = r.bronze_to_silver("treasury_10y", s3, BUCKET, INGESTED_AT)

    table = _silver_rows(s3, "treasury_10y")
    assert result["silver_rows"] == table.num_rows == 11
    assert table.column_names == [c["name"] for c in r.load_schema()["columns"]]
    assert table.column("value").null_count == 1  # the 10/11/2010 holiday
    sources = set(table.column("source_file").to_pylist())
    assert sources == {
        "par-yield-curve-rates-2000-2009.csv",
        "par-yield-curve-rates-2010-2019.csv",
    }
    stamps = set(table.column("ingested_at").to_pylist())
    assert stamps == {dt.datetime(2026, 12, 3, 12, 0)}


def test_bls_silver_reads_the_canonical_csv():
    s3 = FakeS3()
    http = FakeHttp(post=[json.dumps(BLS_2017).encode()])
    r.ingest_to_bronze(bls_source(bls_2017_pin()), http, s3, BUCKET, NOW)
    r.bronze_to_silver("cpi_u", s3, BUCKET, INGESTED_AT)

    table = _silver_rows(s3, "cpi_u")
    assert table.num_rows == 12
    assert table.column("value").to_pylist()[-1] == 246.524
    assert set(table.column("source_file").to_pylist()) == {"CUUR0000SA0.csv"}


def test_silver_rerun_leaves_one_file_in_the_folder():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    stale = r.silver_folder("treasury_10y") + "part-old.parquet"
    s3.objects[stale] = b"left from an earlier run"

    r.bronze_to_silver("treasury_10y", s3, BUCKET, INGESTED_AT)

    folder = [k for k in s3.objects if k.startswith(r.silver_folder("treasury_10y"))]
    assert folder == [r.silver_folder("treasury_10y") + "part-0.parquet"]


def test_bronze_changed_after_download_never_reaches_silver():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    key = "bronze/reference/series_id=treasury_10y/par-yield-curve-rates-2010-2019.csv"
    s3.objects[key] = TSY_2010S.replace(b"2.41", b"9.99")

    with pytest.raises(ValueError, match="does not match pinned"):
        r.bronze_to_silver("treasury_10y", s3, BUCKET, INGESTED_AT)
    assert not any(k.startswith("silver/") for k in s3.objects)


def test_an_unpinned_manifest_never_reaches_silver():
    s3 = FakeS3()
    manifest = r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    manifest["files"][0]["expected_sha256"] = None
    r.write_manifest(s3, BUCKET, manifest)

    with pytest.raises(ValueError, match="not pinned"):
        r.bronze_to_silver("treasury_10y", s3, BUCKET, INGESTED_AT)


def test_silver_count_is_recorded_on_a_new_manifest():
    manifest = {"series_id": "cpi_u", "silver_row_count": None}
    updated = r.apply_silver_count(manifest, 132, NOW)

    assert updated["silver_row_count"] == 132
    assert updated["silver_checked_at"] == NOW
    assert manifest["silver_row_count"] is None  # the input is not changed


# ---------- the schema shared with Terraform ----------


def test_schema_is_partitioned_by_series_and_ends_with_lineage():
    schema = r.load_schema()

    assert schema["table"] == "hmda_silver.reference_series"
    assert schema["partition_keys"] == [{"name": "series_id", "type": "string"}]
    names = [c["name"] for c in schema["columns"]]
    assert names[-3:] == ["source_file", "source_sha256", "ingested_at"]
    assert r.arrow_schema().names == names


# ---------- reruns reuse Bronze ----------


class OfflineHttp:
    """Fails the test if anything is downloaded."""

    def get(self, *args, **kwargs):
        raise AssertionError("downloaded although Bronze already holds the pins")

    post = get


def test_a_rerun_with_the_same_pins_downloads_nothing():
    s3 = FakeS3()
    first = r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)

    again = r.ingest_to_bronze(treasury_source(), OfflineHttp(), s3, BUCKET, "later")

    assert again == first  # same manifest, same downloaded_at


def test_a_changed_pin_forces_a_fresh_download():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    source = treasury_source()
    source["files"][1]["expected_sha256"] = "0" * 64

    with pytest.raises(ValueError, match="does not match pinned"):
        r.ingest_to_bronze(source, treasury_http(), s3, BUCKET, "later")


def test_a_changed_bronze_file_forces_a_fresh_download():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    key = "bronze/reference/series_id=treasury_10y/par-yield-curve-rates-2010-2019.csv"
    s3.objects[key] = b"tampered"
    http = treasury_http()

    manifest = r.ingest_to_bronze(treasury_source(), http, s3, BUCKET, "later")

    assert manifest["downloaded_at"] == "later"
    assert s3.objects[key] == TSY_2010S  # the pinned bytes are back


def test_an_edited_citation_forces_a_fresh_download():
    s3 = FakeS3()
    r.ingest_to_bronze(treasury_source(), treasury_http(), s3, BUCKET, NOW)
    source = {**treasury_source(), "citation": "a corrected citation"}

    manifest = r.ingest_to_bronze(source, treasury_http(), s3, BUCKET, "later")

    assert manifest["citation"] == "a corrected citation"
