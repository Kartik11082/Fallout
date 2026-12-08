"""The denial classifier (S4, spec 7.2): read the loan-level sample, and build one
scikit-learn Pipeline per candidate family.

The sample is what the hmda_ml DAG unloads to the lake's ml/classifier/sample/
folder: manifest.json plus one folder of Parquet files per year. A job gets it as a
local folder (SageMaker copies the S3 folder in), and so does a laptop, so the same
code runs in both places.

Every model sees exactly FEATURES. The pipelines pick those columns by name and drop
the rest, so year, row_key and the target can't reach a model, and nothing else is
in the sample to begin with (no Protected Attributes, ADR 0007).
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
from scipy.stats import loguniform, randint
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import (
    FunctionTransformer,
    OneHotEncoder,
    OrdinalEncoder,
    StandardScaler,
)

MANIFEST_NAME = "manifest.json"

TARGET = "denied"  # 1 = Denial, 0 = Approval, among Decided Applications

# Spec 7.2: loan amount and income (real dollars), loan-to-income, and six loan and
# property codes plus the state. Missing income is kept and flagged.
NUMERIC_FEATURES = (
    "loan_amount_real_000s",
    "income_real_000s",
    "loan_to_income",
)
CATEGORICAL_FEATURES = (
    "state_key",
    "loan_type_code",
    "loan_purpose_code",
    "property_type_code",
    "lien_status_code",
    "owner_occupancy_code",
    "preapproval_code",
)
FEATURES = NUMERIC_FEATURES + CATEGORICAL_FEATURES

SEED = 0

# Spec 7.5: every candidate of every family is scored on the same 5 folds of 2007
FOLDS = 5

# The base rate always predicts the training Denial Rate: its log loss is the floor
# every other family must beat (spec 7.2)
FAMILIES = ("base_rate", "logistic", "hist_gradient_boosting", "random_forest")

# Spec 7.5: what each family's search tries (`space`), what it never changes
# (`fixed`), and the fastest and slowest settings inside the space (`corners`).
# tune.py searches `space`; time_fits.py fits both corners, so a timing always
# describes the search that runs. A space value is a list (each value equally
# likely) or a scipy distribution; `max_depth` uses a list because "no limit"
# (None) can't be drawn from a distribution.
SEARCH = {
    "base_rate": {"fixed": {}, "space": {}, "corners": {"only": {}}},
    "logistic": {
        "fixed": {},  # max_iter=1000 is build_pipeline's default
        "space": {"C": loguniform(1e-3, 1e2)},  # regularization strength
        "corners": {"light": {"C": 1e-3}, "heavy": {"C": 1e2}},
    },
    "hist_gradient_boosting": {
        # Stops early on a 10% validation split, so max_iter is only a ceiling
        "fixed": {"max_iter": 500, "early_stopping": True},
        "space": {
            "learning_rate": loguniform(0.02, 0.3),
            "max_leaf_nodes": randint(15, 256),  # 15 to 255
            "max_depth": [None, 4, 6, 8, 12],
            "min_samples_leaf": [20, 50, 100, 200, 500],
            "l2_regularization": loguniform(1e-4, 10.0),
        },
        "corners": {
            "light": {"learning_rate": 0.3, "max_leaf_nodes": 15, "max_depth": 4,
                      "min_samples_leaf": 500, "l2_regularization": 10.0},
            "heavy": {"learning_rate": 0.02, "max_leaf_nodes": 255, "max_depth": None,
                      "min_samples_leaf": 20, "l2_regularization": 1e-4},
        },
    },
    "random_forest": {
        "fixed": {"n_jobs": -1},  # the trees grow on all CPUs
        "space": {
            "n_estimators": randint(100, 401),  # 100 to 400
            "max_depth": [10, 15, 20, 30, None],  # None: no limit
            "min_samples_leaf": [5, 10, 20, 50, 100, 200],
        },
        "corners": {
            "light": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 200},
            "heavy": {"n_estimators": 400, "max_depth": None, "min_samples_leaf": 5},
        },
    },
}  # fmt: skip


def load_sample(folder: Path, years) -> pd.DataFrame:
    """The sample rows for `years`, checked against the manifest, in a fixed order.

    UNLOAD writes several files per year in no particular order, so the rows are
    sorted by year and row_key, then by every other column (rows that tie on row_key
    are identical in every column). The same files give the same frame, so
    cross-validation folds cut from it are the same on every run.
    """
    folder = Path(folder)
    manifest = json.loads((folder / MANIFEST_NAME).read_text())
    expected = {entry["year"]: entry for entry in manifest["years"]}

    frames = []
    for year in years:
        if year not in expected:
            raise ValueError(f"the sample manifest has no year {year}")
        files = sorted(
            path for path in (folder / f"year={year}").glob("*") if path.is_file()
        )
        if not files:
            raise ValueError(f"no sample files for {year} in {folder}")
        frame = pa.concat_tables(pq.read_table(path) for path in files).to_pandas()

        if list(frame.columns) != manifest["columns"]:
            raise ValueError(
                f"sample {year} has columns {list(frame.columns)}, "
                f"the manifest says {manifest['columns']}"
            )
        if len(frame) != expected[year]["rows"]:
            raise ValueError(
                f"sample {year} has {len(frame)} rows, "
                f"the manifest says {expected[year]['rows']}"
            )
        if set(frame["year"].unique()) != {year}:
            raise ValueError(f"sample {year} holds other years too")
        frames.append(frame)

    sample = pd.concat(frames, ignore_index=True)
    order = ["year", "row_key"] + [
        c for c in sample.columns if c not in ("year", "row_key")
    ]
    return sample.sort_values(order, kind="mergesort", ignore_index=True)


def cv_folds(sample: pd.DataFrame) -> list[tuple[np.ndarray, np.ndarray]]:
    """The cross-validation folds, as (train rows, test rows) positions.

    Built from the sorted sample with a fixed seed, so every family's search, each
    in its own job, gets the same folds, and so does every rerun (spec 7.5).
    Stratified on the target, so each fold keeps the year's Denial Rate."""
    splitter = StratifiedKFold(n_splits=FOLDS, shuffle=True, random_state=SEED)
    return list(splitter.split(sample, sample[TARGET]))


