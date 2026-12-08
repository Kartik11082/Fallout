"""What ran, and where its runs are logged (spec 7.5 "Record", D56).

A SageMaker job gets two environment variables from airflow/dags/hmda/ml_jobs.py:
    FALLOUT_CODE_VERSION  the fingerprint of the code it runs; every result row carries it
    MLFLOW_TRACKING_URI   the SageMaker MLflow app's ARN, when Terraform has one

Without a tracking URI (a laptop, a test, or a job before the app exists) runs go to
a local MLflow store inside the output folder: a SQLite file and an artifacts
folder. MLflow's plain-folder store is retired, so SQLite is the local default.
"""

import math
import os
from contextlib import contextmanager
from pathlib import Path

import mlflow

# Keep equal to ml_jobs.CODE_VERSION_ENV and ml_jobs.TRACKING_URI_ENV
CODE_VERSION_ENV = "FALLOUT_CODE_VERSION"
TRACKING_URI_ENV = "MLFLOW_TRACKING_URI"

LOCAL_FOLDER = "mlflow"  # inside the output folder


def code_version() -> str:
    """The job's code version, or "local" for a run outside a job."""
    return os.environ.get(CODE_VERSION_ENV, "local")


def _use_store(output: Path) -> Path | None:
    """Point MLflow at the app, or at a local store in `output`. Returns the local
    artifacts folder, or None when logging to the app (it keeps its own)."""
    uri = os.environ.get(TRACKING_URI_ENV)
    if uri:
        mlflow.set_tracking_uri(uri)
        return None
    folder = Path(output).resolve() / LOCAL_FOLDER
    folder.mkdir(parents=True, exist_ok=True)
    mlflow.set_tracking_uri(f"sqlite:///{(folder / 'mlflow.db').as_posix()}")
    return folder / "artifacts"


def _set_experiment(name: str, artifacts: Path | None) -> None:
    if artifacts is not None and mlflow.get_experiment_by_name(name) is None:
        mlflow.create_experiment(name, artifact_location=artifacts.as_uri())
    mlflow.set_experiment(name)


@contextmanager
def job_run(output: Path, experiment: str, run_name: str, params: dict):
    """One MLflow run for a whole job, tagged with the code version. Log each
    candidate or model inside it with child_run."""
    artifacts = _use_store(output)
    _set_experiment(experiment, artifacts)
    with mlflow.start_run(run_name=run_name) as run:
        mlflow.set_tag("code_version", code_version())
        mlflow.log_params(params)
        yield run


def child_run(run_name: str, params: dict, metrics: dict) -> None:
    """One candidate or model, nested under the open job_run. Metrics that are not
    finite numbers (coverage with no intervals, for one) are left out."""
    with mlflow.start_run(run_name=run_name, nested=True):
        mlflow.set_tag("code_version", code_version())
        mlflow.log_params(params)
        mlflow.log_metrics({k: v for k, v in metrics.items() if math.isfinite(v)})


def log_files(paths) -> None:
    """Attach result files to the open job_run."""
    for path in paths:
        mlflow.log_artifact(str(path))
