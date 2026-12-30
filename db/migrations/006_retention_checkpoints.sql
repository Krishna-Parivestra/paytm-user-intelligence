-- Clarify and persist the checkpoint definitions now calculated by the
-- Backend transaction analytics. This migration is additive and
-- does not alter transaction data, identities, or tenant security policies.

UPDATE metric_registry
SET display_name='D30 transaction checkpoint retention',
    business_definition='Matured validated first-payer cohort members with at least one eligible successful transaction during days 27 through 33 after their first-ever payment.',
    formula='distinct retained first payers in [first_payment_at + 27 days, first_payment_at + 34 days) / distinct first payers with at least 34 days of observation',
    source_systems=ARRAY['Backend']::text[],
    grain='first-payer cohort',
    status='backend_required'
WHERE id='d30_transaction_retention';

UPDATE metric_registry
SET display_name='D90 transaction checkpoint retention',
    business_definition='Matured validated first-payer cohort members with at least one eligible successful transaction during days 87 through 93 after their first-ever payment.',
    formula='distinct retained first payers in [first_payment_at + 87 days, first_payment_at + 94 days) / distinct first payers with at least 94 days of observation',
    source_systems=ARRAY['Backend']::text[],
    grain='first-payer cohort',
    status='backend_required'
WHERE id='d90_transaction_retention';

UPDATE metric_registry
SET display_name='D180 transaction checkpoint retention',
    business_definition='Matured validated first-payer cohort members with at least one eligible successful transaction during days 177 through 183 after their first-ever payment.',
    formula='distinct retained first payers in [first_payment_at + 177 days, first_payment_at + 184 days) / distinct first payers with at least 184 days of observation',
    source_systems=ARRAY['Backend']::text[],
    grain='first-payer cohort',
    status='backend_required'
WHERE id='d180_transaction_retention';

UPDATE metric_registry
SET display_name='30-day repeat transaction rate',
    business_definition='Matured validated first-payer cohort members with at least one additional eligible successful transaction during the first 30 days after their first successful transaction. This is not the D30 checkpoint metric.',
    formula='distinct first payers with more than one eligible successful transaction in [first_payment_at, first_payment_at + 30 days) / distinct first payers with at least 30 days of observation',
    source_systems=ARRAY['AppsFlyer','Backend']::text[],
    grain='first-payer cohort',
    status='backend_required'
WHERE id='d30_repeat_retention';

INSERT INTO schema_migrations(version)
VALUES ('006_retention_checkpoints')
ON CONFLICT (version) DO NOTHING;
