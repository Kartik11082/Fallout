-- mart_rates_year holds yields in percent, not shares, so spec §6's 0-to-1 test
-- becomes a plausibility range: above 0 and below 20 percent. A yield stored as a
-- share (0.0463) or a misread column would fail. A full year has about 250 trading
-- days; fewer than 240 means rows are missing.
-- Returns one row per problem.
select year, 'rate_10y_avg outside (0, 20)' as problem
from {{ ref('mart_rates_year') }}
where not (rate_10y_avg > 0 and rate_10y_avg < 20)

union all

select year, 'rate_10y_year_end outside (0, 20)'
from {{ ref('mart_rates_year') }}
where not (rate_10y_year_end > 0 and rate_10y_year_end < 20)

union all

select year, 'fewer than 240 trading days'
from {{ ref('mart_rates_year') }}
where trading_days < 240

union all

select year, 'year-end is not in the last week of December'
from {{ ref('mart_rates_year') }}
where last_observation_date < date_add('day', -7, date(cast(year as varchar) || '-12-31'))
