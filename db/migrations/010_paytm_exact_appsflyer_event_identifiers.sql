BEGIN;

-- The advertiser's AppsFlyer raw CSV confirms these literal identifiers use
-- exactly one space between "time" and "GOLD". Earlier Paytm configs stored
-- three spaces. First deactivate whitespace-only aliases and clear their
-- retention_day values so the unique active-milestone index is not violated
-- when the canonical rows are inserted below.
UPDATE app_event_configs old
SET is_active=false,is_primary=false,retention_day=NULL,updated_at=now()
FROM apps a,
     (VALUES
       (30::smallint,'GOLD First time GOLD SIP_(Appsflyer)_30ins'),
       (60::smallint,'GOLD First time GOLD SIP_(Appsflyer)_60ins')
     ) AS canonical(retention_day,event_name)
WHERE old.tenant_id=a.tenant_id
  AND old.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%'
  AND old.event_name <> canonical.event_name
  AND regexp_replace(btrim(old.event_name), '[[:space:]]+', ' ', 'g') = canonical.event_name;

-- Add/update the exact event identifiers from the advertiser's raw export.
-- All three remain payable and equal-status (is_primary=false).
INSERT INTO app_event_configs(
  tenant_id,app_id,event_name,event_role,is_payable,is_primary,
  include_retargeting,is_active,retention_day
)
SELECT a.tenant_id,a.id,v.event_name,'payable',true,false,false,true,v.retention_day
FROM apps a
CROSS JOIN (VALUES
  ('GOLD_first_time_SIP_(Appsflyer)_26MAY''26',1::smallint),
  ('GOLD First time GOLD SIP_(Appsflyer)_30ins',30::smallint),
  ('GOLD First time GOLD SIP_(Appsflyer)_60ins',60::smallint)
) AS v(event_name,retention_day)
WHERE lower(a.app_name) LIKE '%paytm%'
ON CONFLICT (tenant_id,app_id,event_name) DO UPDATE SET
  event_role='payable',is_payable=true,is_primary=false,
  include_retargeting=false,is_active=true,retention_day=EXCLUDED.retention_day,
  updated_at=now();

-- Remove only the old whitespace aliases from the configuration catalogue.
-- No historical raw_records are modified or deleted.
DELETE FROM app_event_configs old
USING apps a,
      (VALUES
        (30::smallint,'GOLD First time GOLD SIP_(Appsflyer)_30ins'),
        (60::smallint,'GOLD First time GOLD SIP_(Appsflyer)_60ins')
      ) AS canonical(retention_day,event_name)
WHERE old.tenant_id=a.tenant_id
  AND old.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%'
  AND old.event_name <> canonical.event_name
  AND regexp_replace(btrim(old.event_name), '[[:space:]]+', ' ', 'g') = canonical.event_name;

UPDATE app_event_configs ec
SET is_primary=false,updated_at=now()
FROM apps a
WHERE ec.tenant_id=a.tenant_id AND ec.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%';

-- The previous deployment's historical sync was observed left in `running`
-- after its worker had stopped. Because this migration runs before the new
-- worker container starts (Compose depends on the migrate service), safely
-- requeue incomplete Paytm jobs with a fresh bounded retry budget. Batch inserts are idempotent through the
-- raw_records unique key, so already committed batches are not duplicated.
UPDATE sync_jobs j
SET status='queued', attempts=0, started_at=NULL, finished_at=NULL,
    error_code='WORKER_RESTART_RECOVERY',
    error_message='Requeued by v1.1.5 after the previous worker was stopped for upgrade.'
FROM apps a
WHERE j.tenant_id=a.tenant_id AND j.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%'
  AND j.status='running';

INSERT INTO schema_migrations(version)
VALUES ('010_paytm_exact_appsflyer_event_identifiers')
ON CONFLICT (version) DO NOTHING;

COMMIT;
