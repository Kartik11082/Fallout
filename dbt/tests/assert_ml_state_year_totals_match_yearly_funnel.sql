-- Adding up the 52 jurisdictions of a year must give mart_yearly_funnel's numbers
-- (spec section 12: the forecast panel sums to the national funnel). Catches a
-- jurisdiction rule that drops or double-counts a state. Returns each year that differs.
with summed as (
    select
        year,
        sum(applications)                as applications,
        sum(originated_amount_real_000s) as originated_amount_real_000s
    from {{ ref('mart_ml_state_year') }}
    group by year
)

select
    coalesce(f.year, s.year) as year,
    f.applications as yearly_applications,
    s.applications as summed_applications
from {{ ref('mart_yearly_funnel') }} f
full outer join summed s on f.year = s.year
where f.applications is distinct from s.applications
   -- Real Dollars are doubles: equal within one part in a billion
   or abs(f.originated_amount_real_000s - s.originated_amount_real_000s)
        > 1e-9 * abs(f.originated_amount_real_000s)
   or s.originated_amount_real_000s is null
