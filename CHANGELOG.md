## 1.2.6 — Aggregate quota resilience and In-App Events cooldown fix

- Simplified the UTC-day In-App Events quota guard to a tenant-scoped `sync_logs` lookup with a JavaScript-computed UTC-midnight bind parameter; removes the failing joined/timezone-expression query before the AppsFlyer request.
- Detects the explicit AppsFlyer `Limit reached for partners-daily-report` response and records it as `APPSFLYER_AGGREGATE_DAILY_QUOTA_EXCEEDED`.
- Caches Partners by Date aggregate quota failures through the current UTC quota day, including the already-recorded v1.2.5 HTTP 403 response, avoiding repeated quota-consuming requests.
- Treats Partners by Date as an optional aggregate enrichment in lightweight mode. Payable In-App Events and enabled Retargeting Events remain required; a Partners quota failure results in a visible partial sync rather than discarding successful payable-event ingestion.
- Adds database error position/routine details to report-failure logs for faster diagnosis. No database migration required; existing rows and credentials are preserved.

## 1.2.5 — Lightweight aggregate sync

- Default manual sync fetches Partners by Date (aggregate clicks, attributions and installs) plus payable In-App Events and Retargeting Events.
- Raw Installs, organic installs and Protect360 feeds are disabled by default and blocked at both the API and worker layers.
- Source-level install totals use Partners by Date aggregates when raw install rows are absent.
- CTI remains available at date/source grain; CTIT and device-level install diagnostics are clearly marked unavailable without raw install timestamps.
- Selected-date backfill uses lightweight three-day jobs.
- In-App Events quota cooldown is aligned to AppsFlyer UTC calendar-day reset rather than a rolling 24-hour window.
- Preserves administrator reset/diagnostic workflow steps used by the deployed setup. No database migration required.

# Changelog

## 1.2.4 — Dashboard date-filter and conversion fixes

- Payable Day 1, Day 30 and Day 60 cards and breakdowns are filtered by the selected Event Time range; response metadata is checked against the requested range and stale results are discarded.
- Added no-store caching controls for dashboard API responses so date changes cannot be served stale by browser or hosting caches.
- Added an always-visible selected-period Click-to-Install summary above dashboard sections, plus CTI in Acquisition and Level 1 source breakdowns.
- CTI uses matched media-source/date pairs and weights the period rate as matched installs divided by matched clicks; the rate is withheld where aggregate clicks cannot be reconciled with restrictive dimensions.
- Added migration 015 to index successful sync-report lookups used by payable-event snapshots.

## v1.2.3 — GitHub, Vercel and Supabase deployment

- Added a Vercel-compatible Express entry point for the dashboard and API.
- Added a Mumbai (`bom1`) Vercel Function region and included the dashboard template/static asset bundle.
- Added a Supabase migration workflow and example least-privilege `paytm_app` / `paytm_worker` roles.
- Added a GitHub Actions `workflow_dispatch` worker that processes manually queued AppsFlyer sync jobs once and exits; no cron or always-running hosted worker is configured.
- Vercel sync requests dispatch the one-shot GitHub Actions worker after saving the selected date range in Supabase. Local Docker continues to use its local worker.
- Added a deployment guide covering database pooler modes, environment variables, secrets, first administrator bootstrap, free-tier constraints and preservation of the local database.
- Pinned Node.js to 22.x across Vercel, GitHub Actions and local Docker.

de AppsFlyer ingestion strictly manual-triggered; removed scheduled sync creation and cancelled legacy automatic jobs on worker startup.
- Required explicit dashboard From/To dates for Gold Events and full-workspace sync; removed rolling default date windows.
- Changed historical Gold SIP backfill to use only the dashboard-selected range and reject overlapping active jobs.
- Disabled minute-by-minute dashboard polling; data refreshes on initial load, user filter/app/page actions, imports, and after manual sync.
- Updated sync labels and messages to clearly identify the selected date range.

# Changelog

## v1.2.1 — AppsFlyer quota safety and dashboard query performance

