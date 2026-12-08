"""The ML runs (spec 7.6, ADR 0013), kept apart from hmda_pipeline so a data run
never starts training and the ML libraries stay out of the Airflow image.

It writes the jobs' inputs to the lake's ml/ folder (the forecast panel and the
denial classifier's loan-level sample), then runs the forecast as a SageMaker
processing job and copies its results to ml/forecast/latest/, where the site
export (hmda_pipeline) reads them. The classifier's jobs come in S4.

Triggering this DAG starts a paid SageMaker job (about 5 minutes on ml.t3.xlarge).
"""

import logging

import pendulum
from airflow.providers.amazon.aws.operators.sagemaker import SageMakerProcessingOperator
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

    # The ml/ folder is mounted read-only (docker-compose.yaml). The code is uploaded
    # under its version, the same fingerprint scripts/run_ml_job.py uses
    @task
    def upload_ml_code() -> dict:
        from pathlib import Path

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda import ml_jobs

        bucket = Variable.get("hmda_lake_bucket")
        files = ml_jobs.code_files(Path("/opt/airflow/ml"))
        version = ml_jobs.code_version(files)
        prefix = f"{ml_jobs.CODE_PREFIX}{version}/"
        s3 = S3Hook(aws_conn_id=None)
        for name, body in files.items():
            s3.load_bytes(body, key=prefix + name, bucket_name=bucket, replace=True)
        log.info("code version %s: %s", version, sorted(files))
        return {"code_uri": f"s3://{bucket}/{prefix}", "code_version": version}

    @task
    def forecast_job_request(code: dict) -> dict:
        import datetime as dt

        from airflow.sdk import Variable
        from hmda import ml_jobs

        bucket = Variable.get("hmda_lake_bucket")
        name = f"hmda-forecast-{dt.datetime.now(dt.UTC):%Y%m%d-%H%M%S}"
        return ml_jobs.processing_job(
            name=name,
            role_arn=Variable.get("hmda_sagemaker_role_arn"),
            module="fallout_ml.forecast",
            code_uri=code["code_uri"],
            code_version=code["code_version"],
            inputs=ml_jobs.folder_input(
                f"s3://{bucket}/{ml_jobs.FORECAST_INPUT_PREFIX}"
            ),
            output_uri=f"s3://{bucket}/{ml_jobs.FORECAST_RUNS_PREFIX}{name}/",
            max_runtime_seconds=ml_jobs.FORECAST_MAX_SECONDS,
            # Without the app (before terraform apply) the job logs to its output folder
            tracking_uri=Variable.get("hmda_mlflow_app_arn", default=None),
        )

    # Copies the finished run's two files to latest/, then latest.json last, so the
    # site export never sees a half-copied run
    @task
    def promote_forecast(request: dict) -> dict:
        import datetime as dt

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda import ml_jobs

        bucket = Variable.get("hmda_lake_bucket")
        name = request["ProcessingJobName"]
        run_prefix = f"{ml_jobs.FORECAST_RUNS_PREFIX}{name}/"
        s3 = S3Hook(aws_conn_id=None)
        files = {
            file: s3.get_key(run_prefix + file, bucket_name=bucket).get()["Body"].read()
            for file in ml_jobs.FORECAST_FILES
        }
        for file, body in files.items():
            s3.load_bytes(
                body,
                key=ml_jobs.FORECAST_LATEST_PREFIX + file,
                bucket_name=bucket,
                replace=True,
            )
        promoted_at = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
        record = ml_jobs.latest_record(name, files, promoted_at)
        s3.load_bytes(
            record,
            key=ml_jobs.FORECAST_LATEST_PREFIX + ml_jobs.LATEST_NAME,
            bucket_name=bucket,
            replace=True,
        )
        log.info("latest forecast: %s", record.decode())
        return {"job": name, "files": sorted(files)}

    # The same export hmda_pipeline runs, so the new results reach the site now
    @task
    def publish_site() -> dict:
        from hmda.site_export import export_site

        return export_site()

    request = forecast_job_request(upload_ml_code())
    run_forecast = SageMakerProcessingOperator(
        task_id="run_forecast",
        config=request,
        aws_conn_id=None,  # the `hmda` profile, like every task
        region_name="us-east-2",
        wait_for_completion=True,
        check_interval=60,
        action_if_job_exists="fail",  # every request has a new name; a clash is a bug
    )
    export_forecast_panel() >> request
    run_forecast >> promote_forecast(request) >> publish_site()
    unload_classifier_sample()


hmda_ml()
