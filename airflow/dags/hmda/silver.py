import json
from pathlib import Path

SCHEMA_FILE = Path(__file__).parent / "silver_lar.json"

# Step 1 profiling: each column marks "missing" with one of these, never both
MISSING_TOKENS = ["NA", ""]
LINEAGE_COLUMNS = {"source_file", "source_sha256", "ingested_at"}
# The first 45 schema columns are the Bronze CSV header, in order
BRONZE_COLUMN_COUNT = 45


def load_schema() -> dict:
    """The Silver schema shared with Terraform (silver_lar.json)."""
    with open(SCHEMA_FILE, encoding="utf-8") as f:
        return json.load(f)


def lineage_from_manifest(manifest: dict, ingested_at) -> dict:
    """Refuse unverified Bronze; return the three lineage values for to_silver()."""
    # .get(): a manifest with no `verified` key is treated as unverified, not a KeyError
    if manifest.get("verified") is not True:
        raise ValueError(
            f"year={manifest.get('activity_year')}: Bronze manifest is not verified; "
            "unverified data never moves up to Silver"
        )
    return {
        "source_file": manifest["csv_gz_key"].rsplit("/", 1)[-1],
        # The zip's SHA-256: the Source File's identity from slice 1
        "source_sha256": manifest["sha256"],
        "ingested_at": ingested_at,
    }


def to_silver(raw_df, lineage: dict):
    """Bronze strings → typed Silver columns, in schema order. No I/O.

    raw_df:  every Bronze column as a string, as read_bronze() gives it
    lineage: values for source_file, source_sha256 and ingested_at
    """
    # Imported here so load_schema() works where PySpark isn't installed (Windows tests)
    from pyspark.sql import functions as F

    exprs = []
    for column in load_schema()["columns"]:
        name, type_ = column["name"], column["type"]
        if name in LINEAGE_COLUMNS:
            expr = F.lit(lineage[name]).cast(type_)
        else:
            # Missing token → null FIRST, then cast. With ANSI mode on, casting "NA"
            # to int would fail; any other value that can't be cast still fails the job.
            # Compared after trimming: the 2007 file has " " (spaces only) where 2017
            # has "", and " " can't be cast. silver_checks counts missing the same way.
            raw = F.col(name)
            missing = F.trim(raw).isin(MISSING_TOKENS)
            expr = F.when(missing, None).otherwise(raw).cast(type_)
        exprs.append(expr.alias(name))

    # One select: schema order, and any column not in the schema is dropped
    return raw_df.select(*exprs)


def read_bronze(spark, path: str):
    """Read the Bronze .csv.gz with every column as a string (typing is to_silver's job)."""
    from pyspark.sql.types import StringType, StructField, StructType

    names = [c["name"] for c in load_schema()["columns"][:BRONZE_COLUMN_COUNT]]
    schema = StructType([StructField(n, StringType()) for n in names])
    return (
        spark.read.schema(schema)
        .option("header", True)
        # A malformed row stops the job instead of quietly becoming a row of nulls
        .option("mode", "FAILFAST")
        # Check the file's header against the schema instead of renaming by position
        .option("enforceSchema", False)
        .csv(path)
    )


def write_silver(df, path: str, files: int = 2) -> None:
    """Overwrite exactly this year's folder: re-running a year never touches another."""
    df.repartition(files).write.mode("overwrite").parquet(path)


def run_silver(year: int, bucket: str, files: int = 2) -> dict:
    """The whole Silver job for one year. Called by `python -m` and by the DAG.

    Reads the Bronze manifest from S3, refuses it unless verified, writes Silver
    Parquet, and fails unless the Parquet read back holds loaded_record_count rows.
    """
    import datetime as dt
    import time

    import boto3  # in the image via the Amazon provider

    from hmda.layout import silver_prefix
    from hmda.spark_session import build_spark

    started = time.monotonic()
    manifest_key = f"bronze/lar/variant=codes/year={int(year)}/manifest.json"
    body = boto3.client("s3").get_object(Bucket=bucket, Key=manifest_key)["Body"].read()
    manifest = json.loads(body)
    if manifest.get("activity_year") != year:
        raise ValueError(
            f"{manifest_key} is for year {manifest.get('activity_year')}, not {year}"
        )

    lineage = lineage_from_manifest(manifest, dt.datetime.now(dt.UTC))
    silver_path = f"s3a://{bucket}/{silver_prefix(year)}"

    spark = build_spark()
    try:
        raw = read_bronze(spark, f"s3a://{bucket}/{manifest['csv_gz_key']}")
        write_silver(to_silver(raw, lineage), silver_path, files)
        # Rows in = rows out: count what actually landed in S3, not the input DataFrame
        written = spark.read.parquet(silver_path).count()
    finally:
        # Free the JVM's memory even when the job fails halfway (matters inside Airflow)
        spark.stop()

    expected = manifest["loaded_record_count"]
    if written != expected:
        raise ValueError(
            f"year={year}: wrote {written} Silver rows, Bronze has {expected}"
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
        description="Bronze .csv.gz → Silver Parquet for one year"
    )
    parser.add_argument("--year", type=int, required=True)
    parser.add_argument("--bucket", required=True, help="the lake bucket")
    parser.add_argument("--files", type=int, default=2, help="Parquet files to write")
    args = parser.parse_args(argv)

    print(run_silver(args.year, args.bucket, args.files))


if __name__ == "__main__":
    main()
