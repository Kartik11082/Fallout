-- One row per Activity Year × loan type × loan purpose: the change in Denial Rate
-- since the base year (var story_base_year, 2007), split into two parts (T3, D14):
--   mix_effect:    Decided Applications moving between groups
--   within_effect: denial rates changing inside each group
-- Kitagawa's symmetric split: each part uses the average of the two years' other
-- term, so the parts sum EXACTLY to the change (no leftover interaction term) and
-- don't depend on which year is called the start. Summed over a year's groups:
--   sum(mix_effect + within_effect) = Denial Rate(year) - Denial Rate(base year)
-- (assert_denial_decomposition_sums_to_rate_change).
with groups as (
    select
        year,
        loan_type_code,
        loan_purpose_code,
        loan_type_label,
        is_government_backed,
        loan_purpose_label,
        decided_applications,
        denials,
        cast(decided_applications as double)
            / sum(decided_applications) over (partition by year) as decided_share,
        cast(denials as double) / nullif(decided_applications, 0) as denial_rate
    from {{ ref('mart_loan_mix') }}
),

base as (
    select * from groups where year = {{ var('story_base_year') }}
)

select
    g.year,
    g.loan_type_code,
    g.loan_purpose_code,
    g.loan_type_label,
    g.is_government_backed,
    g.loan_purpose_label,
    g.decided_applications,
    g.denials,
    {{ var('story_base_year') }} as base_year,
    b.decided_share              as base_decided_share,
    b.denial_rate                as base_denial_rate,
    g.decided_share,
    g.denial_rate,
    (g.decided_share - b.decided_share) * (g.denial_rate + b.denial_rate) / 2   as mix_effect,
    (g.denial_rate - b.denial_rate) * (g.decided_share + b.decided_share) / 2   as within_effect
from groups g
-- inner join: a group missing from the base year drops out, and the sum test fails
join base b
    on  b.loan_type_code    = g.loan_type_code
    and b.loan_purpose_code = g.loan_purpose_code
