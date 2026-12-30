# Cloud deployment guide — Paytm User Intelligence v1.2.4

This release includes migration 015 (`015_paytm_snapshot_success_lookup.sql`) and dashboard fixes for selected-date Payable Event totals and Click-to-Install Rate. The existing GitHub migration workflow applies numbered migrations before the deployment is switched over.

# Cloud MVP deployment: GitHub + Vercel + Supabase

This release keeps the existing Express application and PostgreSQL schema. Vercel hosts the dashboard/API, Supabase hosts PostgreSQL, and GitHub Actions runs AppsFlyer syncs as **one-shot jobs** only after a user presses a sync button. No hosted process polls continuously and no scheduled sync is configured.

> **Vercel plan restriction:** Vercel Hobby is for personal/non-commercial use only. Do not use Hobby for an operational business dashboard or company reporting workload. Use a Vercel plan whose terms permit the intended use, or choose another host. Supabase Free is still a reasonable MVP database when its limits are sufficient.

## 1. Architecture

- **GitHub repository:** source code, migrations, and the manual worker workflow.
- **Vercel:** Express dashboard/API as a serverless Express function; static files under `public/` are served by Vercel; HTML templates under `views/` are included in the function bundle.
- **Supabase:** managed PostgreSQL. This app uses its own `paytm_app` login for tenant-RLS API access and `paytm_worker` for system-level queue claiming. The worker role has `BYPASSRLS`, so its password must only be stored as a GitHub Actions secret.
- **GitHub Actions:** API calls GitHub's `workflow_dispatch` endpoint after it creates a manual sync job. The workflow starts `WORKER_ONESHOT=true`, processes queued manual work, and exits. A concurrency group prevents two workers from running concurrently. There is no schedule/cron trigger.

The API never performs an AppsFlyer download inside a Vercel request. The request only writes a sync job and dispatches GitHub Actions, avoiding Vercel's five-minute Hobby function limit for longer syncs.

## 2. Create Supabase project

1. Create a new project at https://supabase.com/dashboard. Choose Mumbai (South Asia) when available; the Vercel Function is pinned to Mumbai (`bom1`).
2. Save the database password securely.
3. Open **SQL Editor** and run `scripts/supabase-create-roles.example.sql` after replacing both password placeholders with unique random passwords.
4. Do not use the Supabase `postgres` account for normal API traffic. The API must connect as `paytm_app`; only migrations use `postgres`, and the background worker uses `paytm_worker`.

The role SQL is intended to run once. If you already created either role, do not blindly re-run the CREATE ROLE statements.

## 3. Connection strings

Open the Supabase project **Connect** dialog and copy the actual pooler host shown for your project. Do not construct the host yourself.

Use these connection patterns (replace the placeholders with values shown by Supabase):

- **API `DATABASE_URL`:** Transaction pooler, port `6543`, username `paytm_app.<project-ref>`, database `postgres`, append `?sslmode=require`.
- **GitHub `WORKER_APP_DATABASE_URL`:** Session pooler, port `5432`, username `paytm_app.<project-ref>`, database `postgres`, append `?sslmode=require`.
- **GitHub `WORKER_DATABASE_URL`:** Session pooler, port `5432`, username `paytm_worker.<project-ref>`, database `postgres`, append `?sslmode=require`.
- **GitHub `SUPABASE_ADMIN_DATABASE_URL`:** Session pooler, port `5432`, username `postgres.<project-ref>`, database `postgres`, append `?sslmode=require`.

The app uses `pg` with ordinary unnamed queries and transaction-scoped `set_config(..., true)`. Do not put the transaction-pooler URL in the worker's long-lived session-pooler secret. Keep the client-side pool small.

## 4. Migrate and initialize the database

1. Push this repository to GitHub.
2. In GitHub → Settings → Secrets and variables → Actions, add:
   - `SUPABASE_ADMIN_DATABASE_URL`
   - `BOOTSTRAP_ADMIN_EMAIL`
   - `BOOTSTRAP_ADMIN_PASSWORD` (at least 16 characters)
3. Open Actions → **Supabase database migration** → Run workflow.
4. For the first run only, set `bootstrap_admin` to `true`. For later migration runs, leave it `false`; setting it to `true` again resets the admin password to the secret value.

This runs migrations 001–014 and creates the Paytm tenant and first dashboard administrator. The new Supabase database starts empty; this does not import your existing local Docker database.

