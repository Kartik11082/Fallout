select
    code  as owner_occupancy_code,
    label as owner_occupancy_label
from {{ ref('owner_occupancy') }}
