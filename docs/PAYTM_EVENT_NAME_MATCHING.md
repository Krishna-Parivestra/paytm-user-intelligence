# Paytm Gold SIP event-name matching

## Verified source identifiers

The advertiser-provided raw AppsFlyer CSV export (December 28–30, 2026) contains these exact `Event Name` values:

- `GOLD_first_time_SIP_(Appsflyer)_26MAY'26`
- `GOLD First time GOLD SIP_(Appsflyer)_30ins`
- `GOLD First time GOLD SIP_(Appsflyer)_60ins`

The Day 30 and Day 60 strings use a single ordinary space between `time` and `GOLD`. Earlier app configuration used three spaces. Migration 010 canonicalises the event catalogue to the verified values.

## Retrieval strategy

For Paytm event report families, the worker does not pass these legacy event identifiers as the Pull API `event_name` query parameter. Instead it retrieves the raw CSV for the requested date window, normalises whitespace for event-name comparison, and filters locally by the three active payable event identifiers and the exact configured campaign `parivestra_gold` (case-insensitive campaign comparison). This avoids loss caused by API-side event-name filtering for these space-containing legacy identifiers.

The same campaign/event filter is applied before rows are inserted into `raw_records`. Non-target campaigns and rows without campaign attribution are excluded from Paytm payable-event reporting.

## Reconciliation sample

For the uploaded December 28–30, 2026 export, campaign `parivestra_gold` contained 26 Day 1, 15 Day 30 and 13 Day 60 rows. Other campaigns/blank campaign values were excluded. The full export contained 56, 37 and 26 rows respectively across all campaign values.

These are raw event occurrences, not unique-user counts.
