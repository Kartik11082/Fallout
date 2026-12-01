select
    code  as property_type_code,
    label as property_type_label
from {{ ref('property_type') }}
