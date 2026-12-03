import copy
import json

import pytest
from hmda.export import (
    EXPORTS,
    FUNNEL_COLUMNS,
    count_sql,
    export_marts,
    select_sql,
)


def _funnel(lar, apps, decided, orig, denials, amount) -> dict:
    """One mart row's funnel columns. Only the six additive ones carry real numbers."""
    row = dict.fromkeys(FUNNEL_COLUMNS, 0)
    row.update(
        lar_records=lar,
        applications=apps,
        decided_applications=decided,
        originations=orig,
        denials=denials,
        originated_amount_000s=amount,
        denial_rate=denials / decided,
        approval_rate=1 - denials / decided,
        origination_rate=orig / apps,
        preapproval_application_denial_rate=None,  # NULL: no decided preapproval rows
    )
    return row


def _tables() -> dict[str, list[dict]]:
    """Fake Gold for 2017: 100 records split over two states and two loan mixes."""
    return {
        "mart_yearly_funnel": [{"year": 2017, **_funnel(100, 80, 60, 50, 5, 5000)}],
        "mart_state_year": [
            {
                "year": 2017,
                "state_key": "06",
                "state_abbr": "CA",
                "state_name": "California",
                **_funnel(60, 48, 36, 30, 3, 3000),
            },
            {  # the Unknown row stays, so states add up to the nation
                "year": 2017,
                "state_key": "NA",
                "state_abbr": None,
                "state_name": "Unknown",
                **_funnel(40, 32, 24, 20, 2, 2000),
            },
        ],
        "mart_loan_mix": [
            {
                "year": 2017,
                "loan_type_code": 1,
                "loan_purpose_code": 1,
                "loan_type_label": "Conventional",
                "is_government_backed": False,
                "loan_purpose_label": "Home purchase",
                **_funnel(70, 56, 42, 35, 3, 3500),
            },
            {
                "year": 2017,
                "loan_type_code": 2,
                "loan_purpose_code": 3,
                "loan_type_label": "FHA",
                "is_government_backed": True,
                "loan_purpose_label": "Refinancing",
                **_funnel(30, 24, 18, 15, 2, 1500),
            },
        ],
        "story_eras": [
            {
                "floor_year": None,
                "floor_origination_rate": None,
                "recovery_year": None,
                "crisis_window_years_loaded": 0,
            }
        ],
    }


def _fetch(tables: dict, counts: dict | None = None):
    """A fake query function: finds the table named in the SQL."""
    counts = counts or {}

    def fetch(sql: str) -> list[dict]:
        table = next(t for t in tables if f"hmda_gold.{t}" in sql)
        if "COUNT(*)" in sql:
            return [{"n": counts.get(table, len(tables[table]))}]
        return copy.deepcopy(tables[table])

    return fetch


def test_returns_one_json_file_per_mart():
    files = export_marts(_fetch(_tables()))
    assert set(files) == {
        "yearly.json",
        "state_year.json",
        "loan_mix.json",
        "eras.json",
    }


def test_envelope_and_years_loaded():
    doc = json.loads(export_marts(_fetch(_tables()))["state_year.json"])
    assert doc["schema_version"] == 1
    assert doc["table"] == "mart_state_year"
    assert doc["years_loaded"] == [2017]
    assert len(doc["rows"]) == 2
    assert (
        "generated_at" not in doc
    )  # lives in meta.json, so reruns give the same bytes


def test_same_data_gives_identical_bytes():
    assert export_marts(_fetch(_tables())) == export_marts(_fetch(_tables()))


def test_null_becomes_json_null_and_keeps_column_names():
    doc = json.loads(export_marts(_fetch(_tables()))["yearly.json"])
    assert doc["rows"][0]["preapproval_application_denial_rate"] is None
    assert doc["rows"][0]["origination_rate"] == pytest.approx(50 / 80)


def test_eras_with_no_crisis_years_is_one_row_of_nulls():
    doc = json.loads(export_marts(_fetch(_tables()))["eras.json"])
    assert doc["rows"] == [
        {
            "floor_year": None,
            "floor_origination_rate": None,
            "recovery_year": None,
            "crisis_window_years_loaded": 0,
        }
    ]


def test_nan_is_refused():
    tables = _tables()
    tables["mart_yearly_funnel"][0]["denial_rate"] = float("nan")
    with pytest.raises(ValueError):
        export_marts(_fetch(tables))


def test_lost_row_is_caught_by_the_count_check():
    with pytest.raises(ValueError, match="read 2 rows, but COUNT"):
        export_marts(_fetch(_tables(), counts={"mart_state_year": 3}))


def test_states_that_do_not_add_up_are_caught():
    tables = _tables()
    tables["mart_state_year"][0]["applications"] = 47  # one application vanished
    with pytest.raises(ValueError, match=r"state_year 2017 applications: .* 79"):
        export_marts(_fetch(tables))


def test_loan_mix_that_does_not_add_up_is_caught():
    tables = _tables()
    tables["mart_loan_mix"][1]["originated_amount_000s"] = 1
    with pytest.raises(ValueError, match="loan_mix 2017 originated_amount_000s"):
        export_marts(_fetch(tables))


def test_a_year_missing_from_the_breakdown_is_caught():
    tables = _tables()
    tables["mart_yearly_funnel"].append({"year": 2016, **_funnel(10, 8, 6, 5, 1, 500)})
    with pytest.raises(ValueError, match="years"):
        export_marts(_fetch(tables))


def test_null_dollars_count_as_zero_when_adding_up():
    tables = _tables()
    for table in ("mart_yearly_funnel", "mart_state_year", "mart_loan_mix"):
        for row in tables[table]:
            row["originated_amount_000s"] = None
    export_marts(_fetch(tables))  # no error


def test_a_lost_column_is_caught():
    tables = _tables()
    del tables["mart_loan_mix"][0]["is_government_backed"]
    with pytest.raises(ValueError, match="is_government_backed"):
        export_marts(_fetch(tables))


def test_an_empty_mart_is_refused():
    tables = _tables()
    tables["mart_yearly_funnel"] = []
    with pytest.raises(ValueError, match="is empty"):
        export_marts(_fetch(tables))


def test_every_query_reads_gold_and_has_a_fixed_order():
    for spec in EXPORTS:
        assert select_sql(spec).startswith(f"SELECT * FROM hmda_gold.{spec.table} ")
        assert "ORDER BY" in select_sql(spec)
        assert count_sql(spec) == f"SELECT COUNT(*) AS n FROM hmda_gold.{spec.table}"
