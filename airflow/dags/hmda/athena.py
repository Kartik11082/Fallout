def count_lar_records(
    year: int, database: str, table: str, workgroup: str, timeout_s: int = 300
) -> int:
    """Run SELECT COUNT(*) for one Activity Year in Athena and return the number."""
    import time

    import boto3

    athena = boto3.client("athena")
    # int() keeps anything but digits out of the SQL string
    query = f"SELECT COUNT(*) FROM {database}.{table} WHERE year = '{int(year)}'"

    query_id = athena.start_query_execution(
        QueryString=query,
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

    results = athena.get_query_results(QueryExecutionId=query_id)
    # Row 0 is the header (_col0); row 1 holds the count
    return int(results["ResultSet"]["Rows"][1]["Data"][0]["VarCharValue"])
