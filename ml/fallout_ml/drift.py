"""Experiments A and B, calibration and the Pool Swap (S4 step 5, spec 7.2).

    python -m fallout_ml.drift --sample <sample folder> \\
        --frozen <frozen_configuration.json> --output <folder>

Every model is the Frozen Configuration that selection.py chose on 2007, with its
settings unchanged, so the experiments measure the data, not re-tuning:

- A: one model trained on 2007, scored on each later year's sample.
- B: for each year t, a model trained on t only, scored on t + 1.

A falling behind B is the drift: what not retraining costs. Each test year gets ROC
AUC, log loss, the log loss of always predicting the training year's Denial Rate (log
loss rises and falls with the rate itself, so this is what to compare it with), and
calibration in fixed bins.

The Pool Swap splits each year's change in Denial Rate since 2007 into two parts that
add up exactly: who applied (A's expected rate for that year's applicants, minus
2007's actual rate) and unexplained (the year's actual rate minus that expected rate).
It is written only if A's model is calibrated on 2007 rows it didn't train on (spec
7.2); otherwise no file is written and the reason is printed.

Writes classifier_drift.parquet, classifier_calibration.parquet and, if the check
passes, classifier_pool_swap.parquet.
"""

import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import log_loss, roc_auc_score
from sklearn.model_selection import cross_val_predict

from fallout_ml import tracking
from fallout_ml.classifier import (
    FEATURES,
    MANIFEST_NAME,
    TARGET,
    build_pipeline,
    check_train_years,
    cv_folds,
    fit,
    load_sample,
    predict_denial,
)

FIRST_YEAR = 2007  # the year the configuration was chosen on, and A's training year
MODEL_VERSION = "classifier-1"  # until step 6, when the registry version replaces it
BASELINE = "base_rate"
BINS = 10  # calibration: equal-width bins on [0, 1], the same edges every year
# The Pool Swap check (spec 7.2): within 0.5 percentage points, as a fraction
POOL_SWAP_TOLERANCE = 0.005

DRIFT_NAME = "classifier_drift.parquet"
CALIBRATION_NAME = "classifier_calibration.parquet"
POOL_SWAP_NAME = "classifier_pool_swap.parquet"

DRIFT_COLUMNS = [
    "experiment", "year", "train_years", "rows", "actual_rate", "mean_prediction",
    "roc_auc", "log_loss", "baseline_log_loss",
]  # fmt: skip
CALIBRATION_COLUMNS = [
    "experiment", "year", "train_years", "bin", "bin_low", "bin_high", "rows",
    "mean_prediction", "actual_rate",
]  # fmt: skip
POOL_SWAP_COLUMNS = [
    "year", "train_years", "actual_rate", "expected_rate", "actual_rate_2007",
    "change", "who_applied", "unexplained",
    "check_mean_prediction_2007", "check_actual_rate_2007",
]  # fmt: skip
# Which model and data every row came from. frozen_sha256 is the configuration's file
STAMP_COLUMNS = [
    "family", "model_version", "generated_at", "baseline", "code_version",
    "input_sha256", "frozen_sha256",
]  # fmt: skip


def calibration(predicted: np.ndarray, actual: np.ndarray) -> pd.DataFrame:
    """Predictions against outcomes in BINS equal-width bins. Empty bins are left
    out rather than written as empty values."""
    bins = np.minimum((predicted * BINS).astype(int), BINS - 1)
    table = (
        pd.DataFrame({"bin": bins, "predicted": predicted, "actual": actual})
        .groupby("bin")
        .agg(
            rows=("actual", "size"),
            mean_prediction=("predicted", "mean"),
            actual_rate=("actual", "mean"),
        )
        .reset_index()
    )
    return table.assign(bin_low=table["bin"] / BINS, bin_high=(table["bin"] + 1) / BINS)


def score_year(
    experiment: str, train: pd.DataFrame, test: pd.DataFrame, predicted: np.ndarray
) -> tuple[dict, pd.DataFrame]:
    """One test year's drift row and calibration bins."""
    actual = test[TARGET].to_numpy()
    train_rate = float(train[TARGET].mean())
    labels = {
        "experiment": experiment,
        "year": int(test["year"].iloc[0]),
        "train_years": str(int(train["year"].iloc[0])),
    }
    row = {
        **labels,
        "rows": len(test),
        "actual_rate": float(actual.mean()),
        "mean_prediction": float(predicted.mean()),
        "roc_auc": float(roc_auc_score(actual, predicted)),
        "log_loss": float(log_loss(actual, predicted, labels=[0, 1])),
        "baseline_log_loss": float(
            log_loss(actual, np.full(len(actual), train_rate), labels=[0, 1])
        ),
    }
    return row, calibration(predicted, actual).assign(**labels)


def pool_swap_check(first: pd.DataFrame, family: str, settings: dict) -> float:
    """The mean out-of-fold prediction on FIRST_YEAR: each row predicted by a model
    that didn't train on it, on the same folds as the search."""
    check_train_years(first, [FIRST_YEAR])  # cross_val_predict fits outside fit()
    predicted = cross_val_predict(
        build_pipeline(family, **settings),
        first[list(FEATURES)],
        first[TARGET],
        cv=cv_folds(first),
        method="predict_proba",
    )[:, 1]
    return float(predicted.mean())


