"""Panel: Bronze .csv.gz → Silver Parquet (slice 3 step 5).

Same shape as silver.py (LAR), with four Panel differences:
- each column has two names: bronze_name (the CSV header text) and name (snake_case);
- cleaning is trim → blank to null → pad → cast, because Panel pads values with spaces;
- the gate is "fingerprinted and counted", not "verified": the CFPB publishes no Panel count;
- 2007-2009 files use an older 16-column layout (layout_2007_2009 in the schema file):
  13 columns map onto the same Silver names, 3 are dropped, and the 8 it lacks are null.
"""

import json
from pathlib import Path

SCHEMA_FILE = Path(__file__).parent / "silver_panel.json"
LINEAGE_COLUMNS = {"source_file", "source_sha256", "ingested_at"}
# Profiling (5,852 rows): "6 " means state 06, so pad these to 2 characters
LEFT_PAD_2 = {"respondent_fips_state"}


def load_panel_schema() -> dict:
    """The Panel Silver schema shared with Terraform (silver_panel.json)."""
    with open(SCHEMA_FILE, encoding="utf-8") as f:
        return json.load(f)


def csv_columns() -> list[dict]:
    """The 21 schema entries that come from the CSV (they have a bronze_name)."""
    return [c for c in load_panel_schema()["columns"] if "bronze_name" in c]


def header_layout(year: int) -> list[tuple[str, str | None]]:
    """The year's CSV columns in file order: (header text, Silver name or None to drop)."""
    schema = load_panel_schema()
    old = schema["layout_2007_2009"]
    if int(year) in old["years"]:
        return [(c["bronze_name"], c["name"]) for c in old["columns"]]
    return [(c["bronze_name"], c["name"]) for c in csv_columns()]


def panel_lineage(manifest: dict, ingested_at) -> dict:
    """Panel's gate. The CFPB publishes no Panel count, so 'verified' never applies.
    Instead: the file must be fingerprinted AND its Bronze rows counted."""
    year = manifest.get("activity_year")
    if not manifest.get("sha256"):
        raise ValueError(
            f"year={year}: Panel manifest has no sha256; "
            "a file without a fingerprint never moves up to Silver"
        )
    if manifest.get("loaded_record_count") is None:
        raise ValueError(
            f"year={year}: Panel manifest has no loaded_record_count; "
            "count the Bronze rows before building Silver"
        )
    return {
        "source_file": manifest["csv_gz_key"].rsplit("/", 1)[-1],
        "source_sha256": manifest["sha256"],
        "ingested_at": ingested_at,
    }


def to_silver_panel(raw_df, lineage: dict, year: int):
    """Bronze strings (named by header text) → typed snake_case Silver columns. No I/O."""
    # Imported here so the schema helpers work where PySpark isn't installed (Windows)
    from pyspark.sql import functions as F

    # Silver name → this year's header text, for the columns the file has
    source = {name: header for header, name in header_layout(year) if name}

    exprs = []
    for column in load_panel_schema()["columns"]:
        name, type_ = column["name"], column["type"]
        if name in LINEAGE_COLUMNS:
            expr = F.lit(lineage[name]).cast(type_)
        elif name not in source:
            # The older layout has no such column (Top Holder, RSSD IDs, FIPS state)
            expr = F.lit(None).cast(type_)
        else:
            # Backticks: the header text has spaces and parentheses
            value = F.trim(F.col(f"`{source[name]}`"))
            # Trim first, so "   " also counts as blank
            value = F.when(value == "", None).otherwise(value)
            if name in LEFT_PAD_2:
                value = F.lpad(value, 2, "0")
            # ANSI mode: anything that still can't be cast fails the job
            expr = value.cast(type_)
        exprs.append(expr.alias(name))

    # One select: schema order, snake_case names, nothing else
    return raw_df.select(*exprs)


def read_panel_bronze(spark, path: str, year: int):
    """Every column as a string; Spark checks the file's header against the year's layout."""
    from pyspark.sql.types import StringType, StructField, StructType

    schema = StructType(
        [StructField(header, StringType()) for header, _ in header_layout(year)]
    )
    return (
        spark.read.schema(schema)
        .option("header", True)
        # A malformed row stops the job instead of quietly becoming a row of nulls
        .option("mode", "FAILFAST")
        # Compare the real header with bronze_name instead of renaming by position
        .option("enforceSchema", False)
        .csv(path)
    )


def run_silver_panel(year: int, bucket: str) -> dict:
    """The whole Panel Silver job for one year. Called by `python -m` and by the DAG.

    Reads the Panel manifest from S3, refuses it unless fingerprinted and counted,
    writes one Parquet file, and fails unless the Parquet read back holds
    loaded_record_count rows.
    """
    import datetime as dt
    import time

    import boto3  # in the image via the Amazon provider

    from hmda.layout import silver_prefix
    from hmda.silver import write_silver
    from hmda.spark_session import build_spark

    started = time.monotonic()
    manifest_key = f"bronze/panel/year={int(year)}/manifest.json"
    body = boto3.client("s3").get_object(Bucket=bucket, Key=manifest_key)["Body"].read()
    manifest = json.loads(body)
    if manifest.get("activity_year") != year:
        raise ValueError(
            f"{manifest_key} is for year {manifest.get('activity_year')}, not {year}"
        )

    lineage = panel_lineage(manifest, dt.datetime.now(dt.UTC))
    silver_path = f"s3a://{bucket}/{silver_prefix(year, 'panel')}"

    spark = build_spark("hmda-silver-panel")
    try:
        raw = read_panel_bronze(spark, f"s3a://{bucket}/{manifest['csv_gz_key']}", year)
        # One file: 5,852 rows is far below any reason to split
        write_silver(to_silver_panel(raw, lineage, year), silver_path, files=1)
        # Rows in = rows out: count what actually landed in S3
        written = spark.read.parquet(silver_path).count()
    finally:
        # Free the JVM's memory even when the job fails halfway (matters inside Airflow)
        spark.stop()

    expected = manifest["loaded_record_count"]
    if written != expected:
        raise ValueError(
            f"year={year}: wrote {written} Silver Panel rows, Bronze has {expected}"
        )

    return {
        "year": year,
        "silver_rows": written,
        "seconds": round(time.monotonic() - started),
        "path": silver_path,
    }


def main(argv=None) -> None:
    import argparse

    parser = argparse.ArgumentParser(
        description="Panel Bronze .csv.gz → Silver Parquet for one year"
    )
    parser.add_argument("--year", type=int, required=True)
    parser.add_argument("--bucket", required=True, help="the lake bucket")
    args = parser.parse_args(argv)

    print(run_silver_panel(args.year, args.bucket))


if __name__ == "__main__":
    main()
