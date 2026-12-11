"""Model results -> site files (spec section 10).

Reads each promoted run, the forecast's in the lake's ml/forecast/latest/ and the
classifier's in ml/classifier/latest/, checks it, and returns one data/<name>.json
per file in the same envelope as the marts. publish.collect_files adds them to the
export, so meta.json fingerprints them like every other file.

Until a run has been promoted there is nothing to publish for it, and the site leaves
its panel out. Once its latest.json exists, every check below must
pass or the whole export stops, as for the marts.
"""

import hashlib
import io
import json
import math
from dataclasses import dataclass

import pyarrow.parquet as pq

from hmda.export import DATA_PREFIX, SCHEMA_VERSION, to_json
from hmda.ml_jobs import (
    CLASSIFIER_LATEST_PREFIX,
    FORECAST_LATEST_PREFIX,
    LATEST_NAME,
)

# The columns every model row carries (spec 10), on top of its own
STAMP_COLUMNS = ("model_version", "generated_at", "baseline", "code_version")


@dataclass(frozen=True)
class ModelExport:
    name: str  # the job's file is <name>.parquet, the site's data/<name>.json
    required_columns: tuple[str, ...]
    # The only columns that may be empty, as in fallout_ml/forecast.py
    nullable: frozenset[str] = frozenset()
    # A run may leave it out: the Pool Swap is written only if its check passes
    optional: bool = False


FORECAST_BACKTEST = ModelExport(
    "forecast_backtest",
    (
        "target",
        "horizon",
        "origin",
        "year",
        "jurisdiction",
        "model",
        "forecast",
        "actual",
        "interval_low",
        "interval_high",
        "interval_errors",
        "fit_failed",
        "tuned",
        "detail",
        "rate_effect",
        "train_years",
        *STAMP_COLUMNS,
    ),
    nullable=frozenset({"interval_low", "interval_high", "rate_effect"}),
)
FORECAST_SCORES = ModelExport(
    "forecast_scores",
    (
        "target",
        "horizon",
        "model",
        "jurisdiction",
        "folds",
        "mase",
        "mase_vs_naive",
        "wape",
        "interval_folds",
        "coverage",
        "train_years",
        *STAMP_COLUMNS,
    ),
    nullable=frozenset({"coverage"}),
)
FORECAST_EXPORTS = (FORECAST_BACKTEST, FORECAST_SCORES)

# The classifier's files, as fallout_ml/drift.py and selection.py write them. Every
# value is filled in: drift.py refuses to write an empty one.
CLASSIFIER_STAMP = ("family", *STAMP_COLUMNS)
CLASSIFIER_DRIFT = ModelExport(
    "classifier_drift",
    (
        "experiment", "year", "train_years", "rows", "actual_rate", "mean_prediction",
        "roc_auc", "log_loss", "baseline_log_loss", *CLASSIFIER_STAMP,
    ),
)  # fmt: skip
CLASSIFIER_CALIBRATION = ModelExport(
    "classifier_calibration",
    (
        "experiment", "year", "train_years", "bin", "bin_low", "bin_high", "rows",
        "mean_prediction", "actual_rate", *CLASSIFIER_STAMP,
    ),
)  # fmt: skip
CLASSIFIER_POOL_SWAP = ModelExport(
    "classifier_pool_swap",
    (
        "year", "train_years", "actual_rate", "expected_rate", "actual_rate_2007",
        "change", "who_applied", "unexplained",
        "check_mean_prediction_2007", "check_actual_rate_2007", *CLASSIFIER_STAMP,
    ),
    optional=True,
)  # fmt: skip
# Experiment B for the families that lost the search (fallout_ml/families.py). The
# family column is each row's own model. Optional: runs made before it have none
CLASSIFIER_FAMILIES = ModelExport(
    "classifier_families",
    (
        "year", "train_years", "rows", "actual_rate", "mean_prediction",
        "roc_auc", "log_loss", "baseline_log_loss", *CLASSIFIER_STAMP,
    ),
    optional=True,
)  # fmt: skip
# Every candidate of the 2007 search. It comes before any model, so it has no
# model_version: the winner it marks is what the other files' version names
MODEL_SELECTION = ModelExport(
    "model_selection",
    (
        "family", "candidate", "fixed_params", "params", "mean_log_loss",
        "std_log_loss", "train_years", "rows", "folds", "seed", "baseline",
        "generated_at", "code_version", "best_in_family", "chosen",
    ),
)  # fmt: skip
CLASSIFIER_EXPORTS = (
    CLASSIFIER_DRIFT,
    CLASSIFIER_CALIBRATION,
    CLASSIFIER_POOL_SWAP,
    MODEL_SELECTION,
    CLASSIFIER_FAMILIES,
)

