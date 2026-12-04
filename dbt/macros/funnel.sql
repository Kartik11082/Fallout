#
{#
        The funnel definitions (D1-D3, CONTEXT.md), written ONCE and used by every mart.
        mart_yearly_funnel, mart_state_year and mart_loan_mix only differ in their
        GROUP BY, so a fix here reaches all three and they can't drift apart.
#}

{# Counts: put inside a SELECT that reads fct_lar_record and has a GROUP BY. #}
{% macro funnel_counts() %}
        count(*)                          as lar_records,
        count_if(is_application)          as applications,          -- 1-5 (D1)
        count_if(is_decided)              as decided_applications,  -- 1-3
        count_if(is_origination)          as originations,          -- 1
        count_if(is_approval)             as approvals,             -- 1, 2
        count_if(is_denial)               as denials,               -- 3
        count_if(action_taken_code = 2)   as approved_not_accepted,
        count_if(action_taken_code = 4)   as withdrawn,
        count_if(action_taken_code = 5)   as incomplete,
        count_if(is_purchased_loan)       as purchased_loans,       -- 6, not demand

        -- Preapprovals: counts only (D2, changed 2026-12-01). Code 8 was optional
        -- in 2007-2017, so a "7 ÷ (7, 8)"-style rate has an incomplete denominator
        count_if(action_taken_code = 7)   as preapproval_requests_denied,
        count_if(action_taken_code = 8)   as preapproval_requests_approved_not_accepted,
        -- Applications that started as a preapproval request (all mandatory codes)
        count_if(is_application and preapproval_code = 1) as preapproval_applications,
        count_if(is_decided     and preapproval_code = 1) as preapproval_decided_applications,
        count_if(is_denial      and preapproval_code = 1) as preapproval_denials,

        -- Dollars lent: HMDA reports loan amounts in thousands of dollars
        sum(case when is_origination then loan_amount_000s end) as originated_amount_000s
{% endmacro %}

{# Rates: put in the SELECT on top of the counts above. #}
{% macro funnel_rates() %}
        -- D2: Denials ÷ Decided Applications (withdrawn and incomplete left out)
        cast(denials as double)      / nullif(decided_applications, 0) as denial_rate,
        -- D3: Approvals ÷ Decided Applications (= 1 - Denial Rate)
        cast(approvals as double)    / nullif(decided_applications, 0) as approval_rate,
        -- D3: Originations ÷ Applications. Never call this "approval rate"
        cast(originations as double) / nullif(applications, 0)         as origination_rate,
        -- The ordinary Denial Rate, on Applications that came through preapproval
        cast(preapproval_denials as double)
                / nullif(preapproval_decided_applications, 0)              as preapproval_application_denial_rate
{% endmacro %}

{# Real Dollars: put in the SELECT of a funnel mart that joins mart_cpi_year as
   `left join {{ ref('mart_cpi_year') }} cpi on cpi.year = c.year`.
   Applied to the year's total, so states and loan mix still add up to the year. #}
{% macro funnel_real_dollars() %}
        originated_amount_000s * cpi.factor_to_base_year as originated_amount_real_000s
{% endmacro %}
