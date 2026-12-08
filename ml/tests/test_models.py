"""Quick checks of the three models on a small made-up panel. The leakage,
repeatable-results and file-format tests come in step 5."""

import numpy as np
import pandas as pd
import pytest
from fallout_ml import models
from fallout_ml.models import (
    OUTPUT_COLUMNS,
    forecast_all,
    lightgbm_pooled,
    tuning_windows,
)
from fallout_ml.panel import to_series, up_to

JURISDICTIONS = ["AA", "BB", "CC", "OT"]
YEARS = range(2007, 2015)


def _panel() -> pd.DataFrame:
    """Four jurisdictions of different sizes, each growing at its own rate, with noise."""
    rng = np.random.default_rng(0)
    rows = []
    for i, jurisdiction in enumerate(JURISDICTIONS):
        size, growth = 1_000 * 10**i, 1 + 0.03 * (i - 1)
        for t, year in enumerate(YEARS):
            value = size * growth**t * rng.uniform(0.9, 1.1)
            rows.append(
                {
                    "year": year,
                    "jurisdiction": jurisdiction,
                    "applications": round(value),
                    "originated_amount_real_000s": value * 150.0,
                    "rate_10y_avg": 3.0,
                }
            )
    return pd.DataFrame(rows)


@pytest.fixture
def series() -> pd.DataFrame:
    return to_series(_panel(), "applications")


def test_to_series_gives_nixtlas_long_format(series):
    assert list(series.columns) == ["unique_id", "ds", "y"]
    assert len(series) == len(JURISDICTIONS) * len(YEARS)
    assert series["y"].dtype == "float64"


def test_to_series_refuses_an_unknown_target():
    with pytest.raises(ValueError, match="unknown target"):
        to_series(_panel(), "denials")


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
