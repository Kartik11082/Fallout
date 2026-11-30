def head_source(url: str) -> dict:
    """HEAD the Source File URL and return what the server says about it."""
    import requests

    response = requests.head(url, allow_redirects=True, timeout=30)
    response.raise_for_status()

    return {
        # [] not .get(): a missing size must fail here, not become a quiet 0
        "bytes": int(response.headers["Content-Length"]),
        "etag": response.headers.get("ETag", "").strip('"'),
        "last_modified": response.headers.get("Last-Modified", ""),
    }


def download_with_sha256(
    url: str, dest_path: str, chunk_size: int = 1024 * 1024
) -> dict:
    """Stream url to dest_path, hashing as it goes. Never holds the whole file in memory."""
    import hashlib

    import requests

    sha = hashlib.sha256()
    total = 0
    # The file loop must sit INSIDE the requests `with`: leaving that block closes the connection
    with requests.get(url, stream=True, timeout=60) as response:
        response.raise_for_status()
        with open(dest_path, "wb") as f:
            for chunk in response.iter_content(chunk_size=chunk_size):
                f.write(chunk)
                sha.update(chunk)
                total += len(chunk)

    return {"sha256": sha.hexdigest(), "bytes_downloaded": total}
