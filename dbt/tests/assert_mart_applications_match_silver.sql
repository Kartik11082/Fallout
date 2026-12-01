-- Done-when 3: mart Applications = Silver rows with action_taken 1–5, per year.
-- Counts straight from Silver, so a bug anywhere in stg → fct → mart shows up here.
with silver as (
    select year, count(*) as n
    from {{ source('silver', 'lar') }}
    where action_taken between 1 and 5
    group by year
)
select
    coalesce(s.year, m.year) as year,
    s.n            as silver_applications,
    m.applications as mart_applications
from silver s
full outer join {{ ref('mart_yearly_funnel') }} m on s.year = m.year
where s.n is distinct from m.applications
