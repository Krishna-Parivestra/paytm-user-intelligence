# Paytm Gold SIP milestone retention

## Exact event catalogue

| Day | Exact AppsFlyer event | Role |
|---|---|---|
| 1 | `GOLD_first_time_SIP_(Appsflyer)_26MAY'26` | Independent payable milestone; equal status with Day 30 and Day 60 |
| 30 | `GOLD First time GOLD SIP_(Appsflyer)_30ins` | Day 30 retention milestone |
| 60 | `GOLD First time GOLD SIP_(Appsflyer)_60ins` | Day 60 retention milestone |

The Day 30 and Day 60 identifiers use exactly one space between `time` and `GOLD`, matching the AppsFlyer raw export. All three rows are payable with equal status; none is primary.

## Mandatory campaign rule

All three payable event rows must have Campaign=`parivestra_gold`. Matching is case-insensitive but otherwise exact after trimming surrounding whitespace. Other campaigns and blank campaign values are excluded from payable-event storage and therefore from payable KPIs, fraud event counts, and milestone retention. Install reports are retained as install reports; the payable-event campaign rule is not a blanket filter on all install populations.

## Retention calculations

- Cohort: earliest recorded Day 1 event per pseudonymous user.
- D30: same user must have the configured Day 30 event at least 30 full days after their Day 1 event.
- D60: same user must have the configured Day 60 event at least 60 full days after their Day 1 event.
- Denominators: only Day 1 cohorts whose corresponding observation period has fully elapsed.
- Distinct retained users and raw event occurrences are separate metrics.
- Media-source/publisher attribution follows the Day 1 cohort event.

This milestone view measures AppsFlyer milestone evidence, not successful backend financial transactions.

## Full dashboard relationship

The Paytm deployment keeps every dashboard module from the supplied PhonePe v0.2.16 UI. The Paytm milestone view appears in Section 3 alongside (not instead of) the transaction-based retention, repeat activity, customer value and D30/D90/D180 checkpoints. The latter remain unavailable until an approved Paytm backend transaction export is imported.

## Data quality requirements

The same stable AppsFlyer ID or Customer User ID must be present across Day 1, Day 30 and Day 60 events. If AppsFlyer cannot provide a common identity, those events cannot be reliably linked into one user lifecycle. Reconcile a sample of users and timestamps with raw AppsFlyer exports before treating the rate as certified.
