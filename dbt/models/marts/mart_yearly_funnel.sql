-- One row per Activity Year: the funnel counts and the three rates (D1–D3).
-- Rates are computed here, once, so no chart can divide by the wrong thing.
with counts as (
    select
        year,
        count(*)                          as lar_records,
        count_if(is_application)          as applications,          -- 1–5 (D1)
        count_if(is_decided)              as decided_applications,  -- 1–3
        count_if(is_origination)          as originations,          -- 1
        count_if(is_approval)             as approvals,             -- 1, 2
        count_if(is_denial)               as denials,               -- 3
        count_if(action_taken_code = 2)   as approved_not_accepted,
        count_if(action_taken_code = 4)   as withdrawn,
        count_if(action_taken_code = 5)   as incomplete,
        count_if(is_purchased_loan)       as purchased_loans,       -- 6, not demand

        -- Preapprovals: counts only (D2, changed 2026-12-01). Code 8 was optional
        -- in 2007–2017, so a "7 ÷ (7, 8)"-style rate has an incomplete denominator
        count_if(action_taken_code = 7)   as preapproval_requests_denied,
        count_if(action_taken_code = 8)   as preapproval_requests_approved_not_accepted,
        -- Applications that started as a preapproval request (all mandatory codes)
        count_if(is_application and preapproval_code = 1) as preapproval_applications,
        count_if(is_decided     and preapproval_code = 1) as preapproval_decided_applications,
        count_if(is_denial      and preapproval_code = 1) as preapproval_denials
    from {{ ref('fct_lar_record') }}
    group by year
)

select
    *,
    -- D2: Denials ÷ Decided Applications (withdrawn and incomplete left out)
    cast(denials as double)      / nullif(decided_applications, 0) as denial_rate,
    -- D3: Approvals ÷ Decided Applications (= 1 − Denial Rate)
    cast(approvals as double)    / nullif(decided_applications, 0) as approval_rate,
    -- D3: Originations ÷ Applications. Never call this "approval rate"
    cast(originations as double) / nullif(applications, 0)         as origination_rate,
    -- The ordinary Denial Rate, on Applications that came through preapproval
    cast(preapproval_denials as double)
        / nullif(preapproval_decided_applications, 0)              as preapproval_application_denial_rate
from counts
