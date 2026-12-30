import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:5432/test';
process.env.APP_ENCRYPTION_KEY = '11'.repeat(32);
process.env.IDENTITY_HMAC_KEY = '22'.repeat(32);
process.env.APPSFLYER_TIMEZONE = 'Asia/Kolkata';
process.env.APPSFLYER_EVENT_NAME = 'PAYMENT_FIRST_EVER_S2S';

const { normalizeAppsFlyerRow, parseAppsFlyerCsv } = await import('../src/integrations/appsflyer.js');
const { decryptSecret, encryptSecret, hmacIdentifier, sanitisePayload } = await import('../src/security/crypto.js');

test('normalises an AppsFlyer event and interprets wall-clock time in report timezone', () => {
  const row = normalizeAppsFlyerRow('in_app_events', {
    'AppsFlyer ID': 'af-123',
    'Customer User ID': 'cuid-456',
    'Event Name': 'PAYMENT_FIRST_EVER_S2S',
    'Event Time': '2026-12-14 12:00:00',
    'Install Time': '2026-12-13 09:30:00',
    'Media Source': 'affiliate_net',
    'Campaign (c)': 'PhonePe_UA',
    'Site ID': 'pub_101',
    'Device Model': 'SM-S938B',
    'Brand': 'samsung',
    'State': 'Maharashtra',
    'Event Value': JSON.stringify({ transaction_id: 'txn-789', af_revenue: 120.5, phone: 'should-not-persist' }),
  });
  assert.equal(row.event_name, 'PAYMENT_FIRST_EVER_S2S');
  assert.equal(row.occurred_at, '2026-12-14T06:30:00.000Z');
  assert.equal(row.install_at, '2026-12-13T04:00:00.000Z');
  assert.equal(row.media_source, 'affiliate_net');
  assert.equal(row.publisher_id, 'pub_101');
  assert.equal(row.device_brand, 'samsung');
  assert.equal(row.transaction_id_hash.length, 64);
  assert.notEqual(row.transaction_id_hash, 'txn-789');
  assert.equal(row.event_revenue, 120.5);
  assert.equal('Event Value' in row.raw_payload, false);
  assert.equal('Customer User ID' in row.raw_payload, false);
  assert.equal('Campaign (c)' in row.raw_payload, true);
});


test('keeps fraud detection time separate from install/event occurrence time', () => {
  const row = normalizeAppsFlyerRow('p360_post_attribution_installs', {
    'AppsFlyer ID': 'af-fraud-1',
    'Install Time': '2026-12-01 09:00:00',
    'Detection Date': '2026-12-12',
    'Media Source': 'affiliate_net',
    'Device Model': 'Vivo V30',
    'Fraud Reason': 'invalid activity',
  });
  assert.equal(row.install_at, '2026-12-01T03:30:00.000Z');
  assert.equal(row.detection_at, '2026-12-11T18:30:00.000Z');
  assert.equal(row.occurred_at, row.install_at);
});

test('keeps Protect360 valid contributor separate from the fraud reason', () => {
  const row = normalizeAppsFlyerRow('p360_post_attribution_events', {
    'AppsFlyer ID': 'af-p360-1',
    'Event Name': 'PAYMENT_FIRST_EVER_S2S',
    'Event Time': '2026-12-14 12:00:00',
    'Blocked Reason': 'bots',
    'Blocked Sub Reason': 'validation_rules',
    'Rejected Reason Value': 'contributor[1]',
  });
  assert.equal(row.rejected_reason, 'bots');
  assert.equal(row.rejected_sub_reason, 'validation_rules');
  assert.equal(row.valid_contributor, 'contributor[1]');
});

test('parses CSV headers and escaped values', () => {
  const rows = parseAppsFlyerCsv('AppsFlyer ID,Event Name,Campaign (c)\naf-1,PAYMENT_FIRST_EVER_S2S,"Campaign, With Comma"\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['Campaign (c)'], 'Campaign, With Comma');
});


test('retains date-wise Partners by Date counters for the CTI performance table', async () => {
  const { parsePartnersDailyPayload } = await import('../src/utils/performance-metrics.js');
  const row = normalizeAppsFlyerRow('partners_daily', {
    'Date': '2026-12-27',
    'Media Source (pid)': 'glintglinhl_int',
    'Clicks': '4,098,111',
    'Total Attributions': '1,247',
    'Installs': '4',
  });
  assert.equal(row.occurred_at, '2026-12-26T18:30:00.000Z');
  assert.equal(row.media_source, 'glintglinhl_int');
  assert.deepEqual(parsePartnersDailyPayload(row.raw_payload), {
    date: '2026-12-27', source: 'glintglinhl_int', clicks: 4098111, attributions: 1247, installs: 4,
  });
});

test('encrypts integration credentials and pseudonymises identifiers', () => {
  const token = 'test-appsflyer-token-that-is-not-real';
  const encrypted = encryptSecret(token);
  assert.notEqual(encrypted, token);
  assert.equal(decryptSecret(encrypted), token);
  assert.equal(hmacIdentifier('stable-user-key').length, 64);
  assert.notEqual(hmacIdentifier('stable-user-key'), 'stable-user-key');
  assert.notEqual(hmacIdentifier('stable-user-key','tenant-a'), hmacIdentifier('stable-user-key','tenant-b'));
});

test('removes direct identifiers and event payloads from the retained raw payload', () => {
  const safe = sanitisePayload({
    'Media Source': 'affiliate_net',
    'AppsFlyer ID': 'af-1',
    'Customer User ID': 'customer-1',
    'Event Value': '{"transaction_id":"txn"}',
    'Device Model': 'SM-S938B',
    'Clicks': '4,098,111',
    'Total Attributions': '1,247',
    'Installs': '4',
    'Phone Number': '9999999999',
  });
  assert.deepEqual(safe, { 'Media Source':'affiliate_net', 'Device Model':'SM-S938B', 'Clicks':'4,098,111', 'Total Attributions':'1,247', 'Installs':'4' });
});
