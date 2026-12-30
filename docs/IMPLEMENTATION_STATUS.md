# Implementation status — v0.2.16

This status describes the source package prepared for the Paytm Gold SIP extension. It does not certify the user's live Docker installation or production data.

## Implemented in this source release

### Shared platform
- Node.js 22 / Express 5 API, PostgreSQL 16, Docker Compose API / database / worker / migration services.
- Tenant-aware sessions, CSRF checks, role checks, tenant RLS, encrypted AppsFlyer credentials and pseudonymous identifiers.
- Tenant application selector and app-scoped AppsFlyer integrations.
- Existing Paytm reporting and backend-transaction retention code remains in place.

### AppsFlyer ingestion and payable events
- The app event catalogue supports active payable, funnel, lifecycle and other event definitions.
- v0.2.16 makes normal event ingestion and relevant acquisition / fraud analytics consume every active payable event configured for the selected application.
- AppsFlyer Pull API supports the multiple event names as a comma-separated `event_name` value.
- Paytm Gold SIP preset is defined with exact event names:
  - Day 1: `GOLD_first_time_SIP_(Appsflyer)_26MAY'26`
  - Day 30: `GOLD First time GOLD SIP_(Appsflyer)_30ins`
  - Day 60: `GOLD First time GOLD SIP_(Appsflyer)_60ins`
- All three events are independent, active payable events with equal status. No primary payable event is designated for Paytm. The legacy `apps.payable_event_name` field is set to `__MULTIPLE_PAYABLE_EVENTS__` and is not treated as an event name.
- New AppsFlyer integrations whose app name contains `Paytm` are seeded with this preset. Existing Paytm integrations require explicit use of **Load Paytm Gold SIP preset** and **Save event catalogue**.

### Paytm Retention section
- Paytm displays a light-blue application theme. Paytm keeps the existing purple theme.
- Paytm's Section 3 is event-based Gold SIP milestone retention. It is deliberately separate from Paytm's backend-transaction retention view.
- Each user's earliest recorded Day 1 event is the cohort entry; the selected date range filters the cohort dates.
- Day 30 / Day 60 retention matches the same pseudonymous Customer User ID or AppsFlyer ID and requires the milestone event to occur at least 30 / 60 full days after Day 1.
- D30 / D60 denominators contain only cohorts whose corresponding observation period has elapsed.
- Unique retained users and raw event occurrences are reported separately. Source / publisher and cohort-month breakouts use Day 1 acquisition attribution.
- This is AppsFlyer event evidence, not backend-validated successful transactions.
- Migration `008_retention_milestone_events.sql` adds the retention-day field, milestone lookup indexes and metric-registry definitions.

### Existing Paytm retention
- Paytm remains on the backend-transaction D30 / D90 / D180 checkpoint view and its existing backend import workflow.
- App retention, event milestone retention and backend transaction retention must not be conflated.

## Important existing limitations / isolation work still required

- The existing HMAC identifiers are derived with tenant context rather than a distinct application namespace. Queries in the new Paytm milestone service include both tenant and app scope, but identical source identifiers in two apps can still produce the same tenant-level hash. Treat that as a remaining identity-isolation hardening item; do not rotate the existing key as part of this release.
- The existing `fraud_blacklist` is tenant-wide, not application-specific. This release does not redesign that table or its business rules. Review this before enabling any cross-application blacklist automation for Paytm.
- App-level separation must continue to be checked in every API query and worker path; tenant RLS by itself does not guarantee application isolation.
- Milestone matching depends on a stable AppsFlyer ID or Customer User ID across Day 1 and subsequent milestone events. Missing or inconsistent IDs understate retention.
- The earliest Day 1 event can only be established from records actually ingested. If historical ingestion begins after a user's true Day 1 event, an earlier cohort entry cannot be reconstructed.
- AppsFlyer sync endpoints are constrained to the most recent 90 days in this codebase. The Day 60 view needs Day 1 cohorts and relevant milestone events inside the available, synced history.
- Live Paytm AppsFlyer authentication, report permissions, ingestion, migration execution, SQL behaviour, UI rendering and app-switch regression have not been verified against the user's Docker deployment from this environment.
- The full test command could not start two AppsFlyer integration test files because `csv-parse` is absent from the extracted workspace's partial `node_modules`. The dependency remains declared in `package.json` / `package-lock.json` and is installed during the normal Docker build. The other 35 tests passed; `npm run check` passed.
- This source release is not production-certified. Full backups / restore, live tenant isolation, key management, monitoring, HTTPS deployment, MFA / SSO, backend transaction reconciliation and disaster recovery still require validation.

## Upgrade

Use `UPGRADE_TO_V0.2.16.md`. It backs up PostgreSQL, overlays the source without replacing `.env`, applies migration 008, and recreates only the API and worker. Do not run `docker compose down -v`, delete the database volume, replace `.env`, or regenerate `APP_ENCRYPTION_KEY` / `IDENTITY_HMAC_KEY` during this update.
