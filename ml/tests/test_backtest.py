"""The backtest loop, national totals, intervals, scores and the result files.
The full leakage, repeatable-results and file-format tests come in step 5."""

import functools

import numpy as np
import pandas as pd
import pytest
from conftest import JURISDICTIONS
from fallout_ml import forecast, models
from fallout_ml.backtest import NATIONAL, add_intervals, run_fold, with_national
from fallout_ml.panel import check_cut, to_series
from fallout_ml.scoring import score


@pytest.fixture
def fast_lightgbm(monkeypatch):
    """Three Optuna trials instead of twenty, so a whole backtest takes seconds."""
    fast = functools.partial(models.lightgbm_pooled, trials=3)
    monkeypatch.setitem(models.MODELS, "lightgbm", fast)


def test_check_cut_refuses_training_data_past_the_origin(panel):
    series = to_series(panel, "applications")

    with pytest.raises(ValueError, match="must end at origin 2011"):
        check_cut(series, 2011)  # not cut: it runs to 2017


def test_a_fold_forecasts_origin_plus_h_from_years_up_to_the_origin(panel):
    out = run_fold(to_series(panel, "applications"), 2012, 3)

    assert (out["origin"] == 2012).all()
    assert (out["ds"] == 2015).all()
    assert (out["train_years"] == "2007-2012").all()
    assert len(out) == len(JURISDICTIONS) * len(models.MODELS)


def test_the_national_series_is_the_sum_of_the_jurisdictions(panel):
    series = to_series(panel, "applications")

    national = (
        with_national(series).query("unique_id == @NATIONAL").set_index("ds")["y"]
    )

    assert national.equals(series.groupby("ds")["y"].sum())


def _backtest_rows(misses: dict[int, float], h: int) -> pd.DataFrame:
    """One series and model; forecast 100 each year, actual 100 * (1 + miss)."""
    return pd.DataFrame(
        {
            "model": "naive",
            "unique_id": "AA",
            "origin": [year - h for year in misses],
            "ds": list(misses),
            "forecast": 100.0,
            "actual": [100.0 * (1 + miss) for miss in misses.values()],
        }
    )


def test_an_interval_needs_two_earlier_misses_and_spans_them():
    out = add_intervals(_backtest_rows({2012: 0.10, 2013: -0.20, 2014: 0.05}, h=1))

    assert out["interval_errors"].tolist() == [0, 1, 2]
    assert out["interval_low"].iloc[:2].isna().all()
    # 2014 (origin 2013): misses of 2012 and 2013 were known, +10% and -20%
    assert out["interval_low"].iloc[2] == pytest.approx(80.0)
    assert out["interval_high"].iloc[2] == pytest.approx(110.0)


def test_an_interval_uses_only_years_known_at_its_origin():
    # h3: the 2016 forecast has origin 2013, so the 2014 and 2015 misses don't count
    out = add_intervals(
        _backtest_rows({2013: 0.1, 2014: 0.2, 2015: 0.3, 2016: 0.4}, h=3)
    )

    assert out["interval_errors"].tolist() == [0, 0, 0, 1]
    assert out["interval_low"].isna().all()


def test_scores_match_a_hand_calculation():
    # Training years 2007-2011 rise by 10 a year, so naive's one-step error is 10
    series = pd.DataFrame(
        {"unique_id": "AA", "ds": range(2007, 2013), "y": [10.0, 20, 30, 40, 50, 65]}
    )
    backtest = pd.DataFrame(
        {
            "origin": 2011,
            "ds": 2012,
            "unique_id": ["AA", "AA", NATIONAL, NATIONAL],
            "model": ["naive", "arima", "naive", "arima"],
            "forecast": [50.0, 60.0, 50.0, 60.0],
            "actual": 65.0,
            "interval_low": np.nan,
            "interval_high": np.nan,
        }
    )

    scores = score(backtest, series).set_index(["model", "jurisdiction"])

    assert scores.loc[("naive", "AA"), "mase"] == pytest.approx(15 / 10)
    assert scores.loc[("arima", "AA"), "mase"] == pytest.approx(5 / 10)
    assert scores.loc[("arima", "AA"), "mase_vs_naive"] == pytest.approx(1 / 3)
    assert scores.loc[("arima", "AA"), "wape"] == pytest.approx(5 / 65)
    assert scores.loc[("arima", "ALL"), "folds"] == 1


def test_the_command_writes_both_files(panel, tmp_path, fast_lightgbm):
    panel.to_parquet(tmp_path / forecast.INPUT_NAME, index=False)

    forecast.main(
        [
            "--input",
            str(tmp_path),
            "--output",
            str(tmp_path / "out"),
            "--generated-at",
            "2026-12-08T00:00:00+00:00",
        ]
    )

    backtest = pd.read_parquet(tmp_path / "out" / forecast.BACKTEST_NAME)
    scores = pd.read_parquet(tmp_path / "out" / forecast.SCORES_NAME)
    series_count = len(JURISDICTIONS) + 1  # and the national total
    folds = sum(len(origins) for origins in forecast.ORIGINS.values())
    assert len(backtest) == 2 * folds * series_count * len(models.MODELS)  # 2 targets
    assert len(scores) == 2 * 2 * len(models.MODELS) * (series_count + 1)  # and ALL
    assert (backtest["generated_at"] == "2026-12-08T00:00:00+00:00").all()
    assert (scores["baseline"] == "naive").all()
    assert scores.query("model == 'naive'")["mase_vs_naive"].eq(1.0).all()
