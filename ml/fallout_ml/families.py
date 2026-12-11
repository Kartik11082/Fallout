"""Experiment B for the families that lost the 2007 search, so the dashboard can show
each one's expected Denial Rate against the actual one, year by year.

    python -m fallout_ml.families --sample <sample folder> \\
        --frozen <frozen_configuration.json> --output <folder>

Each family keeps the best settings it found on 2007 (frozen_configuration.json's
family_bests) and its fixed settings from classifier.SEARCH. As in drift.py's B, the
model for test year t trains on t - 1 only. The chosen family is left out (drift.py
already scores it), and so is the base rate: its prediction is last year's rate.

Writes classifier_families.parquet: one row per family and test year. drift.py's own
files are not touched.
"""

import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path

import pandas as pd

from fallout_ml.classifier import (
    MANIFEST_NAME,
    SEARCH,
    fit,
    load_sample,
    predict_denial,
)
from fallout_ml.drift import (
    BASELINE,
    DRIFT_COLUMNS,
    FIRST_YEAR,
    check_output,
    score_year,
    stamp,
)

FAMILIES_NAME = "classifier_families.parquet"
FAMILIES_COLUMNS = [column for column in DRIFT_COLUMNS if column != "experiment"]


def other_families(frozen: dict) -> dict[str, dict]:
    """{family: settings} for every family but the chosen one and the base rate."""
    return {
        family: {**SEARCH[family]["fixed"], **best["params"]}
        for family, best in sorted(frozen["family_bests"].items())
        if family not in (frozen["family"], BASELINE)
    }


def run(
    folder: Path, years: list[int], families: dict[str, dict]
) -> dict[str, pd.DataFrame]:
    """{family: its yearly rows}. Holds two years in memory at a time."""
    rows = {family: [] for family in families}
    previous = load_sample(folder, [years[0]])
    for year in years[1:]:
        test = load_sample(folder, [year])
        train_year = int(previous["year"].iloc[0])
        for family, settings in families.items():
            model = fit(family, previous, [train_year], **settings)
            row, _ = score_year("B", previous, test, predict_denial(model, test))
            rows[family].append(row)
        print(
            f"{year}: scored {', '.join(families)} (trained on {train_year})",
            flush=True,
        )
        previous = test
    return {
        family: pd.DataFrame(found)[FAMILIES_COLUMNS] for family, found in rows.items()
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--sample", type=Path, required=True, help="the sample folder")
    parser.add_argument(
        "--frozen", type=Path, required=True, help="frozen_configuration.json"
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--generated-at", default=None, help="timestamp to write (default: now, UTC)"
    )
    args = parser.parse_args(argv)
    generated_at = args.generated_at or dt.datetime.now(dt.UTC).isoformat(
        timespec="seconds"
    )

    frozen_body = args.frozen.read_bytes()
    frozen = json.loads(frozen_body)
    manifest_body = (args.sample / MANIFEST_NAME).read_bytes()
    years = sorted(entry["year"] for entry in json.loads(manifest_body)["years"])
    if years[0] != FIRST_YEAR or years != list(range(years[0], years[-1] + 1)):
        raise SystemExit(f"expected years from {FIRST_YEAR} with no gap, got {years}")

    families = other_families(frozen)
    values = {
        "generated_at": generated_at,
        "input_sha256": hashlib.sha256(manifest_body).hexdigest(),
        "frozen_sha256": hashlib.sha256(frozen_body).hexdigest(),
    }
    # Stamped one family at a time: the stamp's family column is the row's own model
    table = pd.concat(
        [
            stamp(frame, family, **values)
            for family, frame in run(args.sample, years, families).items()
        ],
        ignore_index=True,
    )
    check_output(table, FAMILIES_COLUMNS)

    args.output.mkdir(parents=True, exist_ok=True)
    table.to_parquet(args.output / FAMILIES_NAME, index=False)
    print(
        table[
            ["family", "year", "actual_rate", "mean_prediction", "roc_auc"]
        ].to_string()
    )


if __name__ == "__main__":
    main()
