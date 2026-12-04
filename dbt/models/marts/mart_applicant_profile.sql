-- One row per Activity Year × income band × loan-size band: who applied (T3, D14).
-- Bands are fixed in Real Dollars (2017 prices; vars income_band_cuts_000s and
-- loan_band_cuts_000s), so "$50k–75k" means the same buying power in every year.
-- "Not reported" bands keep every Application, so the rows add up to the year
-- (assert_applicant_profile_totals_match_yearly_funnel).
{% set income_cuts = var('income_band_cuts_000s') %}
{% set loan_cuts = var('loan_band_cuts_000s') %}

with applications as (
    select
        f.year,
        f.is_decided,
        f.is_denial,
        f.is_origination,
        f.loan_amount_000s      * c.factor_to_base_year as loan_real_000s,
        f.applicant_income_000s * c.factor_to_base_year as income_real_000s
    from {{ ref('fct_lar_record') }} f
    -- inner join: a year without CPI would vanish, and the tie-out test would fail
    join {{ ref('mart_cpi_year') }} c on c.year = f.year
    where f.is_application
),

banded as (
    select
        *,
        {{ band_order('income_real_000s', income_cuts) }} as income_band_order,
        {{ band_label('income_real_000s', income_cuts) }} as income_band,
        {{ band_order('loan_real_000s', loan_cuts) }}     as loan_band_order,
        {{ band_label('loan_real_000s', loan_cuts) }}     as loan_band,
        -- loan-to-income needs both numbers on the same Application
        loan_real_000s is not null and income_real_000s > 0 as has_loan_and_income
    from applications
)

select
    year,
    income_band_order,
    income_band,
    loan_band_order,
    loan_band,
    count(*)                 as applications,
    count_if(is_decided)     as decided_applications,
    count_if(is_denial)      as denials,
    count_if(is_origination) as originations,
    cast(count_if(is_denial) as double) / nullif(count_if(is_decided), 0) as denial_rate,

    -- Real Dollars: asked for (all Applications) and lent (Originations only)
    sum(loan_real_000s)                                        as requested_amount_real_000s,
    sum(case when is_origination then loan_real_000s end)     as originated_amount_real_000s,

    -- Loan-to-income as a ratio of totals, over Applications that report both:
    -- exact and repeatable, unlike Athena's approximate median
    sum(case when has_loan_and_income then loan_real_000s end)
        / nullif(sum(case when has_loan_and_income then income_real_000s end), 0)
                                                               as loan_to_income,
    count_if(has_loan_and_income)                              as applications_with_loan_and_income
from banded
group by year, income_band_order, income_band, loan_band_order, loan_band
