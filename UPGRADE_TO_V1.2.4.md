# Upgrade to v1.2.4

This release fixes the selected-date behaviour of the Payable Event milestones and makes Click-to-Install Rate visible across the dashboard.

## What changes

- Day 1, Day 30 and Day 60 counts are calculated from AppsFlyer Event Time within the exact selected From/To dates.
- The API disables caching for live dashboard endpoints, checks the selected date range, and rejects requests without valid dates.
- A persistent Selected-period conversion strip displays a weighted Click-to-Install Rate across matched media-source/date pairs. The same measure is shown in Acquisition and Level 1, with source-level rates in the Level 1 source table.
- CTI is shown as unavailable (not zero) if clicks and installs cannot be compared on a common media-source/date grain or if restrictive dimensions make the click data incomparable.
- Migration `015_paytm_snapshot_success_lookup.sql` adds an index for successful snapshot report lookups.

## Upgrade steps

1. Back up your existing database and `.env`.
2. Stop the current containers with `docker compose down` (do not use `-v`).
3. Replace the source files with v1.2.4. Keep the existing `.env` and database volume.
4. Run `docker compose up -d --build`. The migration runner applies migration 015 automatically.
5. Apply a date range in the dashboard and verify the Event Time label above the milestone cards matches the selected dates.

No data is deleted and no re-bootstrap is required. For a cloud deployment, push the updated source and apply migrations using the configured migration workflow before switching the Vercel deployment.
