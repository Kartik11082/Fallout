# Fallout: U.S. mortgage lending, 2007-2017

<a href="https://deepwiki.com/Kartik11082/Fallout"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>

A data platform on AWS that turns the public Home Mortgage Disclosure Act (HMDA) loan records into a static dashboard about how mortgage lending collapsed after 2008 and recovered.

**Live dashboard:** https://d19zrg0bl8qncx.cloudfront.net

**Stack:** Airflow 3 (Docker), PySpark, dbt-athena, Apache Iceberg, Amazon S3, Athena, Glue, CloudFront, Terraform, React, TypeScript, Vite, Recharts

## Status

| Slice | What | State |
| --- | --- | --- |
| 1 | Download CFPB files to Bronze, fingerprint them, check the record count | Done |
| 2 | Spark: Bronze to typed Silver Parquet | Done |
| 3 | dbt: Silver to Gold Iceberg facts, dimensions and marts, with tests | Done |
| 4 | Dashboard on S3 + CloudFront, including a Provenance page | Done |
| 5 | CI on GitHub Actions | Next |
| 6 | Load and verify 2007-2016 | Planned |

Only **2017** is loaded so far: the all-records file, 14,285,496 records, matching the count the CFPB publishes. Pages that need other years say what they need instead of showing a number.

## Where it came from

This started as a 24-hour entry for the EnVision x BALC Hackathon 2026 ("Data Grand Prix"): a PySpark script, a FastAPI server and a React story. That version is still in `fallout/` and `hmda_state/`, and the tag `hackathon-v1` points at it.

The rebuild keeps the story and the React pages, but every number now comes from a tested pipeline. Definitions were chosen to be correct for HMDA rather than to match the hackathon, so some numbers differ from it.

## How it works

```
CFPB website
   |  Airflow: download, once per year
   v
S3 bronze/   original zip + manifest.json (SHA-256, published vs loaded record count)
   |  Spark, local mode inside the Airflow container
   v
S3 silver/   Parquet partitioned by year: typed, NA -> null, lineage columns
   |  dbt-athena: one `dbt build` (seeds, models, tests)
   v
S3 gold/     Iceberg tables: facts, dimensions, marts
   |  Airflow: export marts to JSON
   v
S3 site bucket (private) -> CloudFront -> React dashboard
```

One Airflow DAG, `hmda_pipeline(years=[2017])`, runs it all. For each year it downloads the loan file and the lender (Panel) file, checks them and writes Silver; then `dbt_build` runs once, and `export_marts_json` publishes the marts.

The dashboard has no server and runs no queries. It is a static React build that reads six JSON files from the same CloudFront address: `meta.json`, plus the yearly funnel, states by year, loan mix, story eras and provenance.

### Definitions

| Term | Definition (HMDA `action_taken` codes) |
| --- | --- |
| Applications | Codes 1-5. Purchased loans (6) and preapproval requests (7, 8) are left out |
| Denial Rate | Denied (3) / decided (1, 2, 3) |
| Approval Rate | Approved (1, 2) / decided (1, 2, 3) |
| Origination Rate | Originated (1) / Applications. Never called an "approval rate" |
| Floor Year, Recovery Year | Computed in dbt: the 2008-2010 year with the lowest Origination Rate, and the first year after it more than 2 points higher |

### What is checked

- **Provenance:** a year is a *Verified Year* only when the records loaded equal the count the CFPB publishes. Each file's SHA-256 and the result are on the dashboard's Provenance page.
- **Silver:** row count and per-column nulls must match Bronze.
- **Gold:** dbt tests for keys, relationships, accepted codes, rates between 0 and 1, and state and loan-mix totals adding up to the yearly totals.
- **Export:** each file's row count must equal the table's, required columns must exist, and NaN can't be written. `meta.json` is written last, so a half-finished export is never announced.

## Layout

```
airflow/              docker-compose, Airflow image with Spark and dbt, DAG and task code (dags/hmda/)
dbt/                  dbt-athena project: seeds, staging, facts, dimensions, marts, tests
infra/terraform/      S3, Glue, Athena, IAM, site bucket and CloudFront
frontend/             React + Vite dashboard (src/data reads and shapes the JSON)
scripts/              deploy_site.ps1: build and publish the dashboard
tests/                pytest for the pipeline code (Spark tests run in the container)
fallout/, hmda_state/ the original hackathon pipeline and data
```

## Run it

You need an AWS account, an AWS CLI profile named `hmda`, Docker, Terraform 1.7 or later, Node 20.19 or later, and `uv`.

1. **Infrastructure.** From `infra/terraform`: `terraform init`, then `terraform apply`. `terraform output` prints the bucket names, Athena workgroup and CloudFront distribution.
2. **Airflow settings.** Create `airflow/.env` with `AIRFLOW_UID`, a `FERNET_KEY`, and these variables, taken from `terraform output`: `AIRFLOW_VAR_HMDA_LAKE_BUCKET`, `AIRFLOW_VAR_HMDA_ATHENA_WORKGROUP`, `AIRFLOW_VAR_HMDA_BRONZE_DATABASE`, `AIRFLOW_VAR_HMDA_SITE_BUCKET`, `AIRFLOW_VAR_HMDA_DISTRIBUTION_ID`. The containers read your `~/.aws` folder with `AWS_PROFILE=hmda`.
3. **Pipeline.** From `airflow/`: `docker compose build`, then `docker compose up -d`. Wait until `airflow-apiserver` is healthy (`docker compose ps`), then trigger `hmda_pipeline` from the UI at http://localhost:8080 or with `docker compose exec airflow-scheduler airflow dags trigger hmda_pipeline`. Spark needs about 4 GB, so give Docker at least 8 GB.
4. **Dashboard.** From the repo root: `.\scripts\deploy_site.ps1 -DryRun` to see what would change, then `.\scripts\deploy_site.ps1`. It builds the site, uploads it without touching `data/`, and clears CloudFront's cache for the page.

To work on the dashboard locally: `cd frontend`, `npm install`, `npm run dev`. The dev server forwards `/data` to the live CloudFront site; set `DATA_ORIGIN` to use another one.

### Tests

- Pipeline code: `uv run pytest` (Spark tests are skipped on Windows).
- Spark tests, in the container: `docker compose run --rm airflow-cli bash -c "PYTHONPATH=/opt/airflow/dags pytest -p no:cacheprovider /opt/airflow/tests/test_silver.py"`
- Dashboard: `npm run lint` and `npm run build` in `frontend/`.

## Cost and lifespan

The project runs on an AWS Free plan. Static files and a few CloudFront invalidations cost next to nothing, and every resource is tagged `project=hmda-platform`. The Free plan ends after six months, at which point the live dashboard goes offline.

## Team

- Kartik Karkera (Kartik11082)
- Zafeer Rangoonwala (Zafeer-R)
