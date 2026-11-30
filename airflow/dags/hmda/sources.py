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
