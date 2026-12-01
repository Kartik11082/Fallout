-- One row per Lender per Activity Year, key (year, respondent_id, agency_code).
-- No "unknown lender" row: every 2017 LAR Lender is in Panel, so an unmatched
-- Lender should FAIL assert_every_lar_record_has_a_lender, not hide in "Unknown".
select
    year,
    respondent_id,
    agency_code,
    lender_name,
    lender_city,
    lender_state,

    -- CONTEXT.md: Parent Lender = the top holding company. Fall back to the direct
    -- parent (5 Lenders in 2017), then to the Lender itself (independent: 3,104)
    coalesce(top_holder_name, parent_name, lender_name) as parent_lender_name,
    (top_holder_name is not null or parent_name is not null) as has_parent_company,

    assets,
    respondent_rssd_id,
    top_holder_rssd_id

from {{ ref('stg_panel') }}
