"""Tune the classifier families on 2007 (S4 step 4, spec 7.5, ADR 0014).

Takes the same arguments on a laptop and in a SageMaker processing job:
    python -m fallout_ml.tune --input <sample folder> --output <folder> --families logistic

--families is one family or several, comma-separated (base_rate,logistic). Each
family is searched with scikit-learn's RandomizedSearchCV over classifier.SEARCH:
25 candidates, every one scored by log loss on the same 5 folds of the 2007 sample
(classifier.cv_folds). The base rate has no settings, so it is one candidate on the
same folds: the floor the others must beat.

Writes model_selection_<family>.parquet per family, one row per candidate: its
searched settings and the family's fixed ones, its mean and per-fold log loss and its fit time. selection.py then picks the
Frozen Configuration from them. Every candidate is also logged to MLflow.
"""

import argparse
import datetime as dt
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GridSearchCV, RandomizedSearchCV

from fallout_ml import tracking
from fallout_ml.classifier import (
    FAMILIES,
    FEATURES,
    FOLDS,
    SEARCH,
    SEED,
    TARGET,
    build_pipeline,
    check_train_years,
    cv_folds,
    load_sample,
)

TRAIN_YEARS = (2007,)  # the only year a search may see (D51)
CANDIDATES = 25  # per family (D58), sized from the timing job (S4 step 3)
BASELINE = "base_rate"

# Fits run in parallel only where a model uses one CPU: logistic regression. Gradient
# boosting and the forest already use all four CPUs inside each fit.
SEARCH_JOBS = {
    "base_rate": 1,
    "logistic": 4,
    "hist_gradient_boosting": 1,
    "random_forest": 1,
}

FOLD_COLUMNS = [f"fold_{i}_log_loss" for i in range(1, FOLDS + 1)]
SELECTION_COLUMNS = [
    "family", "candidate", "fixed_params", "params", "mean_log_loss", "std_log_loss", *FOLD_COLUMNS,
    "mean_fit_seconds", "mean_score_seconds",
    "train_years", "rows", "folds", "seed", "baseline", "generated_at", "code_version",
]  # fmt: skip
# Measured, so different on every run: left out when comparing runs
TIME_COLUMNS = ["mean_fit_seconds", "mean_score_seconds"]


def selection_name(family: str) -> str:
    return f"model_selection_{family}.parquet"


def build_search(
    family: str, sample: pd.DataFrame, candidates: int = CANDIDATES, verbose: int = 0
):
    """The unfitted search for one family on `sample`, scored on cv_folds(sample).

    RandomizedSearchCV fits through its own loop, not classifier.fit, so the year
    guard is called here: a search can only be built on TRAIN_YEARS rows."""
    check_train_years(sample, TRAIN_YEARS)
    if family not in FAMILIES:
        raise ValueError(f"unknown family {family!r}; expected one of {FAMILIES}")
    spec = SEARCH[family]
    settings = {
        "estimator": build_pipeline(family, **spec["fixed"]),
        "scoring": "neg_log_loss",
        "cv": cv_folds(sample),  # the same folds for every family (spec 7.5)
        "refit": False,  # only the scores are needed; the winner is refit later
        "n_jobs": SEARCH_JOBS[family],
        "verbose": verbose,  # 3: one log line per fit, with its time and score
        "error_score": "raise",  # a failed fit stops the job, it is never hidden
    }
    if not spec["space"]:  # the base rate: one candidate with no settings
        return GridSearchCV(param_grid={}, **settings)
    return RandomizedSearchCV(
        param_distributions={f"model__{k}": v for k, v in spec["space"].items()},
        n_iter=candidates,
        random_state=SEED,
        **settings,
    )


def _plain(value):
    """numpy numbers as plain Python numbers, so the settings can be JSON."""
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        return float(value)
    return value


