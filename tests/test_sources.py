import pytest
from hmda.sources import load_panel_sources, load_sources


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


def test_load_panel_2017():
    [panel] = load_panel_sources([2017])

    assert panel["dataset"] == "panel"
    assert panel["activity_year"] == 2017
    assert panel["source_url"].endswith("/hmda_2017_panel.zip")
    # The CFPB publishes no Panel count, so the manifest can never claim "verified"
    assert panel["published_record_count"] is None