def pool_swap(drift: pd.DataFrame, actual_2007: float, check: float) -> pd.DataFrame:
    """The change since FIRST_YEAR, split into who applied and unexplained, from
    experiment A's rows."""
    a = drift[drift["experiment"] == "A"]
    return pd.DataFrame(
        {
            "year": a["year"],
            "train_years": a["train_years"],
            "actual_rate": a["actual_rate"],
            "expected_rate": a["mean_prediction"],
            "actual_rate_2007": actual_2007,
            "change": a["actual_rate"] - actual_2007,
            "who_applied": a["mean_prediction"] - actual_2007,
            "unexplained": a["actual_rate"] - a["mean_prediction"],
            "check_mean_prediction_2007": check,
            "check_actual_rate_2007": actual_2007,
        }
    ).reset_index(drop=True)


def run(
    folder: Path, years: list[int], family: str, settings: dict
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame | None]:
    """(drift, calibration, pool swap or None). Holds two years in memory at a time."""
    first = load_sample(folder, [FIRST_YEAR])
    model_a = fit(family, first, [FIRST_YEAR], **settings)

    drift_rows, bins = [], []
    previous = first
    for year in years[1:]:
        test = load_sample(folder, [year])
        train_year = int(previous["year"].iloc[0])
        # B's model sees only the year before; for 2008 it is the same fit as A's
        model_b = fit(family, previous, [train_year], **settings)
        for experiment, model, train in (
            ("A", model_a, first),
            ("B", model_b, previous),
        ):
            row, table = score_year(
                experiment, train, test, predict_denial(model, test)
            )
            drift_rows.append(row)
            bins.append(table)
        print(f"{year}: scored by A (2007) and B ({train_year})", flush=True)
        previous = test

    drift = pd.DataFrame(drift_rows)[DRIFT_COLUMNS]
    drift = drift.sort_values(["experiment", "year"], ignore_index=True)
    calibrated = pd.concat(bins, ignore_index=True)[CALIBRATION_COLUMNS]
    calibrated = calibrated.sort_values(
        ["experiment", "year", "bin"], ignore_index=True
    )

    actual_2007 = float(first[TARGET].mean())
    check = pool_swap_check(first, family, settings)
    if abs(check - actual_2007) > POOL_SWAP_TOLERANCE:
        print(
            f"Pool Swap not written: the mean out-of-fold prediction on {FIRST_YEAR} "
            f"is {check:.4f}, the actual rate {actual_2007:.4f}, more than "
            f"{POOL_SWAP_TOLERANCE} apart"
        )
        return drift, calibrated, None
    return drift, calibrated, pool_swap(drift, actual_2007, check)


def stamp(frame: pd.DataFrame, family: str, **values) -> pd.DataFrame:
    return frame.assign(
        family=family,
        model_version=MODEL_VERSION,
        baseline=BASELINE,
        code_version=tracking.code_version(),
        **values,
    )[list(frame.columns) + STAMP_COLUMNS]


def check_output(frame: pd.DataFrame, columns: list[str]) -> None:
    """Fail unless `frame` has exactly `columns` plus the stamp, some rows, and only
    finite values: the site export refuses empty values."""
    expected = columns + STAMP_COLUMNS
    if list(frame.columns) != expected:
        raise ValueError(f"columns are {list(frame.columns)}, expected {expected}")
    if frame.empty:
        raise ValueError("no rows")
    for column in frame.columns:
        values = frame[column]
        if values.isna().any():
            raise ValueError(f"{column} has empty values")
        if pd.api.types.is_float_dtype(values) and np.isinf(values).any():
            raise ValueError(f"{column} has infinite values")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--sample", type=Path, required=True, help="the sample folder")
    parser.add_argument(
        "--frozen", type=Path, required=True, help="frozen_configuration.json"
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--generated-at", default=None, help="timestamp to write (default: now, UTC)"
    )
    args = parser.parse_args(argv)
    generated_at = args.generated_at or dt.datetime.now(dt.UTC).isoformat(
        timespec="seconds"
    )

    frozen_body = args.frozen.read_bytes()
    frozen = json.loads(frozen_body)
    family = frozen["family"]
    settings = {**frozen["fixed_params"], **frozen["params"]}
    manifest_body = (args.sample / MANIFEST_NAME).read_bytes()
    years = sorted(entry["year"] for entry in json.loads(manifest_body)["years"])
    if years[0] != FIRST_YEAR or frozen["train_years"] != [FIRST_YEAR]:
        raise SystemExit(
            f"expected a sample and configuration starting at {FIRST_YEAR}"
        )
    if years != list(range(years[0], years[-1] + 1)):
        # B trains on the year before each test year: a gap would skip one
        raise SystemExit(f"the sample's years {years} have a gap")

    drift, calibrated, swapped = run(args.sample, years, family, settings)

    values = {
        "generated_at": generated_at,
        "input_sha256": hashlib.sha256(manifest_body).hexdigest(),
        "frozen_sha256": hashlib.sha256(frozen_body).hexdigest(),
    }
    outputs = {
        DRIFT_NAME: (drift, DRIFT_COLUMNS),
        CALIBRATION_NAME: (calibrated, CALIBRATION_COLUMNS),
    }
    if swapped is not None:
        outputs[POOL_SWAP_NAME] = (swapped, POOL_SWAP_COLUMNS)
    stamped = {}
    for name, (frame, columns) in outputs.items():
        stamped[name] = stamp(frame, family, **values)
        check_output(
            stamped[name], columns
        )  # every file is checked before any is written

    args.output.mkdir(parents=True, exist_ok=True)
    for name, frame in stamped.items():
        frame.to_parquet(args.output / name, index=False)

    print(f"{family} ({MODEL_VERSION}), {len(drift)} drift rows")
    print(
        drift[
            ["experiment", "year", "roc_auc", "log_loss", "baseline_log_loss"]
        ].to_string()
    )
    if swapped is not None:
        print(swapped[["year", "change", "who_applied", "unexplained"]].to_string())


if __name__ == "__main__":
    main()