def trials_table(family: str, results: dict, sample: pd.DataFrame) -> pd.DataFrame:
    """One row per candidate from a fitted search's cv_results_. Log loss is
    positive here (scikit-learn maximizes, so it reports the negative)."""
    rows = []
    for i, params in enumerate(results["params"]):
        settings = {k.removeprefix("model__"): _plain(v) for k, v in params.items()}
        row = {
            "family": family,
            "candidate": i,
            "params": json.dumps(settings, sort_keys=True),
            "mean_log_loss": -float(results["mean_test_score"][i]),
            "std_log_loss": float(results["std_test_score"][i]),
            "mean_fit_seconds": float(results["mean_fit_time"][i]),
            "mean_score_seconds": float(results["mean_score_time"][i]),
        }
        for fold, column in enumerate(FOLD_COLUMNS):
            row[column] = -float(results[f"split{fold}_test_score"][i])
        rows.append(row)
    return pd.DataFrame(rows).assign(
        # The settings every candidate shares (e.g. max_iter=500): without them the
        # searched ones alone don't rebuild the model that was scored
        fixed_params=json.dumps(SEARCH[family]["fixed"], sort_keys=True),
        train_years=",".join(str(y) for y in TRAIN_YEARS),
        rows=len(sample),
        folds=FOLDS,
        seed=SEED,
        baseline=BASELINE,
        code_version=tracking.code_version(),
    )


def search(
    family: str, sample: pd.DataFrame, candidates: int = CANDIDATES, verbose: int = 0
) -> pd.DataFrame:
    """Run one family's search and return its trials table (without generated_at)."""
    found = build_search(family, sample, candidates, verbose)
    found.fit(sample[list(FEATURES)], sample[TARGET])
    return trials_table(family, found.cv_results_, sample)


def log_trials(trials: pd.DataFrame, output: Path, path: Path) -> None:
    """One MLflow run per family, with one child run per candidate."""
    family = trials["family"].iloc[0]
    params = {
        "family": family,
        "candidates": len(trials),
        "train_years": trials["train_years"].iloc[0],
        "rows": int(trials["rows"].iloc[0]),
        "folds": FOLDS,
        "seed": SEED,
    }
    with tracking.job_run(
        output, "denial-classifier-tuning", f"{family} on 2007", params
    ):
        tracking.log_files([path])
        for row in trials.itertuples():
            tracking.child_run(
                f"{family} {row.candidate}",
                {"family": family, **json.loads(row.params)},
                {
                    "mean_log_loss": row.mean_log_loss,
                    "std_log_loss": row.std_log_loss,
                    "mean_fit_seconds": row.mean_fit_seconds,
                    **{column: getattr(row, column) for column in FOLD_COLUMNS},
                },
            )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--input", type=Path, required=True, help="the sample folder")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--families", required=True, help="comma-separated, e.g. base_rate,logistic"
    )
    parser.add_argument(
        "--candidates", type=int, default=CANDIDATES, help="per family (default 25)"
    )
    parser.add_argument(
        "--generated-at",
        default=None,
        help="timestamp to write in every row (default: now, UTC)",
    )
    args = parser.parse_args(argv)

    families = args.families.split(",")
    unknown = sorted(set(families) - set(FAMILIES))
    if unknown:
        raise SystemExit(f"unknown families {unknown}; expected some of {FAMILIES}")
    generated_at = args.generated_at or dt.datetime.now(dt.UTC).isoformat(
        timespec="seconds"
    )

    sample = load_sample(args.input, TRAIN_YEARS)
    print(f"{len(sample)} rows from {TRAIN_YEARS}", flush=True)
    args.output.mkdir(parents=True, exist_ok=True)
    for family in families:
        trials = search(family, sample, args.candidates, verbose=3)
        trials = trials.assign(generated_at=generated_at)[SELECTION_COLUMNS]
        path = args.output / selection_name(family)
        trials.to_parquet(path, index=False)
        log_trials(trials, args.output, path)
        best = trials.loc[trials["mean_log_loss"].idxmin()]
        print(
            f"{family}: best mean log loss {best['mean_log_loss']:.5f} with {best['params']}",
            flush=True,
        )


if __name__ == "__main__":
    main()
