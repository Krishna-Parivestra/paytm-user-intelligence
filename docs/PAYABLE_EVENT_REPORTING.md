# Paytm Gold SIP — separate payable-event reporting

All three milestones are independent configured payable events and are queried by exact event name, scoped to the selected tenant and Paytm application, and filtered to Campaign `parivestra_gold`.

| Milestone | Exact AppsFlyer event name | Interpretation |
|---|---|---|
| Day 1 | `GOLD_first_time_SIP_(Appsflyer)_26MAY'26` | Initial Gold SIP event; cohort entry point |
| Day 30 | `GOLD First time GOLD SIP_(Appsflyer)_30ins` | Day 30 milestone event |
| Day 60 | `GOLD First time GOLD SIP_(Appsflyer)_60ins` | Day 60 milestone event |

## Separate outputs

- Event summary: event occurrences, distinct pseudonymous users, transaction references when available, and rows without a usable identity.
- Daily trend: counts by event date and exact event name.
- Media source / publisher: event count and unique users by source, publisher and sub-publisher.
- Geography: event count and unique users by state and city.
- Device: event count and unique users by OEM/brand, model, platform, OS and price band.
- Event revenue: rows with a revenue value and total event revenue grouped by currency, only where AppsFlyer supplies revenue.
- Protect360: blocked and post-attribution records remain separate, by event and source.
- Report-family coverage: raw row counts from non-organic, organic and retargeting AppsFlyer event reports.

## Counting rules

1. Events are grouped by their exact event name. Day 1, Day 30 and Day 60 never share a per-event detail group.
2. Copies appearing in multiple AppsFlyer report families are deduplicated within the same event name. A transaction-reference hash is preferred; otherwise the normalized source-row fingerprint is used.
3. Unique users are distinct pseudonymous Customer User IDs, falling back to AppsFlyer IDs. Rows without either identifier still count as event occurrences and are shown separately; they are not included in unique-user counts.
4. A Day 30 or Day 60 retention rate is cohort-based: distinct Day 1 users with the corresponding later milestone, divided by Day 1 users whose observation period has matured. It is not simply the raw Day 30/Day 60 event count divided by the Day 1 event count in an arbitrary selected date range.
5. AppsFlyer event revenue, when present, is not assumed to be settled transaction value. Backend-validated transaction value, refunds and reversals require a separate Paytm transaction data import.
6. Older overview sections may show explicitly labelled combined milestone occurrence totals for continuity with the existing dashboard. These are reference totals only, not unique customers and not a substitute for the separate per-event tables.

## Data availability caveats

Publisher, city, device, identity, revenue and Protect360 attributes appear only when AppsFlyer supplies them for the relevant report rows. Missing attributes are not invented. Unique-user counts may be lower than event occurrences when identity fields are absent. Protect360 rows are not a confirmed billing-exclusion decision by themselves.
