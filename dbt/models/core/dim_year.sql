-- One row per Activity Year loaded. The story eras are computed in story_eras.
select distinct year
from {{ ref('stg_lar') }}
