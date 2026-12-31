# Upgrade to v1.2.5 — Lightweight Sync

This release changes the default manual sync to a small, aggregate-first data plan.

## What the default sync fetches

- `partners_daily`: AppsFlyer Partners by Date aggregate rows (clicks, attributions, installs).
- `in_app_events`: configured payable event rows only.
- `retargeting_events`: configured payable event rows when retargeting is enabled for the app.

## What it deliberately does not fetch

- Raw `installs` and `retargeting_installs`.
- `organic_installs`.
- Protect360 install/event feeds.

Raw install reports are blocked by default in both API and worker. The optional `/api/sync/run` full raw sync returns `FULL_RAW_SYNC_DISABLED` unless `ALLOW_FULL_RAW_INSTALL_SYNC=true` is deliberately configured. The GitHub worker workflow also sets this flag to false.

## Dashboard impact

- Source-level and daily attributed installs use Partners by Date aggregate metrics when raw install rows are absent.
- CTI is calculated at date/source grain as aggregate installs divided by clicks. Clear OEM, state and platform filters before reading the aggregate CTI because Partners by Date cannot be split by those raw-install dimensions.
- CTIT, device-level install diagnostics and install-level Protect360 detail are unavailable in lightweight mode.
- No database migration is required. Existing raw event rows and event snapshots remain in place.

## Apply

1. Replace the project files with this release while preserving the local `.git` directory and any private `.env` file (the release does not include `.env`).
2. Commit and push to `main`; Vercel will deploy the updated API and dashboard.
3. The next manual sync button will queue the lightweight plan automatically.
4. No Supabase migration or administrator bootstrap is required.
