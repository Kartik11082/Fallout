def zip_member_to_gzip(zip_path: str, gz_path: str) -> dict:
    """Re-compress the single CSV inside a zip as a gzip file, streaming."""
    import gzip
    import shutil
    import zipfile

    with zipfile.ZipFile(zip_path) as zf:
        members = zf.infolist()
        if len(members) != 1:
            raise ValueError(
                f"Expected exactly one member in zip file, found: {[m.filename for m in members]}"
            )
        member = members[0]

        # mtime=0 keeps the gzip header free of a timestamp, so re-runs give identical bytes
        with (
            zf.open(member) as src,
            gzip.GzipFile(gz_path, "wb", compresslevel=6, mtime=0) as dst,
        ):
            shutil.copyfileobj(src, dst, length=1024 * 1024)

    return {
        "member_name": member.filename,
        "uncompressed_bytes": member.file_size,
    }
