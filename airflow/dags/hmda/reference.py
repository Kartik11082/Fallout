"""Reference series (Treasury 10-year yield, BLS CPI): download -> Bronze -> Silver.

The HMDA rules, applied to much smaller files (ADR 0012):
- every download is checked against a pinned SHA-256 BEFORE anything reaches Bronze;
- Silver re-reads Bronze from S3 (the hand-off between tasks) and refuses a manifest
  whose files are not pinned;
- rows in = rows out: Silver keeps one row per Bronze row, a blank value as null.

The parse_* functions are pure: text in, rows out. ingest_to_bronze and bronze_to_silver
do the I/O, with their HTTP and S3 clients passed in, so tests use fakes.
"""

import csv
import datetime as dt
import hashlib
import io
import json
import math
import re
from pathlib import Path

SOURCES_FILE = Path(__file__).parent / "reference_sources.yaml"
SCHEMA_FILE = Path(__file__).parent / "silver_reference.json"
SILVER_DATABASE = "hmda_silver"
SILVER_TABLE = "reference_series"
# A generic name: no personal contact details leave this machine
USER_AGENT = "hmda-portfolio-pipeline/1.0"
BLS_MAX_YEARS = 10  # the keyless API's limit per request
CANONICAL_HEADER = ["observation_date", "value"]
KINDS = ("treasury_csv", "bls_api")

