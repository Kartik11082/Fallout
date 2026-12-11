"""Experiment B for the families that lost the 2007 search, on a small made-up sample."""

import json

import pandas as pd
from conftest import make_sample, write_sample
from fallout_ml import classifier, families

YEARS = (2007, 2008, 2009)
FROZEN = {
    "family": "hist_gradient_boosting",
    "fixed_params": {"max_iter": 50, "early_stopping": True},
    "params": {"learning_rate": 0.1},
    "train_years": [2007],
    "family_bests": {
        "base_rate": {"params": {}},
        "hist_gradient_boosting": {"params": {"learning_rate": 0.1}},
        "logistic": {"params": {"C": 0.5}},
        "random_forest": {"params": {"n_estimators": 10, "max_depth": 5}},
    },
}


def test_leaves_out_the_chosen_family_and_the_base_rate_and_adds_the_fixed_settings():
    assert families.other_families(FROZEN) == {
        "logistic": {"C": 0.5},
        "random_forest": {"n_jobs": -1, "n_estimators": 10, "max_depth": 5},
    }


def test_each_model_trains_on_the_year_before(tmp_path, monkeypatch):
    seen = []
    real_fit = classifier.fit

    def spy(family, train, allowed_years, **params):
        seen.append((family, sorted(set(train["year"]))))
        return real_fit(family, train, allowed_years, **params)

    monkeypatch.setattr(families, "fit", spy)
    folder = write_sample(tmp_path / "sample", make_sample(YEARS))
    families.run(folder, list(YEARS), families.other_families(FROZEN))
    assert seen == [
        ("logistic", [2007]), ("random_forest", [2007]),
        ("logistic", [2008]), ("random_forest", [2008]),
    ]  # fmt: skip


def test_writes_one_row_per_family_and_test_year(tmp_path):
    folder = write_sample(tmp_path / "sample", make_sample(YEARS))
    frozen_path = tmp_path / "frozen_configuration.json"
    frozen_path.write_text(json.dumps(FROZEN))
    families.main(
        ["--sample", str(folder), "--frozen", str(frozen_path),
         "--output", str(tmp_path / "out"), "--generated-at", "2026-12-11T00:00:00+00:00"]
    )  # fmt: skip
    table = pd.read_parquet(tmp_path / "out" / families.FAMILIES_NAME)
    assert list(zip(table["family"], table["year"])) == [
        ("logistic", 2008), ("logistic", 2009), ("random_forest", 2008), ("random_forest", 2009),
    ]  # fmt: skip
    assert table["train_years"].tolist() == ["2007", "2008", "2007", "2008"]
    assert table["mean_prediction"].between(0, 1).all()
