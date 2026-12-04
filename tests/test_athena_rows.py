import pytest
from hmda.athena import _convert_cell, run_query, run_query_rows, run_query_typed


class FakeAthena:
    """Stands in for boto3's Athena client: no AWS, no network."""

    def __init__(self, pages, columns, final_state="SUCCEEDED", poll_state=None):
        self.pages = pages  # each page is a list of rows; each row a list of cells
        self.columns = columns  # [(name, athena_type), ...]
        self.final_state = final_state
        self.poll_state = poll_state or final_state
        self.stopped = False

    def start_query_execution(self, **kwargs):
        return {"QueryExecutionId": "q-1"}

    def get_query_execution(self, QueryExecutionId):
        status = {"State": self.poll_state, "StateChangeReason": "syntax error"}
        return {"QueryExecution": {"Status": status}}

    def stop_query_execution(self, QueryExecutionId):
        self.stopped = True

    def _page(self, index):
        rows = [{"Data": cells} for cells in self.pages[index]]
        info = [{"Name": n, "Type": t} for n, t in self.columns]
        return {"ResultSet": {"Rows": rows, "ResultSetMetadata": {"ColumnInfo": info}}}

    def get_query_results(self, QueryExecutionId):
        return self._page(0)

    def get_paginator(self, name):
        assert name == "get_query_results"
        fake = self

        class Paginator:
            def paginate(self, QueryExecutionId):
                return [fake._page(i) for i in range(len(fake.pages))]

        return Paginator()


def _cell(value):
    """A cell as Athena sends it: a NULL has no VarCharValue key."""
    return {} if value is None else {"VarCharValue": value}


HEADER = [_cell("year"), _cell("state"), _cell("denial_rate")]
COLUMNS = [("year", "integer"), ("state", "varchar"), ("denial_rate", "double")]


def test_two_pages_keep_every_row_and_drop_only_the_header():
    fake = FakeAthena(
        pages=[
            [HEADER, [_cell("2017"), _cell("06"), _cell("0.2")]],
            [[_cell("2017"), _cell("12"), _cell("0.3")]],  # page 2 has no header
        ],
        columns=COLUMNS,
    )
    rows = run_query_rows("select 1", "db", "wg", athena=fake)
    assert [r["state"] for r in rows] == ["06", "12"]


def test_types_come_from_the_columns_and_text_keeps_leading_zeros():
    fake = FakeAthena(
        pages=[[HEADER, [_cell("2017"), _cell("06"), _cell("0.206")]]],
        columns=COLUMNS,
    )
    row = run_query_rows("select 1", "db", "wg", athena=fake)[0]
    assert row == {"year": 2017, "state": "06", "denial_rate": 0.206}
    assert isinstance(row["year"], int)


def test_null_cell_becomes_none():
    fake = FakeAthena(
        pages=[[HEADER, [_cell("2017"), _cell("NA"), _cell(None)]]], columns=COLUMNS
    )
    assert run_query_rows("select 1", "db", "wg", athena=fake)[0]["denial_rate"] is None


def test_header_only_result_is_an_empty_list():
    fake = FakeAthena(pages=[[HEADER]], columns=COLUMNS)
    assert run_query_rows("select 1", "db", "wg", athena=fake) == []


def test_failed_query_raises_with_the_reason():
    fake = FakeAthena(pages=[[HEADER]], columns=COLUMNS, final_state="FAILED")
    with pytest.raises(RuntimeError, match="FAILED: syntax error"):
        run_query_rows("select 1", "db", "wg", athena=fake)


def test_timeout_stops_the_query():
    fake = FakeAthena(
        pages=[[HEADER]], columns=COLUMNS, final_state="SUCCEEDED", poll_state="RUNNING"
    )
    with pytest.raises(TimeoutError):
        run_query_rows("select 1", "db", "wg", timeout_s=-1, athena=fake)
    assert fake.stopped


def test_run_query_still_returns_only_the_first_row_as_text():
    # Guards the refactor: the old helper behaves exactly as before
    fake = FakeAthena(
        pages=[[[_cell("n")], [_cell("5986659")], [_cell("999")]]],
        columns=[("n", "bigint")],
    )
    assert run_query("select 1", "db", "wg", athena=fake) == {"n": "5986659"}


def test_run_query_with_no_data_row_raises():
    fake = FakeAthena(pages=[[[_cell("n")]]], columns=[("n", "bigint")])
    with pytest.raises(RuntimeError, match="returned no rows"):
        run_query("select 1", "db", "wg", athena=fake)


@pytest.mark.parametrize(
    ("value", "athena_type", "expected"),
    [
        ("12056034", "bigint", 12056034),
        ("0.206", "double", 0.206),
        ("1.5", "decimal", 1.5),
        ("true", "boolean", True),
        ("false", "boolean", False),
        ("2017-12-31", "date", "2017-12-31"),
        (None, "bigint", None),
    ],
)
def test_convert_cell(value, athena_type, expected):
    assert _convert_cell(value, athena_type) == expected


def test_typed_result_keeps_the_column_types_even_with_no_rows():
    fake = FakeAthena(pages=[[HEADER]], columns=COLUMNS)
    result = run_query_typed("select 1", "db", "wg", athena=fake)
    assert result.columns == tuple(COLUMNS)
    assert result.rows == []


def test_typed_result_rows_match_run_query_rows():
    fake = FakeAthena(
        pages=[[HEADER, [_cell("2017"), _cell("06"), _cell(None)]]], columns=COLUMNS
    )
    assert run_query_typed("select 1", "db", "wg", athena=fake).rows == run_query_rows(
        "select 1", "db", "wg", athena=fake
    )
