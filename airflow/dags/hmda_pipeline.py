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

        import pendulum
        from airflow.providers.amazon.aws.hooks.s3 import S3Hook
        from airflow.sdk import Variable
        from hmda.fingerprint import download_with_sha256
        from hmda.layout import bronze_keys

        bucket = Variable.get("hmda_lake_bucket")
        keys = bronze_keys(source)

        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "source.zip")
            result = download_with_sha256(source["source_url"], path)

            if result["bytes_downloaded"] != source["bytes"]:
                raise ValueError(
                    f"Downloaded bytes ({result['bytes_downloaded']}) does not match expected bytes ({source['bytes']})"
                )
            if (
                source["expected_sha256"]
                and result["sha256"] != source["expected_sha256"]
            ):
                raise ValueError(
                    f"Downloaded SHA256 ({result['sha256']}) does not match expected SHA256 ({source['expected_sha256']})"
                )
            #       result["sha256"], raise ValueError with both values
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

    checked = check_source.expand(source=get_sources())
    download.expand(source=checked)


hmda_pipeline()
