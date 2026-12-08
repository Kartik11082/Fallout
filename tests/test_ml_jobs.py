import pytest
from hmda.ml_jobs import (
    CODE_VERSION_ENV,
    INPUT_DIR,
    INSTANCE_TYPE,
    MAX_COMMAND_CHARS,
    TRACKING_URI_ENV,
    code_files,
    code_version,
    command,
    folder_input,
    processing_job,
    sample_inputs,
)

ROLE = "arn:aws:iam::123456789012:role/hmda-platform-sagemaker"
SAMPLE = "s3://lake/ml/classifier/sample/"


def _job(**changes) -> dict:
    settings = {
        "name": "hmda-time-fits-20261208-120000",
        "role_arn": ROLE,
        "module": "fallout_ml.time_fits",
        "code_uri": "s3://lake/ml/jobs/code/abc123/",
        "code_version": "abc123",
        "inputs": folder_input(SAMPLE),
        "output_uri": "s3://lake/ml/classifier/timing/hmda-time-fits-20261208-120000/",
        "max_runtime_seconds": 3600,
    }
    return processing_job(**{**settings, **changes})


def _inputs(job: dict) -> dict:
    return {i["InputName"]: i["S3Input"] for i in job["ProcessingInputs"]}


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

    inputs = _inputs(job)
    assert inputs["code"]["S3Uri"] == "s3://lake/ml/jobs/code/abc123/"
    assert inputs["code"]["LocalPath"] == "/opt/ml/processing/code"
    assert inputs["input"]["S3Uri"] == SAMPLE
    assert inputs["input"]["LocalPath"] == INPUT_DIR
    output = job["ProcessingOutputConfig"]["Outputs"][0]["S3Output"]
    assert output["S3Uri"].endswith("/timing/hmda-time-fits-20261208-120000/")
    assert output["S3UploadMode"] == "EndOfJob"


def test_a_job_given_2007_receives_the_manifest_and_2007_only():
    job = _job(inputs=sample_inputs(SAMPLE, [2007]))

    inputs = _inputs(job)
    assert set(inputs) == {"code", "input", "input-1"}
    assert inputs["input"]["S3Uri"] == SAMPLE + "manifest.json"
    assert inputs["input"]["LocalPath"] == INPUT_DIR
    assert inputs["input-1"]["S3Uri"] == SAMPLE + "year=2007/"
    assert inputs["input-1"]["LocalPath"] == INPUT_DIR + "/year=2007"


def test_the_environment_carries_the_code_version_and_the_tracking_uri():
    arn = "arn:aws:sagemaker:us-east-2:123456789012:mlflow-app/app-x"

    assert _job()["Environment"] == {CODE_VERSION_ENV: "abc123"}
    assert _job(tracking_uri=arn)["Environment"][TRACKING_URI_ENV] == arn


def test_extra_arguments_are_added_to_the_command():
    job = _job(module="fallout_ml.tune", args=("--families", "base_rate,logistic"))

    assert job["AppSpecification"]["ContainerEntrypoint"][2].endswith(
        "--output /opt/ml/processing/output --families base_rate,logistic"
    )


@pytest.mark.parametrize("arg", ["a b", "x;rm", "$(id)", "'q'"])
def test_an_argument_that_needs_shell_quoting_is_refused(arg):
    with pytest.raises(ValueError, match="not a plain argument"):
        command("fallout_ml.tune", (arg,))


def test_the_longest_planned_command_fits_sagemakers_limit():
    longest = command("fallout_ml.tune", ("--families", "hist_gradient_boosting"))

    assert len(longest) <= MAX_COMMAND_CHARS


@pytest.mark.parametrize("module", ["os", "fallout_ml.x; rm -rf /", "fallout_ml"])
def test_only_a_fallout_ml_module_can_be_run(module):
    with pytest.raises(ValueError, match="not a fallout_ml module"):
        command(module)


@pytest.mark.parametrize("seconds", [0, 30, 25 * 3600])
def test_a_time_limit_outside_one_minute_to_a_day_is_refused(seconds):
    with pytest.raises(ValueError, match="time limit"):
        _job(max_runtime_seconds=seconds)


def test_an_output_that_is_not_an_s3_folder_is_refused():
    with pytest.raises(ValueError, match="s3:// folder"):
        _job(output_uri="s3://lake/ml/classifier/timing")


def test_an_input_outside_the_input_folder_is_refused():
    with pytest.raises(ValueError, match="must land under"):
        _job(inputs=[(SAMPLE, "/opt/ml/processing/code")])


def test_more_inputs_than_sagemaker_allows_are_refused():
    with pytest.raises(ValueError, match="more than SageMaker's"):
        _job(inputs=sample_inputs(SAMPLE, range(2007, 2018)))


def test_the_code_version_changes_with_any_file_and_not_with_order():
    files = {"fallout_ml/a.py": b"x = 1", "requirements.txt": b"pyarrow==26.0.1"}

    same = code_version(dict(reversed(list(files.items()))))
    changed = code_version({**files, "fallout_ml/a.py": b"x = 2"})

    assert code_version(files) == same
    assert code_version(files) != changed


def test_code_files_are_the_package_and_requirements_with_lf_endings(tmp_path):
    (tmp_path / "fallout_ml").mkdir()
    (tmp_path / "fallout_ml" / "a.py").write_bytes(b"x = 1\r\ny = 2\r\n")
    (tmp_path / "fallout_ml" / "notes.txt").write_bytes(b"not code")
    (tmp_path / "requirements.txt").write_bytes(b"pyarrow==26.0.1\n")

    files = code_files(tmp_path)

    assert files == {
        "fallout_ml/a.py": b"x = 1\ny = 2\n",
        "requirements.txt": b"pyarrow==26.0.1\n",
    }
