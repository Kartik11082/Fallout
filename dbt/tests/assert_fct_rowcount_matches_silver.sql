-- Done-when 2: no LAR Record is lost or duplicated between Silver and Gold.
-- A singular test fails if it returns any rows: here, any year whose counts differ.
with silver as (
    select year, count(*) as n from {{ source('silver', 'lar') }} group by year
),
gold as (
    select year, count(*) as n from {{ ref('fct_lar_record') }} group by year
)
select
    coalesce(s.year, g.year) as year,
    s.n as silver_rows,
    g.n as gold_rows
from silver s
full outer join gold g on s.year = g.year
where s.n is distinct from g.n
