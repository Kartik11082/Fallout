import functools
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fallout_ml import models

JURISDICTIONS = ["AA", "BB", "CC", "OT"]
# The real year-end 10-year rates (rates.json), so the rates model has a signal
YEAR_END_RATES = [4.04, 2.25, 3.85, 3.3, 1.89, 1.78, 3.04, 2.17, 2.27, 2.45, 2.4]
YEARS = range(2007, 2018)  # the real panel's years, so every backtest fold exists


@pytest.fixture
def panel() -> pd.DataFrame:
    return make_panel()


def make_panel() -> pd.DataFrame:
    """A made-up mart_ml_state_year: four jurisdictions of different sizes, each
    growing at its own rate, with noise."""
    rng = np.random.default_rng(0)
    rows = []
    for i, jurisdiction in enumerate(JURISDICTIONS):
        size, growth = 1_000 * 10**i, 1 + 0.03 * (i - 1)
        for t, year in enumerate(YEARS):
            value = size * growth**t * rng.uniform(0.9, 1.1)
            rows.append(
                {
                    "year": year,
                    "jurisdiction": jurisdiction,
                    "applications": round(value),
                    "originated_amount_real_000s": value * 150.0,
                    "rate_10y_avg": 3.0,
                    "rate_10y_year_end": YEAR_END_RATES[t],
                }
            )
    return pd.DataFrame(rows)


@pytest.fixture(autouse=True)
def no_job_environment(monkeypatch):
    """Tests run as a laptop does: no code version, no MLflow app, so every run
    logs to a local store inside its own output folder."""
    monkeypatch.delenv("FALLOUT_CODE_VERSION", raising=False)
    monkeypatch.delenv("MLFLOW_TRACKING_URI", raising=False)


@pytest.fixture
def fast_lightgbm(monkeypatch):
    """Three Optuna trials instead of twenty, so a whole backtest takes seconds."""
    fast = functools.partial(models.lightgbm_pooled, trials=3)
    monkeypatch.setitem(models.MODELS, "lightgbm", fast)


# --- A made-up classifier sample, in the layout the hmda_ml DAG unloads ---

SAMPLE_COLUMNS = [
    "year", "row_key", "denied", "state_key",
    "loan_type_code", "loan_purpose_code", "property_type_code", "lien_status_code",
    "owner_occupancy_code", "preapproval_code",
    "loan_amount_real_000s", "income_real_000s", "loan_to_income",
]  # fmt: skip
SAMPLE_YEARS = (2007, 2008)
SAMPLE_ROWS_PER_YEAR = 2_000


@pytest.fixture
def sample() -> pd.DataFrame:
    return make_sample()


def make_sample(years=SAMPLE_YEARS) -> pd.DataFrame:
    """2,000 rows a year. Denials rise with loan-to-income and are more likely for
    loan type 2, so a model has something to learn. About 5% have no income."""
    rng = np.random.default_rng(1)
    frames = []
    for year in years:
        n = SAMPLE_ROWS_PER_YEAR
        income = rng.lognormal(4.3, 0.6, n)
        loan = income * rng.lognormal(0.7, 0.5, n)
        loan_type = rng.choice([1, 2, 3, 4], n, p=[0.7, 0.2, 0.07, 0.03])
        risk = -2.5 + 1.8 * np.log(loan / income) + 0.8 * (loan_type == 2)
        denied = (rng.uniform(size=n) < 1 / (1 + np.exp(-risk))).astype("int32")
        no_income = rng.uniform(size=n) < 0.05
        income[no_income] = np.nan
        frames.append(
            pd.DataFrame(
                {
                    "year": np.int32(year),
                    # Athena's xxhash64 gives 8 bytes, not a number
                    "row_key": [rng.bytes(8) for _ in range(n)],
                    "denied": denied,
                    "state_key": rng.choice(["06", "36", "48", "NA"], n),
                    "loan_type_code": loan_type.astype("int32"),
                    "loan_purpose_code": rng.choice([1, 2, 3], n).astype("int32"),
                    "property_type_code": rng.choice([1, 2, 3], n).astype("int32"),
                    "lien_status_code": rng.choice([1, 2, 3], n).astype("int32"),
                    "owner_occupancy_code": rng.choice([1, 2, 3], n).astype("int32"),
                    "preapproval_code": rng.choice([1, 2, 3], n).astype("int32"),
                    "loan_amount_real_000s": loan,
                    "income_real_000s": income,
                    "loan_to_income": loan / income,
                }
            )
        )
    return pd.concat(frames, ignore_index=True)[SAMPLE_COLUMNS]


def write_sample(folder: Path, sample: pd.DataFrame, files_per_year: int = 3) -> Path:
    """Write `sample` the way UNLOAD does: manifest.json, and per year a folder of
    Parquet files with no extension, the rows spread across them in no order."""
    years = []
    for year, rows in sample.groupby("year"):
        year_folder = folder / f"year={year}"
        year_folder.mkdir(parents=True)
        shuffled = rows.sample(frac=1, random_state=year)
        for i in range(files_per_year):
            part = shuffled.iloc[i::files_per_year]
            pq.write_table(
                pa.Table.from_pandas(part, preserve_index=False),
                year_folder / f"20261208_{i:02d}_part",
            )
        years.append({"year": int(year), "rows": len(rows)})
    manifest = {"columns": list(sample.columns), "years": years}
    (folder / "manifest.json").write_text(json.dumps(manifest))
    return folder
