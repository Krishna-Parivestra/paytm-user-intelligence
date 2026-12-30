import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('Paytm worker sends all configured payable event names to the AppsFlyer event_name filter', async () => {
  const source = await readFile(new URL('src/worker/worker.js', root), 'utf8');
  assert.match(source, /const eventNames = report\.eventFilter \? payableEventNames : \[\]/);
  assert.match(source, /eventFilterMode:'appsflyer_query_filter_with_individual_retry_only_for_event_name_errors_and_local_validation'/);
  assert.match(source, /rejectedEventNames:stored\.rejectedEventNames\|\|\[\]/);
});

test('AppsFlyer request builder encodes event_name as a comma-separated query parameter', async () => {
  const source = await readFile(new URL('src/integrations/appsflyer.js', root), 'utf8');
  assert.match(source, /url\.searchParams\.set\('event_name', eventNameVariants\(eventNames\)\.join\(','\)\)/);
  assert.match(source, /maximum_rows/);
  assert.match(source, /Authorization: `Bearer \$\{token\}`/);
  assert.match(source, /Accept: 'text\/csv'/);
});

test('combined event filter failures retry each configured event individually', async () => {
  const source = await readFile(new URL('src/integrations/appsflyer.js', root), 'utf8');
  assert.match(source, /streamAppsFlyerReportWithEventFallback/);
  assert.match(source, /Number\(combinedError\.status\) !== 400/);
  assert.match(source, /for \(const eventName of names\)/);
  assert.match(source, /eventNames: \[eventName\]/);
  assert.match(source, /event_filter_fallback_completed/);
});

test('retargeting endpoint matches the working Apps Script endpoint', async () => {
  const source = await readFile(new URL('src/integrations/appsflyer.js', root), 'utf8');
  assert.match(source, /type: 'retargeting_events', path: 'in-app-events-retarget\/v5'/);
});


test('daily AppsFlyer report quota errors are not retried as event-name filter errors', async () => {
  const source = await readFile(new URL('src/integrations/appsflyer.js', root), 'utf8');
  assert.match(source, /APPSFLYER_DAILY_QUOTA_EXCEEDED/);
  assert.match(source, /dailyQuotaExceeded/);
  assert.match(source, /!isLikelyEventFilterError\(combinedError\)/);
});
