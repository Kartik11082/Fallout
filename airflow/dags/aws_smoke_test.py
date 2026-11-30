import pendulum
from airflow.sdk import Variable, dag, task


@dag(
    dag_id="aws_smoke_test",
    schedule=None,  # only runs when you trigger it
    start_date=pendulum.datetime(2026, 11, 1, tz="UTC"),
    tags=["hmda", "smoke"],
)
def aws_smoke_test():
    @task
    def whoami() -> str:
        import boto3

        client = boto3.client("sts")
        response = client.get_caller_identity()
        print(response)
        return response["Arn"]

    @task
    def list_lake(arn: str) -> int:
        from airflow.providers.amazon.aws.hooks.s3 import S3Hook

        bucket = Variable.get("HMDA_LAKE_BUCKET")
        hook = S3Hook(aws_conn_id=None)
        keys = hook.list_keys(bucket_name=bucket) or []
        print(f"ARN: {arn}, Bucket: {bucket}, Number of keys: {len(keys)}")
        return len(keys)

    list_lake(whoami())


aws_smoke_test()
