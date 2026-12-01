select
    code  as lien_status_code,
    label as lien_status_label
from {{ ref('lien_status') }}
