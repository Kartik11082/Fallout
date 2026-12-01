import pytest
from hmda.sources import load_sources


def test_load_2017():
    sources = load_sources([2017])

    assert len(sources) == 1
    assert sources[0]["activity_year"] == 2017
    assert sources[0]["file_variant"] == "codes"
    assert sources[0]["subset"] == "all-records"
    assert sources[0]["published_record_count"] == 14285496


def test_unknown_year_raises():
    with pytest.raises(ValueError, match="1999"):
        load_sources([1999])