_SERIES_ID = re.compile(r"^[a-z0-9_]+$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_BLS_MONTH = re.compile(r"^M(0[1-9]|1[0-2])$")


# ---------- sources and names ----------


def check_series_id(series_id: str) -> str:
    """series_id goes into S3 keys and SQL, so only [a-z0-9_] is allowed."""
    if not isinstance(series_id, str) or not _SERIES_ID.match(series_id):
        raise ValueError(f"Bad series_id {series_id!r}: use a-z, 0-9 and _ only")
    return series_id


def _pins(source: dict) -> list[str]:
    if source["kind"] == "treasury_csv":
        return [f["expected_sha256"] for f in source["files"]]
    return [source["expected_sha256"]]


def load_reference_sources() -> list[dict]:
    """Every entry of reference_sources.yaml, checked: known kind, unique id, real pins."""
    import yaml

    with open(SOURCES_FILE, encoding="utf-8") as f:
        sources = yaml.safe_load(f)

    ids = [check_series_id(s["series_id"]) for s in sources]
    if len(ids) != len(set(ids)):
        raise ValueError(f"A series_id appears twice: {ids}")
    for source in sources:
        if source["kind"] not in KINDS:
            raise ValueError(f"{source['series_id']}: unknown kind {source['kind']!r}")
        for pin in _pins(source):
            # null or a placeholder is refused: these files are never taken unpinned
            if not isinstance(pin, str) or not _SHA256.match(pin):
                raise ValueError(
                    f"{source['series_id']}: expected_sha256 {pin!r} is not a SHA-256"
                )
    return sources


def bronze_prefix(series_id: str) -> str:
    return f"bronze/reference/series_id={check_series_id(series_id)}/"


def silver_folder(series_id: str) -> str:
    """Must match the Glue table's storage.location.template."""
    return f"silver/{SILVER_TABLE}/series_id={check_series_id(series_id)}/"


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_pin(name: str, actual: str, expected: str) -> None:
    if actual != expected:
        raise ValueError(
            f"{name}: SHA-256 {actual} does not match pinned {expected}. "
            "The file has changed"
        )


# ---------- parsing (pure) ----------


def _finite(raw: str, where: str) -> float:
    value = float(raw)  # raises on text that isn't a number
    if not math.isfinite(value):
        raise ValueError(f"{where}: {raw!r} is not a finite number")
    return value


def parse_treasury_csv(
    text: str, value_column: str, years: tuple[int, int]
) -> list[tuple[dt.date, float | None]]:
    """One Treasury decade file -> [(date, value or None)], dates strictly increasing.

    The Date column has two-digit years ("1/3/00"), so every date must fall inside
    the file's `years`: a misread century fails here instead of landing in 1900.
    A blank value (10/11/2010, a bond-market holiday) is kept as None.
    """
    first, last = years
    reader = csv.DictReader(io.StringIO(text.removeprefix("﻿")))
    header = reader.fieldnames or []
    if not header or header[0] != "Date" or value_column not in header:
        raise ValueError(
            f"Treasury header {header} needs 'Date' first and a {value_column!r} column"
        )

    rows: list[tuple[dt.date, float | None]] = []
    for row in reader:
        where = f"line {reader.line_num}"
        if None in row or None in row.values():
            raise ValueError(f"{where}: field count differs from the header: {row}")
        date = dt.datetime.strptime(row["Date"], "%m/%d/%y").date()
        if not first <= date.year <= last:
            raise ValueError(
                f"{where}: {row['Date']} reads as {date}, outside {first}-{last}"
            )
        if rows and date <= rows[-1][0]:
            raise ValueError(f"{where}: {date} is not after {rows[-1][0]}")
        raw = row[value_column].strip()
        rows.append((date, _finite(raw, where) if raw else None))

    if not rows:
        raise ValueError("Treasury file has a header but no rows")
    return rows


def bls_request_body(bls_series_id: str, start: int, end: int) -> dict:
    if not 1 <= end - start + 1 <= BLS_MAX_YEARS:
        raise ValueError(
            f"{start}-{end}: one BLS request covers 1 to {BLS_MAX_YEARS} years"
        )
    return {"seriesid": [bls_series_id], "startyear": str(start), "endyear": str(end)}


def parse_bls_response(
    doc: dict, bls_series_id: str, start: int, end: int
) -> list[tuple[dt.date, str]]:
    """One BLS API answer -> [(first of month, value text)], sorted.

    Values stay text, exactly as BLS sent them, so the canonical CSV (and its pin)
    never depends on how Python prints a float. Fails on any BLS message: a range
    over 10 years comes back "REQUEST_SUCCEEDED", cut short, with only a message.
    """
    where = f"BLS {bls_series_id} {start}-{end}"
    if doc.get("status") != "REQUEST_SUCCEEDED":
        raise ValueError(f"{where}: status {doc.get('status')!r}: {doc.get('message')}")
    if doc.get("message"):
        raise ValueError(f"{where}: BLS answered with messages {doc['message']}")
    series = doc["Results"]["series"]
    if [s["seriesID"] for s in series] != [bls_series_id]:
        raise ValueError(f"{where}: got series {[s['seriesID'] for s in series]}")

    values: dict[dt.date, str] = {}
    for obs in series[0]["data"]:
        if obs["period"] == "M13":  # an annual average, not a month
            continue
        month = _BLS_MONTH.match(obs["period"])
        if not month:
            raise ValueError(f"{where}: unexpected period {obs['period']!r}")
        date = dt.date(int(obs["year"]), int(month.group(1)), 1)
        if date in values:
            raise ValueError(f"{where}: {date} appears twice")
        _finite(obs["value"], f"{where} {date}")
        values[date] = obs["value"]

    expected = {dt.date(y, m, 1) for y in range(start, end + 1) for m in range(1, 13)}
    if values.keys() != expected:
        raise ValueError(
            f"{where}: missing months {sorted(expected - values.keys())}, "
            f"unexpected months {sorted(values.keys() - expected)}"
        )
    return sorted(values.items())


def canonical_csv(rows: list[tuple[dt.date, str]]) -> bytes:
    """The BLS rows as the file we fingerprint: fixed header, ISO dates, LF endings."""
    dates = [d for d, _ in rows]
    if dates != sorted(set(dates)):
        raise ValueError("Canonical rows must be sorted by date with no repeats")
    lines = [",".join(CANONICAL_HEADER)] + [f"{d.isoformat()},{v}" for d, v in rows]
    return ("\n".join(lines) + "\n").encode("ascii")


def parse_canonical_csv(text: str) -> list[tuple[dt.date, float]]:
    reader = csv.reader(io.StringIO(text))
    header = next(reader, None)
    if header != CANONICAL_HEADER:
        raise ValueError(f"Canonical header {header} is not {CANONICAL_HEADER}")
    rows: list[tuple[dt.date, float]] = []
    for line in reader:
        where = f"line {reader.line_num}"
        date = dt.date.fromisoformat(line[0])
        if rows and date <= rows[-1][0]:
            raise ValueError(f"{where}: {date} is not after {rows[-1][0]}")
        rows.append((date, _finite(line[1], where)))
    return rows


# ---------- Silver table ----------

_ARROW_TYPES = {
    "date": "date32",
    "double": "float64",
    "string": "string",
    "timestamp": "timestamp",
}


def load_schema() -> dict:
    """The Silver schema shared with Terraform (silver_reference.json)."""
    with open(SCHEMA_FILE, encoding="utf-8") as f:
        return json.load(f)


def arrow_schema():
    """The Parquet schema: the JSON's columns, without the partition column (that
    lives in the folder name, series_id=..., as Hive and Athena expect)."""
    import pyarrow as pa

    fields = []
    for column in load_schema()["columns"]:
        kind = _ARROW_TYPES[column["type"]]
        type_ = pa.timestamp("us") if kind == "timestamp" else getattr(pa, kind)()
        fields.append(pa.field(column["name"], type_))
    return pa.schema(fields)


def silver_table(rows: list[tuple], ingested_at: dt.datetime):
    """rows: (date, value or None, source_file, source_sha256) -> a pyarrow Table."""
    import pyarrow as pa

    # Hive timestamps carry no zone: store UTC wall-clock time
    stamp = ingested_at.astimezone(dt.UTC).replace(tzinfo=None)
    columns = list(zip(*rows, strict=True)) if rows else [[], [], [], []]
    return pa.Table.from_arrays(
        [*map(list, columns), [stamp] * len(rows)], schema=arrow_schema()
    )


def parquet_bytes(table) -> bytes:
    import pyarrow.parquet as pq

    buffer = io.BytesIO()
    # INT96 timestamps, like Spark writes for the LAR and Panel Silver tables that
    # Athena already reads, so ingested_at behaves the same in every Silver table
    pq.write_table(table, buffer, use_deprecated_int96_timestamps=True)
    return buffer.getvalue()


def silver_count_sql(series_id: str) -> str:
    return (
        f"SELECT COUNT(*) AS n FROM {SILVER_DATABASE}.{SILVER_TABLE} "
        f"WHERE series_id = '{check_series_id(series_id)}'"
    )


# ---------- manifests ----------

# Copied from reference_sources.yaml into every manifest, so Bronze describes itself
_SOURCE_FIELDS = (
    "series_id",
    "kind",
    "title",
    "publisher",
    "unit",
    "frequency",
    "citation",
    "rights",
    "pin_source",
    "value_column",
    "bls_series_id",
)


def check_manifest_pins(manifest: dict) -> None:
    """Refuse a manifest unless every file it lists matches its pin."""
    files = manifest.get("files") or []
    if not files:
        raise ValueError(f"{manifest.get('series_id')}: manifest lists no files")
    for f in files:
        if not f.get("sha256") or f.get("sha256") != f.get("expected_sha256"):
            raise ValueError(
                f"{manifest.get('series_id')}: {f.get('bronze_key')} is not pinned; "
                "an unpinned file never moves up to Silver"
            )


def apply_silver_count(manifest: dict, silver_rows: int, checked_at: str) -> dict:
    """Return a NEW manifest with Athena's Silver count recorded."""
    return {
        **manifest,
        "silver_row_count": silver_rows,
        "silver_checked_at": checked_at,
    }


# ---------- I/O ----------


def _get(http, url: str) -> bytes:
    response = http.get(url, headers={"User-Agent": USER_AGENT}, timeout=60)
    response.raise_for_status()
    return response.content


def _post_json(http, url: str, body: dict) -> bytes:
    response = http.post(url, json=body, headers={"User-Agent": USER_AGENT}, timeout=60)
    response.raise_for_status()
    return response.content


def _download_treasury(source: dict, http, prefix: str):
    uploads, files, rows = {}, [], []
    for f in source["files"]:
        body = _get(http, f["source_url"])
        name = f["source_url"].rsplit("/", 1)[-1]
        sha = sha256_hex(body)
        check_pin(name, sha, f["expected_sha256"])
        parsed = parse_treasury_csv(
            body.decode("utf-8"), source["value_column"], tuple(f["years"])
        )
        if rows and parsed[0][0] <= rows[-1][0]:
            raise ValueError(f"{name} overlaps the file before it")
        rows.extend(parsed)
        uploads[prefix + name] = body
        files.append(
            {
                "source_url": f["source_url"],
                "bronze_key": prefix + name,
                "years": f["years"],
                "sha256": sha,
                "expected_sha256": f["expected_sha256"],
                "bytes": len(body),
            }
        )
    return uploads, files, rows


def _download_bls(source: dict, http, prefix: str):
    bls_id = source["bls_series_id"]
    uploads, raw_keys, rows = {}, [], []
    for start, end in source["year_ranges"]:
        body = _post_json(http, source["api_url"], bls_request_body(bls_id, start, end))
        rows.extend(parse_bls_response(json.loads(body), bls_id, start, end))
        # The raw answer is kept for audit only: its bytes change on every call
        key = f"{prefix}{bls_id}_{start}-{end}.json"
        uploads[key] = body
        raw_keys.append(key)
    rows.sort()
    canonical = canonical_csv(rows)  # also refuses overlapping year ranges
    name = f"{bls_id}.csv"
    sha = sha256_hex(canonical)
    check_pin(name, sha, source["expected_sha256"])
    uploads[prefix + name] = canonical
    files = [
        {
            "source_url": source["api_url"],
            "bronze_key": prefix + name,
            "raw_keys": raw_keys,
            "sha256": sha,
            "expected_sha256": source["expected_sha256"],
            "bytes": len(canonical),
        }
    ]
    return uploads, files, rows


def bronze_is_current(source: dict, s3, bucket: str) -> dict | None:
    """The Bronze manifest, if Bronze already holds exactly what `source` pins.

    "Current" means: the manifest's source fields equal the YAML entry's, its files
    carry the same pins, and every file in Bronze still hashes to its pin. Any edit to
    the YAML entry, or any changed byte in Bronze, means a fresh download.
    """
    prefix = bronze_prefix(source["series_id"])
    listed = s3.list_objects_v2(Bucket=bucket, Prefix=prefix + "manifest.json")
    if not listed.get("Contents"):
        return None
    manifest = read_manifest(s3, bucket, source["series_id"])
    if any(manifest.get(f) != source.get(f) for f in _SOURCE_FIELDS):
        return None
    if [f.get("expected_sha256") for f in manifest.get("files", [])] != _pins(source):
        return None
    for f in manifest["files"]:
        body = s3.get_object(Bucket=bucket, Key=f["bronze_key"])["Body"].read()
        if sha256_hex(body) != f["expected_sha256"]:
            return None
    return manifest


def ingest_to_bronze(source: dict, http, s3, bucket: str, downloaded_at: str) -> dict:
    """Download one series, check every pin, THEN upload it and its manifest.

    http: a requests-like object (requests itself, or a Session)
    s3:   a boto3 S3 client
    A failed pin or parse uploads nothing, so Bronze only ever holds checked bytes.
    If Bronze already holds the pinned files, nothing is downloaded: the data is
    frozen, so a BLS or Treasury outage can't turn an HMDA batch red.
    """
    current = bronze_is_current(source, s3, bucket)
    if current is not None:
        return current

    prefix = bronze_prefix(source["series_id"])
    download = _download_treasury if source["kind"] == "treasury_csv" else _download_bls
    uploads, files, rows = download(source, http, prefix)

    manifest = {
        **{field: source.get(field) for field in _SOURCE_FIELDS},
        "files": files,
        "bronze_row_count": len(rows),
        "first_date": rows[0][0].isoformat(),
        "last_date": rows[-1][0].isoformat(),
        "downloaded_at": downloaded_at,
        "silver_row_count": None,
    }
    for key, body in uploads.items():
        s3.put_object(Bucket=bucket, Key=key, Body=body)
    s3.put_object(
        Bucket=bucket,
        Key=prefix + "manifest.json",
        Body=json.dumps(manifest, indent=2).encode("utf-8"),
        ContentType="application/json",
    )
    return manifest


def read_manifest(s3, bucket: str, series_id: str) -> dict:
    key = bronze_prefix(series_id) + "manifest.json"
    manifest = json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
    if manifest.get("series_id") != series_id:
        raise ValueError(f"{key} is for {manifest.get('series_id')!r}, not {series_id}")
    return manifest


def write_manifest(s3, bucket: str, manifest: dict) -> None:
    s3.put_object(
        Bucket=bucket,
        Key=bronze_prefix(manifest["series_id"]) + "manifest.json",
        Body=json.dumps(manifest, indent=2).encode("utf-8"),
        ContentType="application/json",
    )


def bronze_to_silver(series_id: str, s3, bucket: str, ingested_at: dt.datetime) -> dict:
    """Bronze files -> one Silver Parquet file for the series. Called by the DAG.

    Re-reads the manifest and the files from S3, refuses unpinned or changed files,
    and fails unless Silver gets exactly bronze_row_count rows.
    """
    manifest = read_manifest(s3, bucket, series_id)
    check_manifest_pins(manifest)

    rows = []
    for f in manifest["files"]:
        body = s3.get_object(Bucket=bucket, Key=f["bronze_key"])["Body"].read()
        # Bronze must still hold the bytes that passed the pin at download time
        check_pin(f["bronze_key"], sha256_hex(body), f["sha256"])
        text = body.decode("utf-8")
        if manifest["kind"] == "treasury_csv":
            parsed = parse_treasury_csv(
                text, manifest["value_column"], tuple(f["years"])
            )
        else:
            parsed = parse_canonical_csv(text)
        name = f["bronze_key"].rsplit("/", 1)[-1]
        rows.extend((date, value, name, f["sha256"]) for date, value in parsed)

    if len(rows) != manifest["bronze_row_count"]:
        raise ValueError(
            f"{series_id}: parsed {len(rows)} rows, manifest says "
            f"{manifest['bronze_row_count']}"
        )

    table = silver_table(rows, ingested_at)
    folder = silver_folder(series_id)
    key = folder + "part-0.parquet"
    s3.put_object(Bucket=bucket, Key=key, Body=parquet_bytes(table))
    # Overwrite exactly this series' folder: drop any other file left from before
    listed = s3.list_objects_v2(Bucket=bucket, Prefix=folder).get("Contents", [])
    stale = [{"Key": o["Key"]} for o in listed if o["Key"] != key]
    if stale:
        s3.delete_objects(Bucket=bucket, Delete={"Objects": stale})

    return {"series_id": series_id, "silver_rows": table.num_rows, "key": key}
