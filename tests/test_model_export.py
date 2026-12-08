import hashlib
import io
import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from hmda.ml_jobs import (
    CLASSIFIER_LATEST_PREFIX,
    CLASSIFIER_RUNS_PREFIX,
    FORECAST_LATEST_PREFIX,
    LATEST_NAME,
    latest_record,
)
from hmda.model_export import (
    FORECAST_BACKTEST,
    FORECAST_SCORES,
    check_model_rows,
    export_models,
)

STAMP = {
    "model_version": "forecast-3",
    "generated_at": "2026-12-08T00:00:00+00:00",
    "baseline": "naive",
    "code_version": "abc123",
    "input_sha256": "f" * 64,
}


def _backtest_row(**changes) -> dict:
    row = {
        "target": "applications", "horizon": 1, "origin": 2011, "year": 2012,
        "jurisdiction": "US", "model": "naive", "forecast": 100.0, "actual": 110.0,
        "interval_low": None, "interval_high": None, "interval_errors": 0,
        "fit_failed": False, "tuned": False, "detail": "", "rate_effect": None,
        "train_years": "2007-2011", **STAMP,
    }  # fmt: skip
    return {**row, **changes}


def _scores_row(**changes) -> dict:
    row = {
        "target": "applications", "horizon": 1, "model": "naive", "jurisdiction": "US",
        "folds": 6, "mase": 0.9, "mase_vs_naive": 1.0, "wape": 0.2,
        "interval_folds": 0, "coverage": None, "train_years": "2007-2011 to 2007-2016",
        **STAMP,
    }  # fmt: skip
    return {**row, **changes}


def _parquet(rows: list[dict]) -> bytes:
    out = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(rows), out)
    return out.getvalue()


def _lake(backtest_rows=None, scores_rows=None) -> dict[str, bytes]:
    """A lake holding a promoted run, the way hmda_ml's promote_forecast leaves it."""
    files = {
        "forecast_backtest.parquet": _parquet(backtest_rows or [_backtest_row()]),
        "forecast_scores.parquet": _parquet(scores_rows or [_scores_row()]),
    }
    lake = {FORECAST_LATEST_PREFIX + name: body for name, body in files.items()}
    lake[FORECAST_LATEST_PREFIX + LATEST_NAME] = latest_record(
        "hmda-forecast-20261208-120000", files, "2026-12-08T12:10:00+00:00"
    )
    return lake


def test_nothing_is_published_before_a_run_is_promoted():
    assert export_models({}.get, [2007]) == {}


def test_a_promoted_run_becomes_two_site_files_in_the_mart_envelope():
    files = export_models(_lake().get, [2016, 2017])

    assert sorted(files) == ["data/forecast_backtest.json", "data/forecast_scores.json"]
    document = json.loads(files["data/forecast_backtest.json"])
    assert document["schema_version"] == 1
    assert document["table"] == "forecast_backtest"
    assert document["years_loaded"] == [2016, 2017]
    assert document["job"] == "hmda-forecast-20261208-120000"
    row = document["rows"][0]
    assert row["interval_low"] is None  # empty by design: no earlier misses
    assert "input_sha256" not in row
    assert row["code_version"] == "abc123"


def test_a_file_that_differs_from_latest_json_is_refused():
    lake = _lake()
    lake[FORECAST_LATEST_PREFIX + "forecast_scores.parquet"] = _parquet(
        [_scores_row(mase=0.5)]
    )

    with pytest.raises(ValueError, match="not the file latest.json describes"):
        export_models(lake.get, [2017])


def test_a_listed_file_that_is_missing_is_refused():
    lake = _lake()
    del lake[FORECAST_LATEST_PREFIX + "forecast_backtest.parquet"]

    with pytest.raises(ValueError, match="listed in latest.json but missing"):
        export_models(lake.get, [2017])


def test_an_empty_value_outside_the_nullable_columns_is_refused():
    lake = _lake(backtest_rows=[_backtest_row(forecast=None)])

    with pytest.raises(ValueError, match="forecast_backtest.forecast is empty"):
        export_models(lake.get, [2017])


@pytest.mark.parametrize("value", [float("nan"), float("inf")])
def test_nan_or_infinity_is_refused(value):
    with pytest.raises(ValueError, match="mase_vs_naive holds"):
        check_model_rows(
            FORECAST_SCORES,
            list(FORECAST_SCORES.required_columns),
            [_scores_row(mase_vs_naive=value)],
        )


def test_a_lost_column_is_refused():
    row = _backtest_row()
    del row["rate_effect"]

    with pytest.raises(ValueError, match="lost columns"):
        check_model_rows(FORECAST_BACKTEST, list(row), [row])


