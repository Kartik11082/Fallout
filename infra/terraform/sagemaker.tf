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

# ---------- MLflow (spec 7.5 "Record", D56) ----------
# The serverless MLflow app, not the older tracking server that bills by the hour.
# Its runs and artifacts live in the lake's ml/mlflow/ folder.

locals {
  mlflow_artifact_prefix = "ml/mlflow"
}

# The app runs AS this role: it stores artifacts and, when automatic model
# registration is turned on (S4 step 6), writes to the SageMaker Model Registry
resource "aws_iam_role" "mlflow" {
  name               = "hmda-platform-mlflow"
  description        = "SageMaker MLflow app: its artifact folder and the hmda model groups"
  assume_role_policy = data.aws_iam_policy_document.sagemaker_trust.json
}

data "aws_iam_policy_document" "mlflow_app" {
  statement {
    sid       = "ReadWriteArtifacts"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.lake.arn}/${local.mlflow_artifact_prefix}/*"]
  }

  statement {
    sid       = "ListArtifacts"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation"]
    resources = [aws_s3_bucket.lake.arn]
  }

  # AWS's setup guide lists these for registering models; limited here to
  # model groups whose names start with "hmda-"
  statement {
    sid = "RegisterModels"
    actions = [
      "sagemaker:AddTags",
      "sagemaker:CreateModelPackageGroup",
      "sagemaker:CreateModelPackage",
      "sagemaker:DescribeModelPackageGroup",
      "sagemaker:UpdateModelPackage",
    ]
    resources = [
      "arn:aws:sagemaker:us-east-2:${local.account_id}:model-package-group/hmda-*",
      "arn:aws:sagemaker:us-east-2:${local.account_id}:model-package/hmda-*/*",
    ]
  }
}

resource "aws_iam_role_policy" "mlflow_app" {
  name   = "hmda-platform-mlflow-app"
  role   = aws_iam_role.mlflow.id
  policy = data.aws_iam_policy_document.mlflow_app.json
}

resource "aws_sagemaker_mlflow_app" "main" {
  name               = "hmda-platform"
  artifact_store_uri = "s3://${aws_s3_bucket.lake.bucket}/${local.mlflow_artifact_prefix}/"
  role_arn           = aws_iam_role.mlflow.arn
  # Turned on in S4 step 6, after checking what a registered model needs
  model_registration_mode = "AutoModelRegistrationDisabled"
}

# Jobs log to the app: sagemaker:CallMlflowAppApi covers every MLflow API call
data "aws_iam_policy_document" "sagemaker_job_mlflow" {
  statement {
    sid       = "LogToMlflowApp"
    actions   = ["sagemaker:CallMlflowAppApi"]
    resources = [aws_sagemaker_mlflow_app.main.arn]
  }
}

resource "aws_iam_role_policy" "sagemaker_job_mlflow" {
  name   = "hmda-platform-sagemaker-mlflow"
  role   = aws_iam_role.sagemaker.id
  policy = data.aws_iam_policy_document.sagemaker_job_mlflow.json
}
