import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PAYTM_GOLD_SIP_EVENTS } from '../src/config/paytm-gold-sip.js';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('the three Paytm Gold SIP milestones are all active payable events and none is primary', () => {
  assert.deepEqual(PAYTM_GOLD_SIP_EVENTS.map(event => event.retentionDay), [1, 30, 60]);
  assert.equal(PAYTM_GOLD_SIP_EVENTS.length, 3);
  assert.ok(PAYTM_GOLD_SIP_EVENTS.every(event => event.isPayable === true));
  assert.ok(PAYTM_GOLD_SIP_EVENTS.every(event => event.isActive === true));
  assert.ok(PAYTM_GOLD_SIP_EVENTS.every(event => !Object.hasOwn(event, 'isPrimary')));
});

test('API validation accepts independent payable events without a primary-event field', async () => {
  const api = await read('src/api/server.js');
  assert.match(api, /at least one active payable event/);
  assert.doesNotMatch(api, /Configure exactly one primary payable event|isPrimary/);
  assert.match(api, /__MULTIPLE_PAYABLE_EVENTS__/);
  assert.match(api, /res\.json\(\{ok:true,payableEventNames,captureAllEvents:false\}\)/);
  assert.doesNotMatch(api, /primaryPayableEvent|primaryEventName|is_primary=EXCLUDED/);
});

test('migration clears any old primary flag and seeds all three equal-status events', async () => {
  const migration = await read('db/migrations/009_paytm_equal_payable_events.sql');
  assert.match(migration, /SET is_primary=false/);
  assert.match(migration, /__MULTIPLE_PAYABLE_EVENTS__/);
  assert.match(migration, /GOLD_first_time_SIP_\(Appsflyer\)_26MAY/);
  assert.match(migration, /GOLD First time   GOLD SIP_\(Appsflyer\)_30ins/);
  assert.match(migration, /GOLD First time   GOLD SIP_\(Appsflyer\)_60ins/);
  assert.match(migration, /ON CONFLICT \(tenant_id,app_id,event_name\) DO UPDATE/);
});

test('frontend describes a collection of payable events and has no primary-event banner', async () => {
  const html = await read('views/dashboard.html');
  const dashboard = await read('public/dashboard.js');
  const runtime = await read('public/runtime.js');
  assert.match(html, /data-payable-event-summary/);
  assert.doesNotMatch(html, /data-primary-event|Primary payable|Configured primary event/);
  assert.match(dashboard, /independent payable events/);
  assert.doesNotMatch(dashboard, /\?'Primary':'Payable'/);
  assert.match(runtime, /no primary event is designated/i);
});
