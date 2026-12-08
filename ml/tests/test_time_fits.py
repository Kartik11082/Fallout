"""The timing script runs end to end on the made-up sample, as it will in the job."""

import json

from conftest import write_sample
from fallout_ml import time_fits


def test_writes_one_timing_row_per_family_and_corner(sample, tmp_path):
    folder = write_sample(tmp_path / "sample", sample)

    time_fits.main(["--input", str(folder), "--output", str(tmp_path / "out")])

    result = json.loads((tmp_path / "out" / time_fits.TIMING_NAME).read_text())
    corners = [(row["family"], row["corner"]) for row in result["fits"]]
    assert corners == [
        (family, corner)
        for family, settings in time_fits.SETTINGS.items()
        for corner in settings
    ]
    assert result["train_rows"] + result["test_rows"] == 2_000
    assert result["machine"]["instance_type"] == "local"
    assert all(row["fit_seconds"] >= 0 for row in result["fits"])
