# Slice 4: the public dashboard.
# Files live in a PRIVATE S3 bucket. CloudFront is the only thing allowed to read it,
# and it serves them over HTTPS at https://<random>.cloudfront.net.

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

# ---------- CloudFront ----------

# The identity CloudFront signs its requests to S3 with (replaces the old "OAI")
resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "hmda-platform-site"
  description                       = "CloudFront reads the private site bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# AWS's own cache policy: compression-friendly keys, honours Cache-Control from S3
data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  comment             = "hmda-platform dashboard"
  default_root_object = "index.html"
  price_class         = "PriceClass_100" # US, Canada, Europe edges: the cheapest

  origin {
    origin_id                = "site-bucket"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  default_cache_behavior {
    target_origin_id       = "site-bucket"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # No custom domain: use the *.cloudfront.net certificate AWS provides
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# ---------- Let ONLY this distribution read the bucket ----------
data "aws_iam_policy_document" "site_read" {
  statement {
    sid       = "AllowCloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = data.aws_iam_policy_document.site_read.json

  # S3 refuses a policy until its public-access block settings are in place
  depends_on = [aws_s3_bucket_public_access_block.site]
}

# ---------- Site content is not Terraform's ----------
# Step 1 uploaded a placeholder index.html here as aws_s3_object.hello. The bucket's
# contents now belong to scripts/deploy_site.ps1 (the page) and the Airflow export
# (data/). This block makes Terraform forget the object without deleting it, so an
# apply can never put the placeholder back over the real page.
removed {
  from = aws_s3_object.hello

  lifecycle {
    destroy = false
  }
}
