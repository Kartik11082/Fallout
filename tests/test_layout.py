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
