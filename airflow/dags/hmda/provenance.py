"""Bronze manifests -> provenance.json, the data behind the dashboard's Provenance page.

Same shape as export.py: pure code that gets its S3 client as a parameter and returns
{filename: json_text}. Nothing here uploads anything (the export task does that).
"""

import json

from hmda.export import SCHEMA_VERSION, to_json

# Only the LAR variant the Glue table reads, so a stray file can't reach the page
LAR_PREFIX = "bronze/lar/variant=codes/"
PANEL_PREFIX = "bronze/panel/"
REFERENCE_PREFIX = "bronze/reference/"  # Treasury 10-year yield, BLS CPI (ADR 0012)

# An ALLOWLIST: the output is public, so internal fields (zip_key, csv_gz_key, etag,
# member_name, uncompressed_bytes) stay out unless someone adds them here on purpose.
PUBLIC_FIELDS = (
    "activity_year",
    "source_url",
    "file_variant",
    "subset",
    "sha256",
    "bytes",
    "last_modified",
    "downloaded_at",
    "published_record_count",
    "published_count_source",
    "loaded_record_count",
    "verified",
    "verified_at",  # LAR only: when Athena's count was compared with the CFPB's
    "counted_at",  # Panel only: when Athena counted the Bronze rows
)


# Reference series get their own allowlist: they are not HMDA files and have no
# Activity Year. Bronze keys (bronze_key, raw_keys) stay out.
REFERENCE_PUBLIC_FIELDS = (
    "series_id",
    "title",
    "publisher",
    "unit",
    "frequency",
    "citation",
    "rights",
    "pin_source",
    "downloaded_at",
    "first_date",
    "last_date",
    "bronze_row_count",
    "silver_row_count",
    "silver_checked_at",
)
REFERENCE_FILE_FIELDS = ("source_url", "sha256", "expected_sha256", "bytes")


def read_manifests(s3, bucket: str, prefix: str) -> list[dict]:
    """Load every manifest.json under a prefix. `s3` is an S3Hook (or a test fake)."""
    keys = s3.list_keys(bucket_name=bucket, prefix=prefix) or []
    return [
        json.loads(s3.read_key(key, bucket_name=bucket))
        for key in sorted(keys)
        if key.endswith("/manifest.json")
    ]


def lar_status(manifest: dict) -> str:
    """verified | mismatch | pending, after checking the manifest agrees with itself."""
    loaded = manifest.get("loaded_record_count")
    published = manifest.get("published_record_count")
    counts_agree = loaded is not None and loaded == published
    # `verified` is only ever set by comparing the two counts, so they must agree
    if bool(manifest.get("verified")) != counts_agree:
        raise ValueError(
            f"year={manifest.get('activity_year')}: manifest says verified="
            f"{manifest.get('verified')}, but loaded={loaded} and published={published}"
        )
    if loaded is None:
        return "pending"
    return "verified" if counts_agree else "mismatch"


def panel_status(manifest: dict) -> str:
    """counted | pending. Panel is never 'verified': the CFPB publishes no Panel count."""
    loaded = manifest.get("loaded_record_count")
    return "counted" if loaded else "pending"


def _rows(manifests: list[dict], status_of) -> list[dict]:
    rows = []
    for manifest in manifests:
        if "activity_year" not in manifest:
            raise ValueError("A manifest has no activity_year")
        row = {field: manifest.get(field) for field in PUBLIC_FIELDS}
        row["status"] = status_of(manifest)
        rows.append(row)
    rows.sort(key=lambda row: row["activity_year"])
    years = [row["activity_year"] for row in rows]
    if len(years) != len(set(years)):
        raise ValueError(f"Two manifests claim the same year: {years}")
    return rows


def reference_status(manifest: dict) -> str:
    """pinned | loaded | mismatch. Never 'verified': that word belongs to HMDA years.

    pinned:   every file matched its pinned SHA-256; Silver not counted yet
    loaded:   and Athena's Silver count equals the Bronze row count
    mismatch: Athena's count differs (exported, not hidden, like a LAR mismatch)
    """
    series_id = manifest.get("series_id")
    files = manifest.get("files") or []
    # A manifest is only written after every pin passed, so this can't happen honestly
    if not files or any(f.get("sha256") != f.get("expected_sha256") for f in files):
        raise ValueError(
            f"series={series_id}: manifest lists a file that is not pinned"
        )
    silver = manifest.get("silver_row_count")
    if silver is None:
        return "pinned"
    return "loaded" if silver == manifest.get("bronze_row_count") else "mismatch"


def _reference_rows(manifests: list[dict]) -> list[dict]:
    rows = []
    for manifest in manifests:
        if "series_id" not in manifest:
            raise ValueError("A reference manifest has no series_id")
        row = {field: manifest.get(field) for field in REFERENCE_PUBLIC_FIELDS}
        row["files"] = [
            {field: f.get(field) for field in REFERENCE_FILE_FIELDS}
            for f in manifest["files"]
        ]
        row["status"] = reference_status(manifest)
        rows.append(row)
    rows.sort(key=lambda row: row["series_id"])
    ids = [row["series_id"] for row in rows]
    if len(ids) != len(set(ids)):
        raise ValueError(f"Two manifests claim the same series: {ids}")
    return rows


def build_provenance(
    lar_manifests: list[dict],
    panel_manifests: list[dict],
    reference_manifests: list[dict] = (),
) -> dict:
    if not lar_manifests:
        raise ValueError(f"No LAR manifests under {LAR_PREFIX}: nothing to publish")
    # No timestamp: same manifests in, same bytes out
    return {
        "schema_version": SCHEMA_VERSION,
        "lar": _rows(lar_manifests, lar_status),
        "panel": _rows(panel_manifests, panel_status),
        # Empty until the reference branch has run once: not an error
        "reference": _reference_rows(list(reference_manifests)),
    }


def export_provenance(s3, bucket: str) -> dict[str, str]:
    """Read every manifest in the lake and return {"provenance.json": json_text}."""
    document = build_provenance(
        read_manifests(s3, bucket, LAR_PREFIX),
        read_manifests(s3, bucket, PANEL_PREFIX),
        read_manifests(s3, bucket, REFERENCE_PREFIX),
    )
    return {"provenance.json": to_json(document)}
