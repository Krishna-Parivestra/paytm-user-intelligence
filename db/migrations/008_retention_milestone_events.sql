BEGIN;

-- Make application event definitions capable of expressing explicit retention milestones.
-- Existing event configurations remain unassigned until the application preset is provisioned.
ALTER TABLE app_event_configs
  ADD COLUMN IF NOT EXISTS retention_day smallint;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='app_event_configs'::regclass
      AND conname='app_event_configs_retention_day_check'
  ) THEN
    ALTER TABLE app_event_configs
      ADD CONSTRAINT app_event_configs_retention_day_check
      CHECK (retention_day IS NULL OR retention_day IN (1,30,60));
  END IF;
END $$;

-- A single active payable event represents each milestone within an application.
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_event_retention_day
  ON app_event_configs(tenant_id,app_id,retention_day)
  WHERE retention_day IS NOT NULL AND is_active=true AND is_payable=true;

CREATE INDEX IF NOT EXISTS idx_app_event_payable_active
  ON app_event_configs(tenant_id,app_id,is_payable,is_active,retention_day);

-- Keep per-user milestone lookups efficient for larger historical cohorts.
CREATE INDEX IF NOT EXISTS idx_raw_events_cuid_milestone
  ON raw_records(tenant_id,app_id,event_name,customer_user_id_hash,occurred_at)
  WHERE report_type IN ('in_app_events','organic_in_app_events','retargeting_events');
CREATE INDEX IF NOT EXISTS idx_raw_events_afid_milestone
  ON raw_records(tenant_id,app_id,event_name,appsflyer_id_hash,occurred_at)
  WHERE report_type IN ('in_app_events','organic_in_app_events','retargeting_events');

GRANT SELECT,INSERT,UPDATE,DELETE ON app_event_configs TO paytm_app;
GRANT SELECT ON app_event_configs TO paytm_worker;

INSERT INTO metric_registry(id,display_name,business_definition,formula,source_systems,grain,status) VALUES
  ('paytm_gold_sip_d30_retention','Gold SIP Day 30 retention','Share of matured Day 1 Gold SIP users who subsequently fire the configured Day 30 AppsFlyer payable event.','distinct Day 1 users with a later Day 30 event / Day 1 users at least 30 days old',ARRAY['AppsFlyer']::text[],'Day 1 user cohort','derived'),
  ('paytm_gold_sip_d60_retention','Gold SIP Day 60 retention','Share of matured Day 1 Gold SIP users who subsequently fire the configured Day 60 AppsFlyer payable event.','distinct Day 1 users with a later Day 60 event / Day 1 users at least 60 days old',ARRAY['AppsFlyer']::text[],'Day 1 user cohort','derived')
ON CONFLICT (id) DO UPDATE SET
  display_name=EXCLUDED.display_name,
  business_definition=EXCLUDED.business_definition,
  formula=EXCLUDED.formula,
  source_systems=EXCLUDED.source_systems,
  grain=EXCLUDED.grain,
  status=EXCLUDED.status;

INSERT INTO schema_migrations(version) VALUES ('008_retention_milestone_events')
ON CONFLICT (version) DO NOTHING;

COMMIT;
