output "lake_bucket" {
  description = "S3 bucket holding bronze/, silver/ and gold/"
  value       = aws_s3_bucket.lake.bucket
}

output "athena_results_bucket" {
  description = "S3 bucket where Athena writes query results"
  value       = aws_s3_bucket.athena_results.bucket
}

output "athena_workgroup" {
  description = "Athena workgroup with the 10 GB per-query limit"
  value       = aws_athena_workgroup.hmda.name
}

output "bronze_database" {
  description = "Glue database for Bronze tables"
  value       = aws_glue_catalog_database.this["hmda_bronze"].name
}

output "lar_codes_table" {
  description = "Bronze table over the codes .csv.gz files"
  value       = aws_glue_catalog_table.lar_codes_csv.name
}
