"""The forecasting models (S3 step 3): naive (the baseline), AutoARIMA, a pooled
LightGBM, and a pooled regression on growth and the change in interest rates.

The first three see only the target's own history. The rates model also reads the
year-end rate, the latest one known at the origin (D17).

Each model function takes `train` (unique_id, ds, y, rate), already cut at the Forecast
Origin with panel.up_to, and a horizon h. It returns one row per jurisdiction for
year origin + h, with the columns in OUTPUT_COLUMNS. A model never receives a row
after the origin, so it cannot use one.
"""

import lightgbm
import numpy as np
import optuna
import pandas as pd
from mlforecast import MLForecast
from mlforecast.auto import AutoLightGBM, AutoMLForecast
from mlforecast.target_transforms import Differences, GlobalSklearnTransformer
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler
from statsforecast import StatsForecast
from statsforecast.arima import arima_string
from statsforecast.models import AutoARIMA, Naive
from utilsforecast.losses import mase

from fallout_ml.panel import MIN_TRAIN_YEARS

OUTPUT_COLUMNS = [
    "unique_id",
    "ds",
    "model",
    "forecast",
    "fit_failed",
    "tuned",
    "detail",
    "rate_effect",  # rates_ridge only: the change over h years per +1 point of rate
]

# What the history-only models are given: the target alone, no rate
HISTORY = ["unique_id", "ds", "y"]

SEED = 0
TRIALS = 20  # Optuna trials per LightGBM search
MIN_TUNING_WINDOWS = 2  # fewer validation years than this: no search, fixed defaults

# Optuna logs one line per trial; the result is kept in `detail` instead
optuna.logging.set_verbosity(optuna.logging.WARNING)


def _last_step(
    predictions: pd.DataFrame,
    column: str,
    h: int,
    train: pd.DataFrame,
    model: str,
    tuned: bool = False,
    detail: str = "",
) -> pd.DataFrame:
    """Keep only year origin + h of a 1..h forecast, in OUTPUT_COLUMNS."""
    target_year = int(train["ds"].max()) + h
    out = predictions[predictions["ds"] == target_year]
    out = out.rename(columns={column: "forecast"})[["unique_id", "ds", "forecast"]]
    out = out.assign(
        model=model, fit_failed=False, tuned=tuned, detail=detail, rate_effect=np.nan
    )
    return out[OUTPUT_COLUMNS].sort_values("unique_id", ignore_index=True)


# ---------- 1. Naive: the baseline every model is compared with ----------


def naive(train: pd.DataFrame, h: int) -> pd.DataFrame:
    """Next value = last value, for every horizon."""
    predictions = StatsForecast(models=[Naive()], freq=1).forecast(
        df=train[HISTORY], h=h
    )
    return _last_step(predictions, "Naive", h, train, "naive")


# ---------- 2. AutoARIMA: one classic model per jurisdiction ----------


def _new_arima() -> AutoARIMA:
    # d by the KPSS test, then p and q by stepwise search on AICc (the defaults).
    # Small limits, because a series has 5 to 10 points. season_length=1: yearly data
    return AutoARIMA(season_length=1, max_p=2, max_q=2, max_d=1, allowdrift=True)


def arima(train: pd.DataFrame, h: int) -> pd.DataFrame:
    """Fit one AutoARIMA per jurisdiction. A fit that fails, or a forecast that is
    not a finite number, falls back to naive and is marked fit_failed (spec 7.1)."""
    target_year = int(train["ds"].max()) + h
    rows = []
    for unique_id, series in train.groupby("unique_id", sort=True):
        y = series.sort_values("ds")["y"].to_numpy()
        model = _new_arima()
        try:
            model.fit(y)
            value = float(model.predict(h)["mean"][-1])
            detail = arima_string(model.model_)
            failed = not np.isfinite(value)
            if failed:
                detail = f"non-finite forecast from {detail}"
        # A fit on a few points can fail in many ways; each is reported, not raised
        except Exception as error:  # noqa: BLE001
            failed, detail = True, f"{type(error).__name__}: {error}"
        if failed:
            value = float(y[-1])  # naive, so the fold still has a forecast to score
        rows.append(
            {
                "unique_id": unique_id,
                "ds": target_year,
                "model": "arima",
                "forecast": value,
                "fit_failed": failed,
                "tuned": False,
                "detail": detail,
                "rate_effect": np.nan,
            }
        )
    return pd.DataFrame(rows, columns=OUTPUT_COLUMNS)


