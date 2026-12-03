<#
.SYNOPSIS
  Wait for one hmda_pipeline run to succeed, then trigger the next batch of years.

.DESCRIPTION
  Every batch ends in dbt_build, which rebuilds Gold from all Silver years, and in the
  export that publishes it. Two runs overlapping would let one rebuild Gold while the
  other is still writing Silver, so the next batch must start only after the last one is
  completely done. This script enforces that, so a batch can start overnight without you.

  It triggers ONE run and then exits. It never chains further, never clears a task and
  never retries a failed run:
    - watched run succeeded   -> trigger the next batch (once), print its run id, exit 0
    - watched run failed      -> trigger nothing, exit 1 (read the task logs in the morning)
    - another run is active   -> trigger nothing, exit 1 (would overlap)
    - waited longer than -MaxHours -> trigger nothing, exit 1

  Needs: Docker running with the Airflow stack up. Run it in its own terminal tab and
  leave the tab open. The computer must not sleep (a sleeping PC stops WSL and Spark).

.PARAMETER WatchRunId
  The run to wait for, e.g. manual__2026-12-03T04:36:59.308198+00:00
  (see: docker compose exec airflow-scheduler airflow dags list-runs hmda_pipeline).

.PARAMETER NextYears
  Activity Years for the next batch. At most 3: downloads and extracts run in parallel
  inside one run.

.PARAMETER PollSeconds
  Seconds between state checks. Default 900 (15 minutes). A whole run takes about an hour, and each
  check starts an Airflow CLI process in the scheduler container (the one Spark runs in),
  so checking rarely is cheaper and safer.

.PARAMETER MaxHours
  Give up (and trigger nothing) after this many hours. Default 10.

.PARAMETER DryRun
  Poll and report as normal, but print the trigger command instead of running it.

.EXAMPLE
  .\scripts\chain_next_batch.ps1 -WatchRunId 'manual__2026-12-03T04:36:59.308198+00:00' -NextYears 2014,2015,2016 -DryRun
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string]$WatchRunId,
    [Parameter(Mandatory)] [ValidateCount(1, 3)] [int[]]$NextYears,
    [int]$PollSeconds = 900,
    [int]$MaxHours = 10,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$DagId = 'hmda_pipeline'
$ActiveStates = @('queued', 'running')
$MaxFailedPolls = 5

function Write-Log([string]$Message) {
    Write-Host ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
}

function Get-Runs {
    # $null means "could not read the state" (Docker busy or restarting), not "no runs".
    $raw = (docker compose exec -T airflow-scheduler airflow dags list-runs $DagId -o json 2>$null) -join "`n"
    if ($LASTEXITCODE -ne 0) { return $null }
    $start = $raw.IndexOf('[')
    if ($start -lt 0) { return $null }
    try { return @($raw.Substring($start) | ConvertFrom-Json) } catch { return $null }
}

Push-Location (Join-Path $PSScriptRoot '..\airflow')
try {
    $conf = (@{ years = $NextYears } | ConvertTo-Json -Compress)
    Write-Log "Watching $WatchRunId; next batch will be $conf"
    if ($DryRun) { Write-Log 'DRY RUN: nothing will be triggered.' }

    $deadline = (Get-Date).AddHours($MaxHours)
    $failedPolls = 0

    while ($true) {
        if ((Get-Date) -gt $deadline) {
            Write-Log "Gave up after $MaxHours hours. Nothing triggered."
            exit 1
        }

        $runs = Get-Runs
        if ($null -eq $runs) {
            $failedPolls++
            Write-Log "Could not read run states ($failedPolls of $MaxFailedPolls)."
            if ($failedPolls -ge $MaxFailedPolls) {
                Write-Log 'Docker or Airflow is not answering. Nothing triggered.'
                exit 1
            }
        }
        else {
            $failedPolls = 0
            $watched = $runs | Where-Object { $_.run_id -eq $WatchRunId }
            if (-not $watched) {
                Write-Log "No run named $WatchRunId. Nothing triggered."
                exit 1
            }
            Write-Log "$WatchRunId is $($watched.state)"

            if ($watched.state -eq 'success') { break }
            if ($watched.state -notin $ActiveStates) {
                Write-Log "The watched run ended as '$($watched.state)'. Nothing triggered; read its task logs."
                exit 1
            }
        }
        Start-Sleep -Seconds $PollSeconds
    }

    # The watched run is done. Make sure nothing else is active before starting a new one.
    $runs = Get-Runs
    $active = @($runs | Where-Object { $_.state -in $ActiveStates })
    if ($null -eq $runs -or $active.Count -gt 0) {
        Write-Log 'Another run is active (or state unreadable). Starting now could overlap Gold rebuilds. Nothing triggered.'
        exit 1
    }

    if ($DryRun) {
        Write-Log "DRY RUN: would run: airflow dags trigger $DagId --conf '$conf'"
        exit 0
    }

    Write-Log "Triggering $conf"
    docker compose exec -T airflow-scheduler airflow dags trigger $DagId --conf $conf
    if ($LASTEXITCODE -ne 0) {
        Write-Log 'The trigger command failed. Nothing started.'
        exit 1
    }

    Start-Sleep -Seconds 15
    $new = Get-Runs | Where-Object { $_.state -in $ActiveStates } | Select-Object -First 1
    if ($new) { Write-Log "Started $($new.run_id) ($($new.state))" }
    else { Write-Log 'Trigger accepted, but no active run is visible yet. Check the Airflow UI.' }
    exit 0
}
finally {
    Pop-Location
}
