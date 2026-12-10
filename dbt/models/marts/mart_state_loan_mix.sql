-- One row per Activity Year × state × loan type × loan purpose: the finest grain
-- the Ask box needs, so any of its questions (a state, a loan type, or both) is a
-- sum over this one table. E.g. "2017, Texas, FHA, home purchase".
-- Small cells can have no decided applications: their rates are null, so the Ask
-- SQL recomputes rates from summed counts and never averages these rows' rates.
-- The 'NA' / Unknown state row stays, so the rows add up to the nation.
with counts as (
    select
        year,
        state_key,
        loan_type_code,
        loan_purpose_code,
        {{ funnel_counts() }}
    from {{ ref('fct_lar_record') }}
    group by year, state_key, loan_type_code, loan_purpose_code
)

select
    c.*,
    s.state_abbr,
    s.state_name,
    lt.loan_type_label,
    lt.is_government_backed,
    lp.loan_purpose_label,
    {{ funnel_rates() }},
    {{ funnel_real_dollars() }}
from counts c
join {{ ref('dim_state') }}        s  on c.state_key = s.state_key
join {{ ref('dim_loan_type') }}    lt on c.loan_type_code = lt.loan_type_code
join {{ ref('dim_loan_purpose') }} lp on c.loan_purpose_code = lp.loan_purpose_code
left join {{ ref('mart_cpi_year') }} cpi on cpi.year = c.year