# ---------- 3. LightGBM: one pooled model for all 52 jurisdictions ----------

# Fixed for every fit, so the same data gives the same model
LIGHTGBM_FIXED = {
    "random_state": SEED,
    "deterministic": True,
    "force_row_wise": True,  # LightGBM's advice alongside `deterministic`
    "n_jobs": 1,
    "verbosity": -1,
}
# Used when there are too few years to tune on: small trees, slow learning
LIGHTGBM_DEFAULTS = {
    "num_leaves": 4,
    "min_child_samples": 20,
    "learning_rate": 0.05,
    "n_estimators": 100,
}


def _features(trial: optuna.Trial | None = None) -> dict:
    """The same features for every LightGBM fit, tuned or not: log growth and its
    last two values. On growth rates a big state and a small one look alike, so
    all 52 can train one model. New objects on every call: transforms keep state."""
    log = GlobalSklearnTransformer(
        FunctionTransformer(func=np.log1p, inverse_func=np.expm1)
    )
    return {"lags": [1, 2], "target_transforms": [log, Differences([1])]}


def _search_space(trial: optuna.Trial) -> dict:
    """Narrow ranges: with 100 to 400 training rows, big trees only memorise."""
    return {
        "num_leaves": trial.suggest_int("num_leaves", 4, 16),
        "min_child_samples": trial.suggest_int("min_child_samples", 10, 50),
        "learning_rate": trial.suggest_float("learning_rate", 0.01, 0.3, log=True),
        "n_estimators": trial.suggest_int("n_estimators", 20, 300, log=True),
        "reg_lambda": trial.suggest_float("reg_lambda", 1e-8, 10.0, log=True),  # L2
        **LIGHTGBM_FIXED,
    }


def _mean_mase(valid: pd.DataFrame, train_df: pd.DataFrame) -> float:
    """The tuning score: MASE per jurisdiction, averaged, as the backtest scores it.
    AutoMLForecast names the model's column "model"."""
    return float(
        mase(valid, models=["model"], seasonality=1, train_df=train_df)["model"].mean()
    )


def tuning_windows(train: pd.DataFrame, h: int) -> int:
    """How many validation years fit inside `train`, each trained on at least
    MIN_TRAIN_YEARS years and forecast h years ahead."""
    first, origin = int(train["ds"].min()), int(train["ds"].max())
    first_cutoff = first + MIN_TRAIN_YEARS - 1
    return max(0, origin - h - first_cutoff + 1)


