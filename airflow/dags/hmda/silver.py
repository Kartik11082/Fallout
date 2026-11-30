import json
from pathlib import Path

SCHEMA_FILE = Path(__file__).parent / "silver_lar.json"

# Step 1 profiling: each column marks "missing" with one of these, never both
MISSING_TOKENS = ["NA", ""]
LINEAGE_COLUMNS = {"source_file", "source_sha256", "ingested_at"}


def load_schema() -> dict:
    """The Silver schema shared with Terraform (silver_lar.json)."""
    with open(SCHEMA_FILE, encoding="utf-8") as f:
        return json.load(f)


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
            raw = F.col(name)
            expr = F.when(raw.isin(MISSING_TOKENS), None).otherwise(raw).cast(type_)
        exprs.append(expr.alias(name))

    # One select: schema order, and any column not in the schema is dropped
    return raw_df.select(*exprs)