## 5. GitHub Actions worker secrets

Under GitHub → Settings → Secrets and variables → Actions, add:

- `WORKER_APP_DATABASE_URL` — `paytm_app` session-pooler connection string.
- `WORKER_DATABASE_URL` — `paytm_worker` session-pooler connection string.
- `APP_ENCRYPTION_KEY` — 64 hexadecimal characters (32 random bytes).
- `IDENTITY_HMAC_KEY` — a different 64 hexadecimal characters (32 random bytes).

Keep the two keys stable after the AppsFlyer token has been configured. Changing `APP_ENCRYPTION_KEY` later prevents the app from decrypting previously stored integration credentials; changing `IDENTITY_HMAC_KEY` changes pseudonymous identity hashes.

## 6. Vercel project

1. Import the GitHub repository into Vercel.
2. Set the root directory to the repository root. Vercel detects the Express entry at `src/index.js`; no custom build command or output directory is needed. The Function is pinned to Mumbai (`bom1`) to reduce database round-trip latency. Static assets in `public/` are served by Vercel CDN; `views/dashboard.html` is included in the Function bundle.
3. Add these Production environment variables:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | Exact production URL, e.g. `https://your-project.vercel.app` |
| `COOKIE_SECURE` | `true` |
| `DATABASE_URL` | Supabase `paytm_app` transaction-pooler URL (6543) |
| `DB_POOL_MAX` | `1` |
| `APP_ENCRYPTION_KEY` | Same value as GitHub secret |
| `IDENTITY_HMAC_KEY` | Same value as GitHub secret |
| `SYNC_RUNNER` | `github_actions` |
| `GITHUB_SYNC_TOKEN` | Fine-grained GitHub token described below |
| `GITHUB_SYNC_REPOSITORY` | `owner/repository` |
| `GITHUB_SYNC_WORKFLOW` | `manual-sync.yml` |
| `GITHUB_SYNC_REF` | `main` |
| `PAYTM_CAMPAIGN_NAME` | `parivestra_gold` |
| `APPSFLYER_TIMEZONE` | `Asia/Kolkata` |
| `APPSFLYER_BATCH_SIZE` | `300` |
| `APPSFLYER_REPORT_CONCURRENCY` | `1` |
| `APPSFLYER_MAX_ROWS` | `250000` |

Do **not** set `DATABASE_ADMIN_URL` or `WORKER_DATABASE_URL` on Vercel. Do not expose any database password, GitHub token, or encryption key in browser variables or frontend code.

Create a fine-grained GitHub personal access token restricted to this repository with **Actions: Read and write**. Store it only as Vercel's `GITHUB_SYNC_TOKEN` secret. If GitHub requires repository metadata access, retain the default read-only Metadata permission. Never put this token in the repository.

After adding or changing Vercel environment variables, redeploy the project. Vercel does not retroactively apply changed variables to an existing deployment.

## 7. Verify deployment

1. Open `https://<your-project>.vercel.app/healthz`; it should return `{"status":"ok",...}`.
2. Sign in using the bootstrap admin email and password.
3. Configure the AppsFlyer integration from Settings. The token is encrypted with `APP_ENCRYPTION_KEY`.
4. Select a date range and click **Sync selected dates**.
5. In the dashboard, verify a queued sync changes to running and then succeeded/partial/failed.
6. In GitHub → Actions, verify a **Paytm manual AppsFlyer sync** run started from `workflow_dispatch` and completed.

If the sync remains queued, check the Vercel runtime log for `sync.github_dispatch_failed`, then verify the token's Actions write permission, workflow filename, repository slug, and `main` branch.

## 8. Free-tier caveats

- Supabase Free currently includes a 500 MB database, 5 GB egress, and 1 GB file storage; projects with low activity can pause after seven days. Export a backup independently because free-tier database backups are not downloadable from the dashboard.
- GitHub Actions private-repository usage consumes the included monthly compute allowance; monitor Actions usage, especially for large backfills.
- Vercel Hobby has usage caps and is explicitly for personal/non-commercial use. If this dashboard is used for business operations or company reporting, do not deploy it under Hobby.

## 9. Existing local data

The Supabase database is separate and initially empty. Your local Docker database is not modified by this deployment guide. If you need the existing local history and saved AppsFlyer integration moved to Supabase, export and restore it deliberately and keep the same encryption/HMAC keys; do not simply start using fresh keys with an imported encrypted integration row.
