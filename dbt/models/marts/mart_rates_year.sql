-- One row per Activity Year loaded: the 10-year Treasury par yield (D18, ADR 0012),
-- in percent (4.63 means 4.63%). The forecasting models read rates only from here,
-- and lag them themselves (D17): this mart holds same-year values.
with daily as (
    select year, observation_date, value
    from {{ ref('stg_reference_series') }}
    where series_id = 'treasury_10y'
      and value is not null -- the blank 10/11/2010 row: no trading, no yield
),

-- Every year Silver holds (2000-2019), so 2007 can be compared with 2006
by_year as (
    select
        year,
        avg(value)                      as rate_10y_avg,
        -- year-end = the last trading day with a value, not December 31
        max_by(value, observation_date) as rate_10y_year_end,
        count(*)                        as trading_days,
        min(observation_date)           as first_observation_date,
        max(observation_date)           as last_observation_date
    from daily
    group by year
)

select
    y.year,
    y.rate_10y_avg,
    y.rate_10y_year_end,
    -- percentage points; a join on year - 1, not lag(), so a missing year gives
    -- null instead of a silent comparison with an older year
    y.rate_10y_avg - p.rate_10y_avg as rate_10y_yoy_change,
    y.trading_days,
    y.first_observation_date,
    y.last_observation_date
from by_year y
left join by_year p on p.year = y.year - 1
-- Only the HMDA years loaded (dim_year, not mart_yearly_funnel: the funnel marts
-- read mart_cpi_year, and the marts must not depend on each other in a circle)
join {{ ref('dim_year') }} d on d.year = y.year
