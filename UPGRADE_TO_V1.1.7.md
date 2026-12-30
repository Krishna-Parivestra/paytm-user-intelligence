# Upgrade Paytm User Intelligence to v1.1.7

This update aligns the three payable-event totals with the supplied Google Apps Script:

- Count rows from the standard AppsFlyer In-App Events report.
- Add rows from the Retargeting In-App Events report when Retargeting is enabled (enabled for all three Paytm Gold SIP milestones by migration 011).
- Do not deduplicate across report families.
- Exclude `organic_in_app_events`, which the Apps Script does not request.
- Keep the `parivestra_gold` campaign filter and exact Day 1 / Day 30 / Day 60 event names.

The update preserves the existing database volume, raw records, `.env`, API token, encryption keys and user accounts. Migration 011 only changes the Paytm app/event Retargeting flags. No raw data is deleted.

## Windows PowerShell 5.1

Run all commands from:

`D:\Paytm User Intelligence\paytm-user-intelligence`

1. Ensure the old worker is stopped (you previously stopped it):

   ```powershell
   docker compose stop --timeout 10 worker
   ```

2. Back up the database before upgrading:

   ```powershell
   docker compose exec -T db pg_dump -U paytm_admin -d paytm_bi -Fc -f /tmp/paytm-before-v1.1.7.dump
   docker compose cp db:/tmp/paytm-before-v1.1.7.dump "$env:USERPROFILE\Desktop\paytm-before-v1.1.7.dump"
   ```

3. Download and extract `Paytm-User-Intelligence-v1.1.7.zip` to a temporary folder.
4. Copy the **contents** of its inner `paytm-user-intelligence` folder over your existing project folder. Choose **Replace files**. The ZIP does not contain `.env`; keep your current `.env` untouched. Do not run setup or bootstrap again.
5. Rebuild and start Paytm (do not add `-v`):

   ```powershell
   docker compose up -d --build
   ```

   Migration 011 runs automatically before the API and worker start.

6. Verify the containers and API:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

7. Start a new historical sync covering the same campaign date range as your Google Sheets automation. The existing In-App Events rows are preserved; the new sync retrieves the Retargeting history that was previously not requested.

## Reconciliation

For a direct check, select the same date range and `Asia/Kolkata` timezone in AppsFlyer, Google Sheets and the Paytm dashboard. Compare the three individual event counts, not the combined count. The uploaded December 28–30, 2026 CSV produced `parivestra_gold` sample counts of Day 1 = 26, Day 30 = 15 and Day 60 = 13. Those are only the rows in that sample export, not full-history totals.

The cards display raw row totals with a non-empty Media Source, matching the Apps Script row-validation rule. Unique-user counts remain a separate diagnostic and are not the payable-event total. Your Apps Script excludes today by default, so set the dashboard's end date to yesterday when comparing its totals; use the same timezone (`Asia/Kolkata`) and the same date range on both sides.

## Safety

- Never run `docker compose down -v`.
- Do not delete, recreate or prune the Paytm database volume.
- Do not replace `.env` or regenerate encryption/HMAC keys.
- PhonePe remains on port 8080; Paytm remains on port 8081; Google Pay remains on port 8082.
