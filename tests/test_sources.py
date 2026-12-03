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


ALL_YEARS = list(range(2007, 2018))


def test_all_eleven_years_have_sources():
    sources = load_sources(ALL_YEARS)

    assert [s["activity_year"] for s in sources] == ALL_YEARS
    for s in sources:
        year = s["activity_year"]
        # The file's own name must carry the same year, subset and variant as the entry
        assert s["source_url"].endswith(
            f"/hmda_{year}_nationwide_all-records_codes.zip"
        )
        assert s["subset"] == "all-records"
        assert s["file_variant"] == "codes"
        assert s["published_record_count"] > 0
        assert s["panel"]["source_url"].endswith(f"/hmda_{year}_panel.zip")


def test_2007_published_count():
    # Spot check against the CFPB historic-data page (checked 2026-12-02)
    [source] = load_sources([2007])

    assert source["published_record_count"] == 26605695
