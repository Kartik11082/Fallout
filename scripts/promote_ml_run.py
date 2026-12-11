"""Promote a laptop run's result files, as hmda_ml's promote_forecast does a job's.

Uploads the files to the lake's ml/<kind>/runs/<run name>/, copies them to
ml/<kind>/latest/, then writes latest.json there last, with each file's size and
sha256. The next site export (hmda/model_export.py) publishes exactly those files.

Run from the repo root (boto3 is added for this run only):
    uv run --with boto3 python scripts/promote_ml_run.py classifier \\
        --run-name laptop-d6b3ceb5bf51 \\
        data/ml/classifier/drift/d6b3ceb5bf51 data/ml/classifier/selection

Each path is a result file or a folder; from a folder, the files the kind holds are
taken (by name) and everything else is left, such as its mlflow/ folder.

The files are checked with the site export's own rules before any upload.
--dry-run checks them, prints what would be uploaded and changes nothing in AWS.
"""

import argparse
import datetime as dt
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "airflow" / "dags"))

from hmda import ml_jobs
from hmda.model_export import export_models

REGION = "us-east-2"

# Per kind: (runs folder, latest folder, files it may hold, files it must hold)
KINDS = {
    "forecast": (
        ml_jobs.FORECAST_RUNS_PREFIX,
        ml_jobs.FORECAST_LATEST_PREFIX,
        ml_jobs.FORECAST_FILES,
        ml_jobs.FORECAST_FILES,
    ),
    "classifier": (
        ml_jobs.CLASSIFIER_RUNS_PREFIX,
        ml_jobs.CLASSIFIER_LATEST_PREFIX,
        ml_jobs.CLASSIFIER_FILES,
        # The Pool Swap is absent when its check failed; the families file is optional
        tuple(
            f
            for f in ml_jobs.CLASSIFIER_FILES
            if f not in ("classifier_pool_swap.parquet", "classifier_families.parquet")
        ),
    ),
}


def expand(kind: str, paths: list[Path]) -> list[Path]:
    """Each folder in `paths` replaced by the files in it that the kind holds."""
    _, _, allowed, _ = KINDS[kind]
    found = []
    for path in paths:
        if path.is_dir():
            found += sorted(p for p in path.iterdir() if p.name in allowed)
        else:
            found.append(path)
    return found


def check_files(kind: str, paths: list[Path]) -> dict[str, bytes]:
    """{file name: bytes}, refusing names the kind doesn't hold, a name given twice,
    or a missing required file."""
    _, _, allowed, required = KINDS[kind]
    names = [path.name for path in paths]
    unknown = sorted(set(names) - set(allowed))
    if unknown:
        raise SystemExit(f"{kind} runs hold {list(allowed)}, not {unknown}")
    if len(set(names)) != len(names):
        raise SystemExit(f"a file name is given twice: {names}")
    missing = sorted(set(required) - set(names))
    if missing:
        raise SystemExit(f"a {kind} run needs {missing}")
    return {path.name: path.read_bytes() for path in paths}


def check_exports(latest_prefix: str, files: dict[str, bytes], record: bytes) -> None:
    """Run the site export's own checks on the files, as if they were already
    promoted: a file that would fail them would stop the whole site export."""
    lake = {latest_prefix + name: body for name, body in files.items()}
    lake[latest_prefix + ml_jobs.LATEST_NAME] = record
    try:
        export_models(lake.get, [])
    except ValueError as error:
        raise SystemExit(f"the site export would refuse this run: {error}") from error


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("kind", choices=sorted(KINDS))
    parser.add_argument(
        "paths", nargs="+", type=Path, help="the run's result files, or their folders"
    )
    parser.add_argument("--run-name", required=True, help="e.g. laptop-<code version>")
    parser.add_argument("--profile", default="hmda")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    if not re.fullmatch(r"[A-Za-z0-9-]+", args.run_name):
        raise SystemExit("--run-name may hold only letters, digits and -")
    runs_prefix, latest_prefix, _, _ = KINDS[args.kind]
    files = check_files(args.kind, expand(args.kind, args.paths))
    run_prefix = f"{runs_prefix}{args.run_name}/"
    promoted_at = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
    record = ml_jobs.latest_record(args.run_name, files, promoted_at, runs_prefix)
    check_exports(latest_prefix, files, record)  # before anything is uploaded

    if args.dry_run:
        for name, body in sorted(files.items()):
            print(
                f"DRY RUN: {name} ({len(body)} bytes) -> {run_prefix} and {latest_prefix}"
            )
        print(f"DRY RUN: then {latest_prefix}{ml_jobs.LATEST_NAME}:\n{record.decode()}")
        return

    import boto3

    bucket = subprocess.run(
        [
            "terraform",
            f"-chdir={ROOT / 'infra' / 'terraform'}",
            "output",
            "-raw",
            "lake_bucket",
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    s3 = boto3.Session(profile_name=args.profile, region_name=REGION).client("s3")
    for name, body in sorted(files.items()):
        s3.put_object(Bucket=bucket, Key=run_prefix + name, Body=body)
        s3.put_object(Bucket=bucket, Key=latest_prefix + name, Body=body)
    # Last, so the export never reads a latest/ that is half replaced
    s3.put_object(Bucket=bucket, Key=latest_prefix + ml_jobs.LATEST_NAME, Body=record)
    print(f"promoted {sorted(files)} to s3://{bucket}/{latest_prefix}")
    print("They reach the site at the next export (hmda_pipeline or hmda_ml).")


if __name__ == "__main__":
    main()
