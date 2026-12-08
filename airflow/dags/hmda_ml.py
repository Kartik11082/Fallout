"""The ML runs (spec 7.6, ADR 0013), kept apart from hmda_pipeline so a data run
never starts training and the ML libraries stay out of the Airflow image.

Today it writes the jobs' inputs to the lake's ml/ folder: the forecast panel and
the denial classifier's loan-level sample. The SageMaker processing jobs that read
them come later (S3 step 7, S4).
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

    # One UNLOAD per loaded year (spec 7.2, D63): 500,000 Decided Applications,
    # stratified by state and outcome. Each year is read back and checked before the
    # next; the manifest is written only after all of them pass.
    @task
    def unload_classifier_sample() -> dict:
        import datetime as dt

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda import ml_input
        from hmda.athena import run_query_typed, run_statement

        workgroup = Variable.get("hmda_athena_workgroup")
        bucket = Variable.get("hmda_lake_bucket")
        s3 = S3Hook(aws_conn_id=None)

        def fetch_rows(sql: str) -> list[dict]:
            return run_query_typed(sql, "hmda_gold", workgroup).rows

        def delete_folder(prefix: str) -> None:
            keys = s3.list_keys(bucket_name=bucket, prefix=prefix)
            if keys:
                s3.delete_objects(bucket=bucket, keys=keys)

        # An old manifest must not describe files this run is about to replace
        delete_folder(ml_input.SAMPLE_MANIFEST_KEY)

        funnel = {
            row["year"]: row["denial_rate"]
            for row in fetch_rows(ml_input.FUNNEL_DENIAL_RATE_SQL)
        }
        summaries = []
        for year in sorted(funnel):
            prefix = ml_input.sample_prefix(year)
            delete_folder(prefix)  # UNLOAD refuses a folder that has files
            sql = ml_input.sample_sql(year, bucket)
            query_id = run_statement(sql, "hmda_gold", workgroup, timeout_s=900)

            bodies = [
                s3.get_key(key, bucket_name=bucket).get()["Body"].read()
                for key in s3.list_keys(bucket_name=bucket, prefix=prefix)
            ]
            strata = fetch_rows(ml_input.strata_sql(year))[0]["strata"]
            summary = ml_input.check_sample(
                year, ml_input.read_sample_files(bodies), funnel[year], strata
            )
            summary.update(
                prefix=prefix,
                files=len(bodies),
                query_id=query_id,
                sql_sha256=ml_input.sql_sha256(sql),
            )
            log.info("sample %s", summary)
            summaries.append(summary)

        generated_at = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
        manifest = ml_input.sample_manifest(summaries, generated_at)
        s3.load_bytes(
            manifest,
            key=ml_input.SAMPLE_MANIFEST_KEY,
            bucket_name=bucket,
            replace=True,
        )
        return {
            "manifest": f"s3://{bucket}/{ml_input.SAMPLE_MANIFEST_KEY}",
            "years": summaries,
        }

    export_forecast_panel()
    unload_classifier_sample()


hmda_ml()
