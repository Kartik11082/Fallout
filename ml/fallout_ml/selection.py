"""Choose the Frozen Configuration from the tuning results (S4 step 4, spec 7.5).

    python -m fallout_ml.selection --input <folder> --output <folder>

Reads every model_selection_<family>.parquet under --input (in any subfolder, so
the three tuning jobs' output folders can be downloaded side by side) and applies
the rule:

1. Each family's best candidate is its lowest mean log loss.
2. The family with the lowest best wins. Log losses that are equal when rounded to
   TIE_DECIMALS places count as a tie, and a tie goes to the simpler family, in the
   order of SIMPLICITY.
3. The base rate is the floor: it is the simplest family, so a family that doesn't
   beat it can't win.

All four families must be present and must have been scored on the same sample,
folds and seed. Writes frozen_configuration.json (the winner and its settings, which
experiments A and B use unchanged) and model_selection.parquet (every candidate,
the family bests and the winner marked) for the dashboard's "how the model was
chosen" panel.
"""

import argparse
import datetime as dt
import json
from pathlib import Path

import pandas as pd

from fallout_ml import tracking
from fallout_ml.classifier import FAMILIES
from fallout_ml.tune import BASELINE, selection_name

# Simplest first: no settings; one linear model; boosted trees, which stop early; a
# forest of up to 400 deep trees
SIMPLICITY = ("base_rate", "logistic", "hist_gradient_boosting", "random_forest")
TIE_DECIMALS = 4  # log losses equal to 4 places are a tie

FROZEN_NAME = "frozen_configuration.json"
SELECTION_NAME = "model_selection.parquet"

# Every family must have been scored on the same thing
SAME_FOR_ALL = ("train_years", "rows", "folds", "seed")


def read_trials(folder: Path) -> pd.DataFrame:
    """Every candidate of every family found under `folder`, checked to be comparable."""
    # A run without the MLflow app keeps a copy of each file in <output>/mlflow/
    paths = sorted(
        path
        for path in Path(folder).rglob("model_selection_*.parquet")
        if "mlflow" not in path.relative_to(folder).parts
    )
    tables = [pd.read_parquet(path) for path in paths]
    families = []
    for path, table in zip(paths, tables, strict=True):
        names = list(table["family"].unique())
        if len(names) != 1 or path.name != selection_name(names[0]):
            raise ValueError(f"{path} must hold one family, the one in its name")
        families.append(names[0])
    repeated = sorted({f for f in families if families.count(f) > 1})
    if repeated:
        raise ValueError(f"more than one result file for {repeated} under {folder}")
    missing = sorted(set(FAMILIES) - set(families))
    if missing:
        raise ValueError(f"no tuning results for {missing} under {folder}")

    trials = pd.concat(tables, ignore_index=True)
    for column in SAME_FOR_ALL:
        values = sorted(trials[column].astype(str).unique())
        if len(values) != 1:
            raise ValueError(f"families were tuned on different {column}: {values}")
    return trials


def choose(trials: pd.DataFrame) -> pd.Series:
    """The winning candidate: each family's best, then the lowest, ties to the simpler."""
    bests = trials.loc[trials.groupby("family")["mean_log_loss"].idxmin()]
    bests = bests.assign(
        rounded=bests["mean_log_loss"].round(TIE_DECIMALS),
        simplicity=bests["family"].map(SIMPLICITY.index),
    )
    return bests.sort_values(["rounded", "simplicity"]).iloc[0]


def frozen_configuration(
    trials: pd.DataFrame, winner: pd.Series, generated_at: str
) -> dict:
    bests = trials.loc[trials.groupby("family")["mean_log_loss"].idxmin()]
    return {
        "family": winner["family"],
        # build_pipeline(family, **fixed_params, **params) rebuilds the tuned model
        "fixed_params": json.loads(winner["fixed_params"]),
        "params": json.loads(winner["params"]),
        "mean_log_loss": float(winner["mean_log_loss"]),
        "std_log_loss": float(winner["std_log_loss"]),
        "baseline": BASELINE,
        "baseline_log_loss": float(
            bests.loc[bests["family"] == BASELINE, "mean_log_loss"].iloc[0]
        ),
        "family_bests": {
            row.family: {
                "mean_log_loss": float(row.mean_log_loss),
                "params": json.loads(row.params),
                "candidates": int((trials["family"] == row.family).sum()),
                "code_version": row.code_version,
            }
            for row in bests.sort_values("family").itertuples()
        },
        "rule": {
            "score": "mean log loss over the folds, lowest wins",
            "tie_decimals": TIE_DECIMALS,
            "simplest_first": list(SIMPLICITY),
        },
        "train_years": [int(y) for y in str(winner["train_years"]).split(",")],
        "rows": int(winner["rows"]),
        "folds": int(winner["folds"]),
        "seed": int(winner["seed"]),
        "code_version": tracking.code_version(),
        "generated_at": generated_at,
    }


def mark(trials: pd.DataFrame, winner: pd.Series) -> pd.DataFrame:
    """The trials with each family's best and the winner marked."""
    best_index = trials.groupby("family")["mean_log_loss"].idxmin()
    return trials.assign(
        best_in_family=trials.index.isin(best_index),
        chosen=(trials["family"] == winner["family"])
        & (trials["candidate"] == winner["candidate"]),
    ).sort_values(["family", "candidate"], ignore_index=True)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--input", type=Path, required=True, help="folder holding the tuning results"
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--generated-at", default=None, help="timestamp to write (default: now, UTC)"
    )
    args = parser.parse_args(argv)
    generated_at = args.generated_at or dt.datetime.now(dt.UTC).isoformat(
        timespec="seconds"
    )

    trials = read_trials(args.input)
    winner = choose(trials)
    frozen = frozen_configuration(trials, winner, generated_at)

    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / FROZEN_NAME).write_text(json.dumps(frozen, indent=2))
    mark(trials, winner).to_parquet(args.output / SELECTION_NAME, index=False)
    print(json.dumps(frozen, indent=2))


if __name__ == "__main__":
    main()
