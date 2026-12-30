BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- Identity and control-plane tables. Business data below is tenant-RLS protected.
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  is_platform_admin boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('tenant_owner','analyst','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,user_id)
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_token_hash text NOT NULL UNIQUE,
  csrf_token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  user_agent text,
  ip_hash text
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expiry ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_name text NOT NULL,
  appsflyer_app_id text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  payable_event_name text NOT NULL DEFAULT 'PAYMENT_FIRST_EVER_S2S',
  include_retargeting boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,appsflyer_app_id)
);

CREATE TABLE IF NOT EXISTS integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('appsflyer','backend_csv')),
  encrypted_secret text,
  secret_fingerprint text,
  status text NOT NULL DEFAULT 'configured' CHECK (status IN ('configured','connected','error','disabled')),
  last_tested_at timestamptz,
  last_error_code text,
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,provider)
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  job_type text NOT NULL DEFAULT 'appsflyer_sync',
  date_from date NOT NULL,
  date_to date NOT NULL,
  run_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','partial','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  queued_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  rows_fetched integer NOT NULL DEFAULT 0,
  rows_inserted integer NOT NULL DEFAULT 0,
  error_code text,
  error_message text,
  UNIQUE (tenant_id,app_id,run_key)
);
CREATE INDEX IF NOT EXISTS idx_sync_jobs_queue ON sync_jobs(status,queued_at);

CREATE TABLE IF NOT EXISTS raw_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  report_type text NOT NULL,
  payload_hash text NOT NULL,
  appsflyer_id_hash text,
  customer_user_id_hash text,
  transaction_id_hash text,
  event_name text,
  occurred_at timestamptz,
  install_at timestamptz,
  click_at timestamptz,
  ctit_seconds integer,
  media_source text,
  campaign text,
  adset text,
  ad text,
  publisher_id text,
  sub_publisher_id text,
  device_model text,
  device_brand text,
  platform text,
  os_version text,
  country text,
  region text,
  city text,
  event_revenue numeric(20,6),
  event_revenue_currency text,
  rejected_reason text,
  rejected_sub_reason text,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,report_type,payload_hash)
);
CREATE INDEX IF NOT EXISTS idx_raw_records_event ON raw_records(tenant_id,app_id,report_type,occurred_at);
CREATE INDEX IF NOT EXISTS idx_raw_records_install ON raw_records(tenant_id,app_id,install_at);
CREATE INDEX IF NOT EXISTS idx_raw_records_attribution ON raw_records(tenant_id,app_id,media_source,campaign);
CREATE INDEX IF NOT EXISTS idx_raw_records_identity ON raw_records(tenant_id,app_id,appsflyer_id_hash);
CREATE INDEX IF NOT EXISTS idx_raw_records_payable ON raw_records(tenant_id,app_id,event_name,occurred_at) WHERE event_name='PAYMENT_FIRST_EVER_S2S';

CREATE TABLE IF NOT EXISTS identity_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  appsflyer_id_hash text,
  customer_user_id_hash text,
  user_key_hash text NOT NULL,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  source text NOT NULL DEFAULT 'backend_import',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (appsflyer_id_hash IS NOT NULL OR customer_user_id_hash IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_identity_links_user ON identity_links(tenant_id,app_id,user_key_hash);
CREATE INDEX IF NOT EXISTS idx_identity_links_af ON identity_links(tenant_id,app_id,appsflyer_id_hash);
CREATE INDEX IF NOT EXISTS idx_identity_links_cuid ON identity_links(tenant_id,app_id,customer_user_id_hash);
CREATE UNIQUE INDEX IF NOT EXISTS uq_identity_links_mapping ON identity_links(tenant_id,app_id,COALESCE(appsflyer_id_hash,''),COALESCE(customer_user_id_hash,''),user_key_hash);

CREATE TABLE IF NOT EXISTS backend_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  transaction_ref_hash text NOT NULL,
  user_key_hash text NOT NULL,
  appsflyer_id_hash text,
  customer_user_id_hash text,
  event_at timestamptz NOT NULL,
  status text NOT NULL,
  amount numeric(20,6),
  currency text,
  transaction_type text,
  is_first_ever boolean,
  is_reversed boolean NOT NULL DEFAULT false,
  source_row_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,transaction_ref_hash)
);
CREATE INDEX IF NOT EXISTS idx_backend_txn_user ON backend_transactions(tenant_id,app_id,user_key_hash,event_at);
CREATE INDEX IF NOT EXISTS idx_backend_txn_afid ON backend_transactions(tenant_id,app_id,appsflyer_id_hash,event_at);
CREATE INDEX IF NOT EXISTS idx_backend_txn_event ON backend_transactions(tenant_id,app_id,event_at,status);

CREATE TABLE IF NOT EXISTS fraud_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  source_record_id uuid REFERENCES raw_records(id) ON DELETE SET NULL,
  signal_type text NOT NULL,
  reason text,
  sub_reason text,
  detection_at timestamptz,
  review_status text NOT NULL DEFAULT 'unreviewed' CHECK (review_status IN ('unreviewed','under_review','confirmed','cleared','expired')),
  reviewer_user_id uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fraud_signals_tenant ON fraud_signals(tenant_id,app_id,signal_type,detection_at);

