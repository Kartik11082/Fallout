"""SageMaker processing jobs for the ML code (spec 7.6, ADR 0013).

Pure code: gathers the code a job runs and builds the CreateProcessingJob request
for one `fallout_ml` module; it uploads and starts nothing. scripts/run_ml_job.py
sends the request from a laptop, and the hmda_ml DAG hands the same request to
Airflow's SageMaker operator, so a job is defined once.

A job copies S3 into the machine and one folder back out:
    code   -> /opt/ml/processing/code    the fallout_ml package and requirements.txt
    inputs -> /opt/ml/processing/input   a whole folder, or chosen files and folders
    output <- /opt/ml/processing/output  uploaded when the job ends
"""

import hashlib
import json
import re
from pathlib import Path

# AWS's scikit-learn 1.9-0 image (Python 3.12.15); infra/terraform/sagemaker.tf
# allows pulling it
IMAGE = (
    "257758044811.dkr.ecr.us-east-2.amazonaws.com/sagemaker-scikit-learn:1.9-0-cpu-py3"
)
# Spec D58: one small machine type for every ML job (4 CPUs, 16 GB)
INSTANCE_TYPE = "ml.t3.xlarge"
VOLUME_GB = 10

CODE_DIR = "/opt/ml/processing/code"
INPUT_DIR = "/opt/ml/processing/input"
OUTPUT_DIR = "/opt/ml/processing/output"

CODE_PREFIX = "ml/jobs/code/"
MAX_COMMAND_CHARS = 256  # SageMaker's limit on one ContainerEntrypoint item
MAX_INPUTS = 10  # SageMaker's limit on ProcessingInputs, the code included

# The forecast job (S3): reads the panel folder the hmda_ml DAG exports, writes one
# folder per run, and a finished run's files are copied to latest/ for the site
FORECAST_INPUT_PREFIX = "ml/forecast/input/"
FORECAST_RUNS_PREFIX = "ml/forecast/runs/"
FORECAST_LATEST_PREFIX = "ml/forecast/latest/"
FORECAST_FILES = ("forecast_backtest.parquet", "forecast_scores.parquet")
LATEST_NAME = "latest.json"  # written last: which run latest/ holds
FORECAST_MAX_SECONDS = 30 * 60  # a laptop run takes about 2 minutes

# The classifier's results (S4): drift.py's three files and selection.py's trials.
# Promoted like the forecast's, by scripts/promote_ml_run.py for a laptop run.
CLASSIFIER_RUNS_PREFIX = "ml/classifier/runs/"
CLASSIFIER_LATEST_PREFIX = "ml/classifier/latest/"
CLASSIFIER_FILES = (
    "classifier_drift.parquet",
    "classifier_calibration.parquet",
    "classifier_pool_swap.parquet",  # absent when the Pool Swap check failed
    "model_selection.parquet",
    "classifier_families.parquet",  # families.py: absent from runs made before it
)

# What a job's code reads from its environment (fallout_ml/tracking.py)
CODE_VERSION_ENV = "FALLOUT_CODE_VERSION"
TRACKING_URI_ENV = "MLFLOW_TRACKING_URI"


def code_files(ml_root: Path) -> dict[str, bytes]:
    """{path inside the code folder: bytes}: the fallout_ml package and its extra
    requirements, read from the `ml/` folder at `ml_root`.

    Line endings become LF, as git stores them, so a Windows checkout (CRLF), the
    Airflow container and any other copy give the same code version."""
    paths = sorted((ml_root / "fallout_ml").glob("*.py")) + [
        ml_root / "requirements.txt"
    ]
    return {
        path.relative_to(ml_root).as_posix(): path.read_bytes().replace(b"\r\n", b"\n")
        for path in paths
    }


def code_version(files: dict[str, bytes]) -> str:
    """A short fingerprint of the code a job runs: the same files, the same version.
    The code is uploaded under it and every result file records it, so a result
    points to the exact code that made it."""
    digest = hashlib.sha256()
    for name in sorted(files):
        digest.update(name.encode() + b"\0" + files[name] + b"\0")
    return digest.hexdigest()[:12]


def command(module: str, args: tuple[str, ...] = ()) -> str:
    """The job's shell command: install the extra packages, then run the module
    with the job's input and output folders and any extra `args`.

    No progress bar: its characters make `aws logs tail` fail on a Windows console."""
    if not re.fullmatch(r"fallout_ml\.[a-z_]+", module):
        raise ValueError(f"not a fallout_ml module: {module!r}")
    for arg in args:
        # The command is a shell string: allow only plain words, no quoting needed
        if not re.fullmatch(r"[A-Za-z0-9_.,=-]+", arg):
            raise ValueError(f"not a plain argument: {arg!r}")
    text = (
        f"set -e; cd {CODE_DIR}; "
        "pip install -q --progress-bar off -r requirements.txt; "
        f"python -m {module} --input {INPUT_DIR} --output {OUTPUT_DIR}"
    )
    text = " ".join([text, *args])
    if len(text) > MAX_COMMAND_CHARS:
        raise ValueError(
            f"command is {len(text)} characters, the limit is {MAX_COMMAND_CHARS}"
        )
    return text


