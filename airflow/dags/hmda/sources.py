from pathlib import Path

SOURCES_FILE = Path(__file__).parent / "sources.yaml"


def load_sources(years: list[int]) -> list[dict]:
    """Return the sources.yaml entries for the requested Activity Years, in that order."""
    import yaml

    with open(SOURCES_FILE, encoding="utf-8") as f:
        sources = yaml.safe_load(f)
    sources_dict = {entry["activity_year"]: entry for entry in sources}
    missing_years = [year for year in years if year not in sources_dict]
    if missing_years:
        raise ValueError(f"Missing sources for years: {missing_years}")
    return [sources_dict[year] for year in years]


def load_panel_sources(years: list[int]) -> list[dict]:
    """Panel source dicts, shaped like LAR ones so the download tasks can reuse them."""
    sources = []
    for entry in load_sources(years):  # reuses the "missing year" check
        panel = entry["panel"]
        sources.append(
            {
                "dataset": "panel",
                "activity_year": entry["activity_year"],
                "source_url": panel["source_url"],
                "expected_sha256": panel["expected_sha256"],
                # build_manifest() requires both keys. None says "doesn't apply":
                # Panel has one variant only, and the CFPB publishes no count for it
                "file_variant": None,
                "published_record_count": None,
            }
        )
    return sources
