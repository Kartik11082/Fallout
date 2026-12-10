# The site bucket: where the pipeline exports the dashboard's data. Private, because the
# dashboard on Vercel serves its own copy, frontend/public/data.

locals {
  site_bucket = "hmda-platform-site-${local.account_id}"
}

# ---------- Site bucket (private) ----------
resource "aws_s3_bucket" "site" {
  bucket = local.site_bucket
}

resource "aws_s3_bucket_server_side_encryption_configuration" "site" {
  bucket = aws_s3_bucket.site.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
  }
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket = aws_s3_bucket.site.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
