"""Checks of the denial classifier's code (S4 step 2) on a small made-up sample."""

import json
import shutil

import numpy as np
import pandas as pd
import pytest
from conftest import write_sample
from fallout_ml.classifier import (
    FAMILIES,
    FEATURES,
    FOLDS,
    build_pipeline,
    check_train_years,
    cv_folds,
    fit,
    load_sample,
    predict_denial,
)
from sklearn.metrics import log_loss


@pytest.fixture
def train(sample) -> pd.DataFrame:
    return sample[sample["year"] == 2007].reset_index(drop=True)


@pytest.fixture
def test(sample) -> pd.DataFrame:
    return sample[sample["year"] == 2008].reset_index(drop=True)


# --- What the models see ---


def test_the_features_are_exactly_the_spec_list():
    assert FEATURES == (
        "loan_amount_real_000s",
        "income_real_000s",
        "loan_to_income",
        "state_key",
        "loan_type_code",
        "loan_purpose_code",
        "property_type_code",
        "lien_status_code",
        "owner_occupancy_code",
        "preapproval_code",
    )


@pytest.mark.parametrize("family", FAMILIES)
def test_year_row_key_and_target_do_not_change_a_prediction(family, train, test):
    model = fit(family, train, [2007])
    changed = test.assign(year=1999, row_key=0, denied=1 - test["denied"])

    assert np.array_equal(predict_denial(model, test), predict_denial(model, changed))


# --- Every family works ---


@pytest.mark.parametrize("family", FAMILIES)
def test_every_family_gives_one_probability_per_row(family, train, test):
    model = fit(family, train, [2007])

    p = predict_denial(model, test)

    assert p.shape == (len(test),)
    assert ((p >= 0) & (p <= 1)).all()


@pytest.mark.parametrize("family", FAMILIES)
def test_a_state_never_seen_in_training_does_not_fail(family, train, test):
    # State 78 first appears in 2017, so the 2007 model meets it in experiment A
    model = fit(family, train, [2007])
    unseen = test.assign(state_key="78")

    p = predict_denial(model, unseen)

    assert np.isfinite(p).all()


@pytest.mark.parametrize("family", FAMILIES)
def test_rows_with_no_income_are_scored(family, train, test):
    model = fit(family, train, [2007])
    no_income = test[test["income_real_000s"].isna()]

    assert len(no_income) > 0
    assert np.isfinite(predict_denial(model, no_income)).all()


def test_the_base_rate_predicts_the_training_denial_rate(train, test):
    model = fit("base_rate", train, [2007])

    assert np.allclose(predict_denial(model, test), train["denied"].mean())


# The made-up denials follow a logistic curve, so logistic regression should find
# them in 2,000 rows. (Gradient boosting overfits rows this few; on the real 500k it
# is timed and scored in steps 3 and 4.)
def test_logistic_beats_the_base_rate_on_data_with_a_signal(train, test):
    floor = log_loss(
        test["denied"], predict_denial(fit("base_rate", train, [2007]), test)
    )

    score = log_loss(
        test["denied"], predict_denial(fit("logistic", train, [2007]), test)
    )

    assert score < floor


@pytest.mark.parametrize("family", FAMILIES)
def test_the_same_data_gives_the_same_predictions(family, train, test):
    first = predict_denial(fit(family, train, [2007]), test)
    second = predict_denial(fit(family, train, [2007]), test)

    assert np.array_equal(first, second)


def test_settings_reach_the_model():
    pipeline = build_pipeline("random_forest", n_estimators=7, max_depth=3)

    assert pipeline.named_steps["model"].n_estimators == 7
    assert pipeline.named_steps["model"].max_depth == 3


def test_an_unknown_family_is_refused():
    with pytest.raises(ValueError, match="unknown family 'svm'"):
        build_pipeline("svm")


# --- The year guard (spec 12's leakage test) ---


def test_training_on_the_allowed_year_passes(train):
    check_train_years(train, [2007])


def test_a_training_row_from_another_year_fails(sample):
    with pytest.raises(ValueError, match=r"training rows from \[2008\]"):
        check_train_years(sample, [2007])


def test_fit_refuses_leaky_training_data(sample):
    with pytest.raises(ValueError, match=r"training rows from \[2008\]"):
        fit("logistic", sample, [2007])


# --- Reading the unloaded sample ---


def test_the_sample_reads_back_in_a_fixed_order(sample, tmp_path):
    folder = write_sample(tmp_path, sample)

    loaded = load_sample(folder, [2007, 2008])

    expected = sample.sort_values(["year", "row_key"], ignore_index=True)
    pd.testing.assert_frame_equal(loaded, expected)


def test_how_the_rows_are_split_into_files_does_not_matter(sample, tmp_path):
    first = load_sample(write_sample(tmp_path / "a", sample, files_per_year=2), [2007])
    second = load_sample(write_sample(tmp_path / "b", sample, files_per_year=5), [2007])

    pd.testing.assert_frame_equal(first, second)


def test_one_year_reads_when_only_its_folder_was_given_to_the_job(sample, tmp_path):
    # A tuning job gets the whole manifest but only year=2007/ (run_ml_job --years)
    folder = write_sample(tmp_path, sample)
    shutil.rmtree(folder / "year=2008")

    loaded = load_sample(folder, [2007])

    assert set(loaded["year"]) == {2007}
    assert len(loaded) == (sample["year"] == 2007).sum()


def test_a_year_the_manifest_lacks_is_refused(sample, tmp_path):
    folder = write_sample(tmp_path, sample)

    with pytest.raises(ValueError, match="no year 2009"):
        load_sample(folder, [2009])


def test_a_row_count_that_differs_from_the_manifest_is_refused(sample, tmp_path):
    folder = write_sample(tmp_path, sample)
    manifest = json.loads((folder / "manifest.json").read_text())
    manifest["years"][0]["rows"] += 1
    (folder / "manifest.json").write_text(json.dumps(manifest))

    with pytest.raises(ValueError, match="2001"):
        load_sample(folder, [2007])


def test_columns_that_differ_from_the_manifest_are_refused(sample, tmp_path):
    folder = write_sample(tmp_path, sample.assign(applicant_race_1=1))
    manifest = json.loads((folder / "manifest.json").read_text())
    manifest["columns"].remove("applicant_race_1")
    (folder / "manifest.json").write_text(json.dumps(manifest))

    with pytest.raises(ValueError, match="applicant_race_1"):
        load_sample(folder, [2007])


# --- The shared cross-validation folds ---


def test_the_folds_are_the_same_on_every_call(train):
    first, second = cv_folds(train), cv_folds(train)

    assert len(first) == FOLDS
    for (train_a, test_a), (train_b, test_b) in zip(first, second, strict=True):
        assert np.array_equal(train_a, train_b)
        assert np.array_equal(test_a, test_b)


def test_each_row_is_tested_once_and_each_fold_keeps_the_denial_rate(train):
    tested = np.concatenate([test_rows for _, test_rows in cv_folds(train)])

    assert sorted(tested) == list(range(len(train)))
    for _, test_rows in cv_folds(train):
        fold_rate = train["denied"].iloc[test_rows].mean()
        assert abs(fold_rate - train["denied"].mean()) < 0.01
