-- The decomposition's tie-out: for each year, mix_effect + within_effect over all
-- groups equals mart_yearly_funnel's Denial Rate minus the base year's (within
-- float rounding), every group is present, and the base year's effects are 0.
-- Returns one row per problem.
with summed as (
    select
        year,
        count(*)                          as groups,
        sum(mix_effect + within_effect)   as explained_change
    from {{ ref('mart_denial_decomposition') }}
    group by year
),

change as (
    select f.year, f.denial_rate - b.denial_rate as rate_change
    from {{ ref('mart_yearly_funnel') }} f
    cross join (
        select denial_rate from {{ ref('mart_yearly_funnel') }}
        where year = {{ var('story_base_year') }}
    ) b
),

groups_per_year as (
    select year, count(*) as groups
    from {{ ref('mart_loan_mix') }}
    group by year
)

select c.year, 'mix + within does not equal the change in Denial Rate' as problem
from change c
left join summed s on s.year = c.year
where s.year is null or abs(s.explained_change - c.rate_change) > 1e-12

union all

select g.year, 'a loan type × purpose group is missing'
from groups_per_year g
left join summed s on s.year = g.year
where s.groups is distinct from g.groups

union all

select year, 'the base year has a non-zero effect'
from {{ ref('mart_denial_decomposition') }}
where year = {{ var('story_base_year') }}
  and (mix_effect <> 0 or within_effect <> 0)