- Detects AppsFlyer's daily In-App Events report-download quota response as `APPSFLYER_DAILY_QUOTA_EXCEEDED` and shows the actual job error in the dashboard sync status.
- Retries a combined `event_name` filter only when the HTTP 400 response is recognisably an event-name/filter validation error. Daily quota, permission, date-range and other HTTP 400 responses are not retried. A confirmed standard In-App Events daily quota failure is cached for 24 hours per app/report family; independent report families continue.
- A daily quota failure ends retries for that report request, while independent report families (for example, Retargeting Events) can still be fetched if AppsFlyer permits them. Each report family's successful snapshot remains independently publishable.
- Payable-event snapshot lookup now generates dates only for successful report intervals overlapping the selected window, caps breakdown response rows at 250 per dimension and executes dashboard queries sequentially on the checked-out PostgreSQL client.
- Level One now materialises install/event base populations once per dashboard request instead of embedding and recomputing the same heavy CTE in eight aggregate queries. Date filters use index-friendly timestamp ranges.
- Added migration 014 with focused indexes for event snapshot, AppsFlyer install-ID and Protect360 lookups. The migration is additive and does not delete data.
- API database-acquisition timeout errors now return a user-readable busy message and request ID instead of only a generic internal error. Dashboard heavy analytics requests are sequenced and sync-status polling is reduced to five-second intervals.

## v1.2.0 — Local resource controls and ingestion efficiency

- Added conservative Docker resource ceilings: PostgreSQL 768 MB / 1 CPU, API 512 MB / 0.75 CPU and worker 512 MB / 0.5 CPU by default. Limits are configurable in `.env`.
- Tuned PostgreSQL for a small local deployment: 128 MB shared buffers, 4 MB work memory, 24 maximum connections, bounded parallel workers and bounded WAL growth.
- Capped Node.js heap at 384 MB per API/worker container and reduced DB pools (API 4; worker app pool 2; worker queue pool 2).
- AppsFlyer report ingestion now runs one report at a time by default, in 300-row batches; the default per-report row safety cap is 250,000. Both are configurable. Automatic refresh is disabled by default and opt-in scheduled refreshes run at most once daily.
- Reduced duplicate storage: event snapshots keep the structured fields used by the dashboard but no longer write a second raw JSON payload. The complete normalized payload remains in `raw_records`.
- Removed unnecessary `RETURNING id` result materialization from non-Protect360 raw inserts and snapshot inserts.
- Payable-event analytics materializes the filtered event population once per dashboard request, rather than repeating the snapshot/config/campaign joins for each breakdown. Event time predicates are range-based to make the existing B-tree index usable.
- Added migration 013 to grant the app role access to the snapshot ledger, enforce tenant RLS, grant its sequence, and index successful snapshot logs. It preserves existing business rows and credentials.
- Docker services share one built image, use direct Node entrypoints, run in production mode by default, and rotate logs.
- Updated tests for the new snapshot/query/resource behaviour.

## v1.1.8 — Direct AppsFlyer row counts and bounded sync jobs

- Day 1, Day 30 and Day 60 milestone cards now read a dedicated row-for-row snapshot of standard AppsFlyer In-App Events and, when enabled, Retargeting In-App Events. The cards count every matching row, including identical rows and cross-report duplicates; no AppsFlyer ID, customer ID, transaction ID or payload-hash deduplication is used in these counts.
- The snapshot is filtered only by the configured payable event names, the `parivestra_gold` campaign and the date/report filters. Blank Media Source rows are retained unless the user explicitly selects a Media Source filter.
- Each complete report pull replaces the previous successful snapshot for the same report family and date interval. Re-running a sync therefore does not stack the same report rows on top of an earlier run, while identical rows within a single AppsFlyer response remain separate rows.
- Date range remains selectable. The dashboard's “All available” preset now reflects the API's supported 90-day sync window rather than offering an invalid 365-day sync request. Custom ranges continue to be accepted within the most recent 90 calendar days.
- Each AppsFlyer request is limited to 5 minutes, and each complete sync job is limited to 20 minutes. A timed-out job is aborted, marked `failed` with `SYNC_TIMEOUT`, and any incomplete event snapshot rows are discarded. Already completed report snapshots and existing raw records are preserved.
- Added migration 012 for the dedicated event-row snapshot table. The migration does not delete existing raw records, app configuration, `.env`, credentials, or the Paytm Docker volume.

