import logging

import pendulum
from airflow.sdk import Param, dag, task

log = logging.getLogger(__name__)


@dag(
    dag_id="hmda_pipeline",
    schedule=None,
    start_date=pendulum.datetime(2026, 11, 1, tz="UTC"),
    tags=["hmda"],
    params={
        "years": Param(
            [2017],
            type="array",
            items={"type": "integer"},
            description="Activity Years to load",
        ),
    },
)
def hmda_pipeline():
    @task
    def get_sources(**context) -> list[dict]:
        from hmda.sources import load_sources

        years = context["params"]["years"]
        log.info("Requested Activity Years: %s", years)
        return load_sources(years)

    @task
    def check_source(source: dict) -> dict:
        from hmda.fingerprint import head_source

        head = head_source(source["source_url"])
        log.info(
            "year=%s bytes=%s etag=%s last_modified=%s",
            source["activity_year"],
            head["bytes"],
            head["etag"],
            head["last_modified"],
        )
        return {**source, **head}

    @task
    def download(source: dict) -> dict:
        import os
        import tempfile

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.fingerprint import download_with_sha256
        from hmda.layout import bronze_keys

        bucket = Variable.get("hmda_lake_bucket")
        keys = bronze_keys(source)

        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "source.zip")
            result = download_with_sha256(source["source_url"], path)

            # Both checks run BEFORE the upload, so Bronze only ever gets verified bytes
            if result["bytes_downloaded"] != source["bytes"]:
                raise ValueError(
                    f"year={source['activity_year']}: downloaded {result['bytes_downloaded']} "
                    f"bytes, but the server announced {source['bytes']}"
                )
            if (
                source["expected_sha256"]
                and result["sha256"] != source["expected_sha256"]
            ):
                raise ValueError(
                    f"year={source['activity_year']}: SHA-256 {result['sha256']} "
                    f"does not match pinned {source['expected_sha256']}. The file has changed"
                )
            log.info(
                "year=%s sha256=%s bytes_downloaded=%s",
                source["activity_year"],
                result["sha256"],
                result["bytes_downloaded"],
            )

            S3Hook(aws_conn_id=None).load_file(
                filename=path, key=keys["zip"], bucket_name=bucket, replace=True
            )

        return {
            **source,
            "sha256": result["sha256"],
            "zip_key": keys["zip"],
            "downloaded_at": pendulum.now("UTC").isoformat(),
        }

    @task
    def extract(source: dict) -> dict:
        import os
        import tempfile

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.extract import zip_member_to_gzip
        from hmda.layout import bronze_keys

        bucket = Variable.get("hmda_lake_bucket")
        keys = bronze_keys(source)
        s3 = S3Hook(aws_conn_id=None)

        with tempfile.TemporaryDirectory() as tmp:
            zip_path = os.path.join(tmp, "source.zip")
            gz_path = os.path.join(tmp, "source.csv.gz")

            # Read the zip from Bronze, not the CFPB: S3 is the hand-off between tasks
            s3.get_conn().download_file(
                Bucket=bucket, Key=source["zip_key"], Filename=zip_path
            )

            result = zip_member_to_gzip(zip_path, gz_path)
            log.info(
                "year=%s member_name=%s uncompressed_bytes=%s gz_file_size=%s",
                source["activity_year"],
                result["member_name"],
                result["uncompressed_bytes"],
                os.path.getsize(gz_path),
            )
            s3.load_file(
                filename=gz_path, key=keys["csv_gz"], bucket_name=bucket, replace=True
            )

        return {
            **source,
            "csv_gz_key": keys["csv_gz"],
            "member_name": result["member_name"],
            "uncompressed_bytes": result["uncompressed_bytes"],
        }

    @task
    def write_manifest(source: dict) -> dict:
        import json

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.layout import bronze_keys
        from hmda.manifest import build_manifest

        bucket = Variable.get("hmda_lake_bucket")
        key = bronze_keys(source)["manifest"]
        manifest = build_manifest(source)  # raises if a required field is missing

        S3Hook(aws_conn_id=None).load_string(
            string_data=json.dumps(manifest, indent=2),
            key=key,
            bucket_name=bucket,
            replace=True,
        )
        log.info("year=%s manifest_key=%s verified=False", source["activity_year"], key)
        return {**source, "manifest_key": key}

    @task
    def verify_count(source: dict) -> dict:
        import json

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.athena import count_lar_records
        from hmda.manifest import apply_count

        bucket = Variable.get("hmda_lake_bucket")
        s3 = S3Hook(aws_conn_id=None)

        loaded = count_lar_records(
            source["activity_year"],
            Variable.get("hmda_bronze_database"),
            "lar_codes_csv",
            Variable.get("hmda_athena_workgroup"),
        )

        manifest = json.loads(s3.read_key(source["manifest_key"], bucket_name=bucket))
        manifest = apply_count(manifest, loaded, pendulum.now("UTC").isoformat())

        # Save the evidence first, then fail: a failed year still records both counts
        s3.load_string(
            string_data=json.dumps(manifest, indent=2),
            key=source["manifest_key"],
            bucket_name=bucket,
            replace=True,
        )
        log.info(
            "year=%s published_record_count=%s loaded_record_count=%s verified=%s",
            source["activity_year"],
            manifest["published_record_count"],
            manifest["loaded_record_count"],
            manifest["verified"],
        )

        if not manifest["verified"]:
            raise ValueError(
                f"year={source['activity_year']}: Athena counted "
                f"{manifest['loaded_record_count']} LAR Records, but the CFPB publishes "
                f"{manifest['published_record_count']}"
            )
        return manifest

    # One Spark JVM at a time: each takes ~4 GB inside the scheduler container.
    # The 1-slot "spark" pool is shared by spark_to_silver AND panel_to_silver,
    # so LAR and Panel Spark jobs queue for each other while lighter tasks run
    @task(pool="spark")
    def spark_to_silver(manifest: dict) -> dict:
        from airflow.sdk import Variable
        from hmda.silver import run_silver

        # run_silver re-reads the manifest from S3 and refuses it unless verified,
        # so the rule holds even if this task is ever run on its own
        result = run_silver(manifest["activity_year"], Variable.get("hmda_lake_bucket"))
        log.info(
            "year=%s silver_rows=%s seconds=%s path=%s",
            result["year"],
            result["silver_rows"],
            result["seconds"],
            result["path"],
        )
        return {**manifest, **result}

    @task
    def verify_silver(source: dict) -> dict:
        from airflow.sdk import Variable
        from hmda.athena import run_query
        from hmda.silver_checks import (
            bronze_missing_sql,
            null_mismatches,
            silver_count_sql,
            silver_null_sql,
        )

        year = source["activity_year"]
        workgroup = Variable.get("hmda_athena_workgroup")

        # 1. Rows in = rows out, through Athena and the Glue table (not Spark)
        silver_rows = int(
            run_query(silver_count_sql(year), "hmda_silver", workgroup)["n"]
        )
        if silver_rows != source["loaded_record_count"]:
            raise ValueError(
                f"year={year}: Athena counts {silver_rows} Silver rows, "
                f"Bronze has {source['loaded_record_count']}"
            )

        # 2. Per column: Silver nulls must equal Bronze missing tokens (NA or blank)
        bronze = run_query(bronze_missing_sql(year), "hmda_bronze", workgroup)
        silver = run_query(silver_null_sql(year), "hmda_silver", workgroup)
        mismatches = null_mismatches(bronze, silver)
        log.info(
            "year=%s silver_rows=%s null_check_columns=%s mismatches=%s",
            year,
            silver_rows,
            len(bronze),
            mismatches,
        )
        if mismatches:
            raise ValueError(
                f"year={year}: null counts differ (column: (bronze_missing, silver_nulls)): "
                f"{mismatches}"
            )
        return {**source, "silver_verified": True}

    # ---------- Panel (the yearly Lender list) ----------

    @task
    def get_panel_sources(**context) -> list[dict]:
        from hmda.sources import load_panel_sources

        return load_panel_sources(context["params"]["years"])

    @task
    def count_panel(source: dict) -> dict:
        import json

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.athena import count_lar_records
        from hmda.manifest import apply_panel_count

        bucket = Variable.get("hmda_lake_bucket")
        s3 = S3Hook(aws_conn_id=None)

        # Same COUNT(*) helper as LAR, pointed at the Bronze Panel table
        loaded = count_lar_records(
            source["activity_year"],
            Variable.get("hmda_bronze_database"),
            "panel_csv",
            Variable.get("hmda_athena_workgroup"),
        )

        # The count goes into the manifest IN S3: run_silver_panel re-reads it there
        manifest = json.loads(s3.read_key(source["manifest_key"], bucket_name=bucket))
        manifest = apply_panel_count(manifest, loaded, pendulum.now("UTC").isoformat())
        s3.load_string(
            string_data=json.dumps(manifest, indent=2),
            key=source["manifest_key"],
            bucket_name=bucket,
            replace=True,
        )
        log.info(
            "year=%s panel loaded_record_count=%s sha256=%s",
            source["activity_year"],
            loaded,
            manifest["sha256"],
        )
        return manifest

    @task(pool="spark")
    def panel_to_silver(manifest: dict) -> dict:
        from airflow.sdk import Variable
        from hmda.silver_panel import run_silver_panel

        # run_silver_panel refuses a manifest without sha256 + loaded_record_count,
        # and fails unless the Parquet it wrote holds exactly that many rows
        result = run_silver_panel(
            manifest["activity_year"], Variable.get("hmda_lake_bucket")
        )
        log.info(
            "year=%s panel silver_rows=%s seconds=%s path=%s",
            result["year"],
            result["silver_rows"],
            result["seconds"],
            result["path"],
        )
        return {**manifest, **result}

    # ---------- Reference series (Treasury 10-year yield, BLS CPI; ADR 0012) ----------
    # Not tied to the `years` param. Every run checks Bronze against the pins, and
    # downloads only if they differ: the data is frozen, so an outage at BLS or
    # Treasury can't fail an HMDA batch. No Spark: a few hundred rows, in Python.

    @task
    def get_reference_sources() -> list[dict]:
        from hmda.reference import load_reference_sources

        return load_reference_sources()

    @task
    def reference_to_bronze(source: dict) -> dict:
        import requests
        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.reference import ingest_to_bronze

        # ingest_to_bronze checks every pin BEFORE uploading, like `download` does.
        # When Bronze already holds the pinned files it downloads nothing
        manifest = ingest_to_bronze(
            source,
            requests,
            S3Hook(aws_conn_id=None).get_conn(),
            Variable.get("hmda_lake_bucket"),
            pendulum.now("UTC").isoformat(),
        )
        log.info(
            "series=%s downloaded_at=%s bronze_rows=%s first=%s last=%s sha256=%s",
            manifest["series_id"],
            manifest["downloaded_at"],
            manifest["bronze_row_count"],
            manifest["first_date"],
            manifest["last_date"],
            [f["sha256"] for f in manifest["files"]],
        )
        return manifest

    @task
    def reference_to_silver(manifest: dict) -> dict:
        import datetime as dt

        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.athena import run_query
        from hmda.reference import (
            SILVER_DATABASE,
            apply_silver_count,
            bronze_to_silver,
            read_manifest,
            silver_count_sql,
            write_manifest,
        )

        series_id = manifest["series_id"]
        bucket = Variable.get("hmda_lake_bucket")
        s3 = S3Hook(aws_conn_id=None).get_conn()

        # bronze_to_silver re-reads the manifest and files from S3 and refuses
        # anything unpinned, so the rule holds even if this task runs on its own
        # A plain datetime, the type the tests use (pendulum's is a subclass)
        result = bronze_to_silver(series_id, s3, bucket, dt.datetime.now(dt.UTC))

        # Rows in = rows out, counted through Athena and the Glue table
        counted = int(
            run_query(
                silver_count_sql(series_id),
                SILVER_DATABASE,
                Variable.get("hmda_athena_workgroup"),
            )["n"]
        )
        # Save the evidence first, then fail: Provenance shows both counts either way
        manifest = apply_silver_count(
            read_manifest(s3, bucket, series_id),
            counted,
            pendulum.now("UTC").isoformat(),
        )
        write_manifest(s3, bucket, manifest)
        log.info(
            "series=%s silver_rows=%s athena_rows=%s bronze_rows=%s",
            series_id,
            result["silver_rows"],
            counted,
            manifest["bronze_row_count"],
        )
        if counted != manifest["bronze_row_count"]:
            raise ValueError(
                f"series={series_id}: Athena counts {counted} Silver rows, "
                f"Bronze has {manifest['bronze_row_count']}"
            )
        return manifest

    # ---------- Gold ----------

    # One `dbt build` after every year's LAR and Panel, and every reference
    # series, are in Silver.
    # build = seeds + models + tests, in dependency order. Any failed dbt test
    # makes dbt exit non-zero, which turns this task (and the run) red.
    # dbt has its own venv, so it runs as a program, not a Python import.
    @task.bash
    def dbt_build() -> str:
        return "cd /opt/airflow/dbt && /opt/dbt-venv/bin/dbt build"

    # ---------- Publish: Gold marts + manifests -> the public site ----------
    # data/*.json for the page, data/parquet/ for DuckDB, exports/tableau/ for Tableau

    # Runs after dbt_build, so dbt's tests have already passed. This task then runs
    # its own checks on the exported files BEFORE uploading, so a failed check leaves
    # the last published data in place. Uses the same `hmda` AWS profile as every task.
    @task
    def export_marts_json() -> dict:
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

    # ---------- LAR branch ----------
    checked = check_source.expand(source=get_sources())
    downloaded = download.expand(source=checked)
    extracted = extract.expand(source=downloaded)
    manifested = write_manifest.expand(source=extracted)
    verified = verify_count.expand(source=manifested)
    silvered = spark_to_silver.expand(manifest=verified)
    lar_silver_done = verify_silver.expand(source=silvered)

    # ---------- Panel branch: same download path, own count, own Spark job ----------
    # .override gives the reused tasks their own ids (otherwise: download__1, ...)
    panel_checked = check_source.override(task_id="panel_check_source").expand(
        source=get_panel_sources()
    )
    panel_downloaded = download.override(task_id="panel_download").expand(
        source=panel_checked
    )
    panel_extracted = extract.override(task_id="panel_extract").expand(
        source=panel_downloaded
    )
    panel_manifested = write_manifest.override(task_id="panel_write_manifest").expand(
        source=panel_extracted
    )
    panel_counted = count_panel.expand(source=panel_manifested)
    panel_silver_done = panel_to_silver.expand(manifest=panel_counted)

    # ---------- Reference branch: one mapped copy per series ----------
    reference_bronze = reference_to_bronze.expand(source=get_reference_sources())
    reference_silver_done = reference_to_silver.expand(manifest=reference_bronze)

    # ---------- Gold: waits for ALL THREE branches, every mapped copy ----------
    # Upstream tasks are mapped (one copy per year or series); a plain task
    # downstream waits for all copies, so dbt runs once per DAG run
    built = dbt_build()
    [lar_silver_done, panel_silver_done, reference_silver_done] >> built

    # ---------- Publish: only after dbt build (and all its tests) is green ----------
    built >> export_marts_json()


hmda_pipeline()
