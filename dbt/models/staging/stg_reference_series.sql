-- One row per observation of a reference series (ADR 0012): the 10-year Treasury
-- yield (treasury_10y, daily) and CPI-U (cpi_u, monthly). Silver keeps every
-- Bronze row, so `value` can be null (a bond-market holiday such as 10/11/2010).
select
    series_id,
    observation_date,
    cast(
        year (observation_date) as integer
    ) as year, -- the same type as LAR's year
    value,

-- lineage (added by hmda/reference.py)


source_file,
    source_sha256,
    ingested_at

from {{ source('silver', 'reference_series') }}
