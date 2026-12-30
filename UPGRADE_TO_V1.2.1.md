# Upgrade to Paytm User Intelligence v1.2.1

This maintenance release addresses the AppsFlyer daily event-report download limit and dashboard query timeouts. It preserves the existing Paytm database and `.env`.

## Before upgrading

1. Keep the project in the same directory so Docker Compose continues to use the existing `paytm_pgdata` named volume.
2. Back up `.env` and the database.
3. Check whether a sync job is currently running:

```powershell
docker compose exec db psql -U paytm_admin -d paytm_bi -c "SELECT id,job_type,status,error_code,queued_at FROM sync_jobs WHERE status IN ('queued','running') ORDER BY queued_at;"
```

Let a useful sync finish before upgrading where practical. Do not delete the database volume.

## Apply v1.2.1

1. Stop the stack without deleting its volume:

```powershell
docker compose down
```

**Never use `docker compose down -v`. Do not regenerate passwords, encryption keys or the administrator password. Do not rerun bootstrap.**

2. Replace the source files with this v1.2.1 package. Keep your existing `.env` file in the project root. Confirm these resource defaults are present in your existing `.env` (change older higher values if necessary; do not replace your other secrets/settings):

```dotenv
DB_MEMORY_LIMIT=768m
DB_CPUS=1.0
API_MEMORY_LIMIT=512m
API_CPUS=0.75
WORKER_MEMORY_LIMIT=512m
WORKER_CPUS=0.5
API_DB_POOL_MAX=4
WORKER_APP_DB_POOL_MAX=2
WORKER_DB_POOL_MAX=2
APPSFLYER_MAX_ROWS=250000
APPSFLYER_BATCH_SIZE=300
APPSFLYER_REPORT_CONCURRENCY=1
APPSFLYER_AUTO_SYNC_ENABLED=false
```

3. Rebuild and start:

```powershell
docker compose up -d --build
```

Migration 014 runs automatically after migration 013 and before the API/worker start. It adds indexes for snapshot lookup, effective install-time filtering, AppsFlyer ID-to-install lookup and Protect360 install lookup. It does not delete or rebuild raw records, event snapshots, users, event configuration, credentials, `.env` or the database volume.

4. Verify:

```powershell
docker compose ps
docker compose exec db psql -U paytm_admin -d paytm_bi -c "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 3;"
docker stats --no-stream
```

The latest migration should be `014_paytm_query_performance_indexes`.

## Important AppsFlyer quota behaviour

The previous logs showed that AppsFlyer rejected the standard In-App Events export because the app had reached its daily report-download quota. That quota is enforced by AppsFlyer; this application cannot reset or bypass it. v1.2.1 prevents the worker from issuing individual-event retries for this quota error and remembers the standard In-App Events quota failure for 24 hours, so repeated sync requests do not keep consuming download attempts. Independent report families are still allowed to run: your supplied logs show that the Retargeting Events report succeeded and stored 54,002 accepted rows even though standard In-App Events was rejected. Each report family is published independently when its own report completes successfully, while the failed In-App Events report retains its previous successful snapshot. Do not repeatedly press **Sync selected dates** after this error. Retry the failed In-App Events report after AppsFlyer makes the daily report quota available again.

## Rollback

Keep the prior source ZIP and `.env`. To roll back code, stop the stack and restore the prior source package, then run `docker compose up -d --build`. Migration 014 is additive; older application code can use the existing tables. Keep the database volume.
