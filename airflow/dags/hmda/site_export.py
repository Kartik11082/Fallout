"""The site export as one call, shared by two DAGs: hmda_pipeline runs it after
dbt builds the marts, and hmda_ml after a forecast run is promoted, so new model
results reach the site without rebuilding the data.

This is the impure edge: it reads Airflow Variables and makes the AWS clients.
Everything it calls (publish.py, export.py, model_export.py) takes them as
parameters and is tested with fakes.
"""

import logging

import pendulum

log = logging.getLogger(__name__)


def export_site() -> dict:
    """Check every file, then upload them with meta.json last and clear CloudFront.
    A failed check uploads nothing, so the last published site stays as it was.
    Uses the same `hmda` AWS profile as every task."""
    import boto3
    from airflow.providers.amazon.aws.hooks.s3 import S3Hook
    from airflow.sdk import Variable

    from hmda.athena import QueryResult, run_query_typed
    from hmda.publish import build_meta, collect_files, publish

    workgroup = Variable.get("hmda_athena_workgroup")
    s3 = S3Hook(aws_conn_id=None)

    def fetch(sql: str) -> QueryResult:  # rows plus column types (for Parquet)
        return run_query_typed(sql, "hmda_gold", workgroup)

    files = collect_files(fetch, s3, Variable.get("hmda_lake_bucket"))
    generated_at = pendulum.now("UTC").isoformat()
    meta = build_meta(files, generated_at)
    keys = publish(
        files,
        meta,
        s3.get_conn(),  # the plain boto3 S3 client: put_object lets us set headers
        Variable.get("hmda_site_bucket"),
        boto3.client("cloudfront"),
        Variable.get("hmda_distribution_id"),
        caller_reference=generated_at,
    )
    sizes = {path: len(body) for path, body in files.items()}
    log.info("published keys=%s bytes=%s", keys, sizes)
    return {"generated_at": generated_at, "keys": keys, "bytes": sizes}
