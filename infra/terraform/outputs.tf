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

output "site_bucket" {
  description = "Private S3 bucket holding the dashboard files (read only by CloudFront)"
  value       = aws_s3_bucket.site.bucket
}

output "distribution_id" {
  description = "CloudFront distribution id, needed to invalidate the cache after an export"
  value       = aws_cloudfront_distribution.site.id
}

output "site_url" {
  description = "Public dashboard address"
  value       = "https://${aws_cloudfront_distribution.site.domain_name}"
}

output "sagemaker_role_arn" {
  description = "Role that SageMaker jobs run as"
  value       = aws_iam_role.sagemaker.arn
}

output "mlflow_app_arn" {
  description = "The MLflow app jobs log to (their MLFLOW_TRACKING_URI)"
  value       = aws_sagemaker_mlflow_app.main.arn
}
