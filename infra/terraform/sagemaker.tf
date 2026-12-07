# SageMaker (spec section 7.6). A job runs AS this role, so this is everything
# a job can touch: the ml/ folder of the lake, AWS's scikit-learn image and logs.

locals {
  # AWS's own account that publishes the scikit-learn images in us-east-2
  sklearn_image_repo = "arn:aws:ecr:us-east-2:257758044811:repository/sagemaker-scikit-learn"
}

# Who may use the role: the SageMaker service, nobody else
data "aws_iam_policy_document" "sagemaker_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["sagemaker.amazonaws.com"]
    }
  }
}

# What the role may do
data "aws_iam_policy_document" "sagemaker_job" {
  statement {
    sid       = "ReadWriteMlFolder"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${aws_s3_bucket.lake.arn}/ml/*"]
  }

  statement {
    sid       = "ListMlFolder"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.lake.arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["ml", "ml/*"]
    }
  }

  statement {
    sid       = "FindBucketRegion"
    actions   = ["s3:GetBucketLocation"]
    resources = [aws_s3_bucket.lake.arn]
  }

  statement {
    sid       = "SignInToImageRegistry"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # this action cannot be limited to one repository
  }

  statement {
    sid = "PullSklearnImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = [local.sklearn_image_repo]
  }

  statement {
    sid = "WriteJobLogs"
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:DescribeLogStreams",
      "logs:PutLogEvents",
    ]
    resources = ["arn:aws:logs:us-east-2:${local.account_id}:log-group:/aws/sagemaker/*"]
  }

  statement {
    sid       = "WriteJobMetrics"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"] # this action cannot be limited to one resource
  }
}

resource "aws_iam_role" "sagemaker" {
  name               = "hmda-platform-sagemaker"
  description        = "SageMaker jobs: the lake's ml/ folder, the scikit-learn image and logs"
  assume_role_policy = data.aws_iam_policy_document.sagemaker_trust.json
}

resource "aws_iam_role_policy" "sagemaker_job" {
  name   = "hmda-platform-sagemaker-job"
  role   = aws_iam_role.sagemaker.id
  policy = data.aws_iam_policy_document.sagemaker_job.json
}
