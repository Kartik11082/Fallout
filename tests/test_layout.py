import pytest
from hmda.layout import bronze_keys, silver_prefix

SOURCE_2017 = {
    "activity_year": 2017,
    "file_variant": "codes",
    "source_url": "https://files.consumerfinance.gov/hmda-historic-loan-data/"
    "hmda_2017_nationwide_first-lien-owner-occupied-1-4-family-records_codes.zip",
}
FILE_STEM = "hmda_2017_nationwide_first-lien-owner-occupied-1-4-family-records_codes"


def test_bronze_keys_for_2017():
    keys = bronze_keys(SOURCE_2017)

    assert keys == {
        "zip": f"bronze/lar/variant=codes/year=2017/{FILE_STEM}.zip",
        "manifest": "bronze/lar/variant=codes/year=2017/manifest.json",
        "csv_gz": f"bronze/lar_csv/variant=codes/year=2017/{FILE_STEM}.csv.gz",
    }


def test_csv_gz_sits_where_the_glue_table_looks():
    # The Glue table's storage.location.template is .../bronze/lar_csv/variant=codes/year=${year}
    assert bronze_keys(SOURCE_2017)["csv_gz"].startswith(
        "bronze/lar_csv/variant=codes/year=2017/"
    )


def test_silver_prefix_for_2017():
    # One folder per year, so overwriting 2017 can never touch another year
    assert silver_prefix(2017) == "silver/lar/year=2017/"


PANEL_2017 = {
    "dataset": "panel",
    "activity_year": 2017,
    "source_url": "https://files.consumerfinance.gov/hmda-historic-institution-data/"
    "hmda_2017_panel.zip",
}


def test_bronze_keys_for_panel_2017():
    # No variant= segment: the Panel file has one variant only
    assert bronze_keys(PANEL_2017) == {
        "zip": "bronze/panel/year=2017/hmda_2017_panel.zip",
        "manifest": "bronze/panel/year=2017/manifest.json",
        "csv_gz": "bronze/panel_csv/year=2017/hmda_2017_panel.csv.gz",
    }


def test_silver_prefix_for_panel():
    assert silver_prefix(2017, "panel") == "silver/panel/year=2017/"


def test_silver_prefix_rejects_unknown_dataset():
    # A typo must fail, not quietly write to silver/<typo>/
    with pytest.raises(ValueError, match="pannel"):
        silver_prefix(2017, "pannel")
