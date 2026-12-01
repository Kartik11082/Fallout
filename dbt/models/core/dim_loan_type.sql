select
    code  as loan_type_code,
    label as loan_type_label,
    code in (2, 3, 4) as is_government_backed -- FHA, VA, FSA/RHS (CONTEXT.md: Government-Backed Loan)
from {{ ref('loan_type') }}
