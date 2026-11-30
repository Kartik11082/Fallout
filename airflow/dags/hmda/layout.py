def bronze_keys(source: dict) -> dict:
    """S3 keys for one Source File, per slice-1-plan.md 'S3 keys'."""
    # the file name at the end of the URL
    zip_name = source["source_url"].rsplit("/", 1)[-1]
    csv_gz_name = zip_name.removesuffix(".zip") + ".csv.gz"
    prefix = f"variant={source['file_variant']}/year={source['activity_year']}"
    return {
        "zip": f"bronze/lar/{prefix}/{zip_name}",
        "manifest": f"bronze/lar/{prefix}/manifest.json",
        # Must match the Glue table's storage.location.template:
        # s3://<lake>/bronze/lar_csv/variant=codes/year=${year}
        "csv_gz": f"bronze/lar_csv/{prefix}/{csv_gz_name}",
    }


def silver_prefix(year: int) -> str:
    """Silver folder for one year. Must match the Glue table location in step 6."""
    return f"silver/lar/year={int(year)}/"
