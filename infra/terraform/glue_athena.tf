locals {
  silver_schema   = jsondecode(file("${path.module}/../../airflow/dags/hmda/silver_lar.json"))
  silver_location = "s3://${aws_s3_bucket.lake.bucket}/silver/lar"
  glue_databases  = ["hmda_bronze", "hmda_silver", "hmda_gold", "hmda_ops"]
  # Header of the 2017 codes file, measured in step 1 (45 columns, in order)
  lar_codes_columns = [
    "as_of_year", "respondent_id", "agency_code", "loan_type", "property_type",
    "loan_purpose", "owner_occupancy", "loan_amount_000s", "preapproval", "action_taken",
    "msamd", "state_code", "county_code", "census_tract_number", "applicant_ethnicity",
    "co_applicant_ethnicity", "applicant_race_1", "applicant_race_2", "applicant_race_3",
    "applicant_race_4", "applicant_race_5", "co_applicant_race_1", "co_applicant_race_2",
    "co_applicant_race_3", "co_applicant_race_4", "co_applicant_race_5", "applicant_sex",
    "co_applicant_sex", "applicant_income_000s", "purchaser_type", "denial_reason_1",
    "denial_reason_2", "denial_reason_3", "rate_spread", "hoepa_status", "lien_status",
    "edit_status", "sequence_number", "population", "minority_population",
    "hud_median_family_income", "tract_to_msamd_income", "number_of_owner_occupied_units",
    "number_of_1_to_4_family_units", "application_date_indicator",
  ]

  lar_codes_location = "s3://${aws_s3_bucket.lake.bucket}/bronze/lar_csv/variant=codes"

  # Panel (slice 3 step 5): one schema file for Bronze, Silver and Spark.
  # Columns with a bronze_name come from the CSV; the 3 lineage columns don't.
  panel_schema          = jsondecode(file("${path.module}/../../airflow/dags/hmda/silver_panel.json"))
  panel_csv_columns     = [for c in local.panel_schema.columns : c.name if can(c.bronze_name)]
  panel_csv_location    = "s3://${aws_s3_bucket.lake.bucket}/bronze/panel_csv"
  panel_silver_location = "s3://${aws_s3_bucket.lake.bucket}/silver/panel"

  # Reference series (Treasury 10-year yield, BLS CPI; ADR 0012). The schema and the
  # list of series come from the same files the DAG reads, so they can't drift apart.
  reference_schema          = jsondecode(file("${path.module}/../../airflow/dags/hmda/silver_reference.json"))
  reference_series_ids      = [for s in yamldecode(file("${path.module}/../../airflow/dags/hmda/reference_sources.yaml")) : s.series_id]
  reference_silver_location = "s3://${aws_s3_bucket.lake.bucket}/silver/reference_series"
}

# ---------- Glue databases ----------
resource "aws_glue_catalog_database" "this" {
  for_each = toset(local.glue_databases)

  name = each.value
}

# ---------- Bronze table over the .csv.gz files ----------
resource "aws_glue_catalog_table" "lar_codes_csv" {
  name          = "lar_codes_csv"
  database_name = aws_glue_catalog_database.this["hmda_bronze"].name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    "classification"         = "csv"
    "skip.header.line.count" = "1"
    "projection.enabled"     = "true"
    "projection.year.type"   = "integer"
    "projection.year.range"  = "2007,2017"
    # $${year} is an escaped ${year}: Terraform leaves it as literal text for Athena to fill in
    "storage.location.template" = "${local.lar_codes_location}/year=$${year}"
  }

  partition_keys {
    name = "year"
    type = "string"
  }

  storage_descriptor {
    location      = local.lar_codes_location
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.serde2.OpenCSVSerde"
      parameters = {
        "separatorChar" = ","
        "quoteChar"     = "\""
      }
    }

    # One `columns` block per name in the list, all typed string (Bronze keeps values as published)
    dynamic "columns" {
      for_each = local.lar_codes_columns

      content {
        name = columns.value
        type = "string"
      }
    }
  }
}

