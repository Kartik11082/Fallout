"""The forecast panel (mart_ml_state_year, written by the hmda_ml DAG) reshaped for
Nixtla's libraries: one series per jurisdiction, in their long format."""

import pandas as pd

# Each one is forecast on its own (spec 7.1)
TARGETS = ("applications", "originated_amount_real_000s")

# Every forecast, in the backtest or in tuning, trains on at least this many years:
# the first Forecast Origin, 2011, has 2007-2011 (ADR 0006)
MIN_TRAIN_YEARS = 5


def to_series(panel: pd.DataFrame, target: str) -> pd.DataFrame:
    """One target as `unique_id` (jurisdiction), `ds` (year) and `y`, sorted, plus
    `rate`: that year's year-end 10-year rate. The rate travels in the same rows,
    so up_to cuts it at the origin together with the target."""
    if target not in TARGETS:
        raise ValueError(f"unknown target {target!r}; expected one of {TARGETS}")
    series = panel.rename(
        columns={
            "jurisdiction": "unique_id",
            "year": "ds",
            target: "y",
            "rate_10y_year_end": "rate",
        }
    )[["unique_id", "ds", "y", "rate"]]
    series = series.astype({"ds": "int64", "y": "float64", "rate": "float64"})
    return series.sort_values(["unique_id", "ds"], ignore_index=True)


def up_to(series: pd.DataFrame, origin: int) -> pd.DataFrame:
    """The rows a forecast from `origin` (its Forecast Origin) may use."""
    return series[series["ds"] <= origin].reset_index(drop=True)


def check_cut(train: pd.DataFrame, origin: int) -> None:
    """Fail unless every series in `train` ends exactly at `origin`.

    The models read their origin from the last year they are given, so data that
    runs past the origin would quietly become a forecast from a later year."""
    last_year = train.groupby("unique_id")["ds"].max()
    wrong = last_year[last_year != origin]
    if not wrong.empty:
        raise ValueError(
            f"training data must end at origin {origin}; "
            f"these series end elsewhere: {wrong.to_dict()}"
        )
