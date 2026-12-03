"""Panel CSV checks before Spark: header, field counts and listed repairs. No Spark."""

import pytest
from hmda.silver_panel import header_layout, panel_repairs, parse_panel_rows

SHA_2007 = "6890f5fad41d6a2bfdf272dc8dfea8c166e364e39c03d1e9d234aafee3c94f4c"
HEADER_2007 = ",".join(h for h, _ in header_layout(2007))
HEADER_2017 = ",".join(h for h, _ in header_layout(2017))

# A normal 2007 row, and the real broken last line of hmda_2007_panel.csv (line 8611):
# field 3 is Agency Code "7" + 65 spaces, the blank Parent ID, Name and City
GOOD_2007 = (
    "2007,95-4769926,7,0000001074,FARMERS INSURANCE GROUP FEDERA,LOS ANGELOS,CA,09,"
    "0000500000,5,COMMUNITY MORTGAGE FUNDING  LL,3201 W. TEMPLE AVE.,POMONA,CA,"
    "91768,95-4769926"
)
BROKEN_2007 = (
    "2007,9900000375,7" + " " * 65 + ",  ,05,0000010000,3,ST. JAMES MORTGAGE CORP.,"
    "42676 WOODWARD AVE.,BLOOMFIELD HILLS,MI,48304,38-2849685"
)


def file_2007(last_line: str) -> list[str]:
    """The header, 8,609 good rows, then last_line as line 8,611 (as in the real file)."""
    return [HEADER_2007] + [GOOD_2007] * 8609 + [last_line]


def test_good_file_passes_unchanged():
    header, rows = parse_panel_rows([HEADER_2007, GOOD_2007], 2007, "any")

    assert header == HEADER_2007.split(",")
    assert rows == [GOOD_2007.split(",")]


def test_header_of_the_wrong_layout_fails():
    with pytest.raises(ValueError, match="header doesn't match"):
        parse_panel_rows([HEADER_2017, GOOD_2007], 2007, "any")


def test_short_row_without_a_repair_fails_and_names_the_line():
    short = ",".join(GOOD_2007.split(",")[:13])

    with pytest.raises(ValueError, match="year=2008 line 3: 13 fields"):
        parse_panel_rows(
            [HEADER_2007, GOOD_2007, short], 2008, "any"
        )  # same layout in 2008


def test_long_row_fails_too():
    with pytest.raises(ValueError, match="17 fields"):
        parse_panel_rows([HEADER_2007, GOOD_2007 + ",extra"], 2007, "any")


def test_listed_repair_restores_the_real_2007_row():
    _, rows = parse_panel_rows(file_2007(BROKEN_2007), 2007, SHA_2007)

    fixed = rows[-1]
    assert len(rows) == 8610  # the manifest's loaded_record_count
    assert len(fixed) == 16
    assert fixed[:3] == ["2007", "9900000375", "7"]
    # Parent ID, Name, City come back blank (spaces; Silver trims them to null)
    assert [len(v.strip()) for v in fixed[3:6]] == [0, 0, 0]
    assert fixed[7:11] == ["05", "0000010000", "3", "ST. JAMES MORTGAGE CORP."]
    assert fixed[-1] == "38-2849685"


def test_repair_is_tied_to_the_exact_file():
    # Another SHA-256 means another file: the repair doesn't apply, so the row fails
    with pytest.raises(ValueError, match="line 8611: 13 fields"):
        parse_panel_rows(file_2007(BROKEN_2007), 2007, "0" * 64)


def test_repair_that_does_not_fit_the_row_fails():
    # Same line, but field 3 is not the 66 characters the repair expects
    wrong = BROKEN_2007.replace("7" + " " * 65, "7" + " " * 10)

    with pytest.raises(ValueError, match="doesn't fit"):
        parse_panel_rows(file_2007(wrong), 2007, SHA_2007)


def test_listed_repair_that_matches_no_row_fails():
    # If the reviewed file's broken line were ever fine, the listing must be revisited
    with pytest.raises(ValueError, match=r"lines \[8611\] matched no row"):
        parse_panel_rows(file_2007(GOOD_2007), 2007, SHA_2007)


def test_only_2007_has_a_listed_repair():
    assert len(panel_repairs(2007, SHA_2007)) == 1
    assert panel_repairs(2008, SHA_2007) == []
