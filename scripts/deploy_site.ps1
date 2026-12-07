<#
.SYNOPSIS
  Build the dashboard and publish it to the site bucket behind CloudFront.

.DESCRIPTION
  The site bucket has two owners:
    data/       the Airflow export_marts_json task (JSON for the page, Parquet for DuckDB)
    exports/    the same task (CSV for download)
    everything  this script (index.html, assets/, icons)
  This script never writes, overwrites or deletes anything under data/ or exports/.

  Upload order keeps every visitor on a working page:
    1. assets/  content-hashed by Vite, so cached for a year (immutable)
    2. icons    fixed names, so cached for an hour
    3. index.html, last: the only file that points at the new assets (no-cache)
    4. delete assets/ files the new build no longer uses
    5. invalidate / and /index.html at CloudFront

.PARAMETER Profile
  AWS CLI profile. Defaults to 'hmda', the profile infra/terraform/versions.tf uses.

.PARAMETER DryRun
  Build and print what would be uploaded or deleted. Changes nothing in AWS.

.EXAMPLE
  .\scripts\deploy_site.ps1 -DryRun
  .\scripts\deploy_site.ps1
#>
[CmdletBinding()]
param(
    [string]$Profile = 'hmda',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

# Native programs (aws, npm, terraform) don't throw on failure: check their exit code.
function Invoke-Checked {
    param([string]$What, [scriptblock]$Command)
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'frontend\dist'
$tfDir = Join-Path $root 'infra\terraform'

# --- 1. Targets come from Terraform, so no bucket name or ID is typed here ---
$bucket = Invoke-Checked 'terraform output site_bucket' { terraform "-chdir=$tfDir" output -raw site_bucket }
$distributionId = Invoke-Checked 'terraform output distribution_id' { terraform "-chdir=$tfDir" output -raw distribution_id }
$siteUrl = Invoke-Checked 'terraform output site_url' { terraform "-chdir=$tfDir" output -raw site_url }
Write-Host "Bucket:       $bucket"
Write-Host "Distribution: $distributionId"

# --- Every aws call uses the same profile as Terraform. The default profile may be
#     another account, so check the profile's account owns this bucket (its name ends
#     in the account ID) before anything else talks to AWS ---
$aws = @('--profile', $Profile)
$account = Invoke-Checked "aws sts get-caller-identity (profile $Profile)" {
    aws sts get-caller-identity @aws --query Account --output text
}
if (-not $bucket.EndsWith("-$account")) {
    throw "Profile '$Profile' is account $account, but bucket $bucket belongs to another account."
}
Write-Host "Profile:      $Profile (account $account)"

# --- 2. The page is useless without the exported data, so stop before building ---
# (Windows PowerShell 5.1 turns a native program's stderr into a terminating error
#  under 'Stop', so relax it for this one call that is expected to fail sometimes.)
$ErrorActionPreference = 'Continue'
aws s3api head-object @aws --bucket $bucket --key data/meta.json --output text *> $null
$found = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $found) {
    throw "s3://$bucket/data/meta.json not found. Run the Airflow export (export_marts_json) first."
}

# --- 3. Build: tsc -b then vite build. A type error stops the deploy here ---
Invoke-Checked 'npm run build' { npm --prefix (Join-Path $root 'frontend') run build }

if (-not (Test-Path (Join-Path $dist 'index.html'))) { throw "Build produced no dist\index.html." }
foreach ($owned in 'data', 'exports') {
    if (Test-Path (Join-Path $dist $owned)) {
        throw "dist\$owned exists: the build must never ship $owned/, which belongs to the Airflow export."
    }
}

$dry = @()
if ($DryRun) { $dry = @('--dryrun'); Write-Host "`nDRY RUN: nothing will change in AWS.`n" }

# --- 4. Upload, in an order that never leaves index.html pointing at a missing file ---
Write-Host "`n[1/4] assets/ (immutable, 1 year)"
Invoke-Checked 'upload assets' {
    aws s3 sync (Join-Path $dist 'assets') "s3://$bucket/assets" @aws @dry `
        --cache-control 'public, max-age=31536000, immutable'
}

Write-Host "`n[2/4] icons and other root files (1 hour)"
Invoke-Checked 'upload root files' {
    aws s3 sync $dist "s3://$bucket" @aws @dry `
        --exclude 'assets/*' --exclude 'index.html' --exclude 'data/*' --exclude 'exports/*' `
        --cache-control 'public, max-age=3600'
}

Write-Host "`n[3/4] index.html (no-cache)"
Invoke-Checked 'upload index.html' {
    aws s3 cp (Join-Path $dist 'index.html') "s3://$bucket/index.html" @aws @dry `
        --cache-control 'no-cache' --content-type 'text/html; charset=utf-8'
}

# Delete only inside assets/, so data/ can't be touched. --size-only: everything
# that remains was just uploaded, so this pass only deletes and never re-uploads
# (a re-upload would drop the Cache-Control set above).
Write-Host "`n[4/4] remove assets the new build no longer uses"
Invoke-Checked 'clean up assets' {
    aws s3 sync (Join-Path $dist 'assets') "s3://$bucket/assets" @aws @dry --delete --size-only
}

# --- 5. CloudFront caches / and /index.html as two separate entries ---
if ($DryRun) {
    Write-Host "`nWould invalidate: / and /index.html on $distributionId"
    return
}
$invalidationId = Invoke-Checked 'create invalidation' {
    aws cloudfront create-invalidation @aws --distribution-id $distributionId `
        --paths '/' '/index.html' --query 'Invalidation.Id' --output text
}

Write-Host "`nDeployed. Invalidation $invalidationId is running (usually under a minute)."
Write-Host "Check: aws cloudfront get-invalidation --profile $Profile --distribution-id $distributionId --id $invalidationId --query Invalidation.Status"
Write-Host "Site:  $siteUrl"
