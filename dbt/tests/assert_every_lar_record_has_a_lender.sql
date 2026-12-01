-- Done-when 5: every LAR Record finds its Lender in dim_lender.
-- A three-column `relationships` test. Returns each unmatched Lender key
-- with the number of LAR Records it carries.
select
    f.year,
    f.respondent_id,
    f.agency_code,
    count(*) as lar_records
from {{ ref('fct_lar_record') }} f
left join {{ ref('dim_lender') }} d
    on  f.year = d.year
    and f.respondent_id = d.respondent_id
    and f.agency_code = d.agency_code
where d.respondent_id is null
group by f.year, f.respondent_id, f.agency_code
