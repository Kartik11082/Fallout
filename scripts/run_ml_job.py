"""Run one fallout_ml module as a SageMaker processing job, from a laptop.

Uploads ml/fallout_ml/ and ml/requirements.txt under ml/jobs/code/<code version>/,
starts the job that airflow/dags/hmda/ml_jobs.py defines, waits for it, and prints
the status, the run time, how to read the logs and every JSON file it wrote.

Run from the repo root (boto3 is added for this run only):
    uv run --with boto3 python scripts/run_ml_job.py fallout_ml.time_fits \\
        --input ml/classifier/sample/ --output ml/classifier/timing/ --max-minutes 60

--years 2007 gives the job only those years of a classifier sample (its manifest
and year=2007/), not the whole folder. Any option this script doesn't know, such as
--families logistic, is passed on to the module. The job logs to the MLflow app
when Terraform has one (output mlflow_app_arn).

--dry-run prints the job request and changes nothing in AWS.
"""

import argparse
import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "airflow" / "dags"))

from hmda import ml_jobs

REGION = "us-east-2"


def terraform_output(name: str, required: bool = True) -> str | None:
    """One Terraform output. None if it doesn't exist and isn't `required`."""
    result = subprocess.run(
        ["terraform", f"-chdir={ROOT / 'infra' / 'terraform'}", "output", "-raw", name],
        check=False,  # a missing output is handled below
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        if required:
            raise SystemExit(f"terraform output {name} failed: {result.stderr.strip()}")
        return None
    return result.stdout.strip()


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("module", help="e.g. fallout_ml.time_fits")
    parser.add_argument(
        "--input", required=True, help="lake folder, e.g. ml/classifier/sample/"
    )
    parser.add_argument(
        "--output", required=True, help="lake folder; the job adds its name"
    )
    parser.add_argument(
        "--max-minutes", type=int, required=True, help="the job's time limit"
    )
    parser.add_argument(
        "--years",
        type=int,
        nargs="+",
        help="give the job only these years of the sample in --input",
    )
    parser.add_argument("--profile", default="hmda")
    parser.add_argument("--dry-run", action="store_true")
    # Options this script doesn't know go to the module, e.g. --families logistic
    args, job_args = parser.parse_known_args()

    import boto3
    from botocore.exceptions import WaiterError

    session = boto3.Session(profile_name=args.profile, region_name=REGION)
    bucket = terraform_output("lake_bucket")
    role = terraform_output("sagemaker_role_arn")
    tracking_uri = terraform_output("mlflow_app_arn", required=False)
    if tracking_uri is None:
        print("no MLflow app in Terraform: the job logs only to its output folder")
    account = session.client("sts").get_caller_identity()["Account"]
    if not bucket.endswith(f"-{account}"):
        raise SystemExit(
            f"profile {args.profile} is account {account}; {bucket} is not its bucket"
        )

    files = ml_jobs.code_files(ROOT / "ml")
    version = ml_jobs.code_version(files)
    code_prefix = f"{ml_jobs.CODE_PREFIX}{version}/"
    short_module = args.module.split(".")[-1].replace("_", "-")
    name = f"hmda-{short_module}-{dt.datetime.now():%Y%m%d-%H%M%S}"
    output_prefix = f"{args.output}{name}/"

    input_uri = f"s3://{bucket}/{args.input}"
    if args.years:
        inputs = ml_jobs.sample_inputs(input_uri, args.years)
    else:
        inputs = ml_jobs.folder_input(input_uri)
    job = ml_jobs.processing_job(
        name=name,
        role_arn=role,
        module=args.module,
        code_uri=f"s3://{bucket}/{code_prefix}",
        code_version=version,
        inputs=inputs,
        output_uri=f"s3://{bucket}/{output_prefix}",
        max_runtime_seconds=args.max_minutes * 60,
        args=tuple(job_args),
        tracking_uri=tracking_uri,
    )
    if args.dry_run:
        print(f"DRY RUN: would upload {sorted(files)} to s3://{bucket}/{code_prefix}")
        print(json.dumps(job, indent=2))
        return

    s3 = session.client("s3")
    for key, body in files.items():
        s3.put_object(Bucket=bucket, Key=code_prefix + key, Body=body)
    print(f"code version {version}: {len(files)} files in s3://{bucket}/{code_prefix}")

    sagemaker = session.client("sagemaker")
    sagemaker.create_processing_job(**job)
    print(f"started {name}; waiting (Ctrl+C stops waiting, not the job)", flush=True)
    try:
        sagemaker.get_waiter("processing_job_completed_or_stopped").wait(
            ProcessingJobName=name,
            WaiterConfig={"Delay": 30, "MaxAttempts": args.max_minutes * 2 + 20},
        )
    except WaiterError as error:  # raised when the job fails: reported below
        print(f"waiter: {error}")

    state = sagemaker.describe_processing_job(ProcessingJobName=name)
    print(f"status: {state['ProcessingJobStatus']}")
    if "ProcessingStartTime" in state and "ProcessingEndTime" in state:
        minutes = (
            state["ProcessingEndTime"] - state["ProcessingStartTime"]
        ).total_seconds() / 60
        print(f"ran for {minutes:.1f} minutes")
    print(
        "logs: aws logs tail /aws/sagemaker/ProcessingJobs "
        f"--log-stream-name-prefix {name} --since 1d --profile {args.profile} --region {REGION}"
    )
    if state["ProcessingJobStatus"] != "Completed":
        raise SystemExit(
            f"{name} ended {state['ProcessingJobStatus']}: {state.get('FailureReason', '')}"
        )

    listing = s3.list_objects_v2(Bucket=bucket, Prefix=output_prefix).get(
        "Contents", []
    )
    for item in listing:
        print(f"\n{item['Key']}")
        if item["Key"].endswith(".json"):
            print(s3.get_object(Bucket=bucket, Key=item["Key"])["Body"].read().decode())


if __name__ == "__main__":
    main()
