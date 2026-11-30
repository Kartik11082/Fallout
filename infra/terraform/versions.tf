terraform {
  required_version = ">= 1.13"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74" # any 6.x from 6.74 up, never 7.0. https://registry.terraform.io/providers/hashicorp/aws/latest
    }
  }
}

provider "aws" {
  region  = "us-east-2"
  profile = "hmda"

  default_tags {
    tags = {
      project = "hmda-platform"
    }
  }
}

# Gives you your account ID, for the bucket name hmda-platform-lake-<account-id>
data "aws_caller_identity" "current" {}
