"""SageMaker processing jobs for the ML code (spec 7.6, ADR 0013).

Pure code: builds the CreateProcessingJob request for one `fallout_ml` module and
starts nothing. scripts/run_ml_job.py sends it from a laptop today; the hmda_ml DAG
will hand the same request to Airflow's SageMaker operator (S4 step 7), so the job
is defined once.

A job copies three S3 folders in and one out:
    code   -> /opt/ml/processing/code    the fallout_ml package and requirements.txt
    input  -> /opt/ml/processing/input   e.g. the classifier sample
    output <- /opt/ml/processing/output  uploaded when the job ends
"""

import hashlib
import re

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


def code_version(files: dict[str, bytes]) -> str:
    """A short fingerprint of the code a job runs: the same files, the same version.
    The code is uploaded under it, so every result points to the exact code."""
    digest = hashlib.sha256()
    for name in sorted(files):
        digest.update(name.encode() + b"\0" + files[name] + b"\0")
    return digest.hexdigest()[:12]


def command(module: str) -> str:
    """The job's shell command: install the extra packages, then run the module.

    No progress bar: its characters make `aws logs tail` fail on a Windows console."""
    if not re.fullmatch(r"fallout_ml\.[a-z_]+", module):
        raise ValueError(f"not a fallout_ml module: {module!r}")
    text = (
        f"set -e; cd {CODE_DIR}; "
        "pip install -q --progress-bar off -r requirements.txt; "
        f"python -m {module} --input {INPUT_DIR} --output {OUTPUT_DIR}"
    )
    if len(text) > MAX_COMMAND_CHARS:
        raise ValueError(
            f"command is {len(text)} characters, the limit is {MAX_COMMAND_CHARS}"
        )
    return text


def _s3_input(name: str, uri: str, local_path: str) -> dict:
    return {
        "InputName": name,
        "S3Input": {
            "S3Uri": uri,
            "LocalPath": local_path,
            "S3DataType": "S3Prefix",
            "S3InputMode": "File",
        },
    }


def processing_job(
    name: str,
    role_arn: str,
    module: str,
    code_uri: str,
    input_uri: str,
    output_uri: str,
    max_runtime_seconds: int,
) -> dict:
    """The CreateProcessingJob request for one module. Every job has a time limit (D47)."""
    if not 60 <= max_runtime_seconds <= 24 * 3600:
        raise ValueError(
            f"time limit {max_runtime_seconds}s is outside 1 minute to 24 hours"
        )
    for uri in (code_uri, input_uri, output_uri):
        if not uri.startswith("s3://") or not uri.endswith("/"):
            raise ValueError(f"expected an s3:// folder ending in '/': {uri}")
    return {
        "ProcessingJobName": name,
        "RoleArn": role_arn,
        "AppSpecification": {
            "ImageUri": IMAGE,
            "ContainerEntrypoint": ["bash", "-c", command(module)],
        },
        "ProcessingResources": {
            "ClusterConfig": {
                "InstanceType": INSTANCE_TYPE,
                "InstanceCount": 1,
                "VolumeSizeInGB": VOLUME_GB,
            }
        },
        "StoppingCondition": {"MaxRuntimeInSeconds": max_runtime_seconds},
        "ProcessingInputs": [
            _s3_input("code", code_uri, CODE_DIR),
            _s3_input("input", input_uri, INPUT_DIR),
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
