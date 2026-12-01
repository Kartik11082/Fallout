-- One row per LAR Record, including Purchased Loans (ADR 0003).
-- Code columns are renamed to match their dimension keys (dim_<name>.<name>_code).
{{ config(partitioned_by=['year']) }}

select
    -- dimension keys
    year,
    coalesce(state_code, 'NA') as state_key, -- 'NA' = dim_state's "Unknown" row
    action_taken               as action_taken_code,
    loan_type                  as loan_type_code,
    loan_purpose               as loan_purpose_code,
    property_type              as property_type_code,
    lien_status                as lien_status_code,
    preapproval                as preapproval_code,
    owner_occupancy            as owner_occupancy_code,
    agency_code,

    -- Lender (dim_lender comes in step 6, from the Panel file)
    respondent_id,

    -- place, kept as plain codes (no county or tract dimension yet)
    county_code,
    census_tract_number,
    msamd,

    -- applicant (codes; an applicant-profile dimension may come later)
    applicant_ethnicity,
    applicant_race_1,
    applicant_sex,
    co_applicant_ethnicity,
    co_applicant_race_1,
    co_applicant_sex,

    -- measures
    loan_amount_000s,
    applicant_income_000s,
    rate_spread,

    -- flags from stg_lar (CONTEXT.md definitions)
    is_purchased_loan,
    is_application,
    is_preapproval_request,
    is_decided,
    is_origination,
    is_approval,
    is_denial,

    -- lineage
    source_file

from {{ ref('stg_lar') }}
