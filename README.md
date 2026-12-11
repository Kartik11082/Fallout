# Fallout

Explore how U.S. mortgage lending collapsed after 2008, using 187 million public loan records.

[![Live demo](https://img.shields.io/badge/live_demo-fallout--smoky.vercel.app-24456e)](https://fallout-smoky.vercel.app)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/Kartik11082/Fallout)

Fallout downloads every home loan application that U.S. lenders reported from 2007 to 2017, models the data in an AWS lakehouse, and publishes a dashboard for readers with no finance background. You can type a question like "Compare Texas and Florida applications and denials" and get a chart.

[![The Fallout dashboard, with a search bar, headline numbers and a map of the change in lending by state](docs/dashboard.png)](https://fallout-smoky.vercel.app)

## What the data shows

- Applications fell 44%, from 21.4 million in 2007 to 12.1 million in 2017. The low was 10.1 million in 2014.
- After inflation, lenders lent 21% less in 2017 than in 2007. The amount fell in 43 of 51 states, counting D.C.
- Lenders turned down 21% of applications in 2017, down from 32% in 2007.
- In 2017, lenders turned down 33% of applicants earning under $50,000 and 14% of those earning over $150,000.
- The government backed 9% of home purchase loans in 2007, 47% in 2009 and 31% in 2017.

## Features

- A dashboard with a year slider, a clickable state map, and charts of who applied, who was turned down and what the money was for.
- A search bar that answers typed questions with charts. The [Jev](https://vercel.com/ai-gateway/models/jev) model picks from a [fixed list of options](ask/functions.json), so it never writes SQL or text.
- Forecasts of applications and money lent by state, with every model scored against the years that followed.
- A classifier that predicts denials. It never sees race, ethnicity or sex.
- Data checks at every stage. For each year, the number of records loaded must match the count the government publishes.

## How it works

```mermaid
flowchart LR
    CFPB[CFPB loan files] -->|Airflow| Bronze[(S3 bronze<br>original files)]
    Bronze -->|Spark| Silver[(S3 silver<br>typed Parquet)]
    Silver -->|dbt on Athena| Gold[(S3 gold<br>Iceberg tables)]
    Gold -->|JSON and Parquet| Files[Data files in this repo]
    Gold --> ML[ML models]
    ML -->|results| Files
    Files --> App[React dashboard on Vercel]
    App <-->|typed question| Jev[Jev]
```

The dashboard is a static site that reads the files in [`frontend/public/data`](frontend/public/data), so it needs no database. For a typed question, Jev picks the chart and DuckDB runs the query in the visitor's browser.

| Part | Built with |
| --- | --- |
| Pipeline | Airflow 3, PySpark, dbt, Docker |
| Storage and queries | S3, Iceberg, Glue, Athena |
| Infrastructure | Terraform, Vercel |
| Machine learning | scikit-learn, LightGBM, statsforecast, MLflow, SageMaker |
| Dashboard | React, TypeScript, Vite, Tailwind CSS, Recharts, DuckDB-WASM |

## Getting started

### Run the dashboard

You need [Node.js](https://nodejs.org) 20.19 or later. You don't need an AWS account, because the data is in this repository.

```bash
git clone https://github.com/Kartik11082/Fallout.git
cd Fallout/frontend
npm install
npm run dev
```

Open http://localhost:5173. The sample questions work here, but typed questions need the Vercel function.

<details>
<summary>Turn on typed questions</summary>

1. Create a Vercel project from this repository. Set the Root Directory to `frontend` and turn on "Include files outside the Root Directory".
2. Buy AI Gateway credits, because Jev isn't on the free tier. Set a daily budget too.
3. From `frontend/`, link the project and start Vercel's dev server:

   ```bash
   vercel link
   vercel env pull .env.local
   vercel dev
   ```

4. Open http://localhost:3000. The token from `vercel env pull` lasts 12 hours, so pull again when it expires.

If you deploy the site, add a Vercel Firewall rule that limits requests to `/api/ask` by IP address.

</details>

### Run the pipeline

You need an AWS account, an AWS CLI profile named `hmda`, Docker with at least 8 GB of memory, Terraform 1.13 or later, and [uv](https://docs.astral.sh/uv/). AWS charges for what you use.

<details>
<summary>1. Create the AWS resources</summary>

```bash
cd infra/terraform
terraform init
terraform apply
terraform output
```

`sagemaker.tf` creates a SageMaker MLflow app. If your account's quota for those is 0, that resource fails and Terraform still creates the rest.

</details>

<details>
<summary>2. Configure Airflow</summary>

Create `airflow/.env` with `AIRFLOW_UID`, a `FERNET_KEY`, and these values from `terraform output`:

| Variable | Terraform output |
| --- | --- |
| `AIRFLOW_VAR_HMDA_LAKE_BUCKET` | `lake_bucket` |
| `AIRFLOW_VAR_HMDA_ATHENA_WORKGROUP` | `athena_workgroup` |
| `AIRFLOW_VAR_HMDA_BRONZE_DATABASE` | `bronze_database` |
| `AIRFLOW_VAR_HMDA_SITE_BUCKET` | `site_bucket` |
| `AIRFLOW_VAR_HMDA_SAGEMAKER_ROLE_ARN` | `sagemaker_role_arn` |
| `AIRFLOW_VAR_HMDA_MLFLOW_APP_ARN` (optional) | `mlflow_app_arn` |

The containers read your `~/.aws` folder.

</details>

<details>
<summary>3. Load the data</summary>

```bash
cd airflow
docker compose build
docker compose up -d
docker compose exec airflow-scheduler airflow dags trigger hmda_pipeline
```

Wait until `docker compose ps` shows `airflow-apiserver` as healthy before you trigger the DAG. You can also trigger it at http://localhost:8080. The DAG loads 2017 unless you set `years`.

</details>

<details>
<summary>4. Publish the data</summary>

The pipeline exports the dashboard's data to the site bucket. Copy it into the repository, from the root:

```bash
aws s3 sync s3://<site bucket>/data frontend/public/data --delete --profile hmda
```

Commit and push the changed files. Vercel publishes the dashboard from `main`.

</details>

<details>
<summary>5. Run the models</summary>

Trigger the `hmda_ml` DAG after `hmda_pipeline`. It runs the forecast as a SageMaker job, exports the results, and writes the classifier's training sample to the lake. Repeat step 4 to publish the results.

To forecast on your own machine instead, download `ml/forecast/input/state_year.parquet` from the lake bucket, then run:

```bash
uv run --directory ml python -m fallout_ml.forecast --input <input folder> --output <output folder>
```

To train the classifier, run these from the repository root. Replace `<family>` with `base_rate`, `logistic`, `random_forest` or `hist_gradient_boosting`, and tune each one.

```bash
aws s3 sync s3://<lake bucket>/ml/classifier/sample/ data/ml/classifier/sample --profile hmda
uv run --directory ml python -m fallout_ml.tune --input ../data/ml/classifier/sample --output ../data/ml/classifier/tuning/<name> --families <family>
uv run --directory ml python -m fallout_ml.selection --input ../data/ml/classifier/tuning --output ../data/ml/classifier/selection
uv run --directory ml python -m fallout_ml.drift --sample ../data/ml/classifier/sample --frozen ../data/ml/classifier/selection/frozen_configuration.json --output ../data/ml/classifier/drift/<name>
uv run --directory ml python -m fallout_ml.families --sample ../data/ml/classifier/sample --frozen ../data/ml/classifier/selection/frozen_configuration.json --output ../data/ml/classifier/drift/<name>
uv run --with boto3 python scripts/promote_ml_run.py classifier --run-name <name> data/ml/classifier/drift/<name> data/ml/classifier/selection
```

Then export the new results from `airflow/`, and repeat step 4:

```bash
docker compose exec airflow-scheduler python -c "from hmda.site_export import export_site; print(export_site())"
```

</details>

## Machine learning

### Time series predictions

Each model predicts applications and money lent for every state, using only the years before its forecast. The table compares each model's errors on applications with assuming nothing changes.

| Model | One year ahead | Three years ahead |
| --- | --- | --- |
| ARIMA | 11% smaller | 43% larger |
| Ridge regression (interest rates) | 6% smaller | 25% smaller |
| Gradient boosting (LightGBM) | About the same | 9% larger |

### Denial classification

Gradient boosting did better than random forest and logistic regression. Given one application that was turned down and one that was approved, it picks out the turned-down one 75% of the time in 2017. Guessing gets 50%.

A model that learned only from 2007 gets 70%, so retraining each year helps.

## Project structure

```text
airflow/            Airflow DAGs, Spark jobs and the Docker setup
ask/                the options and spot checks behind the search bar
dbt/                tables, marts and data tests
frontend/           the React dashboard and the Vercel function
infra/terraform/    AWS resources
ml/                 forecasting and the denial classifier
scripts/            publish model results
tests/              pipeline tests
```

## Tests

| What | Command | Run from |
| --- | --- | --- |
| Pipeline | `uv run python -m pytest` | repository root |
| Models | `uv run --directory ml python -m pytest` | repository root |
| Dashboard | `npm test` | `frontend/` |

The Spark tests don't run on Windows. Run them in the container, from `airflow/`:

```bash
docker compose run --rm airflow-cli bash -c "PYTHONPATH=/opt/airflow/dags pytest -p no:cacheprovider /opt/airflow/tests/test_silver.py"
```

## Data and definitions

The loan records come from the [Home Mortgage Disclosure Act (HMDA) files](https://www.consumerfinance.gov/data-research/hmda/historic-data/) that the Consumer Financial Protection Bureau publishes. Interest rates come from the [U.S. Treasury](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics), and inflation from the [Bureau of Labor Statistics](https://data.bls.gov/timeseries/CUUR0000SA0).

| Term | Meaning |
| --- | --- |
| Applications | Requests for a loan. Leaves out loans bought from another lender and preapproval requests |
| Denial rate | Denied applications as a share of those the lender approved or denied |
| Origination rate | The share of applications that became loans |
| Real dollars | Loan amounts in 2017 prices |

[CONTEXT.md](CONTEXT.md) defines every term.

## Authors

- Kartik Karkera ([@Kartik11082](https://github.com/Kartik11082))
- Zafeer Rangoonwala ([@Zafeer-R](https://github.com/Zafeer-R))

Fallout began as a 24-hour hackathon project.
