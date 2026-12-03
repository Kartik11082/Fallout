-- Done-when 5: every LAR Record finds its Lender in dim_lender.
-- A three-column `relationships` test, with one exception list: known_lender_gaps,
-- Lenders that CFPB's own Panel file leaves out. Returns one row per problem:
--   not listed        a Lender key with no Panel row that the seed does not name
--   count changed     a listed Lender whose LAR Record count is not the seed's count
--   gap not found     a listed Lender that now has a Panel row, or no LAR Records
--   listed twice      the same key twice in the seed
with unmatched as (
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
),

listed as (
    select year, respondent_id, agency_code, lar_records
    from {{ ref('known_lender_gaps') }}
),

loaded_years as (
    select distinct year from {{ ref('fct_lar_record') }}
)

select u.year, u.respondent_id, u.agency_code, u.lar_records,
       case when g.respondent_id is null then 'not listed' else 'count changed' end as problem
from unmatched u
left join listed g
    on  u.year = g.year
    and u.respondent_id = g.respondent_id
    and u.agency_code = g.agency_code
where g.respondent_id is null
   or g.lar_records <> u.lar_records

union all

-- Only years that are loaded: a Gold rebuilt from fewer years must not fail here.
select g.year, g.respondent_id, g.agency_code, g.lar_records, 'gap not found' as problem
from listed g
join loaded_years y on y.year = g.year
left join unmatched u
    on  u.year = g.year
    and u.respondent_id = g.respondent_id
    and u.agency_code = g.agency_code
where u.respondent_id is null

union all

select year, respondent_id, agency_code, count(*) as lar_records, 'listed twice' as problem
from listed
group by year, respondent_id, agency_code
having count(*) > 1
