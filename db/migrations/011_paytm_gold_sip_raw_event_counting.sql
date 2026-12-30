BEGIN;

-- The supplied Google Apps Script treats a blank Include Retargeting? value as Yes
-- and counts normal In-App Events rows plus Retargeting In-App Events rows.
-- Enable the same feed for the Paytm Gold SIP app and its three payable milestones.
UPDATE apps
SET include_retargeting=true,updated_at=now()
WHERE lower(app_name) LIKE '%paytm%';

UPDATE app_event_configs ec
SET include_retargeting=true,updated_at=now()
FROM apps a
WHERE ec.tenant_id=a.tenant_id AND ec.app_id=a.id
  AND lower(a.app_name) LIKE '%paytm%'
  AND ec.is_active=true AND ec.is_payable=true
  AND ec.event_name IN (
    'GOLD_first_time_SIP_(Appsflyer)_26MAY''26',
    'GOLD First time GOLD SIP_(Appsflyer)_30ins',
    'GOLD First time GOLD SIP_(Appsflyer)_60ins'
  );

INSERT INTO schema_migrations(version)
VALUES ('011_paytm_gold_sip_raw_event_counting')
ON CONFLICT (version) DO NOTHING;

COMMIT;
