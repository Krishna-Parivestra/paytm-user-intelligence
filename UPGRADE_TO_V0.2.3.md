# Upgrade to v0.2.3 (PowerShell 5.1)

This is a source-only hotfix. It replaces `src/integrations/appsflyer.js`, `src/worker/worker.js`, `src/api/server.js`, `src/config.js`, and `package.json`. It adds one streaming regression test and release notes. No SQL migration is required.

Run from any PowerShell window; the commands target the existing project containing your real `.env` and Docker database.

```powershell
$archive = "$HOME\Downloads\phonepe_bi_v0_2_3_hotfix.zip"
$extract = "$HOME\Downloads\phonepe_bi_v0_2_3_extracted"
$project = "$HOME\Downloads\phonepe_user_intelligence_fullstack_v0.1.0\phonepe-fullstack"

if (!(Test-Path $archive)) { throw "Download phonepe_bi_v0_2_3_hotfix.zip into Downloads first." }
if (!(Test-Path "$project\.env")) { throw "Existing project .env not found. Stop." }
if (!(Test-Path "$project\docker-compose.yml")) { throw "Existing docker-compose.yml not found. Stop." }

Expand-Archive -LiteralPath $archive -DestinationPath $extract -Force
$source = "$extract\phonepe_bi_v0_2_3_hotfix"
if (!(Test-Path "$source\src\integrations\appsflyer.js")) { throw "Hotfix structure not found." }

# Stop the worker while replacing its files.
docker compose -f "$project\docker-compose.yml" --project-directory "$project" stop worker

robocopy $source $project /E /XD node_modules .git
if ($LASTEXITCODE -ge 8) { throw "Robocopy failed: $LASTEXITCODE" }

Set-Location $project
docker compose build --pull=false api worker
docker compose up -d --force-recreate api worker
```

If Docker says it cannot resolve `node:22-alpine` even with `--pull=false`, restore Docker Hub connectivity and retry. Do not delete volumes.

## Verify

```powershell
docker compose logs --since=5m --tail=100 --no-color worker
```

The API and worker images should both show `0.2.3` in their package banner/logs. Then click Sync now once (not repeatedly) and watch the logs. For In-App Events, look for `appsflyer.report.batch_stored` followed by `appsflyer.report.completed` and `sync.report.stored`.

The batch events include row counts and bytes, never the AppsFlyer token or raw event payload. The new bounded `responsePreview` on HTTP errors is limited to 2 KB; review it before sharing logs externally in case AppsFlyer includes account-specific metadata.

Do not run a historical backfill until a small sync has completed and the payable-event count has been reconciled.

## Safety

- Do not run `docker compose down -v`.
- Do not overwrite or recreate `.env`.
- Do not rotate `APP_ENCRYPTION_KEY`, `IDENTITY_HMAC_KEY`, or database passwords.
- No database migration is needed.
