-- One row per LAR Record. Renames nothing yet; selects the columns Gold uses
-- and adds the yes/no flags from the D1–D3 definitions in CONTEXT.md.
select
    -- when: Silver's partition column (as_of_year holds the same value)
    year,

-- who
respondent_id, agency_code,

-- what: HMDA codes, unchanged (labels come from seeds in step 3)
loan_type,
loan_purpose,
property_type,
owner_occupancy,
lien_status,
preapproval,
action_taken,
purchaser_type,
hoepa_status,

-- where: kept as strings, because '06' is not 6.
-- CFPB's 2014 file dropped the leading zeros ('6', not '06'; '89', not '089').
-- Padding is for values that are too short only: lpad would also cut a too-long
-- value, and a bad code must stay visible so the dim_state test catches it.
case
    when length(state_code) < 2 then lpad (state_code, 2, '0')
    else state_code
end as state_code,
case
    when length(county_code) < 3 then lpad (county_code, 3, '0')
    else county_code
end as county_code,
census_tract_number,
msamd,

-- applicant (codes; the applicant-profile dimension comes in step 4)
applicant_ethnicity,
applicant_race_1,
applicant_sex,
co_applicant_ethnicity,
co_applicant_race_1,
co_applicant_sex,

-- amounts
loan_amount_000s, applicant_income_000s, rate_spread,

-- flags (CONTEXT.md: Application, Preapproval Request, Decided Application, ...)
action_taken = 6 as is_purchased_loan,
action_taken between 1 and 5  as is_application,
action_taken in (7, 8) as is_preapproval_request,
action_taken between 1 and 3  as is_decided,
action_taken = 1 as is_origination,
action_taken in (1, 2) as is_approval,
action_taken = 3 as is_denial,

-- lineage (added by Spark in slice 2)


source_file,
    source_sha256,
    ingested_at

from {{ source('silver', 'lar') }}
