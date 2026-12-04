-- mart_lender_concentration: for each year the rows add up to mart_yearly_funnel
-- (Applications, Originations, dollars), the cumulative share ends at 1, and the
-- ranks run 1, 2, 3, ... with no gaps. Returns one row per problem.
with summed as (
    select
        year,
        sum(applications)           as applications,
        sum(originations)           as originations,
        sum(originated_amount_000s) as originated_amount_000s,
        max(cumulative_application_share) as last_cumulative_share,
        count(parent_rank)          as ranked_rows,
        max(parent_rank)            as max_rank
    from {{ ref('mart_lender_concentration') }}
    group by year
)
select coalesce(f.year, s.year) as year, 'totals differ from mart_yearly_funnel' as problem
from {{ ref('mart_yearly_funnel') }} f
full outer join summed s on f.year = s.year
where f.applications           is distinct from s.applications
   or f.originations           is distinct from s.originations
   or f.originated_amount_000s is distinct from s.originated_amount_000s

union all

select year, 'cumulative share does not end at 1'
from summed
where abs(last_cumulative_share - 1) > 1e-12

union all

select year, 'ranks have a gap or a repeat'
from summed
where ranked_rows <> max_rank
