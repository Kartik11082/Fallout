-- One row per Activity Year loaded. Story eras (Floor Year, Recovery Year) come in step 7.
select distinct year
from {{ ref('stg_lar') }}
