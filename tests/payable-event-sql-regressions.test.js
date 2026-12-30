import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Payable event revenue grouping orders by grouped select expressions', async () => {
  const service = await read('src/services/payable-event-analytics.js');
  assert.match(service, /COALESCE\(NULLIF\(e\.currency,''\),'\(currency not supplied\)'\) AS currency[\s\S]*FROM paytm_current_event_rows e GROUP BY 1,2 ORDER BY 1,2/);
  assert.doesNotMatch(service, /FROM event_rows e GROUP BY 1,2 ORDER BY e\.event_name,e\.currency/);
});

test('AI policy approval casts authenticated user ID to the UUID column type', async () => {
  const api = await read('src/api/server.js');
  assert.match(api, /CASE WHEN \$2='disabled' THEN NULL ELSE \$3::uuid END/);
});

test('Paytm preset still defines all three active payable milestones', async () => {
  const preset = await read('src/config/paytm-gold-sip.js');
  for (const day of [1, 30, 60]) assert.match(preset, new RegExp(`retentionDay: ${day}`));
  assert.equal((preset.match(/isPayable: true/g) || []).length, 3);
});


test('payable milestone rows are filtered directly to the selected Event Time range', async () => {
  const service = await read('src/services/payable-event-analytics.js');
  assert.match(service, /e\.occurred_at >= \(\$2::date::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /e\.occurred_at < \(\(\$3::date \+ 1\)::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /EXISTS \([\s\S]*FROM sync_logs l[\s\S]*l\.job_id=e\.sync_job_id[\s\S]*l\.status='succeeded'/);
  assert.doesNotMatch(service, /snapshot_days|generate_series\(/);
  assert.match(service, /LIMIT 250/);
  assert.match(service, /for \(const runQuery of queryTasks\) queryResults\.push\(await runQuery\(\)\)/);
});

test('payable-event endpoint requires and returns the selected date range without a broad default', async () => {
  const api = await read('src/api/server.js');
  const route = api.slice(api.indexOf("app.get('/api/dashboard/payable-events'"), api.indexOf("app.get('/api/dashboard/intelligence'"));
  assert.match(route, /const from=String\(req\.query\.from\|\|''\),to=String\(req\.query\.to\|\|''\)/);
  assert.doesNotMatch(route, /shiftDate\(today,-364\)/);
  assert.match(api, /Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate/);
});

test('level-one aggregate scans are materialised once instead of repeating the source CTE', async () => {
  const service = await read('src/services/level-one.js');
  assert.match(service, /CREATE TEMP TABLE level_one_install_rows ON COMMIT DROP AS/);
  assert.match(service, /CREATE TEMP TABLE level_one_event_rows ON COMMIT DROP AS/);
  assert.match(service, /FROM level_one_install_rows/);
  assert.match(service, /FROM level_one_event_rows/);
  assert.equal((service.match(/\$\{installCte\}/g) || []).length, 2);
});

test('migration 014 adds targeted indexes for snapshot and install lookup paths', async () => {
  const migration = await read('db/migrations/014_paytm_query_performance_indexes.sql');
  assert.match(migration, /idx_paytm_event_snapshot_job_time/);
  assert.match(migration, /idx_paytm_event_snapshot_name_campaign_time/);
  assert.match(migration, /idx_raw_records_install_appsflyer_lookup/);
  assert.match(migration, /idx_raw_records_p360_appsflyer_lookup/);
});


test('migration 015 adds a partial successful-report index for snapshot validation', async () => {
  const migration = await read('db/migrations/015_paytm_snapshot_success_lookup.sql');
  assert.match(migration, /idx_sync_logs_paytm_snapshot_success_job/);
  assert.match(migration, /WHERE status = 'succeeded'/);
});
