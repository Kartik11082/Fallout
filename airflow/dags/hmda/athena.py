def _run_to_completion(
    athena, sql: str, database: str, workgroup: str, timeout_s: int
) -> str:
    """Start one Athena query, wait until it finishes, and return its query id.

    Raises TimeoutError (after stopping the query) or RuntimeError if it did not succeed.
    """
    import time

    query_id = athena.start_query_execution(
        QueryString=sql,
        QueryExecutionContext={"Database": database},
        WorkGroup=workgroup,
    )["QueryExecutionId"]

    deadline = time.monotonic() + timeout_s
    while True:
        status = athena.get_query_execution(QueryExecutionId=query_id)[
            "QueryExecution"
        ]["Status"]
        state = status["State"]
        if state in ("SUCCEEDED", "FAILED", "CANCELLED"):
            break
        if time.monotonic() > deadline:
            athena.stop_query_execution(QueryExecutionId=query_id)
            raise TimeoutError(
                f"Athena query {query_id} still {state} after {timeout_s}s; stopped it"
            )
        time.sleep(2)

    if state != "SUCCEEDED":
        reason = status.get("StateChangeReason", "")
        raise RuntimeError(f"Athena query {query_id} ended {state}: {reason}")
    return query_id


def run_query(
    sql: str, database: str, workgroup: str, timeout_s: int = 300, athena=None
) -> dict:
    """Run one Athena query and return its FIRST row as {column_name: value_string}."""
    if athena is None:
        import boto3

        athena = boto3.client("athena")
    query_id = _run_to_completion(athena, sql, database, workgroup, timeout_s)

    rows = athena.get_query_results(QueryExecutionId=query_id)["ResultSet"]["Rows"]
    if len(rows) < 2:
        raise RuntimeError(f"Athena query {query_id} returned no rows")
    # Row 0 is the header; row 1 holds the values. A NULL cell has no VarCharValue.
    header = [cell["VarCharValue"] for cell in rows[0]["Data"]]
    values = [cell.get("VarCharValue") for cell in rows[1]["Data"]]
    return dict(zip(header, values, strict=True))


# Athena sends every cell as text; ColumnInfo says what each column really is.
_INT_TYPES = {"tinyint", "smallint", "integer", "bigint"}
_FLOAT_TYPES = {"float", "real", "double", "decimal"}


def _convert_cell(
    value: str | None, athena_type: str
) -> int | float | bool | str | None:
    """Turn one Athena text cell into a Python value, using the column's Athena type."""
    if value is None:  # a NULL cell has no VarCharValue key
        return None
    if athena_type in _INT_TYPES:
        return int(value)
    if athena_type in _FLOAT_TYPES:
        return float(value)
    if athena_type == "boolean":
        return value == "true"
    return value  # varchar, date, ...: keep the text, so "06" keeps its zero


def run_query_rows(
    sql: str, database: str, workgroup: str, timeout_s: int = 300, athena=None
) -> list[dict]:
    """Run one Athena query and return ALL rows as [{column_name: typed_value}, ...]."""
    if athena is None:
        import boto3

        athena = boto3.client("athena")
    query_id = _run_to_completion(athena, sql, database, workgroup, timeout_s)

    names: list[str] | None = None
    types: list[str] = []
    result: list[dict] = []
    # Athena returns at most 1,000 rows per call, so walk the pages
    pages = athena.get_paginator("get_query_results").paginate(
        QueryExecutionId=query_id
    )
    for page in pages:
        rows = page["ResultSet"]["Rows"]
        if names is None:
            info = page["ResultSet"]["ResultSetMetadata"]["ColumnInfo"]
            names = [column["Name"] for column in info]
            types = [column["Type"] for column in info]
            rows = rows[
                1:
            ]  # row 0 of the FIRST page is the header; later pages have none
        for row in rows:
            cells = [cell.get("VarCharValue") for cell in row["Data"]]
            result.append(
                {
                    name: _convert_cell(cell, athena_type)
                    for name, cell, athena_type in zip(names, cells, types, strict=True)
                }
            )
    return result


def count_lar_records(
    year: int, database: str, table: str, workgroup: str, timeout_s: int = 300
) -> int:
    """COUNT(*) for one Activity Year of the Bronze table (its `year` is a string)."""
    # int() keeps anything but digits out of the SQL string
    sql = f"SELECT COUNT(*) AS n FROM {database}.{table} WHERE year = '{int(year)}'"
    return int(run_query(sql, database, workgroup, timeout_s)["n"])
