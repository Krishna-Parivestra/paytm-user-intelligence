BEGIN;

-- A tenant-owned row must reference an app owned by the same tenant.
ALTER TABLE apps
  ADD CONSTRAINT uq_apps_tenant_id UNIQUE (tenant_id,id);

ALTER TABLE sync_jobs
  ADD CONSTRAINT uq_sync_jobs_tenant_id UNIQUE (tenant_id,id);

ALTER TABLE raw_records
  ADD CONSTRAINT uq_raw_records_tenant_id UNIQUE (tenant_id,id);

ALTER TABLE integrations DROP CONSTRAINT IF EXISTS integrations_app_id_fkey;
ALTER TABLE integrations ADD CONSTRAINT fk_integrations_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE sync_jobs DROP CONSTRAINT IF EXISTS sync_jobs_app_id_fkey;
ALTER TABLE sync_jobs ADD CONSTRAINT fk_sync_jobs_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE raw_records DROP CONSTRAINT IF EXISTS raw_records_app_id_fkey;
ALTER TABLE raw_records ADD CONSTRAINT fk_raw_records_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE identity_links DROP CONSTRAINT IF EXISTS identity_links_app_id_fkey;
ALTER TABLE identity_links ADD CONSTRAINT fk_identity_links_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE backend_transactions DROP CONSTRAINT IF EXISTS backend_transactions_app_id_fkey;
ALTER TABLE backend_transactions ADD CONSTRAINT fk_backend_transactions_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE fraud_signals DROP CONSTRAINT IF EXISTS fraud_signals_app_id_fkey;
ALTER TABLE fraud_signals ADD CONSTRAINT fk_fraud_signals_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE fraud_signals DROP CONSTRAINT IF EXISTS fraud_signals_source_record_id_fkey;
ALTER TABLE fraud_signals ADD CONSTRAINT fk_fraud_signals_tenant_record
  FOREIGN KEY (tenant_id,source_record_id) REFERENCES raw_records(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE marketing_spend DROP CONSTRAINT IF EXISTS marketing_spend_app_id_fkey;
ALTER TABLE marketing_spend ADD CONSTRAINT fk_marketing_spend_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;

ALTER TABLE sync_logs DROP CONSTRAINT IF EXISTS sync_logs_app_id_fkey;
ALTER TABLE sync_logs ADD CONSTRAINT fk_sync_logs_tenant_app
  FOREIGN KEY (tenant_id,app_id) REFERENCES apps(tenant_id,id) ON DELETE CASCADE;
ALTER TABLE sync_logs DROP CONSTRAINT IF EXISTS sync_logs_job_id_fkey;
ALTER TABLE sync_logs ADD CONSTRAINT fk_sync_logs_tenant_job
  FOREIGN KEY (tenant_id,job_id) REFERENCES sync_jobs(tenant_id,id);

-- Audit rows written without tenant context are limited to global auth events (tenant_id IS NULL).
-- Tenant-scoped audit entries must be inserted inside withTenant(tenantId,...).
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_tenant_scope ON audit_logs;
CREATE POLICY audit_tenant_scope ON audit_logs
  USING (tenant_id IS NULL OR tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id IS NULL OR tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO schema_migrations(version) VALUES ('003_tenant_relationship_hardening') ON CONFLICT DO NOTHING;
COMMIT;