def test_latest_json_names_the_run_and_fingerprints_each_file():
    record = json.loads(latest_record("job-1", {"a.parquet": b"abc"}, "t"))

    assert record["run_prefix"] == "ml/forecast/runs/job-1/"
    assert record["files"]["a.parquet"] == {
        "bytes": 3,
        "sha256": hashlib.sha256(b"abc").hexdigest(),
    }


# --- The classifier's promoted run ---

CLASSIFIER_STAMP = {
    **STAMP,
    "family": "hist_gradient_boosting",
    "model_version": "classifier-1",
}


def _classifier_files(pool_swap: bool = True) -> dict[str, bytes]:
    drift = {
        "experiment": "A", "year": 2008, "train_years": "2007", "rows": 500_000,
        "actual_rate": 0.32, "mean_prediction": 0.31, "roc_auc": 0.69,
        "log_loss": 0.57, "baseline_log_loss": 0.62, **CLASSIFIER_STAMP,
        "frozen_sha256": "e" * 64,
    }  # fmt: skip
    calibration = {
        "experiment": "A", "year": 2008, "train_years": "2007", "bin": 3,
        "bin_low": 0.3, "bin_high": 0.4, "rows": 1000, "mean_prediction": 0.35,
        "actual_rate": 0.36, **CLASSIFIER_STAMP, "frozen_sha256": "e" * 64,
    }  # fmt: skip
    swap = {
        "year": 2008, "train_years": "2007", "actual_rate": 0.32, "expected_rate": 0.31,
        "actual_rate_2007": 0.33, "change": -0.01, "who_applied": -0.02,
        "unexplained": 0.01, "check_mean_prediction_2007": 0.33,
        "check_actual_rate_2007": 0.33, **CLASSIFIER_STAMP, "frozen_sha256": "e" * 64,
    }  # fmt: skip
    trial = {
        "family": "logistic", "candidate": 0, "fixed_params": "{}", "params": '{"C": 1.0}',
        "mean_log_loss": 0.59, "std_log_loss": 0.001, "train_years": "2007",
        "rows": 500_001, "folds": 5, "seed": 0, "baseline": "base_rate",
        "generated_at": "2026-12-08T00:00:00+00:00", "code_version": "abc123",
        "best_in_family": True, "chosen": False,
    }  # fmt: skip
    files = {
        "classifier_drift.parquet": _parquet([drift]),
        "classifier_calibration.parquet": _parquet([calibration]),
        "model_selection.parquet": _parquet([trial]),
    }
    if pool_swap:
        files["classifier_pool_swap.parquet"] = _parquet([swap])
    return files


def _classifier_lake(files: dict[str, bytes]) -> dict[str, bytes]:
    lake = {CLASSIFIER_LATEST_PREFIX + name: body for name, body in files.items()}
    lake[CLASSIFIER_LATEST_PREFIX + LATEST_NAME] = latest_record(
        "laptop-abc123", files, "2026-12-08T12:10:00+00:00", CLASSIFIER_RUNS_PREFIX
    )
    return lake


def test_a_promoted_classifier_run_becomes_four_site_files():
    files = export_models(_classifier_lake(_classifier_files()).get, [2017])

    assert sorted(files) == [
        "data/classifier_calibration.json",
        "data/classifier_drift.json",
        "data/classifier_pool_swap.json",
        "data/model_selection.json",
    ]
    drift = json.loads(files["data/classifier_drift.json"])
    assert drift["job"] == "laptop-abc123"
    assert "frozen_sha256" not in drift["rows"][0]  # the lake keeps it
    assert drift["rows"][0]["family"] == "hist_gradient_boosting"


def test_a_run_whose_pool_swap_check_failed_publishes_the_other_three():
    files = export_models(
        _classifier_lake(_classifier_files(pool_swap=False)).get, [2017]
    )

    assert "data/classifier_pool_swap.json" not in files
    assert "data/classifier_drift.json" in files


def test_a_classifier_run_without_its_drift_file_is_refused():
    files = _classifier_files()
    del files["classifier_drift.parquet"]

    with pytest.raises(ValueError, match="has no classifier_drift.parquet"):
        export_models(_classifier_lake(files).get, [2017])


def test_the_forecast_and_the_classifier_publish_together():
    lake = {**_lake(), **_classifier_lake(_classifier_files())}

    assert len(export_models(lake.get, [2017])) == 6


def test_latest_json_can_name_another_runs_folder():
    record = json.loads(latest_record("r", {}, "t", CLASSIFIER_RUNS_PREFIX))

    assert record["run_prefix"] == "ml/classifier/runs/r/"
