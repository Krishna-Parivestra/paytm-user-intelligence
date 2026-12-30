# Paytm User Intelligence v1.2.4

# Paytm User Intelligence & Business Intelligence Platform

> **Current release: v1.2.4.** This release keeps the existing Paytm Gold SIP reporting semantics and reduces local Docker resource use with container limits, smaller DB pools, serial event-report ingestion, smaller batches and less duplicated event storage. Migration 013 repairs snapshot-table permissions and forced tenant isolation. Migration 014 adds targeted query indexes. Both preserve existing records.


**Standalone Paytm deployment · Release 1.2.4 · Host port 8081**

This project is a separate Paytm deployment built from the supplied PhonePe User Intelligence Platform v0.2.16 source. It intentionally preserves the PhonePe dashboard's existing layout, navigation, filter controls, charts, tables, India map, fraud views, data explorer, exports and analytics modules. The only visual product customization is Paytm's light-blue colour palette and Paytm product branding. No PhonePe database, Docker volume, credentials, tokens, user records or production data are included.

## What you get

The complete dashboard has the same four navigation areas as the PhonePe source:

1. **Acquisition** — KPI cards, report totals, daily media-source performance, payable-event volume, source split, publisher/campaign performance, India state map, device/OEM analysis, CTI, CTIT diagnostics, install and event views.
2. **Fraud & trust** — Payable-event risk by media source, Protect360 blocked and post-attribution event views, cohort investigation and backend validation views.
3. **Retention & longevity** — Paytm Gold SIP Day 1 / Day 30 / Day 60 AppsFlyer milestone retention, by source/publisher and cohort month; plus the existing backend transaction retention, repeat activity, customer value and D30/D90/D180 checkpoints. Backend-dependent values remain empty until Paytm transaction records are supplied.
4. **Data & settings** — data quality, raw report records, event mapping, AppsFlyer connection, CTIT policy, transaction import, marketing spend import, sync history and AI data governance controls.

Each AppsFlyer request has a 5-minute timeout and each sync job has a 20-minute hard limit. Sync dates remain selectable within the latest 90 calendar days. No synthetic PhonePe demo rows are shipped into the Paytm dashboard. It starts without sample business numbers and displays data only after Paytm AppsFlyer/backend records are ingested.

## Paytm-specific configuration

The Paytm integration preset contains these exact AppsFlyer event names:

| Milestone | Exact event name |
|---|---|
| Day 1 | `GOLD_first_time_SIP_(Appsflyer)_26MAY'26` |
| Day 30 | `GOLD First time GOLD SIP_(Appsflyer)_30ins` |
| Day 60 | `GOLD First time GOLD SIP_(Appsflyer)_60ins` |

The Day 30 and Day 60 identifiers below are the exact one-space values confirmed by the AppsFlyer raw export. Keep the display labels and identifiers distinct; do not reintroduce the earlier three-space variants.

**Campaign rule:** payable event records are accepted only when their event name is one of the three configured payable events and their Campaign value equals `parivestra_gold` (case-insensitive exact comparison). The rule is applied before the event rows are stored, and the retention/acquisition queries also apply a campaign guard. Install report rows are not filtered by this payable-event campaign rule; the standard campaign/source filters remain available for installs.

## Independent infrastructure

- App: Express API + background worker.
- Database: dedicated PostgreSQL 16 database `paytm_bi`.
- Database roles: `paytm_admin`, `paytm_app`, `paytm_worker`.
- Docker volume: `paytm_pgdata` (Compose project-prefixed automatically).
- Host dashboard: `http://localhost:8081` (bound to `127.0.0.1`).
- PhonePe remains on `http://localhost:8080` and is not touched by this project.

Do not place this folder inside the PhonePe project. Do not use the PhonePe `.env` file, database volume, or credentials.

## Local resource limits (v1.2.x)

