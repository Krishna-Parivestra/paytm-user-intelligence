BEGIN;

-- The worker increments these columns in UPDATE expressions and therefore also
-- needs column-level SELECT rights. Preserve the fields already granted in 004.
GRANT SELECT (attempts, started_at, rows_fetched, rows_inserted)
ON TABLE sync_jobs TO paytm_worker;

INSERT INTO schema_migrations(version)
VALUES ('007_worker_sync_progress_read_permissions')
ON CONFLICT (version) DO NOTHING;

COMMIT;
