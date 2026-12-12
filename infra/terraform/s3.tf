locals {
  account_id     = data.aws_caller_identity.current.account_id
  lake_bucket    = "hmda-platform-lake-${local.account_id}"
  results_bucket = "hmda-platform-athena-results-${local.account_id}"
}

# ---------- Lake bucket ----------
resource "aws_s3_bucket" "lake" {
  bucket = local.lake_bucket
}

resource "aws_s3_bucket_versioning" "lake" {
  bucket = aws_s3_bucket.lake.id

  versioning_configuration {
    status = "Enabled"
  }
}

# Versioning keeps every rewrite of Silver and Gold. A replaced or deleted file's old
# version is kept a week, for recovery, then deleted.
resource "aws_s3_bucket_lifecycle_configuration" "lake" {
  bucket = aws_s3_bucket.lake.id

  # The rules apply to versions, so versioning must be on first
  depends_on = [aws_s3_bucket_versioning.lake]

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {} # empty filter = applies to every object

    noncurrent_version_expiration {
      noncurrent_days = 7
    }

    # Parts of an upload that never finished are billed too
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "lake" {
  bucket = aws_s3_bucket.lake.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
  }
}

resource "aws_s3_bucket_public_access_block" "lake" {
  bucket = aws_s3_bucket.lake.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ---------- Athena results bucket ----------
resource "aws_s3_bucket" "athena_results" {
  bucket = local.results_bucket
}

resource "aws_s3_bucket_server_side_encryption_configuration" "athena_results" {
  bucket = aws_s3_bucket.athena_results.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
  }
}

resource "aws_s3_bucket_public_access_block" "athena_results" {
  bucket = aws_s3_bucket.athena_results.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "athena_results" {
  bucket = aws_s3_bucket.athena_results.id

  rule {
    id     = "expire-query-results"
    status = "Enabled"
    filter {} # empty filter = applies to every object

    expiration {
      days = 7
    }
  }
}
