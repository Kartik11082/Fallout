import gzip
import zipfile

import pytest
from hmda.extract import zip_member_to_gzip

CSV = b"as_of_year,action_taken,state_code\n2017,1,06\n2017,3,NA\n"


def _make_zip(path, members: dict[str, bytes]) -> None:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in members.items():
            zf.writestr(name, data)


def test_single_member_round_trips(tmp_path):
    zip_path = tmp_path / "source.zip"
    gz_path = tmp_path / "source.csv.gz"
    _make_zip(zip_path, {"lar.csv": CSV})

    result = zip_member_to_gzip(str(zip_path), str(gz_path))

    with gzip.open(gz_path, "rb") as f:
        assert f.read() == CSV
    assert result == {"member_name": "lar.csv", "uncompressed_bytes": len(CSV)}


def test_two_members_raise(tmp_path):
    zip_path = tmp_path / "source.zip"
    _make_zip(zip_path, {"a.csv": CSV, "b.csv": CSV})

    with pytest.raises(ValueError, match="exactly one member"):
        zip_member_to_gzip(str(zip_path), str(tmp_path / "out.csv.gz"))


def test_rerun_gives_identical_bytes(tmp_path):
    # mtime=0 in the gzip header: a re-run must not change the Bronze object.
    # The header also stores the output file name, so both runs use the same name
    # in different folders, as the DAG does (always "source.csv.gz" in a temp dir).
    zip_path = tmp_path / "source.zip"
    _make_zip(zip_path, {"lar.csv": CSV})
    (tmp_path / "run1").mkdir()
    (tmp_path / "run2").mkdir()

    zip_member_to_gzip(str(zip_path), str(tmp_path / "run1" / "source.csv.gz"))
    zip_member_to_gzip(str(zip_path), str(tmp_path / "run2" / "source.csv.gz"))

    assert (tmp_path / "run1" / "source.csv.gz").read_bytes() == (
        tmp_path / "run2" / "source.csv.gz"
    ).read_bytes()
