"""Model results -> site files (spec section 10).

Reads the forecast run that hmda_ml promoted to the lake's ml/forecast/latest/,
checks it, and returns data/forecast_backtest.json and data/forecast_scores.json
in the same envelope as the marts. publish.collect_files adds them to the export,
so meta.json fingerprints them like every other file.

Until a forecast run has been promoted there is nothing to publish, and the site
shows that the forecast tab has no results yet. Once latest.json exists, every check
below must pass or the whole export stops, as for the marts.
"""

import hashlib
import io
import json
import math
from dataclasses import dataclass

import pyarrow.parquet as pq

from hmda.export import DATA_PREFIX, SCHEMA_VERSION, to_json
from hmda.ml_jobs import FORECAST_LATEST_PREFIX, LATEST_NAME

# The columns every model row carries (spec 10), on top of its own
STAMP_COLUMNS = ("model_version", "generated_at", "baseline", "code_version")


@dataclass(frozen=True)
class ModelExport:
    name: str  # the job's file is <name>.parquet, the site's data/<name>.json
    required_columns: tuple[str, ...]
    # The only columns that may be empty, as in fallout_ml/forecast.py
    nullable: frozenset[str] = frozenset()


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

# Left out of the site's JSON: the same long hash on every row. The lake keeps it
LEFT_OUT = ("input_sha256",)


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
    """{site_path: bytes} for the promoted forecast run, or {} if there is none.

    `read(key)` returns a lake object's bytes, or None when it doesn't exist."""
    latest = read(FORECAST_LATEST_PREFIX + LATEST_NAME)
    if latest is None:
        return {}
    record = json.loads(latest)

    files = {}
    for spec in FORECAST_EXPORTS:
        file_name = f"{spec.name}.parquet"
        if file_name not in record["files"]:
            raise ValueError(f"{LATEST_NAME} has no {file_name}")
        body = _read_checked(
            read, FORECAST_LATEST_PREFIX + file_name, record["files"][file_name]
        )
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
            "job": record["job"],  # the SageMaker job these rows came from
            "rows": rows,
        }
        files[f"{DATA_PREFIX}{spec.name}.json"] = to_json(document).encode("utf-8")
    return files
