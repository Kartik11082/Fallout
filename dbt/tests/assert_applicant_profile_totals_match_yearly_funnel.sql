-- Adding up the income × loan-size bands for a year must give mart_yearly_funnel's
-- numbers: counts exactly, Real Dollars within float rounding. Catches a band that
-- drops Applications (a null not sent to "Not reported") or a lost CPI year.
-- Returns each year where any total differs.
with summed as (
    select
        year,
        sum(applications)                as applications,
        sum(decided_applications)        as decided_applications,
        sum(denials)                     as denials,
        sum(originations)                as originations,
        sum(originated_amount_real_000s) as originated_amount_real_000s
    from {{ ref('mart_applicant_profile') }}
    group by year
)
select
    coalesce(f.year, s.year) as year,
    f.applications as yearly_applications,
    s.applications as summed_applications
from {{ ref('mart_yearly_funnel') }} f
full outer join summed s on f.year = s.year
where f.applications         is distinct from s.applications
   or f.decided_applications is distinct from s.decided_applications
   or f.denials              is distinct from s.denials
   or f.originations         is distinct from s.originations
   or abs(f.originated_amount_real_000s - s.originated_amount_real_000s)
        > 1e-9 * abs(f.originated_amount_real_000s)
