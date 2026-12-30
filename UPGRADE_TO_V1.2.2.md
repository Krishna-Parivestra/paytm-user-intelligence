# Upgrade to Paytm User Intelligence v1.2.2

## What changed

- AppsFlyer ingestion is manual-only. No scheduled job is created, even if an older `.env` contains `APPSFLYER_AUTO_SYNC_ENABLED=true`.
- Queued or running auto-sync jobs left by older releases are marked cancelled when the worker starts. User-triggered sync and selected-range backfill jobs are not cancelled.
- Gold Events and Full workspace sync require explicit dashboard From and To dates. The API no longer substitutes a rolling default date window.
- Historical backfill queues only the selected range and refuses to overlap an active sync for the app.
- The dashboard no longer performs a heavy automatic refresh every minute. It refreshes on initial load, user filter/app/page changes, imports, and after a manual sync.

## Upgrade steps

1. Back up the existing database and `.env`.
2. Run `docker compose down` (do not use `-v`).
3. Replace the project files with this release, preserving your existing `.env`.
4. Run `docker compose up -d --build`.
5. Verify `docker compose logs --tail=100 worker` contains `sync.manual_only`.
6. In the dashboard, select the From and To dates, apply filters, then click **Sync selected dates**.

No database migration is required for v1.2.2. Existing successful data and the database volume are preserved. The old `APPSFLYER_AUTO_SYNC_ENABLED` and `APPSFLYER_SYNC_LOOKBACK_DAYS` entries in `.env` can be removed, but they are ignored by this release.

## Expected operation

The worker remains idle and checks its queue so it can start a manually requested job. This queue check is not an AppsFlyer sync. With no queued manual job, it does not download reports or write new report data.
