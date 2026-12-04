-- The tie-out for the reference marts (spec §6): mart_rates_year and mart_cpi_year
-- hold exactly the years of mart_yearly_funnel. A missing year would leave a funnel
-- year with no CPI (null Real Dollars) or no rate for the forecasts.
-- Returns each year that is in one mart but not another.
with funnel as (select year from {{ ref('mart_yearly_funnel') }}),
rates as (select year from {{ ref('mart_rates_year') }}),
cpi as (select year from {{ ref('mart_cpi_year') }})

select
    coalesce(f.year, r.year, c.year) as year,
    f.year is not null as in_funnel,
    r.year is not null as in_rates,
    c.year is not null as in_cpi
from funnel f
full outer join rates r on r.year = f.year
full outer join cpi c on c.year = coalesce(f.year, r.year)
where f.year is null or r.year is null or c.year is null
