BEGIN;

-- Additive GPay intelligence expansion. Existing tables and rows are preserved.
ALTER TABLE apps
  ADD COLUMN IF NOT EXISTS capture_all_events boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ctit_policy text NOT NULL DEFAULT 'flag_only';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='apps'::regclass AND conname='apps_ctit_policy_check') THEN
    ALTER TABLE apps ADD CONSTRAINT apps_ctit_policy_check
      CHECK (ctit_policy IN ('flag_only','exclude_flagged'));
  END IF;
END $$;

ALTER TABLE raw_records
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS city_tier text,
  ADD COLUMN IF NOT EXISTS device_category text,
  ADD COLUMN IF NOT EXISTS device_price_band text,
  ADD COLUMN IF NOT EXISTS product_id text,
  ADD COLUMN IF NOT EXISTS valid_contributor text;

ALTER TABLE marketing_spend ADD COLUMN IF NOT EXISTS sub_publisher_id text;

ALTER TABLE backend_transactions
  ADD COLUMN IF NOT EXISTS customer_type text,
  ADD COLUMN IF NOT EXISTS account_created_at timestamptz,
  ADD COLUMN IF NOT EXISTS first_successful_transaction_at timestamptz,
  ADD COLUMN IF NOT EXISTS transaction_category text,
  ADD COLUMN IF NOT EXISTS product_id text,
  ADD COLUMN IF NOT EXISTS is_refunded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_self_transfer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_valid boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS exclusion_reason text,
  ADD COLUMN IF NOT EXISTS fraud_status text NOT NULL DEFAULT 'unreviewed',
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS city_tier text,
  ADD COLUMN IF NOT EXISTS device_fingerprint_hash text,
  ADD COLUMN IF NOT EXISTS vpa_hash text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='backend_transactions'::regclass AND conname='backend_transactions_customer_type_check') THEN
    ALTER TABLE backend_transactions ADD CONSTRAINT backend_transactions_customer_type_check
      CHECK (customer_type IS NULL OR customer_type IN ('NEW','REACTIVATED','EXISTING'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='backend_transactions'::regclass AND conname='backend_transactions_fraud_status_check') THEN
    ALTER TABLE backend_transactions ADD CONSTRAINT backend_transactions_fraud_status_check
      CHECK (fraud_status IN ('unreviewed','under_investigation','confirmed','cleared'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_raw_records_event_name ON raw_records(tenant_id,app_id,event_name,occurred_at)
  WHERE report_type IN ('in_app_events','organic_in_app_events','retargeting_events');

CREATE INDEX IF NOT EXISTS idx_backend_txn_product ON backend_transactions(tenant_id,app_id,product_id,event_at);
CREATE INDEX IF NOT EXISTS idx_backend_txn_category ON backend_transactions(tenant_id,app_id,transaction_category,event_at);
CREATE INDEX IF NOT EXISTS idx_backend_txn_customer_type ON backend_transactions(tenant_id,app_id,customer_type,event_at);

-- One canonical, pseudonymous customer profile per tenant/app/customer.
CREATE TABLE IF NOT EXISTS customer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL,
  user_key_hash text NOT NULL,
  appsflyer_id_hash text,
  customer_user_id_hash text,
  account_created_at timestamptz,
  customer_type text CHECK (customer_type IS NULL OR customer_type IN ('NEW','REACTIVATED','EXISTING')),
  first_successful_transaction_at timestamptz,
  fraud_status text NOT NULL DEFAULT 'unreviewed' CHECK (fraud_status IN ('unreviewed','under_investigation','confirmed','cleared')),
  fraud_reference text,
  district text,
  city text,
  state text,
  city_tier text,
  device_fingerprint_hash text,
  vpa_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,user_key_hash),
  CONSTRAINT fk_customer_profiles_tenant_app FOREIGN KEY (tenant_id,app_id)
    REFERENCES apps(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_geo ON customer_profiles(tenant_id,app_id,state,city_tier);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_fraud ON customer_profiles(tenant_id,app_id,fraud_status);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_device ON customer_profiles(tenant_id,device_fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_vpa ON customer_profiles(tenant_id,vpa_hash);

-- Tenant-wide hashed blacklist allows a confirmed device/VPA signal to apply across apps.
CREATE TABLE IF NOT EXISTS fraud_blacklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  identity_type text NOT NULL CHECK (identity_type IN ('device','vpa','user')),
  value_hash text NOT NULL,
  reason text,
  source text NOT NULL DEFAULT 'backend_feedback',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cleared')),
  created_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  UNIQUE (tenant_id,identity_type,value_hash)
);
CREATE INDEX IF NOT EXISTS idx_fraud_blacklist_active ON fraud_blacklist(tenant_id,status,identity_type);

-- Event catalogue supports the Apps Script-style per-event configuration while the
-- default capture_all_events=true keeps the raw warehouse comprehensive.
CREATE TABLE IF NOT EXISTS app_event_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  app_id uuid NOT NULL,
  event_name text NOT NULL,
  event_role text NOT NULL DEFAULT 'other' CHECK (event_role IN ('payable','funnel','lifecycle','other')),
  is_payable boolean NOT NULL DEFAULT false,
  is_primary boolean NOT NULL DEFAULT false,
  include_retargeting boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,event_name),
  CONSTRAINT fk_app_event_configs_tenant_app FOREIGN KEY (tenant_id,app_id)
    REFERENCES apps(tenant_id,id) ON DELETE CASCADE,
  CHECK (NOT is_primary OR is_payable)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_event_primary_payable
  ON app_event_configs(tenant_id,app_id) WHERE is_primary=true AND is_active=true;

INSERT INTO app_event_configs(tenant_id,app_id,event_name,event_role,is_payable,is_primary,include_retargeting)
SELECT tenant_id,id,payable_event_name,'payable',true,true,include_retargeting FROM apps
ON CONFLICT (tenant_id,app_id,event_name) DO NOTHING;

-- AI policy is opt-in. Snapshots contain aggregated features, never raw identifiers.
CREATE TABLE IF NOT EXISTS tenant_ai_policies (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  ai_mode text NOT NULL DEFAULT 'disabled' CHECK (ai_mode IN ('disabled','private_retrieval','tenant_training')),
  shared_benchmarking_opt_in boolean NOT NULL DEFAULT false,
  approved_at timestamptz,
  approved_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO tenant_ai_policies(tenant_id) SELECT id FROM tenants ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_training_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  app_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  dimension_type text NOT NULL,
  dimension_value text NOT NULL,
  features jsonb NOT NULL,
  eligible_for_tenant_training boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_ai_snapshots_tenant_app FOREIGN KEY (tenant_id,app_id)
    REFERENCES apps(tenant_id,id) ON DELETE CASCADE,
  UNIQUE (tenant_id,app_id,period_start,period_end,dimension_type,dimension_value)
);
CREATE INDEX IF NOT EXISTS idx_ai_snapshots_tenant_period
  ON ai_training_snapshots(tenant_id,app_id,period_end DESC);

-- RLS is forced for every newly introduced tenant-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_profiles','fraud_blacklist','app_event_configs','tenant_ai_policies','ai_training_snapshots'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

GRANT SELECT,INSERT,UPDATE,DELETE ON customer_profiles,fraud_blacklist,app_event_configs,tenant_ai_policies,ai_training_snapshots TO paytm_app;
GRANT SELECT ON app_event_configs TO paytm_worker;
GRANT SELECT (capture_all_events,ctit_policy) ON apps TO paytm_app;
GRANT SELECT (capture_all_events,ctit_policy,payable_event_name) ON apps TO paytm_worker;

INSERT INTO metric_registry(id,display_name,business_definition,formula,source_systems,grain,status) VALUES
 ('d30_repeat_retention','30-day repeat retention','Share of validated first-time acquired users with at least one additional eligible successful transaction in the 30 days after their first successful transaction.','users with >=2 eligible transactions in first 30 days / matured validated first-payer users',ARRAY['AppsFlyer','Backend']::text[],'install cohort','backend_required'),
 ('repeat_frequency_30d','30-day repeat frequency','Average eligible transactions per matured validated first payer in the first 30 days, including the first payment.','eligible transactions in first 30 days / matured validated first payers',ARRAY['Backend']::text[],'user cohort','backend_required'),
 ('atv_30d','30-day average transaction value','Average eligible transaction amount in INR during the first 30 days after first payment.','30-day eligible INR TPV / 30-day eligible INR transactions',ARRAY['Backend']::text[],'user cohort','backend_required'),
 ('merchant_p2p_mix','Merchant vs P2P mix','Share of eligible first-30-day transaction volume classified as merchant payments or person-to-person transfers.','category transaction count / all eligible transaction count',ARRAY['Backend']::text[],'transaction','backend_required'),
 ('cross_product_adoption','Cross-product adoption','Share of acquired customers with eligible activity in more than one product identifier during the first 30 days.','users with >1 distinct product_id / matured validated first payers',ARRAY['Backend']::text[],'user cohort','backend_required'),
 ('ctit_anomaly','CTIT anomaly flag','Install-to-click time outside the configured review thresholds; this is a review signal, not confirmed fraud.','CTIT < 10 seconds OR CTIT > 24 hours',ARRAY['AppsFlyer']::text[],'install','derived'),
 ('geo_validation_rate','Backend-to-attribution geo validation','Share of matched acquired users with a populated backend state matching AppsFlyer install state.','matching state profiles / profiles with both states populated',ARRAY['AppsFlyer','Backend']::text[],'user','backend_required'),
 ('cost_per_quality_user','Cost per quality user','INR acquisition spend divided by fraud-adjusted quality acquired users.','INR spend / quality acquired users',ARRAY['Spend','Backend']::text[],'daily source/campaign','backend_required')
ON CONFLICT (id) DO UPDATE SET display_name=EXCLUDED.display_name,business_definition=EXCLUDED.business_definition,
  formula=EXCLUDED.formula,source_systems=EXCLUDED.source_systems,grain=EXCLUDED.grain,status=EXCLUDED.status,updated_at=now();

UPDATE metric_registry SET business_definition='Count of raw in-app event records matching the app-configured primary payable event name.', formula='COUNT(event rows matching apps.payable_event_name)' WHERE id='payable_event_occurrences';
UPDATE metric_registry SET business_definition='Share of app-configured primary payable event occurrences deterministically matched to a backend transaction by exact transaction reference or a unique identity-and-time fallback.' WHERE id='payable_event_match_rate';

INSERT INTO schema_migrations(version) VALUES ('005_gpay_quality_lifecycle_ai') ON CONFLICT DO NOTHING;
COMMIT;
