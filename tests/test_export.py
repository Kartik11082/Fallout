import copy
import csv
import datetime as dt
import io
import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from hmda.athena import QueryResult
from hmda.export import (
    EXPORTS,
    FUNNEL_COLUMNS,
    MartExport,
    check_parquet,
    count_sql,
    export_marts,
    select_sql,
    to_csv,
    to_parquet,
)

# Athena types for the fake marts' columns; anything not named here is a double
TYPES = {
    "year": "integer",
    "state_key": "varchar",
    "state_abbr": "varchar",
    "state_name": "varchar",
    "loan_type_code": "integer",
    "loan_purpose_code": "integer",
    "loan_type_label": "varchar",
    "is_government_backed": "boolean",
    "loan_purpose_label": "varchar",
    "income_band": "varchar",
    "loan_band": "varchar",
    "row_kind": "varchar",
    "parent_lender_name": "varchar",
    "first_observation_date": "date",
    **{c: "bigint" for c in FUNNEL_COLUMNS if not c.endswith(("rate", "real_000s"))},
    **{
        c: "integer"
        for c in (
            "trough_year",
            "dollar_recovery_year",
            "base_year",
            "income_band_order",
            "loan_band_order",
            "row_order",
        )
    },
}


def _funnel(lar, apps, decided, orig, denials, amount) -> dict:
    """One mart row's funnel columns. Only the additive ones carry real numbers."""
    row = dict.fromkeys(FUNNEL_COLUMNS, 0)
    row.update(
        lar_records=lar,
        applications=apps,
        decided_applications=decided,
        originations=orig,
        denials=denials,
        originated_amount_000s=amount,
        originated_amount_real_000s=amount * 1.1,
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
        "mart_state_loan_mix": [
            {
                "year": 2017,
                "state_key": "06",
                "state_abbr": "CA",
                "state_name": "California",
                "loan_type_code": 1,
                "loan_purpose_code": 1,
                "loan_type_label": "Conventional",
                "is_government_backed": False,
                "loan_purpose_label": "Home purchase",
                **_funnel(60, 48, 36, 30, 3, 3000),
            },
            {
                "year": 2017,
                "state_key": "NA",
                "state_abbr": None,
                "state_name": "Unknown",
                "loan_type_code": 2,
                "loan_purpose_code": 3,
                "loan_type_label": "FHA",
                "is_government_backed": True,
                "loan_purpose_label": "Refinancing",
                **_funnel(40, 32, 24, 20, 2, 2000),
            },
        ],
        "story_eras": [
            {
                "trough_year": None,
                "dollar_recovery_year": None,  # all NULL: Parquet still needs a type
                "volume_recovery": None,
            }
        ],
        "mart_rates_year": [
            {
                "year": 2017,
                "rate_10y_avg": 2.33,
                "rate_10y_year_end": 2.4,
                "rate_10y_yoy_change": None,
                "first_observation_date": "2017-01-03",
            }
        ],
        "mart_cpi_year": [
            {
                "year": 2017,
                "cpi_avg": 245.12,
                "base_year": 2017,
                "factor_to_base_year": 1.0,
            }
        ],
        "mart_applicant_profile": [
            {
                "year": 2017,
                "income_band_order": 2,
                "income_band": "$50k–75k",  # en dash: must survive UTF-8
                "loan_band_order": 0,
                "loan_band": "Not reported",
                "applications": 80,
                "denial_rate": 0.1,
                "loan_to_income": None,
            }
        ],
        "mart_lender_concentration": [
            {
                "year": 2017,
                "row_order": 1,
                "row_kind": "ranked",
                "parent_lender_name": 'WELLS FARGO, "N.A."',  # comma and quotes
                "applications": 80,
                "application_share": 1.0,
                "cumulative_application_share": 1.0,
            }
        ],
        "mart_denial_decomposition": [
            {
                "year": 2017,
                "loan_type_code": 1,
                "loan_purpose_code": 1,
                "denial_rate": 0.1,
                "mix_effect": -0.00001,
                "within_effect": 0.0,
            }
        ],
    }


def _result(rows: list[dict]) -> QueryResult:
    columns = (
        tuple((name, TYPES.get(name, "double")) for name in rows[0]) if rows else ()
    )
    return QueryResult(columns, copy.deepcopy(rows))


def _fetch(tables: dict, counts: dict | None = None):
    """A fake query function: finds the table named in the SQL."""
    counts = counts or {}

    def fetch(sql: str) -> QueryResult:
        table = next(t for t in tables if f"hmda_gold.{t} " in sql + " ")
        if "COUNT(*)" in sql:
            n = counts.get(table, len(tables[table]))
            return QueryResult((("n", "bigint"),), [{"n": n}])
        return _result(tables[table])

    return fetch


def _json(files, name):
    return json.loads(files[f"data/{name}"])


def _csv(files, table):
    return list(csv.reader(io.StringIO(files[f"exports/csv/{table}.csv"].decode())))


def _parquet(files, table):
    return pq.read_table(io.BytesIO(files[f"data/parquet/{table}.parquet"]))


