# Fallout: U.S. mortgage lending, 2007-2017

<a href="https://deepwiki.com/Kartik11082/Fallout"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>

A data platform on AWS that turns the public Home Mortgage Disclosure Act (HMDA) loan records into a static dashboard about how mortgage lending collapsed after 2008 and recovered.

**Live dashboard:** https://d19zrg0bl8qncx.cloudfront.net

**Stack:** Airflow 3 (Docker), PySpark, dbt-athena, Apache Iceberg, Amazon S3, Athena, Glue, CloudFront, Terraform, React, TypeScript, Vite, Recharts; scikit-learn, statsforecast, mlforecast, LightGBM

## Status

| What | State |
| --- | --- |
| Download CFPB files to Bronze, fingerprint them, check the record count | Done |
| Spark: Bronze to typed Silver Parquet | Done |
| dbt: Silver to Gold Iceberg facts, dimensions and marts, with tests | Done |
| Dashboard on S3 + CloudFront, including a Provenance page | Done |
| All years, 2007-2017, loaded and verified | Done |
| Treasury 10-year yield, consumer price index, dollars in 2017 prices | Done |
| Rebuild the dashboard as a story | Done |
| Forecasting: panel, four models, backtest and scores | Done |
| Forecasting: tests, MLflow, SageMaker job, dashboard tab | Built; first SageMaker run to do |
| Denial classifier, fairness audit | Planned |
| Ask box (a typed question picks a chart) | Planned |
| CI on GitHub Actions; move the site off AWS | Planned |

All eleven years are loaded: 187,462,446 records, each year matching the count the CFPB publishes.

## Forecasting

Applications and Real Dollars originated, forecast for each state, DC and one "other" row and added up to the national total. The code is in `ml/`; chapter 6 of the dashboard shows the results once the first SageMaker run is published.

- **Data:** `mart_ml_state_year`, 52 rows a year for 2007-2017, with the 10-year Treasury rate. The `hmda_ml` Airflow DAG writes it to the lake's `ml/` folder as Parquet, after the same checks the site export runs.
- **Models:** "same as last year" (the baseline); AutoARIMA for each state; one LightGBM for all states on growth rates, tuned with Optuna on earlier years only; and a rates model, one ridge regression of growth on the latest growth and the change in the year-end 10-year rate.
- **Backtest:** every forecast sees only the years up to its origin. One year ahead covers 2012-2017, three years ahead 2014-2017. Each model is scored with MASE and WAPE against the baseline on the same folds, and gets a range from its own earlier misses.
- **Runs:** the `hmda_ml` DAG runs the forecast as a SageMaker processing job, copies its two result files to the lake's `ml/forecast/latest/` and republishes the site. Every run is logged to a SageMaker serverless MLflow app (or, without one, to a local MLflow store in the run's output folder).
- **Checks:** tests show no model ever receives a year after its origin (and that the check fails on a deliberately leaky cut), two runs give byte-identical files, and the files keep their columns with no empty values outside the interval and rate-effect columns.

What it found:

- One year ahead, every model beats the baseline. ARIMA scores best, mostly because it predicts the average of the earlier years, which happened to suit the rebound.
- No model that learns only from past lending saw the 2014 drop. The rates model came closest: rates jumped in late 2013, and in every fold a one-point rise was followed by about 11-14% fewer applications the next year.
- Three years ahead, rates add nothing, and "same as last year" is hard to beat.

## Planned: models and experiments

Designed, not built yet.

- **Denial classifier:** predicts denied or approved from loan, income and property fields. Race, ethnicity and sex are never inputs. Logistic regression, random forest and gradient boosting are tuned and compared on 2007 only.
- **Experiments:** how the 2007 model ages compared with one retrained every year, and how much of the fall in the Denial Rate the applications themselves explain.
- **Fairness audit:** outcomes and errors by race, ethnicity and sex (Fairlearn).
- **Infrastructure:** SageMaker jobs started by Airflow, trials tracked in MLflow, the winner kept in the SageMaker Model Registry. The forecasting data is small enough for a laptop; the classifier is what needs SageMaker.

## Where it came from

This started as a 24-hour hackathon entry. The original version was removed from the repo and is still available at the git tag `hackathon-v1`.

Every number now comes from a tested pipeline, and definitions are chosen to be correct for HMDA.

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
   |  Airflow: export marts to JSON, Parquet and CSV
   v