def check_train_years(train: pd.DataFrame, allowed) -> None:
    """Fail if any training row comes from a year outside `allowed` (spec 12's
    leakage test): the 2007 search sees 2007 only, experiment B's model for year t
    sees year t only."""
    extra = sorted(int(y) for y in set(train["year"].unique()) - set(allowed))
    if extra:
        raise ValueError(
            f"training rows from {extra}, but only {sorted(allowed)} are allowed"
        )


def build_pipeline(family: str, **params) -> Pipeline:
    """One family's preprocessing and model as a Pipeline.

    The preprocessing sits inside the Pipeline, so in cross-validation each fold
    learns it (medians, categories) from its own training rows only (D57).
    `params` go to the model, overriding the defaults set here.
    """
    numbers, categories = list(NUMERIC_FEATURES), list(CATEGORICAL_FEATURES)

    if family == "base_rate":
        prepare = ColumnTransformer([("numbers", "passthrough", numbers)])
        model = DummyClassifier(strategy="prior", **params)

    elif family == "logistic":
        # Loans reach $88.7M and loan-to-income 800 (2017): on the log scale a few
        # rows can't dominate a linear model. Unknown categories (a state first seen
        # in a later year) get all-zero columns.
        prepare = ColumnTransformer(
            [
                (
                    "numbers",
                    make_pipeline(
                        FunctionTransformer(np.log1p),
                        SimpleImputer(strategy="median", add_indicator=True),
                        StandardScaler(),
                    ),
                    numbers,
                ),
                ("categories", OneHotEncoder(handle_unknown="ignore"), categories),
            ]
        )
        model = LogisticRegression(**{"C": 1.0, "max_iter": 1000, **params})

    elif family == "hist_gradient_boosting":
        # Missing numbers are handled natively (a split can send them either way),
        # which keeps "income missing" visible to the model. Unknown categories
        # become missing too.
        prepare = ColumnTransformer(
            [
                ("numbers", "passthrough", numbers),
                (
                    "categories",
                    OrdinalEncoder(
                        handle_unknown="use_encoded_value", unknown_value=np.nan
                    ),
                    categories,
                ),
            ]
        )
        is_category = [False] * len(numbers) + [True] * len(categories)
        model = HistGradientBoostingClassifier(
            **{"categorical_features": is_category, "random_state": SEED, **params}
        )

    elif family == "random_forest":
        prepare = ColumnTransformer(
            [
                # Median for a missing value, plus a 0/1 column saying it was missing
                (
                    "numbers",
                    SimpleImputer(strategy="median", add_indicator=True),
                    numbers,
                ),
                (
                    "categories",
                    OrdinalEncoder(
                        handle_unknown="use_encoded_value", unknown_value=-1
                    ),
                    categories,
                ),
            ]
        )
        model = RandomForestClassifier(**{"random_state": SEED, **params})

    else:
        raise ValueError(f"unknown family {family!r}; expected one of {FAMILIES}")

    return Pipeline([("prepare", prepare), ("model", model)])


def fit(family: str, train: pd.DataFrame, allowed_years, **params) -> Pipeline:
    """Check the training years, then fit one family on FEATURES -> TARGET."""
    check_train_years(train, allowed_years)
    pipeline = build_pipeline(family, **params)
    return pipeline.fit(train[list(FEATURES)], train[TARGET])


def predict_denial(pipeline: Pipeline, rows: pd.DataFrame) -> np.ndarray:
    """Each row's predicted probability of a Denial."""
    return pipeline.predict_proba(rows[list(FEATURES)])[:, 1]
