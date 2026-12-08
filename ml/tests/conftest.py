import numpy as np
import pandas as pd
import pytest

JURISDICTIONS = ["AA", "BB", "CC", "OT"]
YEARS = range(2007, 2018)  # the real panel's years, so every backtest fold exists


@pytest.fixture
def panel() -> pd.DataFrame:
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
                }
            )
    return pd.DataFrame(rows)
