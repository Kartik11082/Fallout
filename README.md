# HMDA Mortgage Story: Collapse and Recovery, 2007-2017
<a href="https://deepwiki.com/Kartik11082/Fallout"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>

An interactive data story that processes eleven years of U.S. Home Mortgage Disclosure Act (HMDA) records with PySpark and shows how mortgage lending collapsed after 2008 and recovered.

**Context:** EnVision x BALC Hackathon 2026, "Data Grand Prix" data visualization challenge · **Stack:** PySpark, Python, FastAPI, React, TypeScript, Vite, Recharts, react-simple-maps, Tailwind CSS

## Summary
- The challenge asked teams to tell the story of the U.S. mortgage market's collapse and recovery using the public HMDA historic data for 2007-2017, in 24 hours and through visuals rather than text.
- Scope a very large dataset, find the crash floor and the recovery inflection point, show shifts in loan type and purpose, compare states, and close with an executive summary.
- Wrote a PySpark pipeline that processes one year's raw file at a time and merges yearly aggregates into a single JSON state file, then exported chart- and page-ready JSON. A FastAPI service serves those files, and a React front end presents them as a five-page narrative.
- About 155.1M loan applications across 2007-2017 were aggregated (sum of yearly counts in `hmda_state/cumulative_state.json`). The story shows applications peaking at 21.8M in 2007 and the government-backed share of originated loans rising from 6% in 2007 to 26% in 2017.

## How it works
`raw HMDA CSV (per year) -> mainPipeline.py (PySpark) -> hmda_state/cumulative_state.json -> export_story_json.py -> FastAPI -> React`
- `mainPipeline.py` computes yearly applications, originations and denials, loan type and purpose mix, borrower profiles and state volumes, then writes frontend JSON to `hmda_state/frontend/`.
- Separate pipelines build the gap chart, loan-type composition, loan amount composition and refinance wave datasets in `fallout/output/`.
- `export_story_json.py` turns the cumulative state into five page payloads: landing, collapse, recovery, behavior shift and summary.
- The front end walks through Overview, Collapse, Recovery, Behavior Shift and Summary pages, with area charts, a state choropleth with a year slider, a top/bottom state leaderboard and summary cards.

## Layout
```
fallout/app.py                   FastAPI server for /chart1-6 and /story/* JSON
fallout/pipelines/               PySpark aggregation and JSON export scripts
fallout/visualizations/          Static plots used while exploring the data
fallout/output/                  Generated chart and story JSON
fallout/explanationGraphs.txt    Per-graph method and formula notes
hmda_state/                      Cumulative yearly aggregates and frontend JSON
frontend/                        React + Vite app (src/components holds each page)
frontend/API_ENDPOINTS.md        /story/* response contract
```

## Run it
The generated JSON is committed, so the API and front end run without the raw data.
1. API (port 8000): `pip install fastapi uvicorn`, then `cd fallout && uvicorn app:app --port 8000`
2. Front end (port 5173): `cd frontend`, `npm install`, `npm run dev`. Set `VITE_API_BASE_URL` if the API is not at `http://localhost:8000`.
3. To rebuild the data: download the yearly files from the CFPB HMDA historic data page, install `pyspark` (Java 17 or later), then from the repo root run `python fallout/pipelines/mainPipeline.py --year <year> --file <path-to-csv>` for each year, followed by `python fallout/pipelines/export_story_json.py`. The chart pipelines read raw files from `fallout/data/`.

## Team
- Kartik Karkera (Kartik11082)
- Zafeer Rangoonwala (Zafeer-R)
