def run_query(sql: str, database: str, workgroup: str, timeout_s: int = 300) -> dict:
    """Run one Athena query and return its FIRST row as {column_name: value_string}."""
    import time

    import boto3

    athena = boto3.client("athena")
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

    rows = athena.get_query_results(QueryExecutionId=query_id)["ResultSet"]["Rows"]
    if len(rows) < 2:
        raise RuntimeError(f"Athena query {query_id} returned no rows")
    # Row 0 is the header; row 1 holds the values. A NULL cell has no VarCharValue.
    header = [cell["VarCharValue"] for cell in rows[0]["Data"]]
    values = [cell.get("VarCharValue") for cell in rows[1]["Data"]]
    return dict(zip(header, values, strict=True))


def count_lar_records(
    year: int, database: str, table: str, workgroup: str, timeout_s: int = 300
) -> int:
    """COUNT(*) for one Activity Year of the Bronze table (its `year` is a string)."""
    # int() keeps anything but digits out of the SQL string
    sql = f"SELECT COUNT(*) AS n FROM {database}.{table} WHERE year = '{int(year)}'"
    return int(run_query(sql, database, workgroup, timeout_s)["n"])
