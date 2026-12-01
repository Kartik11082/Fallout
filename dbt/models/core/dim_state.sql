select
    state_code as state_key,
    state_abbr,
    state_name
from {{ ref('states') }}

union all

-- LAR Records with no state reported (197,158 in 2017) join here instead of vanishing
select 'NA', 'NA', 'Unknown'