S3 site bucket (private) -> CloudFront -> React dashboard
```

One Airflow DAG, `hmda_pipeline`, runs it all. Its `years` setting picks the years to load (default: 2017). For each year it downloads the loan file and the lender (Panel) file, checks them and writes Silver; then `dbt_build` runs once, and `export_marts_json` publishes the marts. A second DAG, `hmda_ml`, writes the forecast panel to the lake's `ml/` folder for the forecasting code.

Two reference series, the 10-year Treasury yield (U.S. Treasury) and the consumer price index (BLS), follow the same path in plain Python instead of Spark. The index restates dollars in 2017 prices.

The dashboard has no server and runs no queries. It is a static React build that reads ten JSON files from the same CloudFront address: `meta.json`, plus the yearly funnel, states by year, loan mix, story eras, provenance, applicant profile, lender concentration, denial breakdown and price index. The export also writes `rates.json`, which no chart uses yet, plus Parquet and CSV copies of the marts.

### Definitions

| Term | Definition (HMDA `action_taken` codes) |
| --- | --- |
| Applications | Codes 1-5. Purchased loans (6) and preapproval requests (7, 8) are left out |
| Denial Rate | Denied (3) / decided (1, 2, 3) |
| Approval Rate | Approved (1, 2) / decided (1, 2, 3) |
| Origination Rate | Originated (1) / Applications. Never called an "approval rate" |
| Real Dollars | Originated dollars restated in 2017 prices with the consumer price index |
| Trough Year | The year from 2008 on with the lowest Real Dollars originated |
| Dollar Recovery Year | The first year after 2007 whose Real Dollars reach 95% of 2007's |
| Volume Recovery | Applications in the latest year as a share of 2007's |

### What is checked

- **Provenance:** a year is a *Verified Year* only when the records loaded equal the count the CFPB publishes. Each file's SHA-256 and the result are on the dashboard's Provenance page.
- **Silver:** row count and per-column nulls must match Bronze.
- **Gold:** dbt tests for keys, relationships, accepted codes, rates between 0 and 1, and state and loan-mix totals adding up to the yearly totals.
- **Reference series:** each series is pinned by SHA-256, so changed data fails the run.
- **Export:** each file's row count must equal the table's, required columns must exist, and NaN can't be written. `meta.json` is written last, so a half-finished export is never announced.

## Layout

```
airflow/              docker-compose, Airflow image with Spark and dbt, DAG and task code (dags/hmda/)
dbt/                  dbt-athena project: seeds, staging, facts, dimensions, marts, tests
infra/terraform/      S3, Glue, Athena, IAM, site bucket and CloudFront
frontend/             React + Vite dashboard (src/data reads and shapes the JSON)
ml/                   forecasting: its own Python 3.12 uv project (models, backtest, tests)
scripts/              deploy_site.ps1: build and publish the dashboard
tests/                pytest for the pipeline code (Spark tests run in the container)
```

## Run it

You need an AWS account, an AWS CLI profile named `hmda`, Docker, Terraform 1.7 or later, Node 20.19 or later, and `uv`.

1. **Infrastructure.** From `infra/terraform`: `terraform init`, then `terraform apply`. `terraform output` prints the bucket names, Athena workgroup and CloudFront distribution.
2. **Airflow settings.** Create `airflow/.env` with `AIRFLOW_UID`, a `FERNET_KEY`, and these variables, taken from `terraform output`: `AIRFLOW_VAR_HMDA_LAKE_BUCKET`, `AIRFLOW_VAR_HMDA_ATHENA_WORKGROUP`, `AIRFLOW_VAR_HMDA_BRONZE_DATABASE`, `AIRFLOW_VAR_HMDA_SITE_BUCKET`, `AIRFLOW_VAR_HMDA_DISTRIBUTION_ID`, `AIRFLOW_VAR_HMDA_SAGEMAKER_ROLE_ARN` (`sagemaker_role_arn`) and `AIRFLOW_VAR_HMDA_MLFLOW_APP_ARN` (`mlflow_app_arn`). The containers read your `~/.aws` folder with `AWS_PROFILE=hmda`.
3. **Pipeline.** From `airflow/`: `docker compose build`, then `docker compose up -d`. Wait until `airflow-apiserver` is healthy (`docker compose ps`), then trigger `hmda_pipeline` from the UI at http://localhost:8080 or with `docker compose exec airflow-scheduler airflow dags trigger hmda_pipeline`. Spark needs about 4 GB, so give Docker at least 8 GB.
4. **Dashboard.** From the repo root: `.\scripts\deploy_site.ps1 -DryRun` to see what would change, then `.\scripts\deploy_site.ps1`. It builds the site, uploads it without touching `data/`, and clears CloudFront's cache for the page.
5. **Forecasts.** Trigger `hmda_ml` after `hmda_pipeline`. It exports the panel, runs the forecast as a SageMaker job (a few minutes on `ml.t3.xlarge`, billed), promotes the results and republishes the site. To run the same code on a laptop, download `ml/forecast/input/state_year.parquet` from the lake bucket into a folder, then run `uv run --directory ml python -m fallout_ml.forecast --input <that folder> --output <folder>`. It writes `forecast_backtest.parquet` and `forecast_scores.parquet` in about 2 minutes.

To work on the dashboard locally: `cd frontend`, `npm install`, `npm run dev`. The dev server forwards `/data` to the live CloudFront site; set `DATA_ORIGIN` to use another one.

### Tests

- Pipeline code: `uv run pytest` (Spark tests are skipped on Windows).
- Forecasting code: `uv run --directory ml pytest` (Python 3.12, its own environment).
- Spark tests, in the container: `docker compose run --rm airflow-cli bash -c "PYTHONPATH=/opt/airflow/dags pytest -p no:cacheprovider /opt/airflow/tests/test_silver.py"`
- Dashboard: `npm run lint` and `npm run build` in `frontend/`.

## Cost and lifespan

The project runs on an AWS Free plan. Static files and a few CloudFront invalidations cost next to nothing, and every resource is tagged `project=hmda-platform`. The Free plan ends after six months. The plan is to move the static site to GitHub Pages or Cloudflare Pages before then; the pipeline itself stops.

## Team

- Kartik Karkera (Kartik11082)
- Zafeer Rangoonwala (Zafeer-R)
