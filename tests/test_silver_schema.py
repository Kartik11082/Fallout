import json
from pathlib import Path

import hmda
import pytest

SCHEMA_FILE = Path(hmda.__file__).parent / "silver_lar.json"
ALLOWED_TYPES = {"string", "int", "decimal(4,2)", "decimal(5,2)", "timestamp"}
LINEAGE = ["source_file", "source_sha256", "ingested_at"]


@pytest.fixture(scope="module")
def schema() -> dict:
    with open(SCHEMA_FILE, encoding="utf-8") as f:
        return json.load(f)


@pytest.fixture(scope="module")
def types(schema) -> dict:
    return {c["name"]: c["type"] for c in schema["columns"]}


def test_45_data_columns_plus_3_lineage(schema):
    names = [c["name"] for c in schema["columns"]]

    assert len(names) == 48
    assert len(set(names)) == 48, "a column name appears twice"


def test_every_type_is_allowed(schema):
    bad = {
        c["name"]: c["type"]
        for c in schema["columns"]
        if c["type"] not in ALLOWED_TYPES
    }

    assert bad == {}


def test_lineage_columns_come_last(schema):
    assert [c["name"] for c in schema["columns"]][-3:] == LINEAGE


def test_year_is_a_partition_key_not_a_column(schema):
    assert schema["partition_keys"] == [{"name": "year", "type": "int"}]
    assert "year" not in {c["name"] for c in schema["columns"]}


@pytest.mark.parametrize(
    ("column", "expected"),
    [
        # Leading zeros or letters (step 1 findings): must stay strings
        ("respondent_id", "string"),
        ("state_code", "string"),
        ("county_code", "string"),
        ("census_tract_number", "string"),
        ("msamd", "string"),
        # Decimal places measured in step 1
        ("rate_spread", "decimal(4,2)"),
        ("minority_population", "decimal(5,2)"),
        ("tract_to_msamd_income", "decimal(5,2)"),
        # A code column and the lineage timestamp
        ("action_taken", "int"),
        ("ingested_at", "timestamp"),
    ],
)
def test_pinned_types(types, column, expected):
    assert types[column] == expected
