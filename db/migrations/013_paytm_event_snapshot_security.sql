BEGIN;

-- Migration 012 introduced the snapshot ledger but omitted the application
-- role grants and tenant RLS policy. The API writes/reads this table through
-- the tenant-scoped paytm_app role, so secure and grant access explicitly.
ALTER TABLE appsflyer_event_report_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE appsflyer_event_report_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON appsflyer_event_report_rows;
CREATE POLICY tenant_isolation ON appsflyer_event_report_rows
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON appsflyer_event_report_rows TO paytm_app;
GRANT USAGE, SELECT ON SEQUENCE appsflyer_event_report_rows_id_seq TO paytm_app;

-- Speeds up the successful-snapshot lookup used by the milestone dashboard.
CREATE INDEX IF NOT EXISTS idx_sync_logs_paytm_snapshot_days
  ON sync_logs(tenant_id, app_id, report_type, date_from, date_to, created_at DESC)
  WHERE status = 'succeeded' AND report_type IN ('in_app_events','retargeting_events');

INSERT INTO schema_migrations(version)
VALUES ('013_paytm_event_snapshot_security')
ON CONFLICT (version) DO NOTHING;

COMMIT;