## v1.1.7 — Match Apps Script raw payable-event counts

- Day 1, Day 30 and Day 60 card totals now count every stored raw row from `in_app_events` plus `retargeting_events` when enabled for the payable event. No cross-report-family deduplication is applied to these card totals.
- Excludes `organic_in_app_events` from this payable-event count because the supplied Google Apps Script does not request that endpoint.
- Enables Retargeting for the three Paytm Gold SIP payable events to match the script's blank `Include Retargeting?` default (Yes). Retargeting is now a required report when enabled; a failed RT pull is not silently presented as a complete count.
- Card labels now identify the metric as raw event rows and report-family diagnostics reflect the same In-App + enabled Retargeting scope.
- Migration 011 updates only Paytm Retargeting configuration. It does not delete or modify raw event rows, `.env`, credentials or Docker volumes.
- A new historical sync is required to fetch Retargeting history previously not requested. Existing normal In-App Event rows remain in place and are reused.

## v1.1.6 — Match the proven Apps Script Pull API pattern

- Paytm worker now sends all active payable event names in the AppsFlyer `event_name` query parameter for in-app, retargeting and Protect360 event reports.
- Uses the same report paths, date range, timezone, maximum rows, Bearer token and CSV response format as the supplied working Google Apps Script.
- If AppsFlyer returns HTTP 400 for a combined event-name request, retries each event individually, matching the Apps Script fallback. Non-event-filter errors are not swallowed.
- Keeps strict local validation of the three configured payable event identifiers and `parivestra_gold` campaign after API retrieval.
- AppsFlyer connection test now exercises the configured event-name filter rather than an unfiltered raw report.
- Sync logs identify the event names requested and any individual event filters rejected by AppsFlyer. Partial event-filter success is surfaced as a partial sync rather than a silent success.
- No database schema migration is required. Existing database, event catalogue, raw records, `.env`, credentials and Docker volume are preserved.

## Previous releases


## v1.1.5 — AppsFlyer raw-event filter repair

- Corrected the Day 30 and Day 60 identifiers to the exact one-space strings present in the user's unfiltered AppsFlyer raw export. Dashboard milestone labels and retention-day definitions remain Day 1, Day 30 and Day 60.
- Added migration `010_paytm_exact_appsflyer_event_identifiers.sql` to replace whitespace-only aliases in the Paytm event catalogue without deleting any raw event records. All three events remain equally payable and non-primary. The migration also requeues incomplete Paytm sync jobs with a fresh bounded retry budget during the controlled worker restart; previously committed raw batches remain protected by the unique key.
- Disabled AppsFlyer's optional `event_name` Pull API filter for event-family reports. The worker now retrieves the raw event CSV and applies the exact configured event-name and `parivestra_gold` campaign filter locally. This avoids relying on an API-side filter for legacy event identifiers containing spaces.
- AppsFlyer connection test also validates raw report access without the optional event-name filter.
- Added per-report diagnostics identifying local filtering mode and accepted event counts.
- Historical sync is required after upgrade to retrieve Day 30/60 rows previously omitted. Existing raw data, workspace, `.env`, credentials and Paytm database volume are preserved.

## v1.1.4 — Paytm milestone event-name matching repair

