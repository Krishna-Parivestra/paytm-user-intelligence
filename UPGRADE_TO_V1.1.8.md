# Upgrade Paytm User Intelligence to v1.1.8

This release changes the three Gold SIP milestone counters to direct AppsFlyer report-row counts and puts hard limits on sync duration.

## What changes

- Day 1, Day 30 and Day 60 totals count matching rows from `in_app_events` and, when enabled, `retargeting_events`.
- No AppsFlyer ID, Customer User ID, transaction ID, or payload fingerprint matching/deduplication is used by these milestone totals. If the same row appears in both report families, both returned rows count.
- Repeated syncs do not stack copies of the same date/report snapshot. A successful refresh replaces the prior snapshot for the date range it refreshed. Repeated/identical rows inside one AppsFlyer response remain separate rows.
- The `parivestra_gold` campaign and the configured Day 1/30/60 event names remain required filters. Blank Media Source values are included unless a Media Source filter is selected.
- Custom date ranges remain available, up to the latest 90 calendar days. “All available” now means 90 days, matching the API validation limit.
- Maximum of 5 minutes per AppsFlyer HTTP request and 20 minutes per sync job. A timeout aborts active report requests and marks the job `failed` with `SYNC_TIMEOUT`.
- Migration 012 adds a new event-row snapshot table. Existing `raw_records`, app setup, `.env`, credentials, users and the Paytm PostgreSQL Docker volume are retained.

## Windows PowerShell 5.1 upgrade

Run the following commands in the existing project directory:

`D:\Paytm User Intelligence\paytm-user-intelligence`

1. Confirm Docker Desktop is running. Stop the current worker gracefully. This does not stop or delete the database:

   ```powershell
   docker compose stop --timeout 10 worker
   ```

2. Back up the existing Paytm database:

   ```powershell
   docker compose exec -T db pg_dump -U paytm_admin -d paytm_bi -Fc -f /tmp/paytm-before-v1.1.8.dump
   docker compose cp db:/tmp/paytm-before-v1.1.8.dump "$env:USERPROFILE\Desktop\paytm-before-v1.1.8.dump"
   ```

3. Download and extract `Paytm-User-Intelligence-v1.1.8.zip` into a temporary folder.
4. Open its inner `paytm-user-intelligence` folder and copy its **contents** over the existing project folder. Choose **Replace files**. The ZIP does not include `.env`; leave your current `.env` unchanged.
5. Rebuild and start the existing Paytm containers:

   ```powershell
   docker compose up -d --build
   ```

   The Compose `migrate` service applies migration 012 automatically before the API and worker start. Do not run setup or bootstrap again.

6. Verify Paytm:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

   The health check should return `status : ok`.

7. In the dashboard, choose the required **From** and **To** dates and click **Sync now**. For example, December 1–30, 2026 is just one possible range; the dashboard is not hardcoded to those dates. Select another custom range as needed, within the most recent 90 calendar days. Compare using the same timezone (`Asia/Kolkata`) in AppsFlyer and the dashboard.

## How to read the counters

Each milestone card shows the total matching report rows and a split into standard In-App Events and Retargeting. The report-family table shows the row counts by event/report. There is no user or transaction matching behind these figures. Other sections of the dashboard, such as transaction-backed retention analysis and Protect360 risk analysis, remain separate analytics modules.

A new successful historical sync is required to populate the snapshot table for the selected dates. The previous raw records are not erased, but the new milestone cards use the new snapshot ledger rather than trying to reconstruct exact report-row occurrences from the older deduplicated warehouse table.

## Timeout behaviour

- A single AppsFlyer request is stopped after 5 minutes.
- The entire sync job is stopped after 20 minutes, including request retries and parallel report work.
- The worker records `SYNC_TIMEOUT` and status `failed` rather than leaving that job `running`.
- Any incomplete event-report snapshot from a timed-out job is discarded. Previously completed successful report snapshots remain available. Raw records already committed for other dashboard modules are not deleted.

## Keep the projects separate

- Paytm remains at `http://localhost:8081`.
- PhonePe remains at port 8080 and is not changed.
- Google Pay remains at port 8082 and is not changed.
- Never run `docker compose down -v`; the `-v` option can delete the Paytm database volume.
- Do not delete or replace `.env`, regenerate credentials, prune Docker volumes, or rerun bootstrap.
