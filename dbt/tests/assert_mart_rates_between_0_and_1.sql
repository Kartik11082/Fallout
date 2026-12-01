-- Every rate in mart_yearly_funnel is a share: present, and between 0 and 1.
-- Returns each year with a rate outside that range.
select year, denial_rate, approval_rate, origination_rate, preapproval_application_denial_rate
from {{ ref('mart_yearly_funnel') }}
where denial_rate is null or denial_rate not between 0 and 1
   or approval_rate is null or approval_rate not between 0 and 1
   or origination_rate is null or origination_rate not between 0 and 1
   or preapproval_application_denial_rate is null
   or preapproval_application_denial_rate not between 0 and 1
