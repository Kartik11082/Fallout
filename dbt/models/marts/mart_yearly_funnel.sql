-- One row per Activity Year: the funnel counts, the three rates (D1–D3), and
-- originated dollars in Real Dollars beside nominal (D28).
-- The definitions live in macros/funnel.sql, shared with the other marts.
with counts as (
    select
        year,
        {{ funnel_counts() }}
    from {{ ref('fct_lar_record') }}
    group by year
)

select
    c.*,
    {{ funnel_rates() }},
    {{ funnel_real_dollars() }}
from counts c
left join {{ ref('mart_cpi_year') }} cpi on cpi.year = c.year
