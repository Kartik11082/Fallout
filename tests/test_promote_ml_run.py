"""scripts/promote_ml_run.py: which files a laptop run may promote."""

import importlib.util
from pathlib import Path

import pytest
from test_model_export import _classifier_files

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "promote_ml_run.py"
spec = importlib.util.spec_from_file_location("promote_ml_run", SCRIPT)
promote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(promote)

CLASSIFIER = (
    "classifier_drift.parquet",
    "classifier_calibration.parquet",
    "classifier_pool_swap.parquet",
    "model_selection.parquet",
)


def _write(folder: Path, names) -> list[Path]:
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        (folder / name).write_bytes(name.encode())
    return [folder / name for name in names]


def _write_classifier_run(folder: Path) -> None:
    """Result files that pass the site export's checks."""
    folder.mkdir(parents=True, exist_ok=True)
    for name, body in _classifier_files().items():
        (folder / name).write_bytes(body)


def test_a_folder_gives_only_the_files_the_kind_holds(tmp_path):
    _write(tmp_path / "drift", [*CLASSIFIER[:3], "notes.txt"])
    (tmp_path / "drift" / "mlflow").mkdir()

    found = promote.expand("classifier", [tmp_path / "drift"])

    assert sorted(p.name for p in found) == sorted(CLASSIFIER[:3])


def test_a_classifier_run_may_leave_out_the_pool_swap(tmp_path):
    paths = _write(tmp_path, [n for n in CLASSIFIER if "pool_swap" not in n])

    files = promote.check_files("classifier", paths)

    assert sorted(files) == sorted(n for n in CLASSIFIER if "pool_swap" not in n)


def test_a_classifier_run_without_its_trials_is_refused(tmp_path):
    paths = _write(tmp_path, CLASSIFIER[:3])

    with pytest.raises(SystemExit, match="model_selection.parquet"):
        promote.check_files("classifier", paths)


def test_a_file_another_kind_holds_is_refused(tmp_path):
    paths = _write(tmp_path, [*CLASSIFIER, "forecast_scores.parquet"])

    with pytest.raises(SystemExit, match="forecast_scores.parquet"):
        promote.check_files("classifier", paths)


def test_a_dry_run_names_the_run_and_its_folder(tmp_path, capsys):
    _write_classifier_run(tmp_path / "run")

    promote.main(
        ["classifier", str(tmp_path / "run"), "--run-name", "laptop-1", "--dry-run"]
    )

    out = capsys.readouterr().out
    assert "ml/classifier/runs/laptop-1/" in out
    assert '"job": "laptop-1"' in out


def test_a_run_the_site_export_would_refuse_is_never_uploaded(tmp_path):
    _write(tmp_path / "run", CLASSIFIER)  # not Parquet: the export can't read it

    with pytest.raises(SystemExit, match="the site export would refuse this run"):
        promote.main(
            ["classifier", str(tmp_path / "run"), "--run-name", "laptop-1", "--dry-run"]
        )
