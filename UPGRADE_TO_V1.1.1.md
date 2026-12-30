# Upgrade Paytm User Intelligence to v1.1.1

This is a reporting-only upgrade from v1.1.0. It adds separate Day 1, Day 30 and Day 60 payable-event analytics. It does not require a database migration.

## Important

- Run these commands from `D:\Paytm User Intelligence\paytm-user-intelligence`.
- Do not run `setup-paytm.ps1` again.
- Keep your existing `.env` file. It contains your dashboard login/security configuration and database passwords.
- Do not use `docker compose down -v`. That would delete the Paytm database volume.
- PhonePe remains separate on port 8080. Paytm remains on port 8081.

## Upgrade steps (Windows PowerShell 5.1)

1. Download and extract `Paytm-User-Intelligence-v1.1.1.zip` to a temporary folder.
2. In your current Paytm project PowerShell window, stop the Paytm containers without deleting the database:

   ```powershell
   docker compose down
   ```

3. Copy the contents of the extracted `paytm-user-intelligence` folder over your existing project folder:

   `D:\Paytm User Intelligence\paytm-user-intelligence`

   Choose **Replace the files in the destination** when Windows asks. The release ZIP does not contain `.env`, so your existing `.env` is preserved. Do not delete the existing project folder.

4. In PowerShell, confirm the folder is still the Paytm project directory, then rebuild and start:

   ```powershell
   docker compose up -d --build
   ```

5. Check the services:

   ```powershell
   docker compose ps
   ```

6. Check the API health endpoint:

   ```powershell
   Invoke-RestMethod http://localhost:8081/healthz
   ```

7. Open `http://localhost:8081`, sign in using your existing administrator credentials, and refresh the dashboard.

## What changed

The Acquisition page now includes independent Day 1, Day 30 and Day 60 payable-event summary cards and separate breakdowns by date, media source/publisher, geography, device/OS, event revenue, Protect360 report family and AppsFlyer report family. The Paytm campaign constraint remains `parivestra_gold`.

The event detail tables report exact event-name groups independently. Any legacy combined totals are explicitly marked as combined reference totals and are not unique-customer counts.

No new database schema is introduced in this release. Your existing Paytm database volume is retained.

## If something goes wrong

Capture the output of:

```powershell
 docker compose ps
 docker compose logs --tail=100 api worker
```

Do not send your `.env` file, passwords or AppsFlyer token.
