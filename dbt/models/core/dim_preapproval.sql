select
    code  as preapproval_code,
    label as preapproval_label
from {{ ref('preapproval') }}
