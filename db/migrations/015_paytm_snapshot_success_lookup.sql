BEGIN;

-- The payable-event snapshot query verifies that each snapshot row belongs to
-- a successfully completed sync report. Index the exact tenant/app/job/report
-- lookup, restricted to successful rows, to avoid repeated scans of sync_logs.
CREATE INDEX IF NOT EXISTS idx_sync_logs_paytm_snapshot_success_job
  ON sync_logs (tenant_id, app_id, job_id, report_type)
  WHERE status = 'succeeded';

INSERT INTO schema_migrations(version)
VALUES ('015_paytm_snapshot_success_lookup')
ON CONFLICT (version) DO NOTHING;

COMMIT;