The default Compose profile is intentionally conservative: PostgreSQL is limited to 768 MB RAM / 1 CPU, the API to 512 MB / 0.75 CPU, and the worker to 512 MB / 0.5 CPU. Node.js processes use a 384 MB heap ceiling. PostgreSQL uses 128 MB shared buffers, 4 MB work memory and 24 maximum connections. AppsFlyer ingestion is manual-only; select a dashboard From / To range and use **Sync selected dates** or **Full sync · selected dates** when you want fresh reports. Scheduled syncs are not supported in this local release. Manual ingestion defaults to one report at a time, batches of 300 rows and a 250,000-row per-report safety cap. Docker logs rotate at 10 MB × 3 files.

The limits are configurable through `.env` (for example, `WORKER_MEMORY_LIMIT`, `API_CPUS`, `DB_MEMORY_LIMIT`, `APPSFLYER_BATCH_SIZE` and `APPSFLYER_REPORT_CONCURRENCY`). Increase them only when a measured workload requires it. For a local installation, keep `APPSFLYER_REPORT_CONCURRENCY=1` and `APPSFLYER_BATCH_SIZE=300` initially.

For Windows systems using Docker Desktop's WSL 2 backend, container limits alone do not cap the WSL virtual machine's total memory. The optional `.wslconfig.example` file shows a 4 GB / 4-processor WSL cap and gradual memory reclaim. Merge it into `%UserProfile%\.wslconfig` rather than overwriting an existing file; it affects all WSL 2 distributions. Run `wsl --shutdown` and restart Docker Desktop to apply it. See Microsoft's [WSL configuration documentation](https://learn.microsoft.com/en-us/windows/wsl/wsl-config).

The snapshot ledger no longer stores another full copy of each raw JSON payload. The detailed raw record remains in `raw_records`; milestone snapshots retain the structured fields used by the dashboard and still count every source row. Payable-event analytics now builds its filtered event population once per request instead of repeating the same joins for every breakdown.

## Windows 11 / PowerShell 5.1 setup

### 1. Extract into a new folder

Extract this ZIP to:

`D:\Paytm User Intelligence\paytm-user-intelligence`

Open PowerShell in that exact folder. Confirm that `docker-compose.yml`, `.env.example`, `package.json`, `src`, `public` and `views` are visible.

### 2. Create the private `.env` configuration

Run the included setup script. It generates separate database passwords, encryption keys and your first dashboard-admin password. It does not overwrite an existing `.env`.

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-paytm.ps1
```

Enter your email address when prompted. Save the one-time password printed at the end; you will use it to sign in after the dashboard starts. The same password is stored in the local `.env` file.

Keep these values exactly as shown:

- `HOST_PORT=8081`
- `APP_ORIGIN=http://localhost:8081`
- `BOOTSTRAP_TENANT_NAME=Paytm`
- `BOOTSTRAP_TENANT_SLUG=paytm`
- `APPSFLYER_TIMEZONE=Asia/Kolkata`
- `PAYTM_CAMPAIGN_NAME=parivestra_gold`

Payable event names are controlled exclusively by the application event catalogue; no single event is selected through `.env`. The AppsFlyer Pull API token and App ID are entered securely in the dashboard and are not stored in `.env`.

**Do not send `.env` to anyone or paste its contents into chat.**

### 3. Start Docker Desktop and build the stack

Open Docker Desktop and wait until its engine is running. In PowerShell, from the project folder, run:

```powershell
docker compose up -d --build
```

### 4. Create the Paytm workspace administrator

Run this once:

```powershell
docker compose --profile setup run --rm bootstrap
```

This creates the Paytm workspace and administrator account using the values in `.env`.

### 5. Check the services

```powershell
docker compose ps
```

Expected services include `db`, `migrate`, `api` and `worker`. The migrate service should have completed successfully; db/api/worker should be running.

Check the API:

```powershell
Invoke-RestMethod http://localhost:8081/healthz
```

Open the dashboard:

`http://localhost:8081`

Sign in with `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`.

### 6. Connect AppsFlyer

