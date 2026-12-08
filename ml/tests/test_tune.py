"""The 2007 search and the choice of the Frozen Configuration (S4 step 4), on the
small made-up sample."""

import json

import numpy as np
import pandas as pd
import pytest
from conftest import write_sample
from fallout_ml import selection, time_fits, tune
from fallout_ml.classifier import FAMILIES, FOLDS, SEARCH, build_pipeline, cv_folds

CANDIDATES = 3  # enough to show a search, fast enough for a test


@pytest.fixture
def sample_2007(sample) -> pd.DataFrame:
    return sample[sample["year"] == 2007].reset_index(drop=True)


# --- The search space ---


def _inside(value, space_value) -> bool:
    if isinstance(space_value, list):
        return value in space_value
    low, high = space_value.support()
    return low <= value <= high


@pytest.mark.parametrize("family", FAMILIES)
def test_every_timed_corner_lies_inside_the_search_space(family):
    spec = SEARCH[family]
    for corner in spec["corners"].values():
        assert set(corner) == set(spec["space"])
        for name, value in corner.items():
            assert _inside(value, spec["space"][name]), (family, name, value)


def test_the_timing_script_fits_the_search_corners_with_the_fixed_settings():
    heavy = time_fits.SETTINGS["random_forest"]["heavy"]

    assert heavy == {
        **SEARCH["random_forest"]["fixed"],
        **SEARCH["random_forest"]["corners"]["heavy"],
    }


# --- Only 2007, and the same folds for everyone ---


def test_the_search_refuses_rows_from_other_years(sample):
    with pytest.raises(ValueError, match=r"training rows from \[2008\]"):
        tune.build_search("logistic", sample)


@pytest.mark.parametrize("family", FAMILIES)
def test_every_family_is_scored_on_the_same_folds(family, sample_2007):
    found = tune.build_search(family, sample_2007)

    expected = cv_folds(sample_2007)
    assert len(found.cv) == FOLDS
    for (train_a, test_a), (train_b, test_b) in zip(found.cv, expected, strict=True):
        assert np.array_equal(train_a, train_b)
        assert np.array_equal(test_a, test_b)


def test_the_job_reads_only_2007_from_a_sample_holding_more_years(sample, tmp_path):
    folder = write_sample(tmp_path / "sample", sample)  # 2007 and 2008

    tune.main(
        [
            "--input",
            str(folder),
            "--output",
            str(tmp_path / "out"),
            "--families",
            "base_rate",
        ]
    )

    trials = pd.read_parquet(tmp_path / "out" / tune.selection_name("base_rate"))
    assert trials["rows"].iloc[0] == (sample["year"] == 2007).sum()
    assert trials["train_years"].iloc[0] == "2007"


# --- What a search writes ---


def test_a_search_has_one_row_per_candidate_with_its_fold_scores(sample_2007):
    trials = tune.search("logistic", sample_2007, CANDIDATES)

    assert len(trials) == CANDIDATES
    folds = trials[tune.FOLD_COLUMNS]
    assert np.allclose(folds.mean(axis=1), trials["mean_log_loss"])
    assert (trials["mean_log_loss"] > 0).all()
    assert all(set(json.loads(p)) == {"C"} for p in trials["params"])


def test_the_base_rate_is_one_candidate_with_no_settings(sample_2007):
    trials = tune.search("base_rate", sample_2007)

    assert len(trials) == 1
    assert trials["params"].iloc[0] == "{}"


def test_a_small_search_gives_the_same_candidates_and_scores_every_time(sample_2007):
    first = tune.search("hist_gradient_boosting", sample_2007, CANDIDATES)
    second = tune.search("hist_gradient_boosting", sample_2007, CANDIDATES)

    pd.testing.assert_frame_equal(
        first.drop(columns=tune.TIME_COLUMNS), second.drop(columns=tune.TIME_COLUMNS)
    )


def test_the_command_writes_a_file_per_family_and_logs_every_candidate(
    sample, tmp_path
):
    import mlflow

    folder = write_sample(tmp_path / "sample", sample)
    out = tmp_path / "out"

    tune.main(
        [
            "--input", str(folder), "--output", str(out),
            "--families", "base_rate,logistic", "--candidates", str(CANDIDATES),
        ]
    )  # fmt: skip

    for family in ("base_rate", "logistic"):
        trials = pd.read_parquet(out / tune.selection_name(family))
        assert list(trials.columns) == tune.SELECTION_COLUMNS
    runs = mlflow.search_runs(experiment_names=["denial-classifier-tuning"])
    assert len(runs) == 2 + 1 + CANDIDATES  # one per family, one per candidate


# --- Choosing the Frozen Configuration ---