def lightgbm_pooled(train: pd.DataFrame, h: int, trials: int = TRIALS) -> pd.DataFrame:
    """Tune with Optuna on time-series CV inside `train` (nested: only years up to
    the origin), refit the best settings on all of `train`, and forecast. With fewer
    than MIN_TUNING_WINDOWS validation years, use LIGHTGBM_DEFAULTS instead."""
    windows = tuning_windows(train, h)
    if windows >= MIN_TUNING_WINDOWS:
        auto = AutoMLForecast(
            models={"lightgbm": AutoLightGBM(config=_search_space)},
            freq=1,
            init_config=_features,
        )
        auto.fit(
            train[HISTORY],
            n_windows=windows,
            h=h,
            step_size=1,  # one window per validation year
            num_samples=trials,
            refit=True,  # each window trains on its own past only
            loss=_mean_mase,
            study_kwargs={"sampler": optuna.samplers.TPESampler(seed=SEED)},
        )
        predictions = auto.predict(h)
        study = auto.results_["lightgbm"]
        detail = (
            f"tuned: {windows} windows, {trials} trials, "
            f"mean MASE {study.best_value:.3f}, {study.best_params}"
        )
        return _last_step(
            predictions, "lightgbm", h, train, "lightgbm", tuned=True, detail=detail
        )

    model = lightgbm.LGBMRegressor(**LIGHTGBM_DEFAULTS, **LIGHTGBM_FIXED)
    forecaster = MLForecast(models={"lightgbm": model}, freq=1, **_features())
    forecaster.fit(train[HISTORY])
    detail = f"defaults: {windows} validation windows, fewer than {MIN_TUNING_WINDOWS}"
    return _last_step(
        forecaster.predict(h), "lightgbm", h, train, "lightgbm", detail=detail
    )


# ---------- 4. Rates: one pooled regression on growth and the rate change ----------

# Chosen before any score was seen, and never tuned (ADR 0014)
RATES_ALPHA = 1.0
RATES_FEATURES = ["growth", "rate_change"]


def _growth_rows(train: pd.DataFrame, h: int) -> pd.DataFrame:
    """Per series and year t: the latest growth log(y_t / y_t-1), the year-end rate
    change r_t - r_t-1, and the growth still to come, log(y_t+h / y_t). The last
    h years of `train` have no growth to come: they are what gets forecast from."""
    frame = train.sort_values(["unique_id", "ds"], ignore_index=True)
    by_series = frame.groupby("unique_id")
    log_y = np.log(frame["y"])
    return frame.assign(
        growth=log_y - np.log(by_series["y"].shift(1)),
        rate_change=frame["rate"] - by_series["rate"].shift(1),
        ahead=np.log(by_series["y"].shift(-h)) - log_y,
    )


def rates_ridge(train: pd.DataFrame, h: int) -> pd.DataFrame:
    """Learn, across all 52 series, how growth over the next h years follows the
    latest growth and the latest year-end rate change, then apply it at the origin.
    Ridge with fixed alpha on standardised inputs; `detail` holds the rate effect."""
    rows = _growth_rows(train, h)
    fit_rows = rows.dropna(subset=[*RATES_FEATURES, "ahead"])
    origin = int(train["ds"].max())
    now = rows[rows["ds"] == origin]

    model = make_pipeline(StandardScaler(), Ridge(alpha=RATES_ALPHA))
    model.fit(fit_rows[RATES_FEATURES], fit_rows["ahead"])
    forecast = now["y"] * np.exp(model.predict(now[RATES_FEATURES]))

    # The rate coefficient back in real units: log growth per percentage point,
    # then as a share (-0.12 = 12% less over the h years)
    scaler, ridge = model[0], model[1]
    rate_effect = float(np.expm1(ridge.coef_[1] / scaler.scale_[1]))
    detail = (
        f"{len(fit_rows)} rows from {fit_rows['ds'].nunique()} years; "
        f"+1 pp year-end rate change -> {rate_effect:+.1%} over {h} yr"
    )
    out = pd.DataFrame(
        {"unique_id": now["unique_id"], "ds": origin + h, "forecast": forecast}
    )
    out = out.assign(
        model="rates_ridge",
        fit_failed=False,
        tuned=False,
        detail=detail,
        rate_effect=rate_effect,
    )
    return out[OUTPUT_COLUMNS].sort_values("unique_id", ignore_index=True)


# ---------- all of them ----------

MODELS = {
    "naive": naive,
    "arima": arima,
    "lightgbm": lightgbm_pooled,
    "rates_ridge": rates_ridge,
}


def forecast_all(train: pd.DataFrame, h: int) -> pd.DataFrame:
    """Every model's forecast for year origin + h, stacked."""
    return pd.concat([run(train, h) for run in MODELS.values()], ignore_index=True)
