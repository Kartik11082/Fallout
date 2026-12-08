"""The ML runs (spec 7.6, ADR 0013), kept apart from hmda_pipeline so a data run
never starts training and the ML libraries stay out of the Airflow image.

Today it only writes the forecast panel to the lake's ml/ folder. Step 7 of S3
adds the SageMaker processing job that reads it.
"""

import logging

import pendulum
from airflow.sdk import dag, task

log = logging.getLogger(__name__)


@dag(
    dag_id="hmda_ml",
    schedule=None,  # only runs when you trigger it, after hmda_pipeline has built Gold
    start_date=pendulum.datetime(2026, 11, 1, tz="UTC"),
    tags=["hmda", "ml"],
)
def hmda_ml():
    # Reads mart_ml_state_year, whose dbt tests passed when hmda_pipeline built it,
    # runs its own checks, and only then uploads. Same `hmda` profile as every task.
    @task
    def export_forecast_panel() -> dict:
        import hashlib

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda import ml_input
        from hmda.athena import QueryResult, run_query_typed

        workgroup = Variable.get("hmda_athena_workgroup")
        bucket = Variable.get("hmda_lake_bucket")

        def fetch(sql: str) -> QueryResult:
            return run_query_typed(sql, "hmda_gold", workgroup)

        files = ml_input.export_forecast_panel(fetch)
        s3 = S3Hook(aws_conn_id=None)
        written = {}
        for key, body in files.items():
            s3.load_bytes(body, key=key, bucket_name=bucket, replace=True)
            written[f"s3://{bucket}/{key}"] = {
                "bytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest(),
            }
        log.info("wrote %s", written)
        return written

    export_forecast_panel()


hmda_ml()
