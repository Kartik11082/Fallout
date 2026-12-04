-- One row per Activity Year loaded: the CPI-U annual average and the factor that
-- turns that year's dollars into Real Dollars (CONTEXT.md), in base-year prices.
-- Used only to deflate dollars; never a model feature (ADR 0005, ADR 0012).
with monthly as (
    select year, value
    from {{ ref('stg_reference_series') }}
    where series_id = 'cpi_u'
),

by_year as (
    select
        year,
        -- Rounded to 3 decimals: BLS's published annual average, so anyone checking
        -- Real Dollars against BLS gets the same factor to the last digit. The
        -- unrounded 12-month mean differs by up to 0.0005 (3.7 ppm on 2007 dollars)
        round(avg(value), 3) as cpi_avg,
        count(*)             as months -- assert_cpi_year_is_complete: must be 12
    from monthly
    group by year
),

-- Read from the full series, so the base year works even when it isn't loaded
base as (
    select cpi_avg as base_cpi_avg
    from by_year
    where year = {{ var('deflator_base_year') }}
)

select
    b.year,
    b.cpi_avg,
    b.months,
    {{ var('deflator_base_year') }}  as base_year,
    base.base_cpi_avg / b.cpi_avg    as factor_to_base_year
from by_year b
cross join base -- no base-year CPI, no rows: the years test then fails loudly
join {{ ref('dim_year') }} d on d.year = b.year
