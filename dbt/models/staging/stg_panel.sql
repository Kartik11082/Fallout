-- One row per Lender per Activity Year (Panel file). Picks the columns Gold uses,
-- names the Lender's own fields lender_*, and recodes the one value Spark leaves raw.
select
    -- key: a Lender is respondent_id + agency_code (89 IDs appear under 2 agencies)
    year,
    respondent_id,
    agency_code,

    -- the Lender itself
    respondent_name  as lender_name,
    respondent_city  as lender_city,
    respondent_state as lender_state,
    respondent_rssd_id,
    assets,            -- units not given in panel_2010-2017.pdf: kept raw
    other_lender_code, -- no labels in the dictionary: kept raw

    -- direct parent (Panel's "Parent" columns)
    parent_name,
    parent_rssd_id,

    -- top holding company (CONTEXT.md: Parent Lender)
    top_holder_name,
    top_holder_rssd_id,
    top_holder_country,
    -- '0' marks a foreign top holder (35 rows in 2017), not a state
    nullif(top_holder_state, '0') as top_holder_state,

    -- lineage
    source_file

from {{ source('silver', 'panel') }}
