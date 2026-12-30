BEGIN;

-- Paytm Gold SIP has three independent payable milestones. None is a primary event.
UPDATE app_event_configs ec
SET is_primary=false, is_active=false, retention_day=NULL, updated_at=now()
FROM apps a
WHERE ec.tenant_id=a.tenant_id
  AND ec.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%'
  AND ec.is_payable=true;

-- This legacy NOT NULL column is retained for compatibility with older schema consumers.
-- Its value is a sentinel, not an AppsFlyer event name or primary-event designation.
UPDATE apps
SET payable_event_name='__MULTIPLE_PAYABLE_EVENTS__', updated_at=now()
WHERE lower(app_name) LIKE '%paytm%'
  AND payable_event_name IS DISTINCT FROM '__MULTIPLE_PAYABLE_EVENTS__';

-- Ensure the three agreed Paytm milestones exist and are all active/payable.
INSERT INTO app_event_configs(
  tenant_id,app_id,event_name,event_role,is_payable,is_primary,
  include_retargeting,is_active,retention_day
)
SELECT a.tenant_id,a.id,v.event_name,'payable',true,false,false,true,v.retention_day
FROM apps a
CROSS JOIN (VALUES
  (E'GOLD_first_time_SIP_(Appsflyer)_26MAY\'26',1::smallint),
  ('GOLD First time   GOLD SIP_(Appsflyer)_30ins',30::smallint),
  ('GOLD First time   GOLD SIP_(Appsflyer)_60ins',60::smallint)
) AS v(event_name,retention_day)
WHERE lower(a.app_name) LIKE '%paytm%'
ON CONFLICT (tenant_id,app_id,event_name) DO UPDATE SET
  event_role='payable',is_payable=true,is_primary=false,
  include_retargeting=false,is_active=true,retention_day=EXCLUDED.retention_day,
  updated_at=now();

COMMENT ON COLUMN apps.payable_event_name IS
  'Legacy compatibility field only. For Paytm, payable events are exclusively defined by active app_event_configs rows; __MULTIPLE_PAYABLE_EVENTS__ is a sentinel and is not an event name or primary payable event.';

UPDATE metric_registry
SET business_definition='Count of raw in-app event records matching any active payable event configured for the application.',
    formula='COUNT(event rows whose event_name matches any active payable event in app_event_configs)',
    updated_at=now()
WHERE id='payable_event_occurrences';

UPDATE metric_registry
SET business_definition='Share of all active configured payable-event occurrences deterministically matched to a backend transaction by exact transaction reference or a unique identity-and-time fallback.',
    updated_at=now()
WHERE id='payable_event_match_rate';

INSERT INTO schema_migrations(version)
VALUES ('009_paytm_equal_payable_events')
ON CONFLICT (version) DO NOTHING;

COMMIT;
