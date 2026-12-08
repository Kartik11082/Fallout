"""Quick checks of the models on a small made-up panel. The leakage,
repeatable-results and file-format tests are in test_forecast_gates.py."""

import numpy as np
import pandas as pd
import pytest
from conftest import JURISDICTIONS, YEAR_END_RATES, YEARS
from fallout_ml import models
from fallout_ml.models import (
    OUTPUT_COLUMNS,
    forecast_all,
    lightgbm_pooled,
    tuning_windows,
)
from fallout_ml.panel import to_series, up_to


@pytest.fixture
def series(panel) -> pd.DataFrame:
    return to_series(panel, "applications")


def test_to_series_gives_nixtlas_long_format(series):
    assert list(series.columns) == ["unique_id", "ds", "y", "rate"]
    assert len(series) == len(JURISDICTIONS) * len(YEARS)
    assert series["y"].dtype == "float64"


def test_to_series_refuses_an_unknown_target(panel):
    with pytest.raises(ValueError, match="unknown target"):
        to_series(panel, "denials")


def test_up_to_drops_every_year_after_the_origin(series):
    assert up_to(series, 2011)["ds"].max() == 2011


@pytest.mark.parametrize("h", [1, 3])
def test_every_model_forecasts_each_jurisdiction_once_for_origin_plus_h(series, h):
    out = forecast_all(up_to(series, 2011), h)

    assert list(out.columns) == OUTPUT_COLUMNS
    for name in models.MODELS:
        rows = out[out["model"] == name]
        assert sorted(rows["unique_id"]) == JURISDICTIONS
        assert (rows["ds"] == 2011 + h).all()
        assert np.isfinite(rows["forecast"]).all()


def test_naive_repeats_the_last_value(series):
    out = models.naive(up_to(series, 2011), 3)

    last = series[series["ds"] == 2011].set_index("unique_id")["y"]
    assert out.set_index("unique_id")["forecast"].equals(last)


def test_a_failed_arima_fit_falls_back_to_naive_and_is_marked(series, monkeypatch):
    class BrokenArima:
        def fit(self, y):
            raise ValueError("too few points")

    monkeypatch.setattr(models, "_new_arima", BrokenArima)

    out = models.arima(up_to(series, 2011), 1)

    assert out["fit_failed"].all()
    assert out["detail"].str.contains("too few points").all()
    naive = models.naive(up_to(series, 2011), 1)
    assert out["forecast"].tolist() == naive["forecast"].tolist()


@pytest.mark.parametrize(
    ("origin", "h", "expected"),
    [
        (2011, 1, 0),
        (2012, 1, 1),
        (2013, 1, 2),
        (2016, 1, 5),
        (2014, 3, 1),
        (2016, 3, 3),
    ],
)
def test_tuning_windows_need_five_training_years(origin, h, expected):
    train = pd.DataFrame({"unique_id": "AA", "ds": range(2007, origin + 1), "y": 1.0})

    assert tuning_windows(train, h) == expected


def test_lightgbm_is_tuned_only_with_two_or_more_windows(series):
    untuned = lightgbm_pooled(up_to(series, 2012), 1, trials=3)  # 1 window
    tuned = lightgbm_pooled(up_to(series, 2013), 1, trials=3)  # 2 windows

    assert not untuned["tuned"].any()
    assert untuned["detail"].str.startswith("defaults").all()
    assert tuned["tuned"].all()
    assert tuned["detail"].str.startswith("tuned: 2 windows, 3 trials").all()


def test_the_rates_model_learns_how_growth_follows_the_rate_change():
    """Each series' next-year growth is exactly -20% per point of this year's
    year-end rate change. The model should find a negative effect and, after the
    2013 rise of 1.26 points, forecast a fall for 2014."""
    rows = []
    for size in (1_000.0, 50_000.0, 900.0):
        y = size
        for t, year in enumerate(YEARS):
            rows.append(
                {
                    "unique_id": f"S{size:.0f}",
                    "ds": year,
                    "y": y,
                    "rate": YEAR_END_RATES[t],
                }
            )
            change = YEAR_END_RATES[t] - YEAR_END_RATES[t - 1] if t else 0.0
            y *= np.exp(-0.2 * change)
    train = up_to(pd.DataFrame(rows), 2013)

    out = models.rates_ridge(train, 1)

    last = train[train["ds"] == 2013].set_index("unique_id")["y"]
    assert (out.set_index("unique_id")["forecast"] < last).all()
    assert out["detail"].str.contains(r"\+1 pp year-end rate change -> -").all()