# Where each promoted run lives, and the files it holds
PROMOTED_RUNS = (
    (FORECAST_LATEST_PREFIX, FORECAST_EXPORTS),
    (CLASSIFIER_LATEST_PREFIX, CLASSIFIER_EXPORTS),
)

# Left out of the site's JSON: the same long hash on every row. The lake keeps them
LEFT_OUT = ("input_sha256", "frozen_sha256")


def check_model_rows(spec: ModelExport, columns: list[str], rows: list[dict]) -> None:
    """Fail unless the rows have the required columns, and hold no empty value
    outside spec.nullable and no NaN or Infinity at all (JSON refuses them)."""
    if not rows:
        raise ValueError(f"{spec.name} is empty: nothing to publish")
    missing = set(spec.required_columns) - set(columns)
    if missing:
        raise ValueError(f"{spec.name} has lost columns {sorted(missing)}")
    for row in rows:
        for name, value in row.items():
            if value is None and name not in spec.nullable:
                raise ValueError(f"{spec.name}.{name} is empty")
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError(f"{spec.name}.{name} holds {value}")


def _read_checked(read, key: str, expected: dict) -> bytes:
    body = read(key)
    if body is None:
        raise ValueError(f"{key} is listed in {LATEST_NAME} but missing")
    digest = hashlib.sha256(body).hexdigest()
    if len(body) != expected["bytes"] or digest != expected["sha256"]:
        raise ValueError(f"{key} is not the file {LATEST_NAME} describes")
    return body


def export_models(read, years_loaded: list[int]) -> dict[str, bytes]:
    """{site_path: bytes} for every promoted run; {} if none has been promoted.

    `read(key)` returns a lake object's bytes, or None when it doesn't exist."""
    files = {}
    for prefix, specs in PROMOTED_RUNS:
        files.update(_export_run(read, prefix, specs, years_loaded))
    return files


def _export_run(read, prefix: str, specs, years_loaded: list[int]) -> dict[str, bytes]:
    """The site files for the run promoted to `prefix`, or {} if there is none."""
    latest = read(prefix + LATEST_NAME)
    if latest is None:
        return {}
    record = json.loads(latest)

    files = {}
    for spec in specs:
        file_name = f"{spec.name}.parquet"
        if file_name not in record["files"]:
            if spec.optional:
                continue
            raise ValueError(f"{prefix}{LATEST_NAME} has no {file_name}")
        body = _read_checked(read, prefix + file_name, record["files"][file_name])
        table = pq.read_table(io.BytesIO(body))
        # Parquet stores the job's NaN as null, so an empty value arrives as None
        rows = table.drop_columns(
            [c for c in LEFT_OUT if c in table.column_names]
        ).to_pylist()
        check_model_rows(spec, table.column_names, rows)
        document = {
            "schema_version": SCHEMA_VERSION,
            "table": spec.name,
            "years_loaded": years_loaded,
            "job": record["job"],  # the job, or laptop run, these rows came from
            "rows": rows,
        }
        files[f"{DATA_PREFIX}{spec.name}.json"] = to_json(document).encode("utf-8")
    return files
