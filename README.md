# Fallout: U.S. mortgage lending, 2007-2017

<a href="https://deepwiki.com/Kartik11082/Fallout"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>

A data platform on AWS that turns the public Home Mortgage Disclosure Act (HMDA) loan records into a static dashboard about how mortgage lending collapsed after 2008 and recovered.

**Live dashboard:** https://d19zrg0bl8qncx.cloudfront.net

**Stack:** Airflow 3 (Docker), PySpark, dbt-athena, Apache Iceberg, Amazon S3, Athena, Glue, CloudFront, Terraform, React, TypeScript, Vite, Recharts, DuckDB-WASM, Vercel Functions and AI Gateway; scikit-learn, statsforecast, mlforecast, LightGBM

## Status

| What | State |
| --- | --- |
| Download CFPB files to Bronze, fingerprint them, check the record count | Done |
| Spark: Bronze to typed Silver Parquet | Done |
| dbt: Silver to Gold Iceberg facts, dimensions and marts, with tests | Done |
| Dashboard on S3 + CloudFront | Done |
| All years, 2007-2017, loaded and verified | Done |
| Treasury 10-year yield, consumer price index, dollars in 2017 prices | Done |
| One-page dashboard, search first | Built and tested; not published yet |
| Forecasting: panel, four models, backtest and scores | Done |
| Forecasting: tests, MLflow, SageMaker job, dashboard chart | Live from a laptop run; SageMaker job not run yet |
| Denial classifier: tuning, selection, drift, Pool Swap, dashboard chart | Live from laptop runs; model registry and Airflow jobs to do |
| Search (a typed question picks a chart) | Built and tested; Vercel deployment to do |
| Fairness audit | Planned |
| CI on GitHub Actions; move the site off AWS | Planned |

All eleven years are loaded: 187,462,446 records, each year matching the count the CFPB publishes.

## Forecasting

Applications and Real Dollars originated, forecast for each state, DC and one "other" row and added up to the national total. The code is in `ml/`; the dashboard's machine learning tab shows every model's national forecasts.

- **Data:** `mart_ml_state_year`, 52 rows a year for 2007-2017, with the 10-year Treasury rate. The `hmda_ml` Airflow DAG writes it to the lake's `ml/` folder as Parquet, after the same checks the site export runs.
- **Models:** "same as last year" (the baseline); AutoARIMA for each state; one LightGBM for all states on growth rates, tuned with Optuna on earlier years only; and an interest rate regression, one ridge regression of growth on the latest growth and the change in the year-end 10-year rate.
- **Backtest:** every forecast sees only the years up to its origin. One year ahead covers 2012-2017, three years ahead 2014-2017. Each model is scored with MASE and WAPE against the baseline on the same folds, and gets a range from its own earlier misses.
- **Runs:** the `hmda_ml` DAG runs the forecast as a SageMaker processing job, copies its two result files to the lake's `ml/forecast/latest/` and republishes the site. Every run is logged to a SageMaker serverless MLflow app (or, without one, to a local MLflow store in the run's output folder). The account's quota for MLflow apps is 0, so the published results come from a laptop run, promoted with `scripts/promote_ml_run.py`.
- **Checks:** tests show no model ever receives a year after its origin (and that the check fails on a deliberately leaky cut), two runs give byte-identical files, and the files keep their columns with no empty values outside the interval and rate-effect columns.

What it found:

- One year ahead, every model beats the baseline. ARIMA scores best, mostly because it predicts the average of the earlier years, which happened to suit the rebound.
- No model that learns only from past lending saw the 2014 drop. The interest rate regression came closest: rates jumped in late 2013, and in every fold a one-point rise was followed by about 8-14% fewer applications the next year.
- Three years ahead, "same as last year" is hard to beat. Only the interest rate regression does it (25% smaller errors for applications, 4% for money lent), and not because of rates: their effect in it is about zero or slightly positive.

## Denial classifier

Predicts whether a decided application was denied, then asks two questions: do the rules learned in 2007 still work in later years, and how much of the fall in the Denial Rate after 2008 comes from who applied? The dashboard's machine learning tab shows both answers.

