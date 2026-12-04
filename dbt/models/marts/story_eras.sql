-- Always exactly one row: the story's turning points, computed from the data (D29).
-- All in Real Dollars against the base year (var story_base_year, 2007):
--   Trough Year:          the year after the base with the lowest Real Dollars
--                         originated (O1, settled 2026-12-03: 2008 on, not only 2008–2010)
--   Dollar Recovery Year: the first year after the base whose Real Dollars reach
--                         var dollar_recovery_threshold (95%) of the base year's.
--                         Null when no year does: "not reached", not "not loaded"
--   Volume Recovery:      Applications in the latest year as a share of the base
--                         year's. A number, not a year
-- All null until the base year and at least one later year are loaded.
--
-- floor_year, floor_origination_rate, recovery_year and crisis_window_years_loaded
-- are the old Origination Rate eras (D4). They stay only until slice S2 replaces the
-- charts that read eras.json, then they go (CONTEXT.md no longer defines them).
{% set base_year = var('story_base_year') %}

with funnel as (
    select year, applications, origination_rate, originated_amount_real_000s
    from {{ ref('mart_yearly_funnel') }}
),

base as (
    select
        applications                as base_applications,
        originated_amount_real_000s as base_real_000s
    from funnel
    where year = {{ base_year }}
),

-- Every year after the base, as shares of the base year
later as (
    select
        f.year,
        f.originated_amount_real_000s,
        f.originated_amount_real_000s / b.base_real_000s  as real_share,
        cast(f.applications as double) / b.base_applications as applications_share
    from funnel f
    cross join base b -- no base year loaded: no rows, so every new era is null
    where f.year > {{ base_year }}
),

trough as (
    select
        year                        as trough_year,
        originated_amount_real_000s as trough_real_000s,
        real_share                  as trough_real_share
    from later
    order by originated_amount_real_000s, year -- ties: the earlier year
    limit 1
),

dollar_recovery as (
    select min(year) as dollar_recovery_year
    from later
    where real_share >= {{ var('dollar_recovery_threshold') }}
),

latest as (
    select
        year               as latest_year,
        real_share         as latest_real_share,
        applications_share as volume_recovery
    from later
    order by year desc
    limit 1
),

-- ---------- old eras (D4), kept until S2 ----------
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
    {{ base_year }}                                as base_year,
    (select count(*) from base) = 1                as base_year_loaded,
    (select count(*) from later)                   as later_years_loaded,
    t.trough_year,
    t.trough_real_000s,
    t.trough_real_share,
    {{ var('dollar_recovery_threshold') }}         as dollar_recovery_threshold,
    -- null twice over: nothing loaded yet, or no year reached the threshold.
    -- later_years_loaded tells them apart
    d.dollar_recovery_year,
    l.latest_year,
    l.latest_real_share,
    l.volume_recovery,

    -- old eras (D4), until S2
    fl.floor_year,
    fl.floor_origination_rate,
    r.recovery_year,
    (select count(*) from funnel where year between 2008 and 2010) as crisis_window_years_loaded
from (select 1 as one) as one_row
left join trough t on true
left join dollar_recovery d on true
left join latest l on true
left join floor_year fl on true
left join recovery_year r on true
