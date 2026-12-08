"""The forecast's quality gates (spec section 12): leakage, repeatable results and
the result files' contract."""

import functools

import numpy as np
import pandas as pd
import pytest
from conftest import make_panel
from fallout_ml import backtest, forecast, models
from fallout_ml.backtest import ORIGINS, run_backtest, run_fold
from fallout_ml.panel import to_series

GENERATED_AT = "2026-12-08T00:00:00+00:00"


# --- Leakage: no model ever receives a year after its Forecast Origin ---


@pytest.fixture
def seen(monkeypatch, fast_lightgbm) -> list[dict]:
    """Wrap every model so each call records the last year and rate it was given."""
    calls = []

    def spy(name, model):
        def wrapped(train, h):
            calls.append(
                {
                    "model": name,
                    "h": h,
                    "last_year": int(train["ds"].max()),
                    "years": sorted(train["ds"].unique()),
                }
            )
            return model(train, h)

        return wrapped

    for name, model in list(models.MODELS.items()):
        monkeypatch.setitem(models.MODELS, name, spy(name, model))
    return calls


@pytest.mark.parametrize("h", [1, 3])
def test_every_model_on_every_fold_sees_years_up_to_its_origin_only(panel, seen, h):
    run_backtest(to_series(panel, "applications"), h)

    for name in models.MODELS:
        last_years = [call["last_year"] for call in seen if call["model"] == name]
        assert last_years == list(ORIGINS[h])
    for call in seen:
        assert call["years"] == list(range(2007, call["last_year"] + 1))


def test_the_leakage_check_fails_on_a_deliberately_leaky_cut(panel, monkeypatch):
    # Break the cut: every fold now receives the whole panel, 2007-2017
    monkeypatch.setattr(backtest, "up_to", lambda series, origin: series)

    with pytest.raises(ValueError, match="must end at origin 2011"):
        run_fold(to_series(panel, "applications"), 2011, 1)


# --- Repeatable results and the file contract, on runs of the whole command ---


def _run(folder) -> tuple[bytes, bytes]:
    """The whole command on the made-up panel, with three LightGBM trials."""
    folder.mkdir()
    make_panel().to_parquet(folder / forecast.INPUT_NAME, index=False)
    out = folder / "out"
    fast = functools.partial(models.lightgbm_pooled, trials=3)
    with pytest.MonkeyPatch.context() as patch:
        patch.setitem(models.MODELS, "lightgbm", fast)
        patch.delenv("MLFLOW_TRACKING_URI", raising=False)
        patch.delenv("FALLOUT_CODE_VERSION", raising=False)
        forecast.main(
            [
                "--input",
                str(folder),
                "--output",
                str(out),
                "--generated-at",
                GENERATED_AT,
            ]
        )
    return (
        (out / forecast.BACKTEST_NAME).read_bytes(),
        (out / forecast.SCORES_NAME).read_bytes(),
    )


@pytest.fixture(scope="module")
def first_run(tmp_path_factory):
    """One run shared by the tests below: a whole backtest takes a while."""
    folder = tmp_path_factory.mktemp("forecast") / "first"
    return folder, _run(folder)


@pytest.fixture
def output(first_run) -> tuple[pd.DataFrame, pd.DataFrame]:
    folder, _ = first_run
    return (
        pd.read_parquet(folder / "out" / forecast.BACKTEST_NAME),
        pd.read_parquet(folder / "out" / forecast.SCORES_NAME),
    )


def test_two_runs_with_the_same_input_write_byte_identical_files(first_run, tmp_path):
    _, first_files = first_run

    assert _run(tmp_path / "second") == first_files


def test_the_result_files_keep_their_contract(output):
    backtest_rows, scores = output

    forecast.check_output(
        backtest_rows, forecast.BACKTEST_COLUMNS, forecast.NULLABLE_BACKTEST
    )
    forecast.check_output(scores, forecast.SCORES_COLUMNS, forecast.NULLABLE_SCORES)
    assert backtest_rows["horizon"].isin([1, 3]).all()
    assert (backtest_rows["code_version"] == "local").all()
    assert (backtest_rows["model_version"] == forecast.MODEL_VERSION).all()


def test_only_the_rates_model_has_a_rate_effect(output):
    backtest_rows, _ = output

    has_effect = backtest_rows["rate_effect"].notna()
    assert (has_effect == (backtest_rows["model"] == "rates_ridge")).all()


def test_the_contract_check_refuses_an_empty_value_in_a_required_column(output):
    backtest_rows, _ = output
    broken = backtest_rows.assign(
        forecast=backtest_rows["forecast"].where(backtest_rows.index > 0)
    )

    with pytest.raises(ValueError, match="forecast has empty values"):
        forecast.check_output(
            broken, forecast.BACKTEST_COLUMNS, forecast.NULLABLE_BACKTEST
        )


def test_the_contract_check_refuses_an_infinite_number(output):
    _, scores = output
    broken = scores.assign(mase_vs_naive=np.inf)

    with pytest.raises(ValueError, match="mase_vs_naive has infinite values"):
        forecast.check_output(broken, forecast.SCORES_COLUMNS, forecast.NULLABLE_SCORES)


def test_the_contract_check_refuses_a_missing_column(output):
    _, scores = output

    with pytest.raises(ValueError, match="columns are"):
        forecast.check_output(
            scores.drop(columns="wape"),
            forecast.SCORES_COLUMNS,
            forecast.NULLABLE_SCORES,
        )


def test_the_run_is_logged_to_a_local_mlflow_store(first_run):
    import mlflow

    folder, _ = first_run
    db = folder / "out" / "mlflow" / "mlflow.db"
    mlflow.set_tracking_uri(f"sqlite:///{db.as_posix()}")

    runs = mlflow.search_runs(experiment_names=["forecast"])
    # One job run plus one child per target, horizon and model
    assert len(runs) == 1 + 2 * 2 * len(models.MODELS)
    child = runs[runs["tags.mlflow.runName"] == "applications h1 naive"].iloc[0]
    assert child["metrics.mase_vs_naive_all"] == pytest.approx(1.0)
