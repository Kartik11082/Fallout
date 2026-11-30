import hashlib

import requests
from hmda.fingerprint import download_with_sha256

CHUNKS = [b"first chunk,", b"second chunk,", b"third"]


class FakeResponse:
    """Stands in for a streamed requests.Response: no network involved."""

    def __init__(self, chunks):
        self._chunks = chunks

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def raise_for_status(self):
        pass

    def iter_content(self, chunk_size):
        yield from self._chunks


def test_sha256_and_size_match_the_whole_content(tmp_path, monkeypatch):
    monkeypatch.setattr(requests, "get", lambda url, **kwargs: FakeResponse(CHUNKS))
    dest = tmp_path / "source.zip"

    result = download_with_sha256("https://example.test/file.zip", str(dest))

    whole = b"".join(CHUNKS)
    assert result["sha256"] == hashlib.sha256(whole).hexdigest()
    assert result["bytes_downloaded"] == len(whole)
    assert dest.read_bytes() == whole