def _trials(losses: dict[str, list[float]], **changes) -> pd.DataFrame:
    """Made-up tuning results: one row per candidate with the given mean log loss."""
    rows = [
        {
            "family": family,
            "candidate": i,
            "fixed_params": json.dumps({"fixed": True}),
            "params": json.dumps({"n": i}),
            "mean_log_loss": loss,
            "std_log_loss": 0.001,
            "train_years": "2007",
            "rows": 500_000,
            "folds": FOLDS,
            "seed": 0,
            "code_version": "abc123",
        }
        for family, family_losses in losses.items()
        for i, loss in enumerate(family_losses)
    ]
    return pd.DataFrame(rows).assign(**changes)


LOSSES = {
    "base_rate": [0.630],
    "logistic": [0.592, 0.595],
    "hist_gradient_boosting": [0.580, 0.5741],
    "random_forest": [0.5760, 0.590],
}


def test_the_lowest_mean_log_loss_wins():
    winner = selection.choose(_trials(LOSSES))

    assert (winner["family"], winner["candidate"]) == ("hist_gradient_boosting", 1)


def test_a_tie_at_four_decimals_goes_to_the_simpler_family():
    # The forest is lower by 0.00004: equal at four places, so boosting wins
    losses = {**LOSSES, "random_forest": [0.57406]}

    winner = selection.choose(_trials(losses))

    assert winner["family"] == "hist_gradient_boosting"


def test_the_base_rate_wins_when_no_family_beats_it():
    losses = {family: [0.630] for family in FAMILIES}

    assert selection.choose(_trials(losses))["family"] == "base_rate"


def _write_per_family(trials: pd.DataFrame, folder) -> None:
    for family, rows in trials.groupby("family"):
        rows.to_parquet(folder / tune.selection_name(family))


def test_every_family_must_be_present(tmp_path):
    trials = _trials(LOSSES)
    _write_per_family(trials[trials["family"] != "base_rate"], tmp_path)

    with pytest.raises(ValueError, match=r"no tuning results for \['base_rate'\]"):
        selection.read_trials(tmp_path)


def test_a_file_holding_another_family_than_its_name_is_refused(tmp_path):
    _write_per_family(_trials(LOSSES), tmp_path)
    _trials({"logistic": [0.5]}).to_parquet(
        tmp_path / tune.selection_name("random_forest")
    )

    with pytest.raises(ValueError, match="must hold one family"):
        selection.read_trials(tmp_path)


def test_families_scored_on_different_samples_are_refused(tmp_path):
    trials = _trials(LOSSES)
    trials.loc[trials["family"] == "random_forest", "rows"] = 400_000
    _write_per_family(trials, tmp_path)

    with pytest.raises(ValueError, match="different rows"):
        selection.read_trials(tmp_path)


def test_the_command_writes_the_frozen_configuration_and_marks_the_winner(tmp_path):
    # Each family in its own job folder, as the three jobs' outputs are downloaded
    for family, rows in _trials(LOSSES).groupby("family"):
        job = tmp_path / "jobs" / f"hmda-tune-{family}"
        job.mkdir(parents=True)
        rows.to_parquet(job / f"model_selection_{family}.parquet")

    selection.main(
        ["--input", str(tmp_path / "jobs"), "--output", str(tmp_path / "out"),
         "--generated-at", "2026-12-08T00:00:00+00:00"]
    )  # fmt: skip

    frozen = json.loads((tmp_path / "out" / selection.FROZEN_NAME).read_text())
    assert frozen["family"] == "hist_gradient_boosting"
    assert frozen["fixed_params"] == {"fixed": True}
    assert frozen["params"] == {"n": 1}
    assert frozen["baseline_log_loss"] == pytest.approx(0.630)
    assert frozen["train_years"] == [2007]
    assert set(frozen["family_bests"]) == set(FAMILIES)
    marked = pd.read_parquet(tmp_path / "out" / selection.SELECTION_NAME)
    assert marked["chosen"].sum() == 1
    assert marked["best_in_family"].sum() == len(FAMILIES)


def test_selection_reads_what_the_tuning_command_wrote(sample, tmp_path):
    # Without the MLflow app, tune also copies its files into out/mlflow/: selection
    # must count each family once, and hand back settings that rebuild the model
    folder = write_sample(tmp_path / "sample", sample)
    out = tmp_path / "out"

    tune.main(
        ["--input", str(folder), "--output", str(out),
         "--families", ",".join(FAMILIES), "--candidates", "2"]
    )  # fmt: skip
    assert list((out / "mlflow").rglob("model_selection_*.parquet"))
    selection.main(["--input", str(out), "--output", str(tmp_path / "chosen")])

    frozen = json.loads((tmp_path / "chosen" / selection.FROZEN_NAME).read_text())
    assert frozen["fixed_params"] == SEARCH[frozen["family"]]["fixed"]
    assert set(frozen["family_bests"]) == set(FAMILIES)
    model = build_pipeline(
        frozen["family"], **frozen["fixed_params"], **frozen["params"]
    ).named_steps["model"]
    for name, value in {**frozen["fixed_params"], **frozen["params"]}.items():
        assert model.get_params()[name] == value
