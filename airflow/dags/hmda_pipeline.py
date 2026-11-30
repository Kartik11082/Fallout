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

    checked = check_source.expand(source=get_sources())
    downloaded = download.expand(source=checked)
    extracted = extract.expand(source=downloaded)
    manifested = write_manifest.expand(source=extracted)
    verify_count.expand(source=manifested)


hmda_pipeline()