# ---------- Silver table over the Parquet files (schema from silver_lar.json) ----------
resource "aws_glue_catalog_table" "silver_lar" {
  name          = "lar"
  database_name = aws_glue_catalog_database.this["hmda_silver"].name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    "classification"            = "parquet"
    "projection.enabled"        = "true"
    "projection.year.type"      = "integer"
    "projection.year.range"     = "2007,2017"
    "storage.location.template" = "${local.silver_location}/year=$${year}"
  }

  dynamic "partition_keys" {
    for_each = local.silver_schema.partition_keys

    content {
      name = partition_keys.value.name
      type = partition_keys.value.type
    }
  }

  storage_descriptor {
    location      = local.silver_location
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }

    dynamic "columns" {
      for_each = local.silver_schema.columns

      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

# ---------- Bronze Panel table over the .csv.gz files ----------
# Columns are named by position in snake_case: Glue can't hold the header's
# spaces and parentheses. Spark checks the real header text (bronze_name).
resource "aws_glue_catalog_table" "panel_csv" {
  name          = "panel_csv"
  database_name = aws_glue_catalog_database.this["hmda_bronze"].name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    "classification"            = "csv"
    "skip.header.line.count"    = "1"
    "projection.enabled"        = "true"
    "projection.year.type"      = "integer"
    "projection.year.range"     = "2007,2017"
    "storage.location.template" = "${local.panel_csv_location}/year=$${year}"
  }

  partition_keys {
    name = "year"
    type = "string"
  }

  storage_descriptor {
    location      = local.panel_csv_location
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.serde2.OpenCSVSerde"
      parameters = {
        "separatorChar" = ","
        "quoteChar"     = "\""
      }
    }

    dynamic "columns" {
      for_each = local.panel_csv_columns

      content {
        name = columns.value
        type = "string"
      }
    }
  }
}

# ---------- Silver Panel table over the Parquet files (schema from silver_panel.json) ----------
resource "aws_glue_catalog_table" "silver_panel" {
  name          = "panel"
  database_name = aws_glue_catalog_database.this["hmda_silver"].name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    "classification"            = "parquet"
    "projection.enabled"        = "true"
    "projection.year.type"      = "integer"
    "projection.year.range"     = "2007,2017"
    "storage.location.template" = "${local.panel_silver_location}/year=$${year}"
  }

  dynamic "partition_keys" {
    for_each = local.panel_schema.partition_keys

    content {
      name = partition_keys.value.name
      type = partition_keys.value.type
    }
  }

  storage_descriptor {
    location      = local.panel_silver_location
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }

    dynamic "columns" {
      for_each = local.panel_schema.columns

      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

# ---------- Silver reference series over Parquet (schema from silver_reference.json) ----------
# No Bronze table: these files are a few hundred rows, so the DAG parses and counts
# them in Python. Athena only needs to read Silver, for the row-count check and dbt.
resource "aws_glue_catalog_table" "silver_reference_series" {
  name          = "reference_series"
  database_name = aws_glue_catalog_database.this["hmda_silver"].name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    "classification"     = "parquet"
    "projection.enabled" = "true"
    # enum, not integer: the partitions are series names, listed in reference_sources.yaml
    "projection.series_id.type"   = "enum"
    "projection.series_id.values" = join(",", local.reference_series_ids)
    "storage.location.template"   = "${local.reference_silver_location}/series_id=$${series_id}"
  }

  dynamic "partition_keys" {
    for_each = local.reference_schema.partition_keys

    content {
      name = partition_keys.value.name
      type = partition_keys.value.type
    }
  }

  storage_descriptor {
    location      = local.reference_silver_location
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }

    dynamic "columns" {
      for_each = local.reference_schema.columns

      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

# ---------- Athena workgroup ----------
resource "aws_athena_workgroup" "hmda" {
  name          = "hmda"
  force_destroy = true # lets `terraform destroy` remove it even with saved query history

  configuration {
    enforce_workgroup_configuration    = true
    publish_cloudwatch_metrics_enabled = true
    bytes_scanned_cutoff_per_query     = 10 * 1024 * 1024 * 1024 # 10 GB = 10737418240 bytes

    result_configuration {
      output_location = "s3://${aws_s3_bucket.athena_results.bucket}/"

      encryption_configuration {
        encryption_option = "SSE_S3"
      }
    }
  }
}
