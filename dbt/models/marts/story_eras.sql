-- Always exactly one row: the story's turning points, computed from the data (D4).
-- Floor Year:    lowest Origination Rate inside the Crisis Window, 2008–2010.
-- Recovery Year: first later year whose Origination Rate is more than
--                2 percentage points above the Floor Year's.
-- Both are null until a Crisis Window year is loaded (slice 6).
with funnel as (
    select year, origination_rate from {{ ref('mart_yearly_funnel') }}
),

floor_year as (
    select year as floor_year, origination_rate as floor_origination_rate
    from funnel
    where year between 2008 and 2010
    order by origination_rate, year -- ties: the earlier year
    limit 1
),

recovery_year as (
    select min(f.year) as recovery_year
    from funnel f
    cross join floor_year fl
    where f.year > fl.floor_year
      and f.origination_rate > fl.floor_origination_rate + 0.02
)

select
    fl.floor_year,
    fl.floor_origination_rate,
    r.recovery_year,
    -- lets the test tell "not loaded yet" apart from "computed wrong"
    (select count(*) from funnel where year between 2008 and 2010) as crisis_window_years_loaded
from (select 1 as one) as base
left join floor_year fl on true
left join recovery_year r on true
