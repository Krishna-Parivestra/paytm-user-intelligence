# Upgrade Paytm User Intelligence to v1.1.3

This update makes Day 1, Day 30 and Day 60 equal-status payable events. No event is designated primary. It preserves your existing Paytm database, tenant, user, AppsFlyer integration and login credentials.

Migration `009_paytm_equal_payable_events.sql` clears the old primary flag, sets the legacy single-event field to a non-event sentinel, and ensures the three agreed Paytm milestone definitions are active and payable.

## Windows PowerShell 5.1

Run every command from:

`D:\Paytm User Intelligence\paytm-user-intelligence`

1. Download `Paytm-User-Intelligence-v1.1.3.zip` and extract it to a temporary folder.

2. Stop only the Paytm stack:

   ```powershell
   docker compose down
   ```

   Do not add `-v`. Do not delete the `paytm_pgdata` volume.

3. Copy the contents of the extracted `paytm-user-intelligence` folder over the existing project folder. Choose **Replace files**. The release does not include `.env`; keep your existing `.env` unchanged.

4. Build the application and migration images:

   ```powershell
   docker compose build api migrate worker
   ```

5. Start the existing Paytm database:

   ```powershell
   docker compose up -d db
   ```

6. Apply migration 009:

   ```powershell
   docker compose run --rm migrate
   ```

   The migration updates event configuration rows; it does not delete the database or raw event data.

7. Start the API and worker:

   ```powershell
   docker compose up -d api worker
   ```

8. Verify the services and API health:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

9. Open `http://localhost:8081` and press `Ctrl+F5`. In **Data & settings → Settings**, confirm Day 1, Day 30 and Day 60 are all active payable events. The UI no longer has a primary-event concept.

Do not rerun the initial setup or bootstrap script. PhonePe on port 8080 is not modified.
