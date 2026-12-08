import pytest
from hmda.ml_jobs import (
    INSTANCE_TYPE,
    MAX_COMMAND_CHARS,
    code_version,
    command,
    processing_job,
)

ROLE = "arn:aws:iam::123456789012:role/hmda-platform-sagemaker"


def _job(**changes) -> dict:
    settings = {
        "name": "hmda-time-fits-20261208-120000",
        "role_arn": ROLE,
        "module": "fallout_ml.time_fits",
        "code_uri": "s3://lake/ml/jobs/code/abc123/",
        "input_uri": "s3://lake/ml/classifier/sample/",
        "output_uri": "s3://lake/ml/classifier/timing/hmda-time-fits-20261208-120000/",
        "max_runtime_seconds": 3600,
    }
    return processing_job(**{**settings, **changes})


def test_the_job_runs_the_module_on_the_spec_machine_with_a_time_limit():
    job = _job()

    assert job["ProcessingResources"]["ClusterConfig"]["InstanceType"] == INSTANCE_TYPE
    assert job["StoppingCondition"]["MaxRuntimeInSeconds"] == 3600
    entrypoint = job["AppSpecification"]["ContainerEntrypoint"]
    assert entrypoint[:2] == ["bash", "-c"]
    assert (
        "python -m fallout_ml.time_fits --input /opt/ml/processing/input"
        in entrypoint[2]
    )


def test_the_job_copies_code_and_input_in_and_output_out():
    job = _job()

    inputs = {i["InputName"]: i["S3Input"] for i in job["ProcessingInputs"]}
    assert inputs["code"]["S3Uri"] == "s3://lake/ml/jobs/code/abc123/"
    assert inputs["code"]["LocalPath"] == "/opt/ml/processing/code"
    assert inputs["input"]["S3Uri"] == "s3://lake/ml/classifier/sample/"
    output = job["ProcessingOutputConfig"]["Outputs"][0]["S3Output"]
    assert output["S3Uri"].endswith("/timing/hmda-time-fits-20261208-120000/")
    assert output["S3UploadMode"] == "EndOfJob"


def test_the_command_fits_sagemakers_limit():
    assert len(command("fallout_ml.time_fits")) <= MAX_COMMAND_CHARS


@pytest.mark.parametrize("module", ["os", "fallout_ml.x; rm -rf /", "fallout_ml"])
def test_only_a_fallout_ml_module_can_be_run(module):
    with pytest.raises(ValueError, match="not a fallout_ml module"):
        command(module)


@pytest.mark.parametrize("seconds", [0, 30, 25 * 3600])
def test_a_time_limit_outside_one_minute_to_a_day_is_refused(seconds):
    with pytest.raises(ValueError, match="time limit"):
        _job(max_runtime_seconds=seconds)


def test_a_uri_that_is_not_an_s3_folder_is_refused():
    with pytest.raises(ValueError, match="s3:// folder"):
        _job(input_uri="s3://lake/ml/classifier/sample")


def test_the_code_version_changes_with_any_file_and_not_with_order():
    files = {"fallout_ml/a.py": b"x = 1", "requirements.txt": b"pyarrow==26.0.1"}

    same = code_version(dict(reversed(list(files.items()))))
    changed = code_version({**files, "fallout_ml/a.py": b"x = 2"})

    assert code_version(files) == same
    assert code_version(files) != changed
