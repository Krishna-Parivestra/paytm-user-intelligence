BEGIN;

-- Preserve every matching AppsFlyer event-report row, including repeated rows.
-- row_ordinal distinguishes identical rows within the same API report response.
CREATE TABLE IF NOT EXISTS appsflyer_event_report_rows (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  sync_job_id uuid NOT NULL REFERENCES sync_jobs(id) ON DELETE CASCADE,
  report_type text NOT NULL CHECK (report_type IN ('in_app_events','retargeting_events')),
  row_ordinal bigint NOT NULL,
  event_name text,
  occurred_at timestamptz,
  media_source text,
  campaign text,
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
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,app_id,sync_job_id,report_type,row_ordinal)
);

CREATE INDEX IF NOT EXISTS idx_appsflyer_event_snapshot_lookup
  ON appsflyer_event_report_rows(tenant_id,app_id,report_type,occurred_at);
CREATE INDEX IF NOT EXISTS idx_appsflyer_event_snapshot_job
  ON appsflyer_event_report_rows(tenant_id,app_id,sync_job_id,report_type);

INSERT INTO schema_migrations(version)
VALUES ('012_paytm_appsflyer_event_snapshots')
ON CONFLICT (version) DO NOTHING;

COMMIT;
