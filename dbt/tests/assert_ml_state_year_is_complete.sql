-- mart_ml_state_year: every year mart_yearly_funnel has holds exactly 52 rows
-- (50 states, DC and 'OT'), one per jurisdiction. A per-state model would quietly
-- skip a missing jurisdiction, and a new seed row would quietly add one.
-- Returns one row per problem.
with per_year as (
    select
        year,
        count(*)                     as row_count,
        count(distinct jurisdiction) as jurisdictions
    from {{ ref('mart_ml_state_year') }}
    group by year
)

select coalesce(f.year, p.year) as year, 'year missing from one of the two marts' as problem
from {{ ref('mart_yearly_funnel') }} f
full outer join per_year p on f.year = p.year
where f.year is null or p.year is null

union all

select year, 'not 52 rows'
from per_year
where row_count <> 52

union all

select year, 'a jurisdiction appears twice'
from per_year
where jurisdictions <> row_count
