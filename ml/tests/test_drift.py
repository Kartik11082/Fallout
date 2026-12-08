"""Experiments A and B, calibration and the Pool Swap (S4 step 5), on a small
made-up sample of four years."""

import json

import numpy as np
import pandas as pd
import pytest
from conftest import make_sample, write_sample
from fallout_ml import classifier, drift

YEARS = (2007, 2008, 2009, 2010)
GENERATED_AT = "2026-12-08T00:00:00+00:00"
# A small boosting model, so a whole run takes about a second
FROZEN = {
    "family": "hist_gradient_boosting",
    "fixed_params": {"max_iter": 50, "early_stopping": True},
    "params": {"learning_rate": 0.1, "max_leaf_nodes": 15, "min_samples_leaf": 20},
    "train_years": [2007],
}


@pytest.fixture
def folder(tmp_path):
    return write_sample(tmp_path / "sample", make_sample(YEARS))


@pytest.fixture
def frozen_path(tmp_path):
    path = tmp_path / "frozen_configuration.json"
    path.write_text(json.dumps(FROZEN))
    return path


def _run(folder):
    settings = {**FROZEN["fixed_params"], **FROZEN["params"]}
    return drift.run(folder, list(YEARS), FROZEN["family"], settings)


def _main(folder, frozen_path, output):
    drift.main(
        ["--sample", str(folder), "--frozen", str(frozen_path),
         "--output", str(output), "--generated-at", GENERATED_AT]
    )  # fmt: skip


# --- What each model may train on ---


def test_a_trains_on_2007_only_and_each_b_model_on_the_year_before(folder, monkeypatch):
    seen = []
    real_fit = classifier.fit

    def spy(family, train, allowed_years, **params):
        seen.append((sorted(set(train["year"])), list(allowed_years)))
        return real_fit(family, train, allowed_years, **params)

    monkeypatch.setattr(drift, "fit", spy)
    _run(folder)

    # A once on 2007, then B on each year before a test year
    assert seen == [
        ([2007], [2007]),
        ([2007], [2007]),
        ([2008], [2008]),
        ([2009], [2009]),
    ]


def test_a_and_b_give_the_same_scores_for_the_first_year_after_2007(folder):
    scores, _, _ = _run(folder)

    first = scores[scores["year"] == 2008].set_index("experiment")
    pd.testing.assert_series_equal(first.loc["A"], first.loc["B"], check_names=False)


def test_every_later_year_is_scored_by_both_experiments(folder):
    scores, _, _ = _run(folder)

    assert len(scores) == 2 * (len(YEARS) - 1)
    a = scores[scores["experiment"] == "A"]
    b = scores[scores["experiment"] == "B"]
    assert list(a["train_years"]) == ["2007"] * 3
    assert list(b["train_years"]) == ["2007", "2008", "2009"]
    assert ((scores["roc_auc"] > 0.5) & (scores["roc_auc"] <= 1)).all()


# --- Calibration ---


def test_calibration_uses_fixed_bins_and_leaves_out_empty_ones():
    predicted = np.array([0.05, 0.07, 0.31, 0.99, 1.0])
    actual = np.array([0, 1, 1, 1, 0])

    table = drift.calibration(predicted, actual)

    assert list(table["bin"]) == [0, 3, 9]  # bins 1, 2 and 4 to 8 are empty
    assert list(table["rows"]) == [2, 1, 2]
    assert table["actual_rate"].tolist() == [0.5, 1.0, 0.5]
    assert table.loc[2, ["bin_low", "bin_high"]].tolist() == [0.9, 1.0]


# --- The Pool Swap ---


def test_the_pool_swap_parts_add_up_to_the_change(folder):
    scores, _, swapped = _run(folder)

    assert swapped is not None
    assert list(swapped["year"]) == [2008, 2009, 2010]
    total = swapped["who_applied"] + swapped["unexplained"]
    assert np.allclose(total, swapped["change"], rtol=0, atol=1e-12)
    a = scores[scores["experiment"] == "A"].reset_index(drop=True)
    assert np.array_equal(swapped["expected_rate"], a["mean_prediction"])


def test_the_check_refuses_training_rows_from_after_2007(folder):
    # The one fit that doesn't go through classifier.fit: it has its own guard
    rows = classifier.load_sample(folder, [2007, 2008])
    settings = {**FROZEN["fixed_params"], **FROZEN["params"]}

    with pytest.raises(ValueError, match=r"training rows from \[2008\]"):
        drift.pool_swap_check(rows, FROZEN["family"], settings)


def test_the_check_passes_within_half_a_point_and_fails_beyond_it(folder, monkeypatch):
    sample_2007 = classifier.load_sample(folder, [2007])  # in the order run() reads it
    settings = {**FROZEN["fixed_params"], **FROZEN["params"]}
    gap = abs(
        drift.pool_swap_check(sample_2007, FROZEN["family"], settings)
        - sample_2007["denied"].mean()
    )

    monkeypatch.setattr(drift, "POOL_SWAP_TOLERANCE", gap + 1e-9)
    assert _run(folder)[2] is not None
    monkeypatch.setattr(drift, "POOL_SWAP_TOLERANCE", gap - 1e-9)
    assert _run(folder)[2] is None


def test_no_pool_swap_file_is_written_when_the_check_fails(
    folder, frozen_path, tmp_path, monkeypatch
):
    monkeypatch.setattr(drift, "POOL_SWAP_TOLERANCE", -1.0)  # no gap is this small

    _main(folder, frozen_path, tmp_path / "out")

    assert not (tmp_path / "out" / drift.POOL_SWAP_NAME).exists()
    assert (tmp_path / "out" / drift.DRIFT_NAME).exists()


# --- The command ---


def test_the_command_writes_three_checked_and_stamped_files(
    folder, frozen_path, tmp_path
):
    _main(folder, frozen_path, tmp_path / "out")

    for name, columns in (
        (drift.DRIFT_NAME, drift.DRIFT_COLUMNS),
        (drift.CALIBRATION_NAME, drift.CALIBRATION_COLUMNS),
        (drift.POOL_SWAP_NAME, drift.POOL_SWAP_COLUMNS),
    ):
        frame = pd.read_parquet(tmp_path / "out" / name)
        assert list(frame.columns) == columns + drift.STAMP_COLUMNS
        assert set(frame["family"]) == {"hist_gradient_boosting"}
        assert set(frame["model_version"]) == {drift.MODEL_VERSION}
        assert set(frame["code_version"]) == {"local"}


def test_the_same_seed_gives_identical_results(folder, frozen_path, tmp_path):
    _main(folder, frozen_path, tmp_path / "first")
    _main(folder, frozen_path, tmp_path / "second")

    for name in (drift.DRIFT_NAME, drift.CALIBRATION_NAME, drift.POOL_SWAP_NAME):
        pd.testing.assert_frame_equal(
            pd.read_parquet(tmp_path / "first" / name),
            pd.read_parquet(tmp_path / "second" / name),
        )


def test_a_sample_with_a_missing_year_is_refused(frozen_path, tmp_path):
    folder = write_sample(tmp_path / "gap", make_sample((2007, 2008, 2010)))

    with pytest.raises(SystemExit, match="have a gap"):
        _main(folder, frozen_path, tmp_path / "out")


def test_a_configuration_chosen_on_another_year_is_refused(folder, tmp_path):
    path = tmp_path / "frozen.json"
    path.write_text(json.dumps({**FROZEN, "train_years": [2008]}))

    with pytest.raises(SystemExit, match="starting at 2007"):
        _main(folder, path, tmp_path / "out")
