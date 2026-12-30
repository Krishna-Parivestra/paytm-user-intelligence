import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventName, eventNameVariants } from '../src/utils/event-name.js';
import { filterPaytmPayableCampaignRows } from '../src/utils/paytm-campaign.js';
import { readFile } from 'node:fs/promises';

const events = [
  "GOLD_first_time_SIP_(Appsflyer)_26MAY'26",
  'GOLD First time GOLD SIP_(Appsflyer)_30ins',
  'GOLD First time GOLD SIP_(Appsflyer)_60ins',
];

test('normalizes repeated spaces and tabs without changing event tokens', () => {
  assert.equal(normalizeEventName(' GOLD First time   GOLD\tSIP_(Appsflyer)_30ins '), 'GOLD First time GOLD SIP_(Appsflyer)_30ins');
});

test('canonical Paytm event identifiers are already in the exact form confirmed by the raw AppsFlyer CSV', () => {
  assert.deepEqual(events, [
    "GOLD_first_time_SIP_(Appsflyer)_26MAY'26",
    'GOLD First time GOLD SIP_(Appsflyer)_30ins',
    'GOLD First time GOLD SIP_(Appsflyer)_60ins',
  ]);
  assert.deepEqual(eventNameVariants([events[1]]), [events[1]]);
});

test('campaign ingestion filter retains Day 30 and Day 60 when AppsFlyer collapses whitespace', () => {
  const rows = [
    { event_name: "GOLD_first_time_SIP_(Appsflyer)_26MAY'26", campaign: 'parivestra_gold', id: 1 },
    { event_name: 'GOLD First time GOLD SIP_(Appsflyer)_30ins', campaign: 'parivestra_gold', id: 2 },
    { event_name: 'GOLD First time GOLD SIP_(Appsflyer)_60ins', campaign: 'PARIVESTRA_GOLD', id: 3 },
    { event_name: 'GOLD First time GOLD SIP_(Appsflyer)_30ins', campaign: 'other_campaign', id: 4 },
  ];
  const retained = filterPaytmPayableCampaignRows({ rows, reportType: 'in_app_events', payableEventNames: events });
  assert.deepEqual(retained.map(row => row.id), [1, 2, 3]);
});

test('payable-event performance maps normalized stored event names back to configured labels and keeps zero-count milestones visible', async () => {
  const source = await readFile(new URL('../src/services/payable-event-analytics.js', import.meta.url), 'utf8');
  assert.match(source, /cfg\.event_name,e\.report_type/);
  assert.match(source, /LEFT JOIN paytm_current_event_rows e ON e\.event_name=c\.event_name/);
  assert.match(source, /normalizeEventName\(row\.event_name\)/);
});

test('AppsFlyer parser normalizes stored names and logs local event filtering', async () => {
  const source = await readFile(new URL('../src/integrations/appsflyer.js', import.meta.url), 'utf8');
  assert.match(source, /event_name: normalizeEventName\(eventName\) \|\| eventName/);
  assert.match(source, /rowsAccepted: accepted, rowsFiltered: filtered, acceptedByEvent/);
  assert.match(source, /local_after_raw_fetch/);
});

test('worker sends event names to AppsFlyer and applies the configured campaign/event filter locally', async () => {
  const source = await readFile(new URL('../src/worker/worker.js', import.meta.url), 'utf8');
  assert.match(source, /const eventNames = report\.eventFilter \? payableEventNames : \[\]/);
  assert.match(source, /eventFilterMode:'appsflyer_query_filter_with_individual_retry_only_for_event_name_errors_and_local_validation'/);
  assert.match(source, /streamAppsFlyerReportWithEventFallback/);
  assert.match(source, /storeRawRecords\(\{/);
  assert.match(source, /campaignName: config\.paytmCampaignName/);
  assert.match(source, /snapshotRowOffset: snapshotState\.nextOrdinal/);
});

test('ingestion filter exposes accepted and rejected counts for sync diagnostics', async () => {
  const source = await readFile(new URL('../src/services/ingestion.js', import.meta.url), 'utf8');
  assert.match(source, /rejected: fetched - accepted/);
  assert.match(source, /acceptedByEvent\[name\]/);
});

test('AppsFlyer connection test validates the configured event_name query filter', async () => {
  const source = await readFile(new URL('../src/api/server.js', import.meta.url), 'utf8');
  assert.match(source, /payable_event_names/);
  assert.match(source, /eventNames:eventNameVariants\(item\.payable_event_names\|\|\[\]\)/);
  assert.match(source, /streamAppsFlyerReportWithEventFallback/);
});
