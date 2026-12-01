MANIFEST_FIELDS = [
    # design.md §3 "Bronze manifest fields"
    "source_url",
    "file_variant",
    "sha256",
    "bytes",
    "etag",
    "last_modified",
    "downloaded_at",
    "published_record_count",
    "loaded_record_count",
    "verified",
]

# Set by verify_count, so not expected on the incoming source dict
_SET_LATER = {"loaded_record_count", "verified"}

EXTRA_FIELDS = [
    "activity_year",
    "subset",
    "published_count_source",
    "zip_key",
    "csv_gz_key",
    "member_name",
    "uncompressed_bytes",
]


def build_manifest(source: dict) -> dict:
    """The manifest as written right after extract: not yet verified."""
    missing = [f for f in MANIFEST_FIELDS if f not in _SET_LATER and f not in source]
    if missing:
        raise ValueError(f"Source is missing manifest fields: {missing}")

    return {
        **{f: source[f] for f in MANIFEST_FIELDS if f not in _SET_LATER},
        "loaded_record_count": None,
        "verified": False,
        **{f: source.get(f) for f in EXTRA_FIELDS},
    }


def apply_count(manifest: dict, loaded_record_count: int, verified_at: str) -> dict:
    """Return a NEW manifest with the Athena count recorded and verified set."""
    return {
        **manifest,
        "loaded_record_count": loaded_record_count,
        "verified": loaded_record_count == manifest["published_record_count"],
        "verified_at": verified_at,
    }


def apply_panel_count(
    manifest: dict, loaded_record_count: int, counted_at: str
) -> dict:
    """Return a NEW Panel manifest with its Bronze count recorded.

    The CFPB publishes no Panel count, so `verified` stays False: the Panel gate is
    "fingerprinted and counted" (silver_panel.panel_lineage), never "verified".
    """
    if loaded_record_count == 0:
        raise ValueError(
            f"year={manifest.get('activity_year')}: Athena counted 0 rows "
            "in the Bronze Panel file"
        )
    return {
        **manifest,
        "loaded_record_count": loaded_record_count,
        "verified": False,
        "counted_at": counted_at,
    }
