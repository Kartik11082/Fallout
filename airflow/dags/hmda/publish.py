"""Publish the site data: validate everything, then upload, then clear CloudFront.

Pure orchestration. The S3 and CloudFront clients are parameters, so tests pass fakes.
Order matters and is the whole point of this module:
  1. collect_files   reads Athena + S3 and runs every guard. Uploads NOTHING.
  2. publish         data files first, meta.json last, then one CloudFront invalidation.
A failing guard therefore leaves the previously published site untouched.

Files are {site_path: bytes}: data/*.json for the page, data/parquet/*.parquet for
DuckDB, exports/csv/*.csv for download.
"""

import hashlib
import json
import posixpath

from hmda.export import DATA_PREFIX, SCHEMA_VERSION, export_marts, to_json
from hmda.model_export import export_models
from hmda.provenance import export_provenance

META_KEY = DATA_PREFIX + "meta.json"
DATA_CACHE = "max-age=300"  # browsers may reuse a data file for 5 minutes
META_CACHE = "no-cache"  # browsers must re-check meta.json every time (cheap, via ETag)

# Without the right type a browser may refuse to parse a file, and DuckDB
# relies on it too. A file with any other extension is refused
CONTENT_TYPES = {
    ".json": "application/json",
    ".csv": "text/csv; charset=utf-8",
    ".parquet": "application/vnd.apache.parquet",
}

# Every prefix publish() writes under. One wildcard path counts as one of
# CloudFront's 1,000 free invalidations a month, so two per run
INVALIDATION_PATHS = ("/data/*", "/exports/*")


def collect_files(fetch, s3, lake_bucket: str) -> dict[str, bytes]:
    """Every published file as {site_path: bytes}: the marts, provenance and the
    latest model results. Raises if any check fails."""
    files = export_marts(fetch)
    for name, text in export_provenance(s3, lake_bucket).items():
        files[DATA_PREFIX + name] = text.encode("utf-8")

    def read_lake(key: str) -> bytes | None:
        if not s3.check_for_key(key, bucket_name=lake_bucket):
            return None
        return s3.get_key(key, bucket_name=lake_bucket).get()["Body"].read()

    years_loaded = json.loads(files[DATA_PREFIX + "yearly.json"])["years_loaded"]
    files.update(export_models(read_lake, years_loaded))
    return files


def build_meta(files: dict[str, bytes], generated_at: str) -> str:
    """meta.json: when this export ran, which years it holds, and a fingerprint per file."""
    years_loaded = json.loads(files[DATA_PREFIX + "yearly.json"])["years_loaded"]
    meta = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "years_loaded": years_loaded,
        "files": {
            path: {
                "bytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest(),
            }
            for path, body in sorted(files.items())
        },
    }
    return to_json(meta)


def content_type(path: str) -> str:
    extension = posixpath.splitext(path)[1]
    if extension not in CONTENT_TYPES:
        raise ValueError(f"no content type for {path}")
    return CONTENT_TYPES[extension]


def _put(s3_client, bucket: str, key: str, body: bytes, cache_control: str) -> str:
    s3_client.put_object(
        Bucket=bucket,
        Key=key,
        Body=body,
        ContentType=content_type(key),
        CacheControl=cache_control,
    )
    return key


def publish(
    files: dict[str, bytes],
    meta: str,
    s3_client,
    bucket: str,
    cloudfront_client,
    distribution_id: str,
    caller_reference: str,
) -> list[str]:
    """Upload data files, then meta.json, then invalidate. Returns the keys written."""
    # Checked before anything is uploaded: an unknown file type, or a key CloudFront
    # would keep serving stale because no invalidation path covers it
    covered = tuple(path.strip("/*") + "/" for path in INVALIDATION_PATHS)
    for path in files:
        content_type(path)
        if not path.startswith(covered) or path == META_KEY:
            raise ValueError(f"{path} is outside {covered} or is meta.json")
    keys = [
        _put(s3_client, bucket, path, body, DATA_CACHE)
        for path, body in sorted(files.items())
    ]
    # meta.json goes last: it is the "everything above is ready" marker
    keys.append(_put(s3_client, bucket, META_KEY, meta.encode("utf-8"), META_CACHE))

    # The call returns at once; CloudFront finishes in a minute or two.
    cloudfront_client.create_invalidation(
        DistributionId=distribution_id,
        InvalidationBatch={
            "Paths": {
                "Quantity": len(INVALIDATION_PATHS),
                "Items": list(INVALIDATION_PATHS),
            },
            "CallerReference": caller_reference,  # unique per run, so a retry is safe
        },
    )
    return keys
