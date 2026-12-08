"""Run the whole forecasting backtest and write its two result files.

Takes the same arguments on a laptop and in a SageMaker processing job:
    python -m fallout_ml.forecast --input <folder with state_year.parquet> --output <folder>

Writes forecast_backtest.parquet (one row per fold, series and model) and
forecast_scores.parquet (one row per model and scope), for both targets and both
horizons. Each row carries model_version, generated_at, train_years and baseline
(spec section 10), the code version and the input file's SHA-256.

The run is logged to MLflow (tracking.py): one run for the job with both files
attached, and one child run per target, horizon and model with its scores.
"""

import argparse
import datetime as dt
import hashlib
from pathlib import Path

import numpy as np
import pandas as pd

from fallout_ml import tracking
from fallout_ml.backtest import NATIONAL, ORIGINS, run_backtest
from fallout_ml.panel import MIN_TRAIN_YEARS, TARGETS, to_series
from fallout_ml.scoring import ALL_JURISDICTIONS, BASELINE, score

INPUT_NAME = "state_year.parquet"
BACKTEST_NAME = "forecast_backtest.parquet"
SCORES_NAME = "forecast_scores.parquet"

# Raise by one whenever a model, its settings or the scoring changes, so results
# from different code can't be mistaken for each other
MODEL_VERSION = "forecast-3"

BACKTEST_COLUMNS = [
    "target", "horizon", "origin", "year", "jurisdiction", "model",
    "forecast", "actual", "interval_low", "interval_high", "interval_errors",
    "fit_failed", "tuned", "detail", "rate_effect", "train_years",
]  # fmt: skip
SCORES_COLUMNS = [
    "target", "horizon", "model", "jurisdiction",
    "folds", "mase", "mase_vs_naive", "wape", "interval_folds", "coverage", "train_years",
]  # fmt: skip


# Every row carries these too (stamp)
STAMP_COLUMNS = [
    "model_version",
    "generated_at",
    "baseline",
    "code_version",
    "input_sha256",
]

# The only columns that may be empty, each for a stated reason. Everything else must
# be a finite value, and the site export (airflow/dags/hmda/model_export.py) holds
# the same lists
NULLABLE_BACKTEST = {
    "interval_low",  # fewer than MIN_INTERVAL_ERRORS earlier misses: no range
    "interval_high",
    "rate_effect",  # only rates_ridge reads a rate
}
NULLABLE_SCORES = {"coverage"}  # no fold had a range to check


def check_output(frame: pd.DataFrame, columns: list[str], nullable: set[str]) -> None:
    """Fail unless `frame` has exactly `columns` plus the stamp, in that order, with
    no empty value outside `nullable` and no infinite number anywhere."""
    expected = columns + STAMP_COLUMNS
    if list(frame.columns) != expected:
        raise ValueError(f"columns are {list(frame.columns)}, expected {expected}")
    if frame.empty:
        raise ValueError("no rows")
    for column in frame.columns:
        values = frame[column]
        if column not in nullable and values.isna().any():
            raise ValueError(f"{column} has empty values")
        if pd.api.types.is_float_dtype(values) and np.isinf(values).any():
            raise ValueError(f"{column} has infinite values")


def run(panel: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Backtest and score every target and horizon. Returns (backtest, scores)."""
    first_year = int(panel["year"].min())
    backtests, scores = [], []
    for target in TARGETS:
        series = to_series(panel, target)
        for h, origins in ORIGINS.items():
            backtest = run_backtest(series, h)
            labels = {"target": target, "horizon": h}
            backtests.append(backtest.assign(**labels))
            scores.append(
                score(backtest, series).assign(
                    **labels,
                    train_years=f"{first_year}-{min(origins)} to {first_year}-{max(origins)}",
                )
            )
    backtest = pd.concat(backtests, ignore_index=True).rename(
        columns={"unique_id": "jurisdiction", "ds": "year"}
    )
    order = ["target", "horizon", "model", "jurisdiction"]
    backtest = backtest[BACKTEST_COLUMNS].sort_values(
        order + ["origin"], ignore_index=True
    )
    scores = pd.concat(scores, ignore_index=True)[SCORES_COLUMNS].sort_values(
        order, ignore_index=True
    )
    return backtest, scores


def stamp(frame: pd.DataFrame, generated_at: str, input_sha256: str) -> pd.DataFrame:
    return frame.assign(
        model_version=MODEL_VERSION,
        generated_at=generated_at,
        baseline=BASELINE,
        code_version=tracking.code_version(),
        input_sha256=input_sha256,
    )


def log_runs(scores: pd.DataFrame, output: Path, params: dict) -> None:
    """One MLflow run for the job, with both result files, and one child run per
    target, horizon and model holding its scores over all 52 and nationally."""
    run_name = f"{MODEL_VERSION} {params['generated_at']}"
    with tracking.job_run(output, "forecast", run_name, params):
        tracking.log_files([output / BACKTEST_NAME, output / SCORES_NAME])
        for (target, h, model), rows in scores.groupby(["target", "horizon", "model"]):
            by_scope = rows.set_index("jurisdiction")
            metrics = {
                f"{column}_{suffix}": float(by_scope.loc[scope, column])
                for scope, suffix in ((ALL_JURISDICTIONS, "all"), (NATIONAL, "us"))
                for column in ("mase", "mase_vs_naive", "wape", "coverage")
            }
            tracking.child_run(
                f"{target} h{h} {model}",
                {"target": target, "horizon": int(h), "model": model},
                metrics,
            )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--input", type=Path, required=True, help=f"folder holding {INPUT_NAME}"
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--generated-at",
        default=None,
        help="timestamp to write in every row (default: now, UTC). Fix it to compare runs byte for byte",
    )
    args = parser.parse_args(argv)

    body = (args.input / INPUT_NAME).read_bytes()
    input_sha256 = hashlib.sha256(body).hexdigest()
    panel = pd.read_parquet(args.input / INPUT_NAME)
    if panel["year"].nunique() < MIN_TRAIN_YEARS + 1:
        raise SystemExit(f"{INPUT_NAME} has too few years to backtest")
    generated_at = args.generated_at or dt.datetime.now(dt.UTC).isoformat(
        timespec="seconds"
    )

    backtest, scores = run(panel)

    backtest = stamp(backtest, generated_at, input_sha256)
    scores = stamp(scores, generated_at, input_sha256)
    check_output(backtest, BACKTEST_COLUMNS, NULLABLE_BACKTEST)
    check_output(scores, SCORES_COLUMNS, NULLABLE_SCORES)

    args.output.mkdir(parents=True, exist_ok=True)
    backtest.to_parquet(args.output / BACKTEST_NAME, index=False)
    scores.to_parquet(args.output / SCORES_NAME, index=False)
    log_runs(
        scores,
        args.output,
        {
            "model_version": MODEL_VERSION,
            "generated_at": generated_at,
            "input_sha256": input_sha256,
        },
    )

    summary = scores[scores["jurisdiction"].isin([NATIONAL, ALL_JURISDICTIONS])]
    summary = summary[SCORES_COLUMNS]
    print(
        f"input sha256 {input_sha256}, {len(backtest)} backtest rows, {len(scores)} score rows"
    )
    print(
        summary.drop(columns="train_years").to_string(
            index=False, float_format=lambda v: f"{v:.3f}"
        )
    )


if __name__ == "__main__":
    main()
