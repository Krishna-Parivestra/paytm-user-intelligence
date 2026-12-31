# Upgrade to v1.2.6

## What changes

- Fixes the In-App Events quota preflight query using a simple tenant-scoped `sync_logs` lookup and a JavaScript UTC-midnight timestamp parameter.
- Detects AppsFlyer's `Limit reached for partners-daily-report` response as an aggregate Pull API quota limit.
- Skips additional Partners by Date calls for the remainder of the current UTC day after a confirmed quota response. Existing v1.2.5 HTTP 403 failures for `partners_daily` also suppress repeated attempts for that UTC day.
- Makes Partners by Date an optional aggregate enrichment in lightweight mode. Payable In-App Events and enabled Retargeting Events remain required. When Partners by Date is unavailable due to quota, the sync completes as **partial**, and CTI/aggregate installs remain unavailable unless a previous Partners by Date snapshot exists.
- Adds PostgreSQL error position/routine metadata to failed report logs.

## Deploy

1. Preserve your existing `.env` file, `.git` folder and any local credentials.
2. Replace the project files with this release package, preserving those local files.
3. Commit and push to GitHub. Vercel redeploys automatically; GitHub Actions uses the updated worker on the next manual sync.
4. No Supabase migration, bootstrap, password reset, or new GitHub/Vercel secret is required.
5. Run the lightweight sync for the selected date range. If Partners by Date has hit its daily quota, the job should be marked partial while event reports proceed. Retry Partners by Date after the next AppsFlyer UTC quota reset (00:00 UTC / 05:30 Asia/Kolkata).

## Data safety

This release does not delete existing `raw_records`, event snapshots, accounts, integrations, or credentials. It does not enable raw Installs or Protect360 report downloads.
