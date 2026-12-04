-- One row per Activity Year × Parent Lender rank: how much of the market the
-- biggest Parent Lenders (CONTEXT.md) took (T3, D14). Ranked by Applications.
-- Rows: the top N Parent Lenders (var lender_concentration_top_n), one
-- "All other Parent Lenders" row, and a "Not in that year's Panel file" row for
-- Lenders listed in seeds/known_lender_gaps.csv. Together they add up to the year.
-- Parent Lenders are grouped by name within a year: ranks compare within a year only.
{% set top_n = var('lender_concentration_top_n') %}

with applications as (
    select
        f.year,
        l.parent_lender_name, -- null: the Lender is not in that year's Panel file
        f.is_origination,
        f.loan_amount_000s
    from {{ ref('fct_lar_record') }} f
    left join {{ ref('dim_lender') }} l
        on  l.year          = f.year
        and l.respondent_id = f.respondent_id
        and l.agency_code   = f.agency_code
    where f.is_application
),

by_parent as (
    select
        year,
        parent_lender_name,
        count(*)                                                as applications,
        count_if(is_origination)                                as originations,
        sum(case when is_origination then loan_amount_000s end) as originated_amount_000s
    from applications
    where parent_lender_name is not null
    group by year, parent_lender_name
),

ranked as (
    select
        *,
        -- ties broken by name, so the ranking is the same on every run
        row_number() over (
            partition by year order by applications desc, parent_lender_name
        ) as parent_rank
    from by_parent
),

grouped_rows as (
    select
        year,
        parent_rank,
        parent_rank               as row_order,
        'ranked'                  as row_kind,
        parent_lender_name,
        1                         as parent_lenders,
        applications,
        originations,
        originated_amount_000s
    from ranked
    where parent_rank <= {{ top_n }}

    union all

    select
        year,
        null,
        {{ top_n + 1 }},
        'all_other',
        'All other Parent Lenders',
        count(*),
        sum(applications),
        sum(originations),
        sum(originated_amount_000s)
    from ranked
    where parent_rank > {{ top_n }}
    group by year

    union all

    select
        year,
        null,
        {{ top_n + 2 }},
        'not_in_panel',
        'Not in that year''s Panel file',
        null, -- no Panel row, so no Parent Lender to count
        count(*),
        count_if(is_origination),
        sum(case when is_origination then loan_amount_000s end)
    from applications
    where parent_lender_name is null
    group by year
)

select
    g.year,
    g.row_order,
    g.row_kind,
    g.parent_rank,
    g.parent_lender_name,
    g.parent_lenders,
    g.applications,
    g.originations,
    g.originated_amount_000s,
    g.originated_amount_000s * c.factor_to_base_year as originated_amount_real_000s,
    cast(g.applications as double)
        / sum(g.applications) over (partition by g.year)    as application_share,
    cast(sum(g.applications) over (
            partition by g.year order by g.row_order
            rows between unbounded preceding and current row
        ) as double)
        / sum(g.applications) over (partition by g.year)    as cumulative_application_share
from grouped_rows g
left join {{ ref('mart_cpi_year') }} c on c.year = g.year
