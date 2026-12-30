BEGIN;

-- The worker's stale-job recovery query reads attempts and started_at
-- while updating sync_jobs. The original worker grants allowed updates to
-- these columns but did not grant SELECT on them. BYPASSRLS does not grant
-- SQL table/column privileges, so startup recovery failed with 42501.
GRANT SELECT (attempts, started_at) ON TABLE sync_jobs TO paytm_worker;

INSERT INTO schema_migrations(version)
VALUES ('004_worker_sync_job_recovery_permissions')
ON CONFLICT (version) DO NOTHING;

COMMIT;
