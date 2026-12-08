"""Time one fit of each classifier family before the search size is fixed (S4 step 3,
spec section 11).

Takes the same arguments on a laptop and in a SageMaker processing job:
    python -m fallout_ml.time_fits --input <sample folder> --output <folder>

Fits on the training rows of the first cross-validation fold of 2007 (4/5 of the
sample, the size every search fit trains on) and scores that fold's other 1/5.
Each family is fitted at the light and the heavy end of the range its search will
cover, so the search can be sized from its slowest corner. Writes timing.json.
"""

import argparse
import datetime as dt
import json
import os
import platform
import time
from pathlib import Path

import sklearn
from sklearn.metrics import log_loss

from fallout_ml.classifier import TARGET, cv_folds, fit, load_sample, predict_denial

TIMING_NAME = "timing.json"
YEAR = 2007

# The two ends of each family's planned search range (step 4 searches between them).
# Gradient boosting stops early on a 10% validation split, so max_iter is a ceiling.
# The forest grows its trees on all CPUs; gradient boosting uses all CPUs by itself.
SETTINGS = {
    "base_rate": {"only": {}},
    "logistic": {"light": {"C": 0.001}, "heavy": {"C": 100.0}},
    "hist_gradient_boosting": {
        "light": {"learning_rate": 0.3, "max_leaf_nodes": 15, "max_iter": 500,
                  "early_stopping": True},
        "heavy": {"learning_rate": 0.02, "max_leaf_nodes": 255, "max_iter": 500,
                  "early_stopping": True, "min_samples_leaf": 20},
    },
    "random_forest": {
        "light": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 200,
                  "n_jobs": -1},
        "heavy": {"n_estimators": 400, "max_depth": None, "min_samples_leaf": 5,
                  "n_jobs": -1},
    },
}  # fmt: skip


def peak_memory_mb() -> float | None:
    """The process's peak memory so far, on Linux (the job's machine). None elsewhere."""
    try:
        import resource
    except ImportError:  # Windows
        return None
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024  # KB on Linux


# A processing job finds its own settings here
JOB_CONFIG = Path("/opt/ml/config/processingjobconfig.json")


def instance_type() -> str:
    """The SageMaker machine type, or "local" on a laptop."""
    if not JOB_CONFIG.exists():
        return "local"
    config = json.loads(JOB_CONFIG.read_text())
    return config["ProcessingResources"]["ClusterConfig"]["InstanceType"]


def run(sample_folder: Path) -> dict:
    start = time.perf_counter()
    sample = load_sample(sample_folder, [YEAR])
    load_seconds = time.perf_counter() - start

    train_rows, test_rows = cv_folds(sample)[0]
    train, test = sample.iloc[train_rows], sample.iloc[test_rows]

    fits = []
    for family, settings in SETTINGS.items():
        for corner, params in settings.items():
            start = time.perf_counter()
            model = fit(family, train, [YEAR], **params)
            fit_seconds = time.perf_counter() - start

            start = time.perf_counter()
            p = predict_denial(model, test)
            predict_seconds = time.perf_counter() - start

            row = {
                "family": family,
                "corner": corner,
                "params": params,
                "fit_seconds": round(fit_seconds, 2),
                "predict_seconds": round(predict_seconds, 2),
                "peak_memory_mb": peak_memory_mb(),
                "log_loss": round(log_loss(test[TARGET], p), 5),
            }
            if family == "hist_gradient_boosting":
                row["iterations"] = int(model.named_steps["model"].n_iter_)
            print(row, flush=True)
            fits.append(row)

    return {
        "year": YEAR,
        "train_rows": len(train),
        "test_rows": len(test),
        "load_seconds": round(load_seconds, 2),
        "fits": fits,
        "machine": {
            "cpus": os.cpu_count(),
            "platform": platform.platform(),
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "instance_type": instance_type(),
        },
        "generated_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--input", type=Path, required=True, help="the sample folder")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)

    result = run(args.input)

    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / TIMING_NAME).write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
