# Paytm backend data contract (implementation draft)

This contract converts AppsFlyer attribution into backend-validated acquisition and transaction-lifecycle intelligence. The supplied workbook labels Level 2 backend data as optional: Level 1 AppsFlyer acquisition reporting can run without it, while validated transaction quality and the Level 3 backend-dependent retention/value metrics require it. This is a proposed canonical schema, not a claim that Paytm currently exports these exact fields. The Paytm data owner must confirm each field, source, definition, allowed use, population coverage and delivery schedule before production activation.

## 1. Required transaction feed

| Canonical field | Required | Type | Purpose / rules |
|---|---:|---|---|
| `transaction_id` | Yes | string | Stable unique transaction reference. HMACed on ingestion. Exact AppsFlyer event join preferred. |
| `user_key` | Yes | string | Stable pseudonymous customer key across reinstalls/devices where permitted. Must not be a phone number, VPA, account/card number or direct identifier. HMACed on ingestion. |
| `event_time` | Yes | ISO-8601 timestamp with offset | Authoritative backend transaction time. |
| `status` | Yes | enum | `SUCCESS`, `FAILED`, `PENDING`, `REVERSED`, `REFUNDED`. Only `SUCCESS` is eligible for quality/retention, subject to all other filters. |
| `is_reversed` | Yes | boolean | True for reversed transactions. |
| `is_first_ever` | Yes for QAU | boolean | Authoritative backend declaration of first-ever eligible successful payment. Never infer from the AppsFlyer event alone. |
| `amount` | Recommended | decimal | Transaction value. |
| `currency` | Recommended | ISO currency code | Current TPV/ATV roll-ups include INR only. No FX conversion is implemented. |
| `transaction_type` | Recommended | string | Source's raw transaction classification. Preserve it for reconciliation. |
| `transaction_category` | Recommended | string | Canonical classification, e.g. merchant, P2P, recharge, bill pay. Exact dictionary must be approved. |
| `is_refunded` | Yes | boolean | Exclude refunded transaction value and count. Partial refunds require a separate adjustment feed or net amount policy. |
| `is_self_transfer` | Yes | boolean | Exclude self-transfers from eligible transaction count and value. |
| `is_valid` | Yes | boolean | Backend eligibility flag. Invalid rows remain ingested for audit, but excluded from quality metrics. |
| `exclusion_reason` | Recommended | string | Why the backend marked a transaction ineligible. |
| `appsflyer_id` | When available | string | Exact AppsFlyer install identity mapping. HMACed. |
| `customer_user_id` | When available | string | AppsFlyer customer ID mapping. HMACed. |
| `customer_type` | Recommended | enum | `NEW`, `REACTIVATED`, `EXISTING`. Used to benchmark AppsFlyer FTU. |
| `account_created_at` | Recommended | ISO-8601 timestamp | Registration lifecycle date. |
| `first_successful_transaction_at` | Recommended | ISO-8601 timestamp | Backend-calculated first-successful-payment date. |
| `identity_valid_from`, `identity_valid_to` | Recommended for historical / changing mappings | ISO-8601 timestamps | Effective window for the AppsFlyer ID ↔ Customer User ID ↔ backend user mapping. If omitted, ingestion uses account creation, first successful transaction or transaction time as a conservative start. Explicit end dates close the mapping.
| `product_id` | Recommended | string | Canonical product identifier, needed for cross-product adoption. |
| `fraud_status` | Recommended | enum | `UNREVIEWED`, `UNDER_INVESTIGATION`, `CONFIRMED`, `CLEARED`. |
| `fraud_reference` | Optional | string | Backend investigation/case reference. Avoid direct personal identifiers. |
| `district`, `city`, `state`, `city_tier` | Recommended | string | Backend transaction/customer geography; distinct from AppsFlyer install geo. |
| `device_fingerprint` | Optional, approval required | string | Pseudonymous/stable device signal. HMACed before storage. Never send raw IMEI or hardware serial. |
| `vpa` | Optional, approval required | string | Payment address signal. HMACed before storage; do not send raw VPA unless explicitly approved. |

