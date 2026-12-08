"""Scores for the backtest (spec 7.1, CONTEXT.md): MASE and WAPE per model, for
each jurisdiction, for the national total, and for the 52 jurisdictions together.

- MASE: a fold's absolute error divided by the naive one-step error on that fold's
  own training years (utilsforecast), then averaged over folds.
- mase_vs_naive: the model's MASE over naive's on the same folds. Below 1 = beats
  the Naive Baseline.
- WAPE: total absolute error over total actual, across folds.
- coverage: the share of folds with an Empirical Interval whose actual fell in it.
"""

import pandas as pd
from utilsforecast.losses import mase

from fallout_ml.backtest import NATIONAL, with_national
from fallout_ml.panel import up_to

ALL_JURISDICTIONS = "ALL"  # the 52 jurisdictions scored together (not the national sum)
BASELINE = "naive"  # the Naive Baseline every model is compared with


def _fold_mase(backtest: pd.DataFrame, series: pd.DataFrame) -> pd.DataFrame:
    """MASE per fold, series and model, each fold scaled by its own training years."""
    national_series = with_national(series)
    rows = []
    for origin, fold in backtest.groupby("origin"):
        wide = fold.pivot(
            index=["unique_id", "ds", "actual"], columns="model", values="forecast"
        )
        wide = wide.reset_index().rename(columns={"actual": "y"})
        models = sorted(fold["model"].unique())
        scores = mase(
            wide, models=models, seasonality=1, train_df=up_to(national_series, origin)
        )
        rows.append(
            scores.melt(id_vars="unique_id", var_name="model", value_name="mase")
        )
    return pd.concat(rows, ignore_index=True)


def score(backtest: pd.DataFrame, series: pd.DataFrame) -> pd.DataFrame:
    """One row per model and scope: each jurisdiction, 'US' (the national total)
    and 'ALL' (MASE averaged over the 52, WAPE pooled over them)."""
    fold_mase = _fold_mase(backtest, series)
    errors = backtest.assign(
        abs_error=(backtest["forecast"] - backtest["actual"]).abs(),
        has_interval=backtest["interval_low"].notna(),
        inside=backtest["actual"].between(
            backtest["interval_low"], backtest["interval_high"]
        ),
    )

    def summarise(rows: pd.DataFrame, mase_rows: pd.DataFrame) -> dict:
        with_interval = rows[rows["has_interval"]]
        return {
            "folds": rows["origin"].nunique(),
            "mase": mase_rows["mase"].mean(),
            "wape": rows["abs_error"].sum() / rows["actual"].sum(),
            "interval_folds": len(with_interval),
            "coverage": with_interval["inside"].mean()
            if len(with_interval)
            else float("nan"),
        }

    out = []
    for model, rows in errors.groupby("model"):
        model_mase = fold_mase[fold_mase["model"] == model]
        for unique_id, series_rows in rows.groupby("unique_id"):
            series_mase = model_mase[model_mase["unique_id"] == unique_id]
            out.append(
                {
                    "model": model,
                    "jurisdiction": unique_id,
                    **summarise(series_rows, series_mase),
                }
            )
        states = rows[rows["unique_id"] != NATIONAL]
        states_mase = model_mase[model_mase["unique_id"] != NATIONAL]
        out.append(
            {
                "model": model,
                "jurisdiction": ALL_JURISDICTIONS,
                **summarise(states, states_mase),
            }
        )
    scores = pd.DataFrame(out)

    # MASE's scale is naive's error inside the training years, so naive itself
    # scores above or below 1 on the folds. "Beats naive" means a lower MASE than
    # naive on the same folds and scope: mase_vs_naive below 1
    naive_mase = scores[scores["model"] == BASELINE].set_index("jurisdiction")["mase"]
    scores["mase_vs_naive"] = scores["mase"] / scores["jurisdiction"].map(naive_mase)
    return scores