CREATE TABLE IF NOT EXISTS marketing_spend (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  spend_date date NOT NULL,
  media_source text NOT NULL,
  campaign text,
  publisher_id text,
  amount numeric(20,6) NOT NULL,
  currency text NOT NULL,
  source_system text NOT NULL,
  source_row_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,source_system,source_row_hash)
);
CREATE INDEX IF NOT EXISTS idx_spend_tenant_date ON marketing_spend(tenant_id,app_id,spend_date);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id),
  actor_user_id uuid REFERENCES users(id),
  action text NOT NULL,
  resource_type text,
  resource_id text,
  ip_hash text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_tenant_date ON audit_logs(tenant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL REFERENCES apps(id),
  job_id uuid REFERENCES sync_jobs(id),
  report_type text NOT NULL,
  date_from date,
  date_to date,
  status text NOT NULL,
  rows_fetched integer NOT NULL DEFAULT 0,
  rows_inserted integer NOT NULL DEFAULT 0,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS metric_registry (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  business_definition text NOT NULL,
  formula text NOT NULL,
  source_systems text[] NOT NULL,
  grain text NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('available','conditional','backend_required','derived','planned')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Tenant-level RLS. Application and worker roles cannot bypass these policies on business data.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['apps','integrations','sync_jobs','raw_records','identity_links','backend_transactions','fraud_signals','marketing_spend','sync_logs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Control-plane access used by login/membership checks. No raw business records here.
GRANT USAGE ON SCHEMA public TO paytm_app, paytm_worker;
REVOKE ALL ON users FROM paytm_app;
GRANT SELECT ON users TO paytm_app;
GRANT UPDATE (last_login_at) ON users TO paytm_app;
GRANT SELECT ON tenants, tenant_memberships, metric_registry TO paytm_app;
GRANT SELECT, INSERT, UPDATE ON user_sessions TO paytm_app;
GRANT INSERT ON audit_logs TO paytm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON apps, integrations, sync_jobs, raw_records, identity_links, backend_transactions, fraud_signals, marketing_spend, sync_logs TO paytm_app;
REVOKE ALL ON apps, integrations, sync_jobs FROM paytm_worker;
GRANT SELECT (id,tenant_id,appsflyer_app_id,timezone,include_retargeting,is_active) ON apps TO paytm_worker;
GRANT SELECT (id,tenant_id,app_id,provider,encrypted_secret,status) ON integrations TO paytm_worker;
GRANT UPDATE (status,last_error_code,last_error_at,updated_at) ON integrations TO paytm_worker;
GRANT SELECT (id,tenant_id,app_id,job_type,date_from,date_to,run_key,status,queued_at) ON sync_jobs TO paytm_worker;
GRANT UPDATE (status,attempts,started_at,finished_at,rows_fetched,rows_inserted,error_code,error_message) ON sync_jobs TO paytm_worker;
GRANT INSERT ON sync_jobs TO paytm_worker;
GRANT SELECT ON tenants TO paytm_app;

-- App role may only see business rows through transaction-scoped app.tenant_id.
-- Worker can see job/integration metadata to process jobs, but cannot read raw business tables.

INSERT INTO metric_registry(id,display_name,business_definition,formula,source_systems,grain,status) VALUES
 ('attributed_installs','Attributed installs','Distinct install records returned by AppsFlyer for the selected cohort and report population.','COUNT(DISTINCT install identity)',ARRAY['AppsFlyer']::text[],'install cohort','available'),
 ('payable_event_occurrences','PAYMENT_FIRST_EVER_S2S occurrences','Count of raw in-app event records matching the configured exact payable event name.','COUNT(event rows)',ARRAY['AppsFlyer']::text[],'event','available'),
 ('unique_payable_event_users','Unique payable event users','Distinct pseudonymous AppsFlyer install identities that emitted the payable event.','COUNT(DISTINCT appsflyer_id_hash)',ARRAY['AppsFlyer']::text[],'install cohort','conditional'),
 ('backend_validated_first_payers','Backend-validated first payers','Unique users whose payable event can be deterministically matched to an authoritative successful first-ever backend transaction.','COUNT(DISTINCT user_key_hash) after exact transaction match',ARRAY['AppsFlyer','Backend']::text[],'user','backend_required'),
 ('fraud_adjusted_quality_users','Fraud-adjusted quality users','Backend-validated first payers excluding confirmed fraud according to approved policy.','validated first payers minus confirmed fraud exclusions',ARRAY['AppsFlyer','Backend']::text[],'user','backend_required'),
 ('d30_transaction_retention','D30 transaction retention','Matured acquired-user cohort members with a qualifying successful transaction in the Day-30 activity window.','retained transactors / matured eligible cohort',ARRAY['Backend']::text[],'install cohort','backend_required'),
 ('cost_per_quality_user','Cost per quality user','Acquisition spend divided by fraud-adjusted quality acquired users.','spend / fraud-adjusted quality users',ARRAY['Spend','Backend']::text[],'daily source/campaign','backend_required')
ON CONFLICT (id) DO NOTHING;

INSERT INTO schema_migrations(version) VALUES ('001_init') ON CONFLICT DO NOTHING;
COMMIT;