Example batch (illustrative values only):

```json
{
  "appId": "<internal-app-uuid>",
  "rows": [
    {
      "transaction_id": "opaque-transaction-reference",
      "user_key": "stable-pseudonymous-customer-key",
      "appsflyer_id": "optional-appsflyer-id",
      "customer_user_id": "optional-customer-user-id",
      "event_time": "2026-12-14T10:15:00+05:30",
      "status": "SUCCESS",
      "amount": 125.5,
      "currency": "INR",
      "transaction_type": "UPI_P2P",
      "transaction_category": "P2P",
      "is_first_ever": true,
      "is_reversed": false,
      "is_refunded": false,
      "is_self_transfer": false,
      "is_valid": true,
      "customer_type": "NEW",
      "account_created_at": "2026-12-13T14:00:00+05:30",
      "first_successful_transaction_at": "2026-12-14T10:15:00+05:30",
      "identity_valid_from": "2026-12-13T14:00:00+05:30",
      "identity_valid_to": null,
      "product_id": "UPI",
      "fraud_status": "UNREVIEWED",
      "district": "Example District",
      "city": "Example City",
      "state": "Example State",
      "city_tier": "T2"
    }
  ]
}
```

The API accepts up to 5,000 rows per request. This is an initial import interface, not the recommended bulk-delivery architecture for sustained production throughput.

## 2. Join contract

Preferred join:

`AppsFlyer event transaction reference` → tenant-scoped HMAC → `backend transaction_id` HMAC.

The current connector recognises candidate references in columns such as `af_order_id`, `transaction_id`, `Transaction ID`, `Order ID`, or approved keys inside `Event Value`. The actual Paytm `PAYMENT_FIRST_EVER_S2S` event must be inspected to confirm the exact reference name and semantics. `Event Value` is excluded from persisted raw payloads; only the approved reference is HMACed for joining.

Constrained fallback when no exact transaction reference exists:

- An AppsFlyer ID or Customer User ID must match directly to the backend transaction or through an effective-dated `identity_links` record.
- Exactly one backend transaction must fall within +/-15 minutes of the event timestamp.
- Zero or multiple candidate transactions remain unmatched.
- To bridge an event to an install when the event row has no AppsFlyer ID, the event Customer User ID must match a valid identity link between that Customer User ID and exactly one AppsFlyer ID at the event timestamp. Ambiguous Customer User ID mappings to multiple AppsFlyer IDs remain unmatched. A populated but conflicting AppsFlyer ID is never overridden. Historical identity mappings should include `identity_valid_from` / `identity_valid_to` when the mapping window differs from account creation or first-payment time. If not supplied, ingestion uses account creation, first successful payment or transaction time as the effective start. Reimports without an explicit window do not clear an existing end date.

This fallback is an analytical matching aid, not proof of transaction identity. Confirm event delivery latency and backend identity coverage before relying on it. Never join by media source, publisher, device model, IP or geography.

## 3. Eligibility and lifecycle definitions

The current implementation's provisional quality acquired user (QAU) requires all of the following:

- An AppsFlyer payable event associated with the acquired install.
- A matched backend transaction.
- `status=SUCCESS`, `is_first_ever=true`, `is_reversed=false`, `is_refunded=false`, `is_self_transfer=false`, `is_valid=true`.
- Transaction category/type not equal to the explicit `SELF_TRANSFER` or `REFUND` exclusion labels.
- No confirmed fraud status or active tenant-wide user/device/VPA blacklist match.
- CTIT policy satisfied. Default is `flag_only`; `exclude_flagged` excludes records with CTIT below 10 seconds or above 24 hours. Missing CTIT is not automatically excluded.

This QAU is still a proposal: Paytm and Parivestra must approve the exact first-ever definition, customer type, reversal/refund treatment, fraud cutoff, qualification window and billing use before finance reporting.