- Fixed Paytm Day 30 and Day 60 ingestion when AppsFlyer returns event names with collapsed or repeated whitespace. Matching normalises whitespace without changing the configured event labels or campaign name.
- AppsFlyer Pull API requests now include the configured event-name spelling and its whitespace-normalised variant.
- New event rows store a whitespace-normalised event name; historical rows are matched with whitespace-normalisation in payable-event analytics and D30/D60 cohort queries.
- The separate payable-event performance section now emits a row for every configured payable event, including zero-count Day 1/30/60 milestones, so later milestones do not disappear when their selected-window count is zero.
- Added an AppsFlyer source-row count to each milestone card to distinguish source rows from de-duplicated event occurrences.
- Added sync diagnostics for rows fetched, accepted, filtered and accepted counts by event.
- No database migration required. Existing Paytm data, workspace, `.env`, credentials and volume are preserved. Re-run the historical AppsFlyer sync from the campaign start date because earlier exact-space filtering may have discarded Day 30/60 rows before storage.

## v1.1.3 — Equal-status Paytm payable events

- Removed the single-primary-payable-event rule. Day 1, Day 30 and Day 60 are all independent payable events with equal status.
- Updated the default integration preset and settings editor so no milestone is marked or labelled primary.
- Existing Paytm installations are migrated to set `is_primary=false` for every Paytm event definition.
- Replaced the legacy `apps.payable_event_name` value with `__MULTIPLE_PAYABLE_EVENTS__`; active `app_event_configs` rows are the sole authoritative payable-event catalogue.
- Removed the Day 1 environment-variable fallback. AppsFlyer sync uses the complete configured event catalogue and fails clearly if no payable events are configured.
- Added migration `009_paytm_equal_payable_events.sql`; preserve the database volume and `.env` during upgrade.

## v1.1.2 — Workspace dashboard SQL repair

- Fixed the payable-event revenue aggregation ordering. PostgreSQL no longer references the ungrouped source currency column in `ORDER BY`; it orders by the grouped select expressions. This resolves SQLSTATE 42803 from `/api/dashboard/payable-events` that made the frontend display its generic request/workspace error.
- Fixed AI policy persistence by explicitly casting the authenticated user ID parameter to UUID for `tenant_ai_policies.approved_by`, resolving SQLSTATE 42804.
- Preserved the separate Day 1, Day 30 and Day 60 payable-event catalogue and reporting.
- No database migration required. Keep the existing `.env` file and Paytm PostgreSQL volume.
- Paytm remains bound to 127.0.0.1:8081; PhonePe remains separate on 8080.

## v1.1.1 — Separate Paytm payable-event reporting

- Added a dedicated per-event analytics API for the three configured Paytm Gold SIP milestones.
- Added separate Day 1, Day 30 and Day 60 cards and daily event tables.
- Added milestone-specific media source/publisher, geography, device/OS, event revenue, Protect360 and AppsFlyer report-family breakdowns.
- Added cross-report-family deduplication within each event name using transaction reference or payload fingerprint.
- Kept no-identity event rows visible as occurrences while excluding them from unique-user counts and reporting their count separately.
- Retained the existing dashboard layout and Paytm light-blue theme.
- Campaign filtering continues to use `parivestra_gold`.


## v1.1.9 — Dedicated Gold SIP event sync

- The main Sync Gold Events action queues a dedicated job that fetches only `in_app_events` and `retargeting_events` for the configured payable event names and selected date range.
- Full workspace sync remains separately available for installs, partner reporting, Organic and Protect360 feeds.
- Event snapshot insert metrics now report row-for-row snapshot writes; raw warehouse inserts are logged separately. This avoids treating payload-hash conflicts in `raw_records` as dropped milestone rows.
- Preserves the 5-minute request timeout and 20-minute hard job timeout.
- Cancels queued legacy automatic/backfill jobs on worker startup so they do not continue downloading unrelated report families; explicit manual full-workspace jobs remain available.


## 1.2.3 — GitHub / Vercel / Supabase deployment

- Added a Vercel Express entry point and serverless app export; the local Docker entry point still listens normally.
- Added an optional GitHub Actions sync runner. Hosted sync requests dispatch a one-shot workflow; local Docker continues using its existing queue worker.
- Added one-shot worker mode so hosted sync jobs process queued manual work and exit without a persistent polling process.
- Added GitHub Actions workflows for manual syncs and Supabase migrations/bootstrap.
- Added Supabase role bootstrap SQL and cloud deployment documentation.
