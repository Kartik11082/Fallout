<#
.SYNOPSIS
  Run ml/smoke_test.py once as a SageMaker processing job.

.DESCRIPTION
  Uploads the script, its requirements and one small CSV to the lake's ml/smoke/
  folder, starts a processing job, waits for it and prints the result.
  The job runs on ml.t3.medium ($0.05 an hour) and is stopped after 30 minutes.

.PARAMETER Profile
  AWS CLI profile. Defaults to 'hmda', the profile infra/terraform/versions.tf uses.

.PARAMETER DryRun
  Print what would be uploaded and the job definition. Changes nothing in AWS.

.EXAMPLE
  .\scripts\run_sagemaker_test.ps1 -DryRun
  .\scripts\run_sagemaker_test.ps1
#>
[CmdletBinding()]
param(
    [string]$Profile = 'hmda',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

# Native programs (aws, terraform) don't throw on failure: check their exit code.
function Invoke-Checked {
    param([string]$What, [scriptblock]$Command)
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

$root = Split-Path -Parent $PSScriptRoot
$tfDir = Join-Path $root 'infra\terraform'
$aws = @('--profile', $Profile, '--region', 'us-east-2')

# --- 1. Targets come from Terraform, and the profile must own the bucket ---
$bucket = Invoke-Checked 'terraform output lake_bucket' { terraform "-chdir=$tfDir" output -raw lake_bucket }
$role = Invoke-Checked 'terraform output sagemaker_role_arn' { terraform "-chdir=$tfDir" output -raw sagemaker_role_arn }
$account = Invoke-Checked "aws sts get-caller-identity (profile $Profile)" {
    aws sts get-caller-identity @aws --query Account --output text
}
if (-not $bucket.EndsWith("-$account")) {
    throw "Profile '$Profile' is account $account, but bucket $bucket belongs to another account."
}

# --- 2. Describe the job ---
$name = 'hmda-smoke-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
$base = "s3://$bucket/ml/smoke"
$output = "$base/output/$name/"

# AWS's scikit-learn image. infra/terraform/sagemaker.tf allows pulling it.
$image = '257758044811.dkr.ecr.us-east-2.amazonaws.com/sagemaker-scikit-learn:1.9-0-cpu-py3'

# A processing job doesn't install requirements.txt by itself. The Python version is
# printed first, so it's in the logs even if the install fails. Limit: 256 characters.
# No progress bar: its characters make `aws logs tail` fail on a Windows console.
$command = 'set -e; cd /opt/ml/processing/code; python --version; ' +
    'pip install --progress-bar off -r requirements.txt; ' +
    'python smoke_test.py --input /opt/ml/processing/input --output /opt/ml/processing/output'

# Copies an S3 folder into the container before the command runs
function New-JobInput([string]$InputName, [string]$From, [string]$To) {
    @{
        InputName = $InputName
        S3Input   = @{ S3Uri = $From; LocalPath = $To; S3DataType = 'S3Prefix'; S3InputMode = 'File' }
    }
}

$job = @{
    ProcessingJobName      = $name
    RoleArn                = $role
    AppSpecification       = @{ ImageUri = $image; ContainerEntrypoint = @('bash', '-c', $command) }
    ProcessingResources    = @{
        ClusterConfig = @{ InstanceType = 'ml.t3.medium'; InstanceCount = 1; VolumeSizeInGB = 5 }
    }
    StoppingCondition      = @{ MaxRuntimeInSeconds = 1800 }
    ProcessingInputs       = @(
        (New-JobInput 'code' "$base/code/" '/opt/ml/processing/code'),
        (New-JobInput 'data' "$base/input/" '/opt/ml/processing/input')
    )
    # Whatever the script writes here is copied to S3 when the job ends
    ProcessingOutputConfig = @{
        Outputs = @(@{
                OutputName = 'result'
                S3Output   = @{ S3Uri = $output; LocalPath = '/opt/ml/processing/output'; S3UploadMode = 'EndOfJob' }
            })
    }
} | ConvertTo-Json -Depth 10

# --- 3. Upload the code and the input file ---
$dry = @()
if ($DryRun) { $dry = @('--dryrun'); Write-Host "DRY RUN: nothing will change in AWS.`n" }

foreach ($file in 'ml\smoke_test.py', 'ml\requirements.txt') {
    Invoke-Checked "upload $file" { aws s3 cp (Join-Path $root $file) "$base/code/" @aws @dry }
}
Invoke-Checked 'upload input CSV' {
    aws s3 cp (Join-Path $root 'dbt\seeds\states.csv') "$base/input/" @aws @dry
}

if ($DryRun) {
    Write-Host "`nWould start this job:`n$job"
    return
}

# --- 4. Start the job and wait for it ---
$jobFile = Join-Path ([IO.Path]::GetTempPath()) "$name.json"
Set-Content -Path $jobFile -Value $job -Encoding ascii
Invoke-Checked 'create processing job' {
    aws sagemaker create-processing-job @aws --cli-input-json "file://$jobFile" --output text
}

Write-Host "`nStarted $name. Waiting, usually several minutes. Ctrl+C stops waiting, not the job."
# The waiter exits non-zero when the job fails; the status is checked below instead
$ErrorActionPreference = 'Continue'
aws sagemaker wait processing-job-completed-or-stopped @aws --processing-job-name $name
$ErrorActionPreference = 'Stop'

# --- 5. Report ---
$state = Invoke-Checked 'describe processing job' {
    aws sagemaker describe-processing-job @aws --processing-job-name $name --output json
} | ConvertFrom-Json

Write-Host "`nStatus: $($state.ProcessingJobStatus)"
if ($state.ProcessingStartTime -and $state.ProcessingEndTime) {
    $minutes = ([datetime]$state.ProcessingEndTime - [datetime]$state.ProcessingStartTime).TotalMinutes
    Write-Host ('Ran for {0:N1} minutes' -f $minutes)
}
Write-Host "Logs:   aws logs tail /aws/sagemaker/ProcessingJobs --log-stream-name-prefix $name --since 1d --profile $Profile --region us-east-2"

if ($state.ProcessingJobStatus -ne 'Completed') {
    throw "Job $name ended as $($state.ProcessingJobStatus): $($state.FailureReason) $($state.ExitMessage)"
}

Write-Host "`nResult:"
Invoke-Checked 'read result.json' { aws s3 cp "${output}result.json" - @aws }
