# Upgrade Paytm User Intelligence to v1.1.9

## What changes

- The top-right **Sync Gold Events** action now fetches only AppsFlyer `in_app_events` and `retargeting_events`, filtered to the active payable event names and `parivestra_gold` campaign, for the selected date range.
- **Full workspace sync (all reports)** remains available in the top-right menu for acquisition, installs, Partners by Date, and Protect360 refreshes.
- Milestone sync logs now distinguish snapshot rows written from general-purpose raw warehouse rows. The milestone snapshot ledger continues to preserve repeated rows returned by AppsFlyer.
- 5-minute per-request and 20-minute whole-job abort deadlines remain enabled.
- On worker startup, queued legacy automatic/backfill jobs are cancelled and replaced by the lightweight schedule; manually requested full-workspace jobs are retained.

## Safe upgrade

1. In PowerShell, change to `D:\Paytm User Intelligence\paytm-user-intelligence`.
2. Back up the database:

```powershell
docker compose exec -T db pg_dump -U paytm_admin -d paytm_bi -Fc -f /tmp/paytm-before-v1.1.9.dump
docker compose cp db:/tmp/paytm-before-v1.1.9.dump "$env:USERPROFILE\Desktop\paytm-before-v1.1.9.dump"
```

3. Extract the ZIP and copy the contents of its inner `paytm-user-intelligence` directory over the existing project folder. Preserve `.env`.
4. Run `docker compose down --timeout 20` (never add `-v`). This gives the worker time to abort the currently running full sync and mark that job failed cleanly.
5. Run `docker compose up -d --build`. No database migration or bootstrap is required for this release.
6. Verify with `docker compose ps` and `Invoke-RestMethod http://localhost:8081/healthz`.
7. Select the desired date range and click **Sync Gold Events**. Use the full workspace option only when other report families need refreshing.

## Verify milestone rows

```powershell
docker compose exec -T db psql -U paytm_admin -d paytm_bi -c "SELECT report_type, event_name, COUNT(*) AS rows FROM appsflyer_event_report_rows GROUP BY report_type, event_name ORDER BY event_name, report_type;"
```

Compare report-family totals with the matching AppsFlyer reports over the exact same date range and timezone.
