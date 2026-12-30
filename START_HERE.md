# START HERE — Paytm User Intelligence v1.2.4

This is the **full Paytm dashboard, v1.2.4**, not the earlier retention-only prototype.

It keeps the supplied PhonePe dashboard's navigation and module layout, but runs independently with Paytm branding/light-blue colours, its own PostgreSQL database and Docker volume, and host port **8081**. PhonePe stays at **8080**.

## Before you begin

- Do **not** continue using the earlier `paytm-gold-sip-dashboard` v1.0.1 folder. That was the smaller prototype and is superseded.
- Do **not** copy the old prototype's `.env` file into this project. This release has a different database setup.
- Do not place this folder inside the PhonePe project.

## 1. Extract the ZIP

Extract this package so that the folder is:

`D:\Paytm User Intelligence\paytm-user-intelligence`

Open that folder in File Explorer, click its address bar, type `powershell` and press Enter.

## 2. Generate the private configuration

Paste this command into PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-paytm.ps1
```

Enter the email address you want to use for the dashboard login. The script creates `.env`, generates separate database/security passwords, and prints the first-time dashboard login password. **Save that password privately. Do not send `.env` or the password in chat.**

## 3. Start Docker

Open Docker Desktop and wait until it says the engine is running. Then, in the Paytm project PowerShell window, run:

```powershell
docker compose up -d --build
```

Wait for the command to finish.

For Windows + Docker Desktop using WSL 2, the package includes an optional `.wslconfig.example`. Merge its settings into `%UserProfile%\.wslconfig` (do not overwrite an existing WSL config), then run `wsl --shutdown` in PowerShell and restart Docker Desktop. This caps the WSL VM at 4 GB / 4 processors and allows idle cached memory to be reclaimed. It applies to all WSL 2 distributions for your Windows account.

## 4. Create the first dashboard login

Run this once:

```powershell
docker compose --profile setup run --rm bootstrap
```

## 5. Check that it started

Run:

```powershell
docker compose ps
Invoke-RestMethod http://localhost:8081/healthz
```

The health check should return `status : ok`.

Open:

`http://localhost:8081`

Sign in with the email and password from Step 2.

## 6. Connect Paytm AppsFlyer

Use **Connect AppsFlyer** in the dashboard. Enter the Paytm AppsFlyer App ID, timezone `Asia/Kolkata`, and Pull API V2 token. The token is stored encrypted by the backend; do not paste it into chat.

Saving the Paytm integration automatically seeds the three exact payable events:

- Day 1: `GOLD_first_time_SIP_(Appsflyer)_26MAY'26`
- Day 30: `GOLD First time GOLD SIP_(Appsflyer)_30ins`
- Day 60: `GOLD First time GOLD SIP_(Appsflyer)_60ins`

All payable event records must have Campaign `parivestra_gold`. Rows from other campaigns are excluded from payable-event ingestion. Installs remain a separate report population.

Choose a historical date range that begins at the campaign's actual launch, then run the first sync/backfill.

## Stop / start later

From this Paytm folder:

```powershell
# Stop Paytm but keep its database

docker compose down

# Start it again later

docker compose up -d

# View errors

docker compose logs --tail=100 api worker
```

**Never use `docker compose down -v` unless you intentionally want to erase the Paytm database.**

PhonePe remains separate at `http://localhost:8080`. Paytm is at `http://localhost:8081`.


## v1.1.1 — Separate payable-event reporting

This release keeps the v1.1.0 dashboard layout and adds separate Day 1, Day 30 and Day 60 payable-event reporting. The Acquisition page now shows one summary card per milestone, plus separate daily, media-source/publisher, geography, device/OS, event-revenue, Protect360 and AppsFlyer report-family tables. The existing combined figures remain clearly labelled as combined reference totals.

When upgrading an existing v1.1.0 installation, back up the Paytm database and `.env` first. Extract v1.1.1 over a separate copy of the project folder, copy the existing Paytm `.env` into the new folder (do not regenerate keys), then rebuild with `docker compose up -d --build`. No database migration is required for this reporting-only addition. Run `docker compose ps` and verify `http://localhost:8081/healthz` before opening the dashboard.


## Existing v1.1.1 users

For upgrades from an existing installation, use the matching `UPGRADE_TO_*.md` guide and preserve `.env` and the database volume. For this v1.2.1 release, use `UPGRADE_TO_V1.2.1.md`.


For Paytm Gold SIP milestone reporting, use **Sync selected dates**. It fetches only standard In-App Events and Retargeting Events for the selected dates. Use **Full workspace sync (all reports)** from the top-right menu only when you need installs, Partners by Date, or Protect360 feeds refreshed.


## Cloud deployment (GitHub + Vercel + Supabase)

For the one-shot GitHub Actions sync runner and Supabase database setup, follow [DEPLOY_GITHUB_VERCEL_SUPABASE.md](DEPLOY_GITHUB_VERCEL_SUPABASE.md). The local Docker `.env` is not reused as-is for Vercel; use the documented cloud connection strings and GitHub/Vercel secrets.
