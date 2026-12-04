-- mart_cpi_year: every year averages all 12 months, the factor is positive, the
-- base year's factor is exactly 1 (x / x is exact in floating point), and two years
-- equal the 3-decimal annual averages BLS publishes for CUUR0000SA0 (shown on
-- https://data.bls.gov/timeseries/CUUR0000SA0 with annual averages ticked). They are
-- also the 12-month means rounded to 3 decimals, so this pins the rounding rule.
-- Returns one row per problem.
select year, 'average does not use 12 months' as problem
from {{ ref('mart_cpi_year') }}
where months <> 12

union all

select year, 'factor_to_base_year is not positive'
from {{ ref('mart_cpi_year') }}
where factor_to_base_year <= 0

union all

select year, 'the base year factor is not 1'
from {{ ref('mart_cpi_year') }}
where year = base_year and factor_to_base_year <> 1

union all

select year, 'cpi_avg differs from the BLS published annual average'
from {{ ref('mart_cpi_year') }}
where (year = 2007 and cpi_avg <> 207.342)
   or (year = 2017 and cpi_avg <> 245.120)
