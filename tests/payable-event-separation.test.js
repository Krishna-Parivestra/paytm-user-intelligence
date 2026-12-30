import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Paytm API exposes a dedicated payable-event analytics endpoint', async () => {
  const api = await read('src/api/server.js');
  assert.match(api, /app\.get\('\/api\/dashboard\/payable-events'/);
  assert.match(api, /getPayableEventAnalytics/);
});

test('event analytics groups by exact event name and uses the Paytm campaign', async () => {
  const service = await read('src/services/payable-event-analytics.js');
  assert.match(service, /regexp_replace\(btrim\(e\.event_name\), '\[\[:space:\]\]\+', ' ', 'g'\)=ANY\(\$6::text\[\]\)/);
  assert.match(service, /LEFT JOIN paytm_current_event_rows e ON e\.event_name=c\.event_name/);
  assert.match(service, /lower\(btrim\(COALESCE\(e\.campaign,''\)\)\)=lower\(btrim\(\$5\)\)/);
  assert.match(service, /CREATE TEMP TABLE paytm_current_event_rows ON COMMIT DROP AS/);
  assert.match(service, /e\.occurred_at >= \(\$2::date::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /GROUP BY c\.event_name,c\.retention_day/);
  assert.match(service, /GROUP BY 1,2/);
});

test('dashboard displays separate milestone, source, geography, device, revenue and fraud tables', async () => {
  const html = await read('views/dashboard.html');
  for (const id of [
    'payableEventSummaryCards', 'payableEventDailyTable', 'payableEventSourceTable',
    'payableEventGeoTable', 'payableEventDeviceTable', 'payableEventRevenueTable',
    'payableEventFraudTable', 'payableEventReportTable',
  ]) assert.match(html, new RegExp(`id="${id}"`));
});

test('runtime loads separate payable-event analytics and the UI renders milestone labels', async () => {
  const runtime = await read('public/runtime.js');
  const dashboard = await read('public/dashboard.js');
  assert.match(runtime, /api\(`\/api\/dashboard\/payable-events\?/);
  assert.match(runtime, /setPayableEventAnalytics/);
  assert.match(dashboard, /function renderPayableEventAnalytics\(/);
  assert.match(dashboard, /AppsFlyer report rows · no user matching or deduplication/);
  assert.doesNotMatch(dashboard, /payableEventDeviceTable[\s\S]{0,500}unique_users/);
  assert.match(dashboard, /Day \$\{def\.retentionDay\}/);
});

test('Payable event totals match the Google Apps Script raw-row counting model', async () => {
  const service = await read('src/services/payable-event-analytics.js');
  const worker = await read('src/worker/worker.js');
  const ui = await read('public/dashboard.js');
  assert.match(service, /const EVENT_REPORT_TYPES = \['in_app_events', 'retargeting_events'\]/);
  assert.match(service, /retargeting_events' AND cfg\.include_retargeting=true/);
  assert.doesNotMatch(service, /SELECT DISTINCT ON \(event_name,event_key\)/);
  assert.match(service, /appsflyer_event_report_rows/);
  assert.match(service, /COUNT\(\*\)::int AS occurrences/);
  assert.match(service, /latest successful report snapshot/);
  assert.doesNotMatch(service, /COUNT\(DISTINCT[^)]*(appsflyer|customer_user|transaction)/i);
  assert.doesNotMatch(service, /e\.media_source IS NOT NULL/);
  assert.doesNotMatch(worker, /'organic_in_app_events'/);
  assert.match(ui, /AppsFlyer report rows/);
});