- **Data:** the `hmda_ml` DAG unloads a sample of 500,000 decided applications a year, 2007-2017, drawn in proportion within each state and outcome. Each year's sample Denial Rate is within 0.1 points of the full year's.
- **Inputs:** loan amount and income in 2017 dollars, loan-to-income, the state, and six loan and property codes. Race, ethnicity and sex are never inputs.
- **Choosing a model:** logistic regression, random forest and gradient boosting (scikit-learn's `HistGradientBoostingClassifier`) are each tuned with 25 random candidates and scored by log loss over the same 5 folds of 2007 rows only. "Predict the 2007 Denial Rate for everyone" is the baseline. Gradient boosting won (log loss 0.575; random forest 0.578, logistic 0.593, baseline 0.630), and its settings are frozen for every later year.
- **Drift:** experiment A trains once on 2007 and scores every later year; experiment B retrains on the year before each one. The gap between them is how much the old rules have aged.
- **Pool Swap:** A's average prediction for a year is the Denial Rate 2007's rules would give that year's applicants. The change from 2007 splits into the part explained by who applied and the unexplained rest.
- **Runs:** the published runs were on a laptop, because the account's quota for SageMaker MLflow apps is 0. Each tuning run logs its candidates to a local MLflow store in its output folder, and `scripts/promote_ml_run.py` copies the result files to the lake's `ml/classifier/latest/` for the site export.
- **Checks:** a test fails if any fit sees a year it should not (the tuning, both experiments and the Pool Swap's own check). Two runs give identical files. The Pool Swap is published only when the 2007 model's out-of-fold average prediction is within 0.5 points of the 2007 Denial Rate.

What it found:

- The 2007 model ages. Its AUC falls from 0.70 in 2008 to 0.64-0.65 in 2009-2013, and comes back to 0.70 by 2017. Retraining each year keeps AUC at 0.68-0.75, higher than A in every year after 2008.
- The Denial Rate was 8 to 12 points below 2007 in every year from 2009. The change in who applied explains 1.6 to 4.5 points of that, growing after 2013; the rest is not explained by anything the model sees.
- The Pool Swap check passed: the 2007 model's average prediction was 32.45% against an actual 32.46%.

## The dashboard

One page for readers with no finance background. A search bar comes first, and below it two tabs. Every section on them asks a question, answers it in a sentence or two, and then shows the charts behind the answer.

- **The story:** where lending fell (a map and a state ranking); whether people stopped applying or lenders said no; who was turned down and who got help; what the money was for. Everything compares 2007 with the year on the slider, and follows the chosen state where the data has states.
- **Machine learning:** two sections, each with its main model first. *Time series predictions* shows ARIMA's forecasts of applications, then the other models, one and three years ahead. *Denial classification* shows how well gradient boosting tells who was turned down, then the other classifiers, and the 2007 rules against a model retrained each year.
- **How it works:** `frontend/src/dashboard/` turns the data and the visitor's choices into every answer, title, number and chart series. It is plain functions with no React in them, so the tests check the words a visitor reads. The components only draw the result.
- **Data it loads:** `meta.json`, the yearly funnel, states by year, loan mix and applicant profile when the page opens. Loans by state load the first time a state is picked, and the model result files when the machine learning tab opens.

## Search

The search bar turns a typed question into a chart. The answer is never generated text or generated SQL.

- **Registry:** `ask/functions.json` lists the eight chart actions (trend, state ranking, comparison, single value, breakdown, map, definition, start over), the ten measures and every value a question can produce: years, the 50 states and DC, loan types and purposes. Nothing outside it reaches the SQL.
- **Reading the question:** a Vercel function (`frontend/api/ask.ts`) sends the question and the registry's options to TypeSafe's Jev model through Vercel AI Gateway in one request (about 4,000 input tokens, or $0.00017). It offers only the states and years the question names (two states are always compared), and asks again with the full lists if that left something out. Jev picks the action and a value for each parameter, with probabilities. The function fills unstated parameters with defaults, checks the business rules, and answers when the lowest confidence it used (Call Confidence) is at least 0.7. From 0.5 to 0.7 the page asks "Did you mean …?" first. It authenticates with the project's Vercel OIDC token, so no key is stored. A Vercel WAF rule limits each visitor, and an AI Gateway daily budget caps spending.
- **Answering:** the browser builds the SQL from fixed templates and runs it with DuckDB-WASM over `mart_state_loan_mix` (year x state x loan type x purpose, published as Parquet). Rates are recomputed from summed counts. The page shows a title and a chart, and a button that opens the matching part of the dashboard.
- **Two measures and comparisons:** a trend, a single value or a comparison can show two measures, with a chart for each ("compare Texas and Florida applications and denials"). A comparison of two states, loan types or purposes is drawn year by year unless the question names one year. Two states' denials are shown as the Denial Rate, because the counts mostly show which state is bigger.
- **Without the function:** the three sample questions carry their own answer, so they work on any host, including CloudFront.
- **Spot checks:** on the published file, 10 of 10 checked answers matched the dashboard's data exactly. Of 45 questions put to Jev on 2026-12-10, 35 were answered outright, 34 of them as intended; 6 got a "Did you mean", 3 of them with the right guess; and 4 were rightly refused (`ask/spot_checks.json`).

## Planned: fairness audit

Outcomes and errors by race, ethnicity and sex (Fairlearn), on a larger test sample, with bootstrap intervals on every gap.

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

One Airflow DAG, `hmda_pipeline`, runs it all. Its `years` setting picks the years to load (default: 2017). For each year it downloads the loan file and the lender (Panel) file, checks them and writes Silver; then `dbt_build` runs once, and `export_marts_json` publishes the marts. A second DAG, `hmda_ml`, writes the forecast panel and the classifier sample to the lake's `ml/` folder for the model code.

Two reference series, the 10-year Treasury yield (U.S. Treasury) and the consumer price index (BLS), follow the same path in plain Python instead of Spark. The index restates dollars in 2017 prices.

The dashboard is a static React build that reads JSON files from the same address. Only a typed question needs a server, the Vercel function. `meta.json` lists every published file, so the page can tell which model results exist. The export publishes more than the page reads: the story eras, the file provenance, the lender, denial, interest rate and price index marts, and Parquet and CSV copies of the marts.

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

- **Provenance:** a year is a *Verified Year* only when the records loaded equal the count the CFPB publishes. Each file's SHA-256 and the result are published in `data/provenance.json`.
- **Silver:** row count and per-column nulls must match Bronze.
- **Gold:** dbt tests for keys, relationships, accepted codes, rates between 0 and 1, and state and loan-mix totals adding up to the yearly totals.
- **Reference series:** each series is pinned by SHA-256, so changed data fails the run.
- **Export:** each file's row count must equal the table's, required columns must exist, and NaN can't be written. `meta.json` is written last, so a half-finished export is never announced.

## Layout

```
airflow/              docker-compose, Airflow image with Spark and dbt, DAG and task code (dags/hmda/)
dbt/                  dbt-athena project: seeds, staging, facts, dimensions, marts, tests
infra/terraform/      S3, Glue, Athena, IAM, site bucket and CloudFront
frontend/             React + Vite dashboard (src/dashboard holds its logic, src/ask the search's)
ml/                   forecasting and the denial classifier: its own Python 3.12 uv project
ask/                  the search's registry (functions.json) and spot-check log
scripts/              deploy_site.ps1 builds and publishes the dashboard; promote_ml_run.py publishes a laptop run's results
tests/                pytest for the pipeline code (Spark tests run in the container)
```

## Run it

You need an AWS account, an AWS CLI profile named `hmda`, Docker, Terraform 1.7 or later, Node 20.19 or later, and `uv`.

1. **Infrastructure.** From `infra/terraform`: `terraform init`, then `terraform apply`. `terraform output` prints the bucket names, Athena workgroup and CloudFront distribution. `sagemaker.tf` also creates a SageMaker MLflow app; on an account whose quota for those is 0, that one resource fails and the rest still apply.
2. **Airflow settings.** Create `airflow/.env` with `AIRFLOW_UID`, a `FERNET_KEY`, and these variables, taken from `terraform output`: `AIRFLOW_VAR_HMDA_LAKE_BUCKET`, `AIRFLOW_VAR_HMDA_ATHENA_WORKGROUP`, `AIRFLOW_VAR_HMDA_BRONZE_DATABASE`, `AIRFLOW_VAR_HMDA_SITE_BUCKET`, `AIRFLOW_VAR_HMDA_DISTRIBUTION_ID`, `AIRFLOW_VAR_HMDA_SAGEMAKER_ROLE_ARN` (`sagemaker_role_arn`) and, if the account can create an MLflow app, `AIRFLOW_VAR_HMDA_MLFLOW_APP_ARN` (`mlflow_app_arn`). The containers read your `~/.aws` folder with `AWS_PROFILE=hmda`.
3. **Pipeline.** From `airflow/`: `docker compose build`, then `docker compose up -d`. Wait until `airflow-apiserver` is healthy (`docker compose ps`), then trigger `hmda_pipeline` from the UI at http://localhost:8080 or with `docker compose exec airflow-scheduler airflow dags trigger hmda_pipeline`. Spark needs about 4 GB, so give Docker at least 8 GB.
4. **Dashboard.** From the repo root: `.\scripts\deploy_site.ps1 -DryRun` to see what would change, then `.\scripts\deploy_site.ps1`. It builds the site, uploads it without touching `data/`, and clears CloudFront's cache for the page.
5. **Forecasts.** Trigger `hmda_ml` after `hmda_pipeline`. It exports the panel, runs the forecast as a SageMaker job (a few minutes on `ml.t3.xlarge`, billed), promotes the results and republishes the site. To run the same code on a laptop, download `ml/forecast/input/state_year.parquet` from the lake bucket into a folder, then run `uv run --directory ml python -m fallout_ml.forecast --input <that folder> --output <folder>`. It writes `forecast_backtest.parquet` and `forecast_scores.parquet` in about 2 minutes.
6. **Classifier, on a laptop.** `hmda_ml` also unloads the classifier sample to the lake's `ml/classifier/sample/`. Copy it with `aws s3 sync s3://<lake bucket>/ml/classifier/sample/ data/ml/classifier/sample --profile hmda`, then, from the repo root (set `$env:FALLOUT_CODE_VERSION` first to stamp every result row with a code fingerprint; without it the rows say `local`):
   - Tune each family: `uv run --directory ml python -m fallout_ml.tune --input ../data/ml/classifier/sample --output ../data/ml/classifier/tuning/<name> --families <family>`
   - Choose: `uv run --directory ml python -m fallout_ml.selection --input ../data/ml/classifier/tuning --output ../data/ml/classifier/selection`
   - Drift and the Pool Swap: `uv run --directory ml python -m fallout_ml.drift --sample ../data/ml/classifier/sample --frozen ../data/ml/classifier/selection/frozen_configuration.json --output ../data/ml/classifier/drift/<name>`
   - Publish: `uv run python scripts/promote_ml_run.py classifier --run-name <name> data/ml/classifier/drift/<name> data/ml/classifier/selection` (add `--dry-run` first to see what it would upload; the same script takes `forecast` and a forecast output folder). Then republish the site data from `airflow/` with `docker compose exec airflow-scheduler python -c "from hmda.site_export import export_site; print(export_site())"`.

7. **Search on Vercel.** Create a Vercel project from this repository with Root Directory `frontend` and "Include files outside the Root Directory" on (the build reads `ask/` and `CONTEXT.md`). In the AI Gateway, buy a few dollars of credits (Jev is not on the free tier) and set a daily budget. In the Firewall, add one rate-limiting rule for the path `/api/ask`, keyed by IP. `frontend/vercel.json` sends `/data/*` and `/exports/*` to CloudFront.

To work on the dashboard locally: `cd frontend`, `npm install`, `npm run dev`. Typed questions need the Vercel function: run `vercel link`, `vercel env pull` and `vercel dev` instead (the OIDC token lasts 12 hours). The dev server forwards `/data` to the live CloudFront site; set `DATA_ORIGIN` to use another one.

### Tests

- Pipeline code: `uv run python -m pytest` (Spark tests are skipped on Windows).
- Model code: `uv run --directory ml python -m pytest` (Python 3.12, its own environment).
- Spark tests, in the container: `docker compose run --rm airflow-cli bash -c "PYTHONPATH=/opt/airflow/dags pytest -p no:cacheprovider /opt/airflow/tests/test_silver.py"`
- Dashboard: `npm run lint`, `npm test` (138 tests) and `npm run build` in `frontend/`. They cover the words and numbers the page shows, the search registry against the dbt seeds, the SQL against a Parquet fixture and the reading of Jev's answers; no test calls Jev.

## Cost and lifespan

The project runs on an AWS Free plan. Static files and a few CloudFront invalidations cost next to nothing, and every resource is tagged `project=hmda-platform`. The Free plan ends after six months. The plan is to move the static site to GitHub Pages or Cloudflare Pages before then; the pipeline itself stops.

## Team

- Kartik Karkera (Kartik11082)
- Zafeer Rangoonwala (Zafeer-R)
