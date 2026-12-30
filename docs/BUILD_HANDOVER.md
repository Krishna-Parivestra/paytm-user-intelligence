# Release 1.1.0 build handover

This release is a full standalone Paytm copy based on the supplied PhonePe v0.2.16 source. It preserves the source dashboard structure and business modules; only the product branding, Paytm blue theme, Paytm event/campaign logic and isolated infrastructure are changed.

## Dashboard preservation

- Acquisition, Fraud & Trust, Retention & Longevity, and Data & Settings pages are retained.
- Original filter controls, cards, data tables, charts, India map, CTI/CTIT, Protect360 reports, event/raw-record explorer, CSV exports, settings and backend transaction analytics are retained.
- Paytm's Day 1 / Day 30 / Day 60 event-retention panel appears in Section 3 alongside the original transaction retention, repeat-activity, customer-value and D30/D90/D180 checkpoint modules.
- No synthetic cohort/demo business data is seeded. Empty states remain until real Paytm data is synced/imported.

## Data and infrastructure isolation

- New PostgreSQL database: `paytm_bi`.
- New roles: `paytm_admin`, `paytm_app`, `paytm_worker`.
- New Docker volume: `paytm_pgdata` (Compose project-prefixed).
- New host port: `127.0.0.1:8081`.
- PhonePe remains on port 8080 and its folder, database, credentials, volume and containers are not included or modified.
- No `.env`, token, secret, Git history, node_modules or production data is included.

## Paytm event/campaign rules

- Integration creation seeds the exact Day 1, Day 30 and Day 60 event names from `src/config/paytm-gold-sip.js`.
- All configured payable event report rows are accepted only when the event name is configured and Campaign equals `parivestra_gold` (case-insensitive exact comparison after trimming).
- Installs remain separate and are not removed by the payable-event campaign filter.
- Acquisition and retention queries apply a defensive campaign filter as well.
- Retention cohorts use the earliest Day 1 event per pseudonymous user; Day 30 / Day 60 are matching milestone events at least 30 / 60 full days later. The selected report date range applies to Day 1 cohort dates; milestones may occur later.

## Validation

- `npm run check`: passed.
- 38 tests that do not require the external `csv-parse` package: passed.
- Two parser/streaming test files could not start in the build workspace because `csv-parse` was unavailable there; it is declared in `package.json` and `package-lock.json`, and the Docker image installs production dependencies during build. The attempted local dependency installation timed out, so these two tests remain unverified in this build environment.
- Docker Compose YAML parsed successfully. Docker CLI is not available in the build environment, so image build, migration execution, Docker healthchecks, browser testing and live AppsFlyer access have not been verified here.

## First installation

Extract into a new directory, create `.env` using `setup-paytm.ps1`, then start Docker Compose. See the root `README.md` for exact Windows PowerShell 5.1 steps.
