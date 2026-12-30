# Upgrade Paytm User Intelligence to v1.1.6

This is a code-only repair to align the Paytm AppsFlyer Pull API requests with the working Google Apps Script supplied by the operator. No database migration is required.

## What changes

- Requests the three configured payable event identifiers through AppsFlyer's `event_name` query parameter.
- Uses `in_app_events_report/v5` for normal in-app events and `in-app-events-retarget/v5` for retargeting, matching the supplied Apps Script.
- Sends `from`, `to`, `timezone`, `maximum_rows`, `Authorization: Bearer ...`, and `Accept: text/csv`.
- Retries individual event names when AppsFlyer returns HTTP 400 for a combined event filter.
- Retains local event-name normalisation and the `parivestra_gold` campaign filter before storing data.
- The integration test uses the configured event catalogue.

## Safe installation on Windows PowerShell 5.1

1. Open PowerShell in `D:\Paytm User Intelligence\paytm-user-intelligence`.
2. Create a database backup before replacing files. For example:

```powershell
docker compose exec -T db pg_dump -U paytm_admin -d paytm_bi -Fc -f /tmp/paytm-before-v1.1.6.dump
docker compose cp db:/tmp/paytm-before-v1.1.6.dump "$env:USERPROFILE\Desktop\paytm-before-v1.1.6.dump"
```

3. Stop only Paytm containers:

```powershell
docker compose down
```

Do not use `-v`.

4. Extract the v1.1.6 ZIP to a temporary folder. Copy the contents of its `paytm-user-intelligence` folder over your existing project directory, replacing source files. Preserve your existing `.env` file.
5. Rebuild and start:

```powershell
docker compose up -d --build
```

6. Verify containers and health:

```powershell
docker compose ps
Invoke-RestMethod http://localhost:8081/healthz
```

7. In the dashboard, start one historical sync from the beginning of the Paytm Gold SIP campaign through the required end date. Do not start overlapping backfills. Existing raw rows are retained and payload-hash deduplication prevents duplicate inserts.

## Expected worker logs

For the event reports, `sync.started` should show all three payable names, and `sync.report.started` should show all three names in `eventNames`. `appsflyer.report.started` should show `eventNameFilterMode: "appsflyer_query_filter"` and `requestedEventFilterCount: 3` (or the actual number of active payable events).

If a combined event filter is rejected, logs should show `appsflyer.report.event_filter_fallback_started`, followed by per-event requests.

`rowsFetched`, `rowsAccepted`, `rowsFiltered`, `acceptedByEvent`, and `rowsInserted` remain distinct. The inserted count can be lower than accepted because existing raw records are deduplicated.

## Important

The organic-only endpoints (`organic_installs_report/v5` and `organic_in_app_events_report/v5`) are separate from the two working event-report endpoints used by the supplied Apps Script. If those endpoints continue to return an entitlement error, that is reported as an optional feed limitation; it must not be interpreted as failure of the normal In-App Events or Retargeting requests.

PhonePe on port 8080 is not changed. Paytm remains on port 8081.
