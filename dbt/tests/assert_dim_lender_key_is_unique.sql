-- A Lender appears once per Activity Year. dbt's `unique` test takes one column,
-- and the key has three, so this checks them together. Returns duplicate keys.
select year, respondent_id, agency_code, count(*) as n
from {{ ref('dim_lender') }}
group by year, respondent_id, agency_code
having count(*) > 1