# ---------- which files ----------


def test_json_for_the_page_parquet_for_ask_csv_for_every_mart():
    files = export_marts(_fetch(_tables()))
    assert {p for p in files if p.endswith(".json")} == {
        "data/yearly.json",
        "data/state_year.json",
        "data/loan_mix.json",
        "data/state_loan_mix.json",
        "data/eras.json",
        "data/rates.json",
        "data/cpi.json",
        "data/applicant_profile.json",
        "data/lender_concentration.json",
        "data/denial_decomposition.json",
    }
    assert {p for p in files if p.endswith(".parquet")} == {
        "data/parquet/mart_yearly_funnel.parquet",
        "data/parquet/mart_state_year.parquet",
        "data/parquet/mart_loan_mix.parquet",
        "data/parquet/mart_state_loan_mix.parquet",
    }
    assert {p for p in files if p.endswith(".csv")} == {
        f"exports/csv/{spec.table}.csv" for spec in EXPORTS
    }
    assert len(EXPORTS) == 10


def test_same_data_gives_identical_bytes():
    assert export_marts(_fetch(_tables())) == export_marts(_fetch(_tables()))


def test_every_mart_is_read_once():
    calls = []
    fetch = _fetch(_tables())
    export_marts(lambda sql: calls.append(sql) or fetch(sql))
    selects = [sql for sql in calls if sql.startswith("SELECT *")]
    assert len(selects) == len(set(selects)) == len(EXPORTS)


# ---------- JSON ----------


def test_envelope_and_years_loaded():
    doc = _json(export_marts(_fetch(_tables())), "state_year.json")
    assert doc["schema_version"] == 1
    assert doc["table"] == "mart_state_year"
    assert doc["years_loaded"] == [2017]
    assert len(doc["rows"]) == 2
    assert "generated_at" not in doc  # lives in meta.json, so reruns give same bytes


def test_null_becomes_json_null_and_keeps_column_names():
    doc = _json(export_marts(_fetch(_tables())), "yearly.json")
    assert doc["rows"][0]["preapproval_application_denial_rate"] is None
    assert doc["rows"][0]["origination_rate"] == pytest.approx(50 / 80)


def test_eras_keeps_its_nulls():
    doc = _json(export_marts(_fetch(_tables())), "eras.json")
    assert doc["rows"] == _tables()["story_eras"]


def test_state_loan_mix_json_holds_only_the_columns_the_page_reads():
    doc = _json(export_marts(_fetch(_tables())), "state_loan_mix.json")
    assert doc["rows"][0] == {
        "year": 2017,
        "state_key": "06",
        "loan_purpose_code": 1,
        "is_government_backed": False,
        "originations": 30,
        "originated_amount_real_000s": pytest.approx(3300),
    }


def test_state_loan_mix_parquet_and_csv_keep_every_column():
    files = export_marts(_fetch(_tables()))
    mart = _tables()["mart_state_loan_mix"]
    assert _parquet(files, "mart_state_loan_mix").to_pylist() == mart
    assert _csv(files, "mart_state_loan_mix")[0] == list(mart[0])


# ---------- CSV ----------


def test_csv_header_and_values_in_mart_order():
    rows = _csv(export_marts(_fetch(_tables())), "mart_state_year")
    assert rows[0] == list(_tables()["mart_state_year"][0])
    unknown = dict(zip(rows[0], rows[2], strict=True))
    assert unknown["state_key"] == "NA"  # text, not a missing token
    assert unknown["state_abbr"] == ""  # NULL is an empty field
    assert unknown["preapproval_application_denial_rate"] == ""


def test_csv_booleans_floats_and_quoting():
    files = export_marts(_fetch(_tables()))
    mix = _csv(files, "mart_loan_mix")
    assert [dict(zip(mix[0], r))["is_government_backed"] for r in mix[1:]] == [
        "false",
        "true",
    ]
    lender = dict(zip(*_csv(files, "mart_lender_concentration"), strict=True))
    assert lender["parent_lender_name"] == 'WELLS FARGO, "N.A."'
    rates = dict(zip(*_csv(files, "mart_rates_year"), strict=True))
    assert rates["rate_10y_avg"] == "2.33"  # shortest text that reads back exactly


def test_csv_is_utf8_without_a_bom():
    body = export_marts(_fetch(_tables()))["exports/csv/mart_applicant_profile.csv"]
    assert not body.startswith(b"\xef\xbb\xbf")
    assert "$50k–75k" in body.decode("utf-8")
    assert b"\r\n" not in body


def test_csv_double_round_trips():
    value = 2451964934.448675
    body = to_csv(QueryResult((("x", "double"),), [{"x": value}]))
    assert float(body.decode().splitlines()[1]) == value


# ---------- Parquet ----------


def test_parquet_types_come_from_athena():
    schema = _parquet(export_marts(_fetch(_tables())), "mart_loan_mix").schema
    assert schema.field("year").type == pa.int32()
    assert schema.field("applications").type == pa.int64()
    assert schema.field("is_government_backed").type == pa.bool_()
    assert schema.field("denial_rate").type == pa.float64()
    assert schema.field("loan_type_label").type == pa.string()


