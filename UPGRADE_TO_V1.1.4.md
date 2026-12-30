# Upgrade Paytm User Intelligence to v1.1.4

This release fixes Day 30 and Day 60 event matching when AppsFlyer returns the configured event names with different repeated-space formatting. The configured display labels remain unchanged. Event matching is whitespace-normalised, and the separate event-performance section always returns all configured payable milestones (including zero-count rows).

**No database migration is required.** Do not rerun setup/bootstrap. Keep your existing `.env`, Paytm database volume, workspace, login and AppsFlyer credentials.

## Windows PowerShell 5.1

Run commands from:

`D:\Paytm User Intelligence\paytm-user-intelligence`

1. Download `Paytm-User-Intelligence-v1.1.4.zip` and extract it to a temporary folder.
2. Stop only Paytm (this does not delete the database):

   ```powershell
   docker compose down
   ```

   **Do not use `-v`.**

3. Copy the contents of the extracted `paytm-user-intelligence` folder over the existing project folder and choose **Replace files**. The ZIP does not contain `.env`; do not replace or regenerate it.
4. Rebuild and start Paytm:

   ```powershell
   docker compose up -d --build
   ```

5. Verify:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

6. Sign in at `http://localhost:8081`, open **Payable event performance · separate milestones**, and confirm all three cards are visible: Day 1, Day 30 and Day 60. Each card now reports both de-duplicated event occurrences and the number of AppsFlyer source rows before de-duplication.

## Important: re-sync the historical event window

Previous versions used exact string matching. If AppsFlyer returned Day 30/60 names with one space while the configured names had three, those records could have been rejected before being stored. After upgrading, open the AppsFlyer sync controls and run a historical sync from the actual Paytm Gold SIP campaign start date through the current date. Keep the campaign filter set to `parivestra_gold`. This re-fetches the missing event rows; it does not delete existing Day 1 records.

If Day 30 or Day 60 still shows zero AppsFlyer source rows after the historical sync, export or share the non-sensitive worker sync log lines for `in_app_events` (remove tokens and personal identifiers). A zero source-row count then means AppsFlyer did not return those configured event names/campaign records for that date range, rather than the dashboard hiding the milestone.

PhonePe remains untouched on port 8080. Paytm remains separate on port 8081.
