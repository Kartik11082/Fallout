import numpy as np
import pandas as pd
import pytest

JURISDICTIONS = ["AA", "BB", "CC", "OT"]
# The real year-end 10-year rates (rates.json), so the rates model has a signal
YEAR_END_RATES = [4.04, 2.25, 3.85, 3.3, 1.89, 1.78, 3.04, 2.17, 2.27, 2.45, 2.4]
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
                    "rate_10y_year_end": YEAR_END_RATES[t],
                }
            )
    return pd.DataFrame(rows)
