-- One row per state per Activity Year: the same funnel as mart_yearly_funnel,
-- split by state. Powers the map and the state leaderboard.
-- The 'NA' / Unknown row (no state reported) stays, so states add up to the nation.
with counts as (
    select
        year,
        state_key,
        {{ funnel_counts() }}
    from {{ ref('fct_lar_record') }}
    group by year, state_key
)

select
    c.*,
    s.state_abbr,
    s.state_name,
    {{ funnel_rates() }},
    {{ funnel_real_dollars() }}
from counts c
join {{ ref('dim_state') }} s on c.state_key = s.state_key
left join {{ ref('mart_cpi_year') }} cpi on cpi.year = c.year
