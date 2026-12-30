# Upgrade Paytm User Intelligence to v1.1.2

This is a bug-fix release for the existing v1.1.1 installation. It does not require a database migration or workspace recreation.

## What this fixes

1. PostgreSQL SQLSTATE `42803` in `GET /api/dashboard/payable-events`. The revenue aggregation now orders by its grouped select expressions instead of the ungrouped source currency column. This was causing the API to return HTTP 500 and causing the frontend to show its generic request/workspace error before it could finish rendering the event catalogue.
2. PostgreSQL SQLSTATE `42804` when saving AI policy. The authenticated user ID is now explicitly cast to UUID for `tenant_ai_policies.approved_by`.
3. The existing Day 1, Day 30 and Day 60 Paytm event catalogue is preserved. The event configuration is not reset by this upgrade.

## Windows PowerShell 5.1 upgrade steps

Run from `D:\Paytm User Intelligence\paytm-user-intelligence`.

1. Download `Paytm-User-Intelligence-v1.1.2.zip` and extract it to a temporary folder, for example `D:\Paytm User Intelligence\v1.1.2-extracted`.
2. Stop only the Paytm Compose stack (this does not delete its database):

   ```powershell
   docker compose down
   ```

   Do not add `-v`.

3. Copy the contents of the extracted `paytm-user-intelligence` folder over the existing `D:\Paytm User Intelligence\paytm-user-intelligence` folder. Choose Replace when prompted. The release archive does not contain `.env`, so the existing `.env` will remain in place.
4. Confirm you are back in the existing project folder and rebuild:

   ```powershell
   docker compose up -d --build
   ```

5. Check services and API health:

   ```powershell
   docker compose ps
   Invoke-RestMethod http://localhost:8081/healthz
   ```

6. Open `http://localhost:8081` and do a hard refresh with `Ctrl+F5`.
7. In Data & Settings, verify that the event catalogue lists Day 1, Day 30 and Day 60. The API logs should no longer report SQLSTATE `42803` for `/api/dashboard/payable-events`.

## Important

- Do not run `setup-paytm.ps1` again.
- Do not run the bootstrap command again unless an administrator/workspace creation error is separately confirmed.
- Do not delete the existing `.env` file.
- Do not run `docker compose down -v`, `docker volume rm`, or remove the Paytm database volume.
- PhonePe on port 8080 is separate and is not changed by this upgrade. Paytm remains bound to `127.0.0.1:8081`.
- No database migration is required.

## If the dashboard still fails

Capture:

```powershell
  docker compose logs --since=10m --tail=150 api
```

Do not send `.env`, passwords, encryption keys or AppsFlyer tokens.
