# Paytm Gold SIP raw AppsFlyer CSV reconciliation

Source export: `net.one97.paytm_in-app-events_2026-12-28_2026-12-30_Asia_Kolkata.csv`.

The export contains 119 rows in total and three distinct event names. All 119 rows have `Event Source = S2S` and `Is Retargeting = false`.

## Exact event identifiers and counts across all campaigns

| Milestone | Exact `Event Name` | All-campaign rows |
|---|---|---:|
| Day 1 | `GOLD_first_time_SIP_(Appsflyer)_26MAY'26` | 56 |
| Day 30 | `GOLD First time GOLD SIP_(Appsflyer)_30ins` | 37 |
| Day 60 | `GOLD First time GOLD SIP_(Appsflyer)_60ins` | 26 |

## Counts for the required campaign

Filtering `Campaign` to case-insensitive exact match `parivestra_gold` yields:

| Milestone | 2026-12-28 | 2026-12-29 | 2026-12-30 | Total |
|---|---:|---:|---:|---:|
| Day 1 | 12 | 12 | 2 | 26 |
| Day 30 | 9 | 6 | 0 | 15 |
| Day 60 | 6 | 7 | 0 | 13 |
| **Total** | **27** | **25** | **2** | **54** |

The remaining 65 rows are assigned to other campaign names or have no campaign value. They are excluded from the `parivestra_gold` payable-event view.

These are raw event occurrences, not unique users, backend-validated transactions, or the full historical campaign totals. No customer identifiers are included in this reconciliation note.
