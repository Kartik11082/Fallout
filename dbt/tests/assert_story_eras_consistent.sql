-- story_eras has exactly one row, and each era agrees with mart_yearly_funnel.
-- Returns a row describing each problem.
select 'story_eras must have exactly 1 row' as problem
from {{ ref('story_eras') }}
having count(*) <> 1

-- ---------- the Real Dollar eras (D29, O1) ----------
-- The subqueries read the dbt vars, not columns of e: Athena rejects a subquery
-- that refers to the outer row ("correlated subquery is not supported").

union all

select 'new eras are set although the base year or a later year is missing'
from {{ ref('story_eras') }}
where (not base_year_loaded or later_years_loaded = 0)
  and (trough_year is not null or latest_year is not null or volume_recovery is not null)

union all

select 'new eras are null although the base year and a later year are loaded'
from {{ ref('story_eras') }}
where base_year_loaded and later_years_loaded > 0
  and (trough_year is null or latest_year is null or volume_recovery is null)

union all

select 'trough_year is not the lowest Real Dollars year after the base year'
from {{ ref('story_eras') }} e
join {{ ref('mart_yearly_funnel') }} f on f.year = e.trough_year
where e.trough_year <= e.base_year
   or f.originated_amount_real_000s > (
        select min(originated_amount_real_000s)
        from {{ ref('mart_yearly_funnel') }}
        where year > {{ var('story_base_year') }}
   )

union all

select 'dollar_recovery_year is wrong: an earlier year reached the threshold, or it did not'
from {{ ref('story_eras') }} e
where e.base_year_loaded
  and e.dollar_recovery_year is distinct from (
        select min(f.year)
        from {{ ref('mart_yearly_funnel') }} f
        join {{ ref('mart_yearly_funnel') }} b on b.year = {{ var('story_base_year') }}
        where f.year > b.year
          and f.originated_amount_real_000s >= {{ var('dollar_recovery_threshold') }} * b.originated_amount_real_000s
  )

union all

select 'volume_recovery is not latest Applications / base-year Applications'
from {{ ref('story_eras') }} e
join {{ ref('mart_yearly_funnel') }} l on l.year = e.latest_year
join {{ ref('mart_yearly_funnel') }} b on b.year = e.base_year
where abs(e.volume_recovery - cast(l.applications as double) / b.applications) > 1e-12
   or e.latest_year <> (select max(year) from {{ ref('mart_yearly_funnel') }})
