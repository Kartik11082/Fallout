{#
    Fixed bands for a dollar column, from a list of cut points (thousands).
    band_order gives 0 for "Not reported", then 1, 2, ... from the lowest band up,
    so charts can sort by it; band_label gives the matching text.
    A value equal to a cut point goes in the band above it: [50, 75) is "$50k–75k".
#}

{% macro band_order(column, cuts) -%}
    case when {{ column }} is null then 0
    {%- for cut in cuts %} when {{ column }} < {{ cut }} then {{ loop.index }}{% endfor %}
    else {{ cuts | length + 1 }} end
{%- endmacro %}

{% macro band_label(column, cuts) -%}
    case when {{ column }} is null then 'Not reported'
    {%- for cut in cuts %}
        {%- if loop.first %} when {{ column }} < {{ cut }} then 'Under ${{ cut }}k'
        {%- else %} when {{ column }} < {{ cut }} then '${{ cuts[loop.index0 - 1] }}k–{{ cut }}k'
        {%- endif %}
    {%- endfor %}
    else '${{ cuts[-1] }}k and over' end
{%- endmacro %}
