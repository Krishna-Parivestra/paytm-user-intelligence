# PhonePe BI v0.2.2 hotfix

## What it fixes

- Raises the AppsFlyer raw-report request timeout from 120 seconds to 10 minutes by default.
- Allows `APPSFLYER_REQUEST_TIMEOUT_MS` to tune the ceiling from 30 seconds to 15 minutes. If absent from the existing `.env`, the application default is 600000 ms; no `.env` edit is required.
- On timeout or row-cap errors, multi-day report windows are recursively split into smaller, non-overlapping windows. Protect360 install-date windows retain their independent detection window while splitting.
- Emits report-level start/completion/timeout/partition diagnostics without logging credentials.
- No SQL migration is required.

## Apply on Windows PowerShell 5.1

Run these commands from any PowerShell window. The destination is the existing Compose project that contains the real `.env` and database configuration. Do not use the extracted `phonepe_bi_fullstack_v0_2` folder as the destination.

```powershell
$archive = "$HOME\Downloads\phonepe_bi_v0_2_2_hotfix.zip"
$extract = "$HOME\Downloads\phonepe_bi_v0_2_2_extracted"
$project = "$HOME\Downloads\phonepe_user_intelligence_fullstack_v0.1.0\phonepe-fullstack"

if (!(Test-Path $archive)) { throw "Download phonepe_bi_v0_2_2_hotfix.zip into Downloads first." }
if (!(Test-Path "$project\.env")) { throw "Existing project .env was not found; stop and verify the project path." }
if (!(Test-Path "$project\docker-compose.yml")) { throw "Existing docker-compose.yml was not found; stop and verify the project path." }

Expand-Archive -LiteralPath $archive -DestinationPath $extract -Force
$source = "$extract\phonepe_bi_v0_2_2_hotfix"
if (!(Test-Path "$source\src\worker\worker.js")) { throw "Hotfix archive structure is not as expected." }

# Stop worker before copying/restarting so no old-code job is left half-running.
docker compose -f "$project\docker-compose.yml" --project-directory "$project" stop worker

robocopy $source $project /E /XD node_modules .git
if ($LASTEXITCODE -ge 8) { throw "Robocopy failed with exit code $LASTEXITCODE." }

Set-Location $project

# Requeue only interrupted running jobs after the old worker has stopped.
@'
UPDATE sync_jobs
SET status='queued', started_at=NULL, finished_at=NULL,
    error_code=NULL, error_message=NULL
WHERE status='running';
'@ | docker compose exec -T db psql -U phonepe_admin -d phonepe_bi

# Rebuild and start the updated worker.
docker compose build worker
docker compose up -d worker
```

## Verify

```powershell
docker compose logs --since=5m --tail=120 --no-color worker
```

Look for `sync.report.started`, `appsflyer.report.started`, `appsflyer.report.completed`, `appsflyer.report.partitioned`, and `sync.completed`. If a report still fails, the log now includes its report type, date range, timeout and duration.

Do not click **Sync now** repeatedly. The requeued job is processed automatically after the worker starts. Once it completes, inspect the latest `sync_jobs` row and `raw_records` counts before starting a historical backfill.

## Safety

- Do not delete Docker volumes.
- Do not run `docker compose down -v`.
- Do not replace or regenerate `.env`, database passwords, `APP_ENCRYPTION_KEY`, or `IDENTITY_HMAC_KEY`.
- This patch only stops/restarts the worker and replaces worker/config/integration source files.
