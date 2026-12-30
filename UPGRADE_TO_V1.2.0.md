# Upgrade to Paytm User Intelligence v1.2.0

This is a resource-efficiency and database-security maintenance release. It preserves the existing Paytm workspace and database volume.

## Before upgrading

1. Keep the project in the same folder used by the existing Docker Compose installation, so Compose continues to use the same named PostgreSQL volume.
2. Back up the existing `.env` file and database before updating application files.
3. Stop the stack without deleting its volume:

```powershell
docker compose down
```

**Do not run `docker compose down -v`. Do not regenerate database passwords, encryption keys or the admin password. Do not run the bootstrap command again.**

## Apply v1.2.0

1. Replace the project files with the v1.2.0 package, keeping the existing `.env` file in the project root.
2. Open `.env`. Add these values if they are not already present, or set their values as shown to use the conservative local defaults:

```dotenv
APPSFLYER_MAX_ROWS=250000
APPSFLYER_BATCH_SIZE=300
APPSFLYER_REPORT_CONCURRENCY=1
APPSFLYER_AUTO_SYNC_ENABLED=false
```

The Compose resource limits default automatically to PostgreSQL 768 MB / 1 CPU, API 512 MB / 0.75 CPU and worker 512 MB / 0.5 CPU. Optional override values are `DB_MEMORY_LIMIT`, `DB_CPUS`, `API_MEMORY_LIMIT`, `API_CPUS`, `WORKER_MEMORY_LIMIT` and `WORKER_CPUS`. Automatic refresh is disabled by default; manual sync remains available. The connection-pool defaults are API 4, worker app pool 2 and worker queue pool 2.

**Recommended for Docker Desktop with the WSL 2 backend:** open `%UserProfile%\.wslconfig`. If the file already exists, back it up and merge the settings from the package's `.wslconfig.example`; do not blindly overwrite existing WSL settings. The example limits the WSL VM to 4 GB RAM and 4 processors, uses 1 GB swap, and enables gradual cached-memory reclaim. These settings apply globally to every WSL 2 distribution for your Windows account, not only this Paytm project. Apply them from PowerShell with `wsl --shutdown`, then restart Docker Desktop. Microsoft documents the global scope and these memory/processor/swap settings in its [WSL configuration guide](https://learn.microsoft.com/en-us/windows/wsl/wsl-config).

3. Rebuild and start:

```powershell
docker compose up -d --build
```

Migration 013 runs automatically before the API and worker start. It grants the application role access to the snapshot table, enables and forces tenant RLS, grants access to the sequence and adds an index for successful report snapshots. It does not delete existing raw records, event snapshots, users, event configuration, `.env`, credentials or the database volume.

4. Check service health and resource use:

```powershell
docker compose ps
docker stats --no-stream
Invoke-RestMethod http://localhost:8081/healthz
```

Open `http://localhost:8081` and verify the dashboard. Run **Sync selected dates** for the three Paytm milestones. Use **Full workspace sync** only when you need install, Partners by Date or Protect360 reports.

## What changed

- Default AppsFlyer concurrency is one report at a time and one batch is 300 rows. Scheduled pulls are opt-in and, when enabled, run at most once per day. Increase these only after observing actual resource use.
- The snapshot ledger no longer stores a second copy of the full raw JSON. Full raw payloads remain in `raw_records`, and the Day 1 / Day 30 / Day 60 snapshot counts still include repeated source rows.
- The dashboard builds its filtered event population once for the payable-event breakdowns.
- Docker logs are rotated, all Node services reuse one image, and container CPU/RAM limits are enforced.

## Rollback

Keep a copy of the previous source package and `.env`. To roll back the application files, stop the stack, restore the prior package, then run `docker compose up -d --build`. Migration 013 is additive and the older code can continue using the existing database tables. Do not delete the volume.
