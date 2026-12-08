"""The rolling-origin backtest (ADR 0006): every model on every Backtest Fold,
the national total, and Empirical Intervals from earlier folds' misses.

Works on one target at a time, in the long format from panel.to_series.
"""

import numpy as np
import pandas as pd

from fallout_ml.models import forecast_all
from fallout_ml.panel import check_cut, up_to

# Forecast Origins per horizon: h1 forecasts 2012-2017, h3 forecasts 2014-2017
ORIGINS = {1: range(2011, 2017), 3: range(2011, 2015)}

NATIONAL = "US"  # the series id of the sum of all 52 jurisdictions

# A range drawn from fewer earlier misses than this is not shown (spec 7.1)
MIN_INTERVAL_ERRORS = 2


def with_national(series: pd.DataFrame) -> pd.DataFrame:
    """Add the national series: the sum of the jurisdictions in each year. It ties
    to mart_yearly_funnel (dbt test assert_ml_state_year_totals_match_yearly_funnel)."""
    series = series[["unique_id", "ds", "y"]]
    national = (
        series.groupby("ds", as_index=False)["y"].sum().assign(unique_id=NATIONAL)
    )
    return pd.concat([series, national[series.columns]], ignore_index=True)


def run_fold(series: pd.DataFrame, origin: int, h: int) -> pd.DataFrame:
    """Every model's forecast for year origin + h, trained on years up to origin."""
    train = up_to(series, origin)
    check_cut(train, origin)
    out = forecast_all(train, h)
    out.insert(0, "origin", origin)
    out["train_years"] = f"{int(train['ds'].min())}-{origin}"
    return out


def add_national(forecasts: pd.DataFrame) -> pd.DataFrame:
    """Add one national row per fold and model: the sum of its 52 forecasts.
    It counts as a failed fit or a tuned one if any of the 52 was."""
    national = (
        forecasts.groupby(["origin", "ds", "model", "train_years"], as_index=False)
        .agg(
            forecast=("forecast", "sum"),
            fit_failed=("fit_failed", "any"),
            tuned=("tuned", "any"),
            rate_effect=(
                "rate_effect",
                "first",
            ),  # one pooled model: the same in all 52
        )
        .assign(unique_id=NATIONAL, detail="sum of the jurisdictions")
    )
    return pd.concat([forecasts, national[forecasts.columns]], ignore_index=True)


def add_intervals(backtest: pd.DataFrame) -> pd.DataFrame:
    """Add interval_low and interval_high: the forecast times (1 + the smallest and
    the largest relative miss, actual / forecast - 1) of the same model and series
    in earlier folds. Only folds whose year was already known at this fold's origin
    count, so a range never uses a year the forecast could not have seen. With
    fewer than MIN_INTERVAL_ERRORS such misses, the range is left empty."""
    misses = backtest["actual"] / backtest["forecast"] - 1
    # A forecast of zero or below has no meaningful relative miss
    backtest = backtest.assign(miss=misses.where(backtest["forecast"] > 0))

    lows, highs, counts = [], [], []
    for row in backtest.itertuples():
        earlier = backtest[
            (backtest["model"] == row.model)
            & (backtest["unique_id"] == row.unique_id)
            & (backtest["ds"] <= row.origin)
        ]["miss"].dropna()
        counts.append(len(earlier))
        if len(earlier) >= MIN_INTERVAL_ERRORS:
            lows.append(row.forecast * (1 + earlier.min()))
            highs.append(row.forecast * (1 + earlier.max()))
        else:
            lows.append(np.nan)
            highs.append(np.nan)
    return backtest.drop(columns="miss").assign(
        interval_low=lows, interval_high=highs, interval_errors=counts
    )


def run_backtest(series: pd.DataFrame, h: int) -> pd.DataFrame:
    """Every fold of one horizon, with the national rows, actuals and intervals."""
    forecasts = pd.concat(
        [run_fold(series, origin, h) for origin in ORIGINS[h]], ignore_index=True
    )
    forecasts = add_national(forecasts)
    actuals = with_national(series).rename(columns={"y": "actual"})
    backtest = forecasts.merge(
        actuals, on=["unique_id", "ds"], how="left", validate="many_to_one"
    )
    if backtest["actual"].isna().any():
        raise ValueError("a forecast year has no actual value in the panel")
    return add_intervals(backtest)
