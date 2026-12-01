select
    code  as action_taken_code,
    label as action_taken_label
from {{ ref('action_taken') }}