def test_parquet_values_and_nulls_match_the_mart():
    table = _parquet(export_marts(_fetch(_tables())), "mart_state_year")
    assert table.to_pylist() == _tables()["mart_state_year"]


def test_an_all_null_column_keeps_its_type_in_parquet():
    spec = MartExport("story_eras", "1", ())
    result = QueryResult(
        (("dollar_recovery_year", "integer"),), [{"dollar_recovery_year": None}]
    )
    table = pq.read_table(io.BytesIO(to_parquet(spec, result)))
    assert table.schema.field("dollar_recovery_year").type == pa.int32()


def test_a_date_becomes_a_parquet_date():
    spec = MartExport("mart_rates_year", "year", ())
    result = QueryResult(
        (("first_observation_date", "date"),),
        [{"first_observation_date": "2017-01-03"}, {"first_observation_date": None}],
    )
    table = pq.read_table(io.BytesIO(to_parquet(spec, result)))
    assert table.schema.field("first_observation_date").type == pa.date32()
    assert table.column(0).to_pylist() == [dt.date(2017, 1, 3), None]


def test_an_athena_type_without_a_parquet_type_is_refused():
    spec = MartExport("t", "1", ())
    result = QueryResult((("amount", "decimal(10,2)"),), [{"amount": 1.5}])
    with pytest.raises(ValueError, match="no Parquet type"):
        to_parquet(spec, result)


def test_parquet_read_back_catches_different_values():
    spec = MartExport("t", "1", ())
    written = QueryResult((("x", "bigint"),), [{"x": 1}])
    claimed = QueryResult((("x", "bigint"),), [{"x": 2}])
    with pytest.raises(ValueError, match="values read back"):
        check_parquet(spec, claimed, to_parquet(spec, written))


# ---------- checks ----------


@pytest.mark.parametrize("table", ["mart_yearly_funnel", "mart_lender_concentration"])
@pytest.mark.parametrize("bad", [float("nan"), float("inf")])
def test_nan_and_infinity_are_refused_in_every_mart(table, bad):
    tables = _tables()
    column = "denial_rate" if table == "mart_yearly_funnel" else "application_share"
    tables[table][0][column] = bad
    with pytest.raises(ValueError, match=f"{table}.{column}"):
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


def test_state_loan_mix_that_does_not_add_up_is_caught():
    tables = _tables()
    tables["mart_state_loan_mix"][0]["denials"] = 4  # one denial too many
    with pytest.raises(ValueError, match="state_loan_mix 2017 denials"):
        export_marts(_fetch(tables))


def test_real_dollars_add_up_within_float_rounding():
    tables = _tables()
    tables["mart_state_year"][0]["originated_amount_real_000s"] *= 1 + 1e-13
    export_marts(_fetch(tables))  # last-bit differences pass


def test_real_dollars_that_do_not_add_up_are_caught():
    tables = _tables()
    tables["mart_state_year"][0]["originated_amount_real_000s"] += 1
    with pytest.raises(ValueError, match="state_year 2017 originated_amount_real_000s"):
        export_marts(_fetch(tables))


def test_a_year_missing_from_the_breakdown_is_caught():
    tables = _tables()
    tables["mart_yearly_funnel"].append({"year": 2016, **_funnel(10, 8, 6, 5, 1, 500)})
    with pytest.raises(ValueError, match="years"):
        export_marts(_fetch(tables))


def test_null_dollars_count_as_zero_when_adding_up():
    tables = _tables()
    for table in (
        "mart_yearly_funnel",
        "mart_state_year",
        "mart_loan_mix",
        "mart_state_loan_mix",
    ):
        for row in tables[table]:
            row["originated_amount_000s"] = None
            row["originated_amount_real_000s"] = None
    export_marts(_fetch(tables))  # no error


def test_a_lost_column_is_caught():
    tables = _tables()
    del tables["mart_loan_mix"][0]["is_government_backed"]
    with pytest.raises(ValueError, match="is_government_backed"):
        export_marts(_fetch(tables))


def test_a_lost_column_in_a_new_mart_is_caught():
    tables = _tables()
    del tables["mart_denial_decomposition"][0]["mix_effect"]
    with pytest.raises(ValueError, match="mix_effect"):
        export_marts(_fetch(tables))


def test_an_empty_mart_is_refused():
    tables = _tables()
    tables["mart_cpi_year"] = []
    with pytest.raises(ValueError, match="mart_cpi_year is empty"):
        export_marts(_fetch(tables))


def test_every_query_reads_gold_and_has_a_fixed_order():
    for spec in EXPORTS:
        assert select_sql(spec).startswith(f"SELECT * FROM hmda_gold.{spec.table} ")
        assert "ORDER BY" in select_sql(spec)
        assert count_sql(spec) == f"SELECT COUNT(*) AS n FROM hmda_gold.{spec.table}"
