-- One row per Activity Year × loan type × loan purpose: what kind of lending happened.
-- E.g. "2017, FHA, home purchase": how many Applications, Originations and dollars.
with counts as (
    select
        year,
        loan_type_code,
        loan_purpose_code,
        {{ funnel_counts() }}
    from {{ ref('fct_lar_record') }}
    group by year, loan_type_code, loan_purpose_code
)

select
    c.*,
    lt.loan_type_label,
    lt.is_government_backed,
    lp.loan_purpose_label,
    {{ funnel_rates() }},
    {{ funnel_real_dollars() }}
from counts c
join {{ ref('dim_loan_type') }}    lt on c.loan_type_code = lt.loan_type_code
join {{ ref('dim_loan_purpose') }} lp on c.loan_purpose_code = lp.loan_purpose_code
left join {{ ref('mart_cpi_year') }} cpi on cpi.year = c.year