def folder_input(uri: str) -> list[tuple[str, str]]:
    """One S3 folder, copied whole into the input folder."""
    return [(uri, INPUT_DIR)]


def sample_inputs(sample_uri: str, years) -> list[tuple[str, str]]:
    """Only some years of the classifier sample: its manifest.json into the input
    folder, and each year's folder into input/year=<year>/, the layout
    classifier.load_sample reads. A job given years=[2007] cannot read any other
    year, because no other year's files are on its machine (spec 7.5)."""
    inputs = [(sample_uri + "manifest.json", INPUT_DIR)]
    inputs += [
        (f"{sample_uri}year={year}/", f"{INPUT_DIR}/year={year}") for year in years
    ]
    return inputs


def latest_record(
    job_name: str,
    files: dict[str, bytes],
    promoted_at: str,
    runs_prefix: str = FORECAST_RUNS_PREFIX,
) -> bytes:
    """latest.json: which finished run latest/ holds, and each file's fingerprint,
    so the site export can check it reads exactly those files."""
    record = {
        "job": job_name,
        "run_prefix": f"{runs_prefix}{job_name}/",
        "promoted_at": promoted_at,
        "files": {
            name: {"bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}
            for name, body in sorted(files.items())
        },
    }
    return json.dumps(record, indent=2).encode("utf-8")


def _s3_input(name: str, uri: str, local_path: str) -> dict:
    # A key without a trailing "/" is one file; SageMaker copies it into
    # local_path under its own name
    return {
        "InputName": name,
        "S3Input": {
            "S3Uri": uri,
            "LocalPath": local_path,
            "S3DataType": "S3Prefix",
            "S3InputMode": "File",
        },
    }


def _check_folder_uri(uri: str) -> None:
    if not uri.startswith("s3://") or not uri.endswith("/"):
        raise ValueError(f"expected an s3:// folder ending in '/': {uri}")


def processing_job(
    name: str,
    role_arn: str,
    module: str,
    code_uri: str,
    code_version: str,
    inputs: list[tuple[str, str]],
    output_uri: str,
    max_runtime_seconds: int,
    args: tuple[str, ...] = (),
    tracking_uri: str | None = None,
) -> dict:
    """The CreateProcessingJob request for one module.

    `inputs` are (S3 URI, local path) pairs, from folder_input or sample_inputs.
    Every job has a time limit (D47). The job's environment carries the code
    version, and the MLflow app to log to when `tracking_uri` is given."""
    if not 60 <= max_runtime_seconds <= 24 * 3600:
        raise ValueError(
            f"time limit {max_runtime_seconds}s is outside 1 minute to 24 hours"
        )
    _check_folder_uri(code_uri)
    _check_folder_uri(output_uri)
    if not inputs:
        raise ValueError("a job needs at least one input")
    if len(inputs) + 1 > MAX_INPUTS:
        raise ValueError(
            f"{len(inputs)} inputs and the code are more than SageMaker's {MAX_INPUTS}"
        )
    for uri, local_path in inputs:
        if not uri.startswith("s3://"):
            raise ValueError(f"expected an s3:// input: {uri}")
        if local_path != INPUT_DIR and not local_path.startswith(INPUT_DIR + "/"):
            raise ValueError(f"an input must land under {INPUT_DIR}: {local_path}")

    environment = {CODE_VERSION_ENV: code_version}
    if tracking_uri:
        environment[TRACKING_URI_ENV] = tracking_uri

    return {
        "ProcessingJobName": name,
        "RoleArn": role_arn,
        "AppSpecification": {
            "ImageUri": IMAGE,
            "ContainerEntrypoint": ["bash", "-c", command(module, args)],
        },
        "Environment": environment,
        "ProcessingResources": {
            "ClusterConfig": {
                "InstanceType": INSTANCE_TYPE,
                "InstanceCount": 1,
                "VolumeSizeInGB": VOLUME_GB,
            }
        },
        "StoppingCondition": {"MaxRuntimeInSeconds": max_runtime_seconds},
        "ProcessingInputs": [_s3_input("code", code_uri, CODE_DIR)]
        + [
            _s3_input("input" if i == 0 else f"input-{i}", uri, local_path)
            for i, (uri, local_path) in enumerate(inputs)
        ],
        "ProcessingOutputConfig": {
            "Outputs": [
                {
                    "OutputName": "output",
                    "S3Output": {
                        "S3Uri": output_uri,
                        "LocalPath": OUTPUT_DIR,
                        "S3UploadMode": "EndOfJob",
                    },
                }
            ]
        },
        "Tags": [{"Key": "project", "Value": "hmda-platform"}],
    }
