"""Run the whole forecasting backtest and write its two result files.

Takes the same arguments on a laptop and in a SageMaker processing job:
    python -m fallout_ml.forecast --input <folder with state_year.parquet> --output <folder>

Writes forecast_backtest.parquet (one row per fold, series and model) and
forecast_scores.parquet (one row per model and scope), for both targets and both
horizons. Each row carries model_version, generated_at, train_years and baseline
(spec section 10), and the input file's SHA-256.
"""

import argparse
import datetime as dt
import hashlib
from pathlib import Path

import pandas as pd

from fallout_ml.backtest import ORIGINS, run_backtest
from fallout_ml.panel import MIN_TRAIN_YEARS, TARGETS, to_series
from fallout_ml.scoring import BASELINE, score

INPUT_NAME = "state_year.parquet"
BACKTEST_NAME = "forecast_backtest.parquet"
SCORES_NAME = "forecast_scores.parquet"

# Raise by one whenever a model, its settings or the scoring changes, so results
# from different code can't be mistaken for each other
MODEL_VERSION = "forecast-2"

BACKTEST_COLUMNS = [
    "target", "horizon", "origin", "year", "jurisdiction", "model",
    "forecast", "actual", "interval_low", "interval_high", "interval_errors",
    "fit_failed", "tuned", "detail", "train_years",
]  # fmt: skip
SCORES_COLUMNS = [
    "target", "horizon", "model", "jurisdiction",
    "folds", "mase", "mase_vs_naive", "wape", "interval_folds", "coverage", "train_years",
]  # fmt: skip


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
        input_sha256=input_sha256,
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

    args.output.mkdir(parents=True, exist_ok=True)
    stamp(backtest, generated_at, input_sha256).to_parquet(
        args.output / BACKTEST_NAME, index=False
    )
    stamp(scores, generated_at, input_sha256).to_parquet(
        args.output / SCORES_NAME, index=False
    )

    summary = scores[scores["jurisdiction"].isin(["US", "ALL"])]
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
