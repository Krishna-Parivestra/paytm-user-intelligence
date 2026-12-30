BEGIN;

-- Keep event occurrence and fraud detection timestamps distinct.
ALTER TABLE raw_records ADD COLUMN IF NOT EXISTS detection_at timestamptz;

-- Idempotent source-record linkage: retries must not create duplicate fraud-signal rows.
CREATE UNIQUE INDEX IF NOT EXISTS uq_fraud_signal_source_type
  ON fraud_signals(source_record_id,signal_type) WHERE source_record_id IS NOT NULL;

-- The worker polls queue/integration metadata across tenants. Its grants remain column-scoped.
GRANT UPDATE (status,last_error_code,last_error_at,updated_at) ON integrations TO paytm_worker;

INSERT INTO metric_registry(id,display_name,business_definition,formula,source_systems,grain,status) VALUES
 ('payable_event_match_rate','Payable event match rate','Share of PAYMENT_FIRST_EVER_S2S event occurrences deterministically matched to a backend transaction by exact transaction reference or a unique identity-and-time fallback.','matched payable event occurrences / payable event occurrences',ARRAY['AppsFlyer','Backend']::text[],'event','backend_required'),
 ('d90_transaction_retention','D90 transaction retention','Matured first-payer cohort members with a successful, non-reversed transaction in the Day 87 through Day 93 window after first-ever payment.','D90 retained first payers / matured D90 first-payer cohort',ARRAY['Backend']::text[],'first-payer cohort','backend_required'),
 ('d180_transaction_retention','D180 transaction retention','Matured first-payer cohort members with a successful, non-reversed transaction in the Day 177 through Day 183 window after first-ever payment.','D180 retained first payers / matured D180 first-payer cohort',ARRAY['Backend']::text[],'first-payer cohort','backend_required'),
 ('ctit_anomaly_flags','CTIT anomaly flags','Install records with a measured click-to-install interval below ten seconds or above twenty-four hours. These are investigation signals, not confirmed fraud.','count(CTIT < 10s or CTIT > 86400s)',ARRAY['AppsFlyer']::text[],'install','derived')
ON CONFLICT (id) DO UPDATE SET
 display_name=EXCLUDED.display_name,business_definition=EXCLUDED.business_definition,formula=EXCLUDED.formula,
 source_systems=EXCLUDED.source_systems,grain=EXCLUDED.grain,status=EXCLUDED.status,updated_at=now();

INSERT INTO schema_migrations(version) VALUES ('002_fraud_and_ingestion_hardening') ON CONFLICT DO NOTHING;
COMMIT;
