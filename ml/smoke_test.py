"""Check that the ML libraries load and that a job can read and write files.

Takes the same arguments on a laptop and in a SageMaker processing job:
    python smoke_test.py --input <folder of CSVs> --output <folder>
"""

import argparse
import json
import platform
from importlib.metadata import version
from pathlib import Path

# A library that installed badly fails here, so importing each one is the test
import fairlearn.metrics  # noqa: F401
import lightgbm  # noqa: F401
import mlforecast  # noqa: F401
import pandas as pd
import sklearn  # noqa: F401
import statsforecast  # noqa: F401

PACKAGES = [
    "numpy",
    "pandas",
    "scikit-learn",
    "fairlearn",
    "statsforecast",
    "mlforecast",
    "lightgbm",
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    rows = {
        path.name: len(pd.read_csv(path)) for path in sorted(args.input.glob("*.csv"))
    }
    if not rows:
        raise SystemExit(f"No CSV files in {args.input}")

    result = {
        "python": platform.python_version(),
        "packages": {name: version(name) for name in PACKAGES},
        "rows_read": rows,
    }
    report = json.dumps(result, indent=2)

    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "result.json").write_text(report)
    print(report)


if __name__ == "__main__":
    main()
