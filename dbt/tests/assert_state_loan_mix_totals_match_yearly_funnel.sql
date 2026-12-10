-- Adding up every state x loan type x loan purpose row for a year must give exactly
-- mart_yearly_funnel's numbers, so the Ask box and the story tabs agree (ADR 0011).
-- Catches a join that drops rows (sums too small) or doubles them (sums too big).
-- Returns each year where any total differs.
with summed as (
    select
        year,
        sum(lar_records)            as lar_records,
        sum(applications)           as applications,
        sum(decided_applications)   as decided_applications,
        sum(originations)           as originations,
        sum(denials)                as denials,
        sum(originated_amount_000s) as originated_amount_000s,
        sum(originated_amount_real_000s) as originated_amount_real_000s
    from {{ ref('mart_state_loan_mix') }}
    group by year
)
select
    coalesce(f.year, s.year) as year,
    f.lar_records  as yearly_lar_records,
    s.lar_records  as summed_lar_records,
    f.applications as yearly_applications,
    s.applications as summed_applications
from {{ ref('mart_yearly_funnel') }} f
full outer join summed s on f.year = s.year
where f.lar_records            is distinct from s.lar_records
   or f.applications           is distinct from s.applications
   or f.decided_applications   is distinct from s.decided_applications
   or f.originations           is distinct from s.originations
   or f.denials                is distinct from s.denials
   or f.originated_amount_000s is distinct from s.originated_amount_000s
   -- Real Dollars are doubles: equal within one part in a billion
   or abs(f.originated_amount_real_000s - s.originated_amount_real_000s)
        > 1e-9 * abs(f.originated_amount_real_000s)
