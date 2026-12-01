select
    code  as loan_purpose_code,
    label as loan_purpose_label
from {{ ref('loan_purpose') }}
