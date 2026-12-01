select
    code         as agency_code,
    abbreviation as agency_abbr,
    label        as agency_label
from {{ ref('agency') }}
