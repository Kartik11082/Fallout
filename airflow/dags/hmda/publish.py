"""Publish the dashboard data: validate everything, then upload, then clear CloudFront.

Pure orchestration. The S3 and CloudFront clients are parameters, so tests pass fakes.
Order matters and is the whole point of this module:
  1. collect_files   reads Athena + S3 and runs every guard. Uploads NOTHING.
  2. publish         data files first, meta.json last, then one CloudFront invalidation.
A failing guard therefore leaves the previously published site untouched.
"""

import hashlib
import json

from hmda.export import SCHEMA_VERSION, export_marts, to_json
from hmda.provenance import export_provenance

DATA_PREFIX = "data/"
META_FILENAME = "meta.json"
DATA_CACHE = "max-age=300"  # browsers may reuse a data file for 5 minutes
META_CACHE = "no-cache"  # browsers must re-check meta.json every time (cheap, via ETag)


def collect_files(fetch, s3, lake_bucket: str) -> dict[str, str]:
    """Every data file as {filename: json_text}. Raises if any check fails."""
    files = export_marts(fetch)
    files.update(export_provenance(s3, lake_bucket))
    return files


def build_meta(files: dict[str, str], generated_at: str) -> str:
    """meta.json: when this export ran, which years it holds, and a fingerprint per file."""
    years_loaded = json.loads(files["yearly.json"])["years_loaded"]
    meta = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "years_loaded": years_loaded,
        "files": {
            name: {
                "bytes": len(text.encode("utf-8")),  # bytes, not characters
                "sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            }
            for name, text in sorted(files.items())
        },
    }
    return to_json(meta)


def _put(s3_client, bucket: str, filename: str, text: str, cache_control: str) -> str:
    key = DATA_PREFIX + filename
    s3_client.put_object(
        Bucket=bucket,
        Key=key,
        Body=text.encode("utf-8"),
        ContentType="application/json",  # without it a browser may refuse to parse it
        CacheControl=cache_control,
    )
    return key


def publish(
    files: dict[str, str],
    meta: str,
    s3_client,
    bucket: str,
    cloudfront_client,
    distribution_id: str,
    caller_reference: str,
) -> list[str]:
    """Upload data files, then meta.json, then invalidate. Returns the keys written."""
    keys = [
        _put(s3_client, bucket, name, text, DATA_CACHE)
        for name, text in sorted(files.items())
    ]
    # meta.json goes last: it is the "everything above is ready" marker
    keys.append(_put(s3_client, bucket, META_FILENAME, meta, META_CACHE))

    # One wildcard path counts as one of CloudFront's 1,000 free invalidations a month.
    # The call returns at once; CloudFront finishes in a minute or two.
    cloudfront_client.create_invalidation(
        DistributionId=distribution_id,
        InvalidationBatch={
            "Paths": {"Quantity": 1, "Items": [f"/{DATA_PREFIX}*"]},
            "CallerReference": caller_reference,  # unique per run, so a retry is safe
        },
    )
    return keys