Unknown transaction categories are retained and can be seen as `UNCLASSIFIED`; they must not be silently forced into merchant or P2P. The currently coded merchant/P2P category aliases are starting examples only. Replace them with Paytm's authoritative classification dictionary.

## 4. Retention and value definitions

These are distinct metrics and must not be combined:

- **30-day repeat retention:** percentage of matured validated first payers with at least one additional eligible successful transaction in the first 30 days after the first payment.
- **30-day repeat frequency:** average number of eligible successful transactions per matured validated first payer during that same 30-day window, including the first payment.
- **30-day ATV:** eligible INR transaction value divided by eligible INR transaction count during the first 30 days after first payment.
- **30-day TPV:** sum of eligible INR transaction value during the first 30 days after first payment.
- **D30 checkpoint retention:** additional eligible transaction in Days 27–33 after first payment.
- **D90 checkpoint retention:** additional eligible transaction in Days 87–93.
- **D180 checkpoint retention:** additional eligible transaction in Days 177–183.
- **Merchant/P2P mix:** transaction-count shares based on the approved transaction category mapping. Unclassified rows remain visible.
- **Cross-product adoption:** a user has more than one distinct non-empty `product_id` among eligible transactions in the first 30 days.

D30 repeat retention is not the same metric as the D30 checkpoint. Activity retention (app open/session) also requires a separate activity feed and is not currently calculated from transaction records.

## 5. Geo and device validation

AppsFlyer install geo and backend transaction/customer geo are stored separately. The current match rate uses exact trimmed, case-insensitive string comparison for populated state/city/district fields. It does not perform geocoding, district alias resolution, spelling correction or administrative-boundary mapping. Supply canonical reference dictionaries before using these match rates for leadership decisions.

OEM brand may be inferred from a device model when the report does not populate a brand field. That inference is a fallback, not a verified device taxonomy. Device price bands and city tiers must be supplied from an approved enrichment source; they are not reliably inferred by this application.

## 6. Fraud feedback loop

Protect360 blocked installs, post-attribution installs, blocked in-app events and post-attribution in-app events remain separate raw report families. Event exclusion currently matches a Protect360 event to the same AppsFlyer ID and event name within five minutes; unmatched fraud records remain visible as their own report population. This is an approximation pending report-specific identifiers and reconciliation.

Confirmed backend fraud feedback can add tenant-wide HMACed user/device/VPA identities to `fraud_blacklist`. An active identity excludes matched first payers across all apps in that tenant. Clearing a blacklist record is a tenant-owner action and is audited. This is not a global blacklist across different client tenants.

CTIT below 10 seconds or above 24 hours is an investigation flag. `exclude_flagged` is an explicit app policy switch; it must not be confused with confirmed fraud. A statistical “flat tail beyond 24 hours” detector from the workbook is not implemented yet.

## 7. Feed delivery requirements

- Prefer a signed server-to-server export or secure object-storage delivery over manual JSON pasted into a web UI.
- Include an immutable export ID/source row ID and `source_updated_at`/`exported_at` if corrections can arrive late.
- Include a correction, reversal and refund feed, not only successful transactions.
- Supply sufficient historical coverage for D30/D90/D180; the AppsFlyer raw pull window alone cannot recreate older backend transactions.
- State feed population completeness, timezone, currency, category dictionary and source update cadence.
- Keep `user_key` stable across reinstalls and devices where permitted.
- Obtain privacy, purpose limitation, data access, retention and deletion approvals before sending user-level data.

## 8. Open sign-offs before production use

1. Exact AppsFlyer transaction-reference field for the payable event.
2. Canonical Paytm transaction status, category, merchant/P2P and product dictionaries.
3. First-ever and new/reactivated/existing user definitions.
4. Refund, partial reversal, self-transfer and failed/pending transaction policies.
5. QAU qualification window and CTIT billing policy.
6. Geo canonicalisation and city-tier/device taxonomy sources.
7. Approved purposes and retention for device/VPA fraud signals.
8. Feed delivery cadence, historical coverage, completeness and correction handling.
