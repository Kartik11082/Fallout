-- The forecast panel (spec 7.1, D26): one row per jurisdiction per Activity Year.
-- The 50 states and DC keep their own row. The territories and the 'NA' / Unknown
-- row become one 'OT' (other) row, so a year's 52 rows still add up to
-- mart_yearly_funnel and the national forecast is the sum of the rows.
-- The rates are the same year's: the models lag them themselves (D17). The rates
-- model reads the year-end rate, the latest one known at a Forecast Origin.


with labelled as (
    select
        year,
        case
            when state_abbr in ('AS', 'GU', 'MP', 'PR', 'UM', 'VI', 'NA') then 'OT'
            else state_abbr
        end as jurisdiction,
        applications,
        originated_amount_real_000s
    from {{ ref('mart_state_year') }}
),

panel as (
    select
        year,
        jurisdiction,
        sum(applications)                as applications,
        sum(originated_amount_real_000s) as originated_amount_real_000s
    from labelled
    group by year, jurisdiction
)

select
    p.year,
    p.jurisdiction,
    p.applications,
    p.originated_amount_real_000s,
    r.rate_10y_avg,
    r.rate_10y_year_end
from panel p
-- left join: a year without a rate gives a null, which the not_null test reports
left join {{ ref('mart_rates_year') }} r on r.year = p.year
