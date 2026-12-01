def bronze_keys(source: dict) -> dict:
    zip_name = source["source_url"].rsplit("/", 1)[-1]
    csv_gz_name = zip_name.removesuffix(".zip") + ".csv.gz"

    if source.get("dataset", "lar") == "panel":
        prefix = f"year={source['activity_year']}"
        return {
            "zip": f"bronze/panel/{prefix}/{zip_name}",
            "manifest": f"bronze/panel/{prefix}/manifest.json",
            # Must match the Glue table's storage.location.template:
            # s3://<lake>/bronze/panel_csv/year=${year}
            "csv_gz": f"bronze/panel_csv/{prefix}/{csv_gz_name}",
        }

    # LAR: unchanged (real data sits under these keys)
    prefix = f"variant={source['file_variant']}/year={source['activity_year']}"
    return {
        "zip": f"bronze/lar/{prefix}/{zip_name}",
        "manifest": f"bronze/lar/{prefix}/manifest.json",
        # Must match the Glue table's storage.location.template:
        # s3://<lake>/bronze/lar_csv/variant=codes/year=${year}
        "csv_gz": f"bronze/lar_csv/{prefix}/{csv_gz_name}",
    }


def silver_prefix(year: int, dataset: str = "lar") -> str:
    """Silver folder for one year of one dataset. Must match the Glue table's location."""
    if dataset not in ("lar", "panel"):
        raise ValueError(f"Unknown dataset {dataset!r}")
    # lar → silver/lar/year=2017/ (unchanged), panel → silver/panel/year=2017/
    return f"silver/{dataset}/year={int(year)}/"
