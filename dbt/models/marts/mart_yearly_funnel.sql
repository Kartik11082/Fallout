-- One row per Activity Year: the funnel counts and the three rates (D1–D3).
-- The definitions live in macros/funnel.sql, shared with the other marts.
with counts as (
    select
        year,
        {{ funnel_counts() }}
    from {{ ref('fct_lar_record') }}
    group by year
)

select
    *,
    {{ funnel_rates() }}
from counts
