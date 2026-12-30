# Upgrade Paytm User Intelligence to v1.1.5

This release is based on the user's unfiltered AppsFlyer CSV export. It confirms these exact event identifiers (single space between `time` and `GOLD`):

- Day 1: `GOLD_first_time_SIP_(Appsflyer)_26MAY'26`
- Day 30: `GOLD First time GOLD SIP_(Appsflyer)_30ins`
- Day 60: `GOLD First time GOLD SIP_(Appsflyer)_60ins`

The previous Paytm catalogue used three spaces in the Day 30/60 identifiers. Migration `010_paytm_exact_appsflyer_event_identifiers.sql` updates the event catalogue to the exact identifiers while retaining all three as equal-status payable events. It does not delete raw data. Because the previous historical sync was left in `running` state, the migration also safely requeues any incomplete Paytm sync job with a fresh bounded retry budget after the old worker has been stopped; committed raw batches are protected by the idempotent unique key.

The worker no longer depends on AppsFlyer's optional `event_name` query filter for event reports. It fetches the raw event CSV and applies the configured event-name and `parivestra_gold` campaign filters locally. This prevents the legacy identifiers containing spaces from being omitted by API-side filtering.

## Windows PowerShell 5.1

Run commands from:

`D:\Paytm User Intelligence\paytm-user-intelligence`

1. Download `Paytm-User-Intelligence-v1.1.5.zip` and extract it to a temporary folder.
2. Stop only Paytm:

   ```powershell
   docker compose down
   ```

   **Do not use `-v`.**

3. Copy the contents of the extracted `paytm-user-intelligence` folder over the existing project folder. Choose **Replace files**. The ZIP does not contain `.env`; preserve your existing `.env` exactly. Do not rerun setup or bootstrap.
4. Rebuild and start Paytm:

   ```powershell
   docker compose up -d --build
   ```

   The migration service automatically applies migration 010 before API and worker start.
5. Verify:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

6. Open `http://localhost:8081` and check **Data & Settings → Payable event catalogue**. Confirm the three exact identifiers above are active and payable, with retention days 1, 30 and 60.
7. Run a historical AppsFlyer sync for the campaign period. Keep the campaign filter `parivestra_gold`. The sync fetches raw event reports and locally accepts only the three exact payable event names plus the configured campaign.

## Reconciliation reference from the uploaded CSV

The supplied AppsFlyer export covering December 28–30, 2026 contained 119 rows across the three event names. Within campaign `parivestra_gold`, the observed counts were Day 1 = 26, Day 30 = 15, Day 60 = 13 (54 total event occurrences). These are a sample-window reconciliation target, not synthetic values or a claim about the entire historical period. The export also contained rows assigned to other campaigns or with a blank campaign; those rows are intentionally excluded from the Paytm campaign dashboard.

## Safety

- Do not run `docker compose down -v`.
- Do not delete or recreate the Paytm database volume.
- Do not replace `.env` or regenerate encryption/HMAC keys.
- PhonePe remains untouched on port 8080. Paytm remains on port 8081.
