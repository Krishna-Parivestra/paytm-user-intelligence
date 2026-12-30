import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:5432/test';
process.env.APP_ENCRYPTION_KEY = '11'.repeat(32);
process.env.IDENTITY_HMAC_KEY = '22'.repeat(32);
process.env.APPSFLYER_TIMEZONE = 'Asia/Kolkata';
process.env.APPSFLYER_EVENT_NAME = 'PAYMENT_FIRST_EVER_S2S';

const { streamAppsFlyerReport } = await import('../src/integrations/appsflyer.js');

test('streams CSV rows in bounded batches without Response.text()', async () => {
  const originalFetch = globalThis.fetch;
  const csv = [
    'AppsFlyer ID,Event Name,Event Time,Media Source',
    'af-1,PAYMENT_FIRST_EVER_S2S,2026-12-14 12:00:00,affiliate_a',
    'af-2,INSTALL_COMPLETED,2026-12-14 12:01:00,affiliate_b',
    'af-3,PAYMENT_FIRST_EVER_S2S,2026-12-14 12:02:00,affiliate_a',
  ].join('\n') + '\n';
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(new URL(url).searchParams.get('event_name'), 'PAYMENT_FIRST_EVER_S2S,INSTALL_COMPLETED');
    return new Response(new TextEncoder().encode(csv), {
      status: 200,
      headers: { 'content-type': 'text/csv; charset=utf-8' },
    });
  };
  const batches = [];
  try {
    const result = await streamAppsFlyerReport({
      token: 'test-token', appId: 'com.phonepe.app',
      report: { type: 'in_app_events', path: 'in_app_events_report/v5', eventFilter: true },
      from: '2026-12-14', to: '2026-12-14', timezone: 'Asia/Kolkata',
      eventNames: ['PAYMENT_FIRST_EVER_S2S', 'INSTALL_COMPLETED'], maxRows: 1000,
      batchSize: 2,
      onBatch: async rows => { batches.push(rows); return { inserted: rows.length }; },
    });
    assert.equal(result.fetched, 3);
    assert.equal(result.inserted, 3);
    assert.equal(batches.length, 2);
    assert.equal(batches[0].length, 2);
    assert.equal(batches[1].length, 1);
    assert.equal(batches[0][0].event_name, 'PAYMENT_FIRST_EVER_S2S');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