1. Click **Connect AppsFlyer**.
2. Application name is fixed as **Paytm** for this deployment.
3. Enter the Paytm AppsFlyer App ID, timezone `Asia/Kolkata`, and the AppsFlyer Pull API V2 token.
4. Save securely and test the connection.
5. The Paytm Gold SIP event preset is added automatically when the integration is saved. Open **Data & settings → Settings** and confirm all three event names exactly. All three milestones are independent payable events with equal status. Day 1 is not designated as primary. The legacy `apps.payable_event_name` column contains a non-event sentinel and is not used to choose a payable event.
6. Save the event catalogue if any names need correcting.
7. Choose a historical date range and run the initial sync/backfill.

The campaign filter only accepts payable event rows whose Campaign value is `parivestra_gold`. If AppsFlyer exports another spelling, ask the campaign owner to verify the actual Campaign field rather than changing the filter casually.

## Retention definitions

- Day 1 creates the initial cohort from the earliest recorded Day 1 event per pseudonymous user.
- D30 retained user: same user has the configured Day 30 event at least 30 full days after Day 1.
- D60 retained user: same user has the configured Day 60 event at least 60 full days after Day 1.
- D30/D60 denominators include only cohorts old enough to have completed the corresponding observation period.
- Event occurrences are shown separately from distinct retained users.
- Source/publisher attribution follows the Day 1 cohort event.

The existing transaction-retention area remains present underneath the milestone report. It still requires a Paytm backend transaction feed to calculate validated customer retention, repeat transactions, TPV/ATV and D30/D90/D180 transaction checkpoints. An AppsFlyer milestone alone is not proof of a successful financial transaction.

## Useful commands

Run from the Paytm project folder:

```powershell
# Start or restart Paytm
docker compose up -d

# Check service status
docker compose ps

# View application logs
docker compose logs --tail=100 api worker

# View database logs
docker compose logs --tail=100 db

# Stop Paytm without deleting its data
docker compose down
```

**Never run `docker compose down -v` unless you deliberately intend to delete the Paytm database volume and all stored Paytm data.**

## Verification and limitations

The source is based on the supplied PhonePe v0.2.16 package and retains its existing service modules and dashboard. This release has been source-checked and unit-tested in the build environment. It has not yet been run against the user's Docker Desktop, live Paytm AppsFlyer account or Paytm transaction export. AppsFlyer report access, event mapping, campaign values, identity availability and data reconciliation must be verified after the first sync.

The local app is bound to loopback (`127.0.0.1`) and has no public hosting/reverse proxy configured. Do not expose it publicly until TLS, access controls and production deployment settings are reviewed.


## Payable events are reported as raw AppsFlyer rows (v1.1.8)

Paytm Gold SIP has three independently configured milestones: Day 1, Day 30 and Day 60. Each card counts matching rows from the standard AppsFlyer In-App Events report and the enabled Retargeting In-App Events report. The report families are also shown separately so the total can be reconciled directly.

The milestone counters filter by the configured event name, the `parivestra_gold` campaign, the selected date range and any selected report filters. They do not match AppsFlyer IDs, Customer User IDs or transaction IDs, and they do not deduplicate identical or cross-report rows. To prevent repeated syncs from stacking a second copy of the same report, each successful refresh replaces the previous snapshot for the dates it refreshed.

These event-row totals are not unique-customer counts and are not a substitute for backend-validated financial transactions. The separate Retention & Longevity module still performs its own cohort/identity-based analysis and remains a different metric.


### Manual sync behaviour (v1.2.2)
AppsFlyer ingestion is manual-only. Scheduled sync creation is removed, and the worker cancels queued/running auto jobs left by older releases on startup. Gold Events, Full workspace sync, and backfill require the explicit dashboard From/To selection; there is no rolling date default. Dashboard data is not automatically polled every minute.


## Cloud MVP deployment (v1.2.4)

For GitHub + Vercel + Supabase deployment, follow [DEPLOY_GITHUB_VERCEL_SUPABASE.md](DEPLOY_GITHUB_VERCEL_SUPABASE.md). The hosted API dispatches a one-shot GitHub Actions worker only after a manually requested sync. No always-on worker or scheduled sync is required.
