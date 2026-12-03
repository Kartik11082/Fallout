"""SQL and comparisons for verify_silver. Pure Python: no Spark, no AWS."""

from hmda.silver import BRONZE_COLUMN_COUNT, MISSING_TOKENS, load_schema

BRONZE_TABLE = "hmda_bronze.lar_codes_csv"
SILVER_TABLE = "hmda_silver.lar"


def data_columns() -> list[str]:
    """The 45 Bronze/Silver data columns, in header order (lineage excluded)."""
    return [c["name"] for c in load_schema()["columns"][:BRONZE_COLUMN_COUNT]]


def silver_count_sql(year: int) -> str:
    # Silver's `year` partition is an int, so no quotes
    return f"SELECT COUNT(*) AS n FROM {SILVER_TABLE} WHERE year = {int(year)}"


def bronze_missing_sql(year: int) -> str:
    """One query, one scan: for each column, how many values are a missing token.

    Trimmed first, like to_silver(), so " " counts as missing on both sides.
    """
    tokens = ", ".join(f"'{t}'" for t in MISSING_TOKENS)  # 'NA', ''
    counts = ", ".join(
        f"count_if(trim({c}) IN ({tokens})) AS {c}" for c in data_columns()
    )
    # Bronze's `year` partition is a string
    return f"SELECT {counts} FROM {BRONZE_TABLE} WHERE year = '{int(year)}'"


def silver_null_sql(year: int) -> str:
    """Same columns: how many values are NULL in Silver."""
    counts = ", ".join(f"count_if({c} IS NULL) AS {c}" for c in data_columns())
    return f"SELECT {counts} FROM {SILVER_TABLE} WHERE year = {int(year)}"


def null_mismatches(bronze: dict, silver: dict) -> dict:
    """{column: (bronze_missing, silver_nulls)} for every column where they differ."""
    return {
        c: (int(bronze[c]), int(silver[c]))
        for c in data_columns()
        if int(bronze[c]) != int(silver[c])
    }
