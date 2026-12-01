-- story_eras has exactly one row, and its eras are null ONLY while no
-- Crisis Window year (2008–2010) is loaded. Returns a row describing each problem.
select 'story_eras must have exactly 1 row' as problem
from {{ ref('story_eras') }}
having count(*) <> 1

union all

select 'floor_year is null although a 2008–2010 year is loaded'
from {{ ref('story_eras') }}
where floor_year is null and crisis_window_years_loaded > 0

union all

select 'floor_year is set although no 2008–2010 year is loaded'
from {{ ref('story_eras') }}
where floor_year is not null and crisis_window_years_loaded = 0

union all

select 'floor_year is outside the Crisis Window'
from {{ ref('story_eras') }}
where floor_year not between 2008 and 2010

union all

select 'recovery_year is not after floor_year'
from {{ ref('story_eras') }}
where recovery_year <= floor_year
