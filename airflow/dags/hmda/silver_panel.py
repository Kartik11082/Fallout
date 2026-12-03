"""Panel: Bronze .csv.gz → Silver Parquet (slice 3 step 5).

Same shape as silver.py (LAR), with four Panel differences:
- each column has two names: bronze_name (the CSV header text) and name (snake_case);
- cleaning is trim → blank to null → pad → cast, because Panel pads values with spaces;
- the gate is "fingerprinted and counted", not "verified": the CFPB publishes no Panel count;
- 2007-2009 files use an older 16-column layout (layout_2007_2009 in the schema file):
  13 columns map onto the same Silver names, 3 are dropped, and the 8 it lacks are null;
- the CSV is parsed in Python before Spark (a few thousand rows), so every row's field
  count is checked. Spark fills a short row's missing columns with null, even in
  FAILFAST mode, which shifts values into the wrong columns. A short or long row fails
  the job unless silver_panel.json lists a reviewed repair for that exact file and line.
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


def panel_repairs(year: int, source_sha256: str) -> list[dict]:
    """Reviewed repairs for this exact published file (same year AND same SHA-256)."""
    return [
        r
        for r in load_panel_schema().get("repairs", [])
        if r["year"] == int(year) and r["source_sha256"] == source_sha256
    ]


def apply_repair(row: list[str], repair: dict, width: int, where: str) -> list[str]:
    """Split one field back into the fixed-width fields it swallowed. No guessing:
    the respondent ID, the field's length and the resulting width must all match."""
    i, widths = repair["split_field_index"], repair["widths"]
    fits = (
        row[1].strip() == repair["respondent_id"]
        and len(row[i]) == sum(widths)
        and len(row) + len(widths) - 1 == width
    )
    if not fits:
        raise ValueError(
            f"{where}: the repair listed for this line doesn't fit the row: {row}"
        )
    pieces, start = [], 0
    for w in widths:
        pieces.append(row[i][start : start + w])
        start += w
    return row[:i] + pieces + row[i + 1 :]


def parse_panel_rows(lines, year: int, source_sha256: str):
    """Check a Panel CSV and return (header, rows), every row as long as the header.

    lines: the CSV text, line by line (an open text file works). No Spark, no AWS.
    The header must equal the year's layout, and a row with the wrong number of
    fields fails unless panel_repairs() lists it. A listed repair that matches no
    row also fails: it means the file or the repair is not what was reviewed.
    """
    import csv

    reader = csv.reader(lines)
    header = next(reader)
    expected = [h for h, _ in header_layout(year)]
    if header != expected:
        raise ValueError(
            f"year={year}: the Panel header doesn't match this year's layout. "
            f"Got {header}, expected {expected}"
        )

    repairs = {r["line"]: r for r in panel_repairs(year, source_sha256)}
    used, rows = set(), []
    for row in reader:
        if not row:  # a blank line, which Spark also skips
            continue
        if len(row) != len(header):
            line = reader.line_num
            where = f"year={year} line {line}"
            if line not in repairs:
                raise ValueError(
                    f"{where}: {len(row)} fields, but the header has {len(header)}. "
                    "Values would land in the wrong columns. If the cause is known, "
                    "list a reviewed repair in silver_panel.json"
                )
            row = apply_repair(row, repairs[line], len(header), where)
            used.add(line)
        rows.append(row)

    unused = sorted(set(repairs) - used)
    if unused:
        raise ValueError(
            f"year={year}: repairs listed for lines {unused} matched no row; "
            "the file is not the one the repair was reviewed against"
        )
    return header, rows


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


def read_panel_bronze(spark, path: str, year: int, source_sha256: str):
    """A local Panel .csv or .csv.gz → DataFrame, every column a string, named by
    the header text. parse_panel_rows() checks the header and every row first."""
    import gzip

    from pyspark.sql.types import StringType, StructField, StructType

    opener = gzip.open if path.endswith(".gz") else open
    # newline="": let the csv module handle line endings (the files use CRLF)
    with opener(path, "rt", encoding="utf-8", newline="") as f:
        header, rows = parse_panel_rows(f, year, source_sha256)

    schema = StructType([StructField(h, StringType()) for h in header])
    return spark.createDataFrame(rows, schema)


def run_silver_panel(year: int, bucket: str) -> dict:
    """The whole Panel Silver job for one year. Called by `python -m` and by the DAG.

    Reads the Panel manifest from S3, refuses it unless fingerprinted and counted,
    writes one Parquet file, and fails unless the Parquet read back holds
    loaded_record_count rows.
    """
    import datetime as dt
    import os
    import tempfile
    import time

    import boto3  # in the image via the Amazon provider

    from hmda.layout import silver_prefix
    from hmda.silver import write_silver
    from hmda.spark_session import build_spark

    started = time.monotonic()
    s3 = boto3.client("s3")
    manifest_key = f"bronze/panel/year={int(year)}/manifest.json"
    body = s3.get_object(Bucket=bucket, Key=manifest_key)["Body"].read()
    manifest = json.loads(body)
    if manifest.get("activity_year") != year:
        raise ValueError(
            f"{manifest_key} is for year {manifest.get('activity_year')}, not {year}"
        )

    lineage = panel_lineage(manifest, dt.datetime.now(dt.UTC))
    silver_path = f"s3a://{bucket}/{silver_prefix(year, 'panel')}"

    spark = build_spark("hmda-silver-panel")
    try:
        # The file is small (under 1 MB zipped), so Python reads it locally and checks
        # every row before Spark sees it
        with tempfile.TemporaryDirectory() as tmp:
            local = os.path.join(tmp, "panel.csv.gz")
            s3.download_file(bucket, manifest["csv_gz_key"], local)
            raw = read_panel_bronze(spark, local, year, manifest["sha256"])
        # One file: about 8,000 rows is far below any reason to split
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
