import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('default manual sync queues the lightweight aggregate-plus-payable-events job', async () => {
  const api = await read('src/api/server.js');
  const runtime = await read('public/runtime.js');
  const worker = await read('src/worker/worker.js');
  assert.match(api, /app\.post\('\/api\/sync\/lightweight'/);
  assert.match(api, /'paytm_lightweight_sync'/);
  assert.match(runtime, /endpoint='\/api\/sync\/lightweight'/);
  assert.match(worker, /const lightweightSync = job\.job_type === 'paytm_lightweight_sync'/);
  assert.match(worker, /\['partners_daily', 'in_app_events', \.\.\.\(job\.include_retargeting \? \['retargeting_events'\] : \[\]\)\]/);
});

test('raw full sync is disabled by default and guarded in the API and worker', async () => {
  const config = await read('src/config.js');
  const api = await read('src/api/server.js');
  const worker = await read('src/worker/worker.js');
  assert.match(config, /ALLOW_FULL_RAW_INSTALL_SYNC: z\.enum\(\['true','false'\]\)\.default\('false'\)/);
  assert.match(api, /if \(!config\.allowFullRawInstallSync\) return res\.status\(403\)/);
  assert.match(worker, /if \(fullRawSync && !config\.allowFullRawInstallSync\)/);
});

test('level-one uses Partners by Date aggregate installs when raw install rows are absent', async () => {
  const service = await read('src/services/level-one.js');
  const dashboard = await read('public/dashboard.js');
  assert.match(service, /aggregateInstallsBySource/);
  assert.match(service, /sourceSplit: sourceSplitOutput/);
  assert.match(service, /rawInstallDetailsAvailable/);
  assert.match(dashboard, /Partners by Date aggregate/);
  assert.match(dashboard, /CTIT details require raw Installs data/);
});

test('quota cooldown is bounded to the current UTC calendar day using a parameterized timestamp', async () => {
  const worker = await read('src/worker/worker.js');
  assert.match(worker, /utcDayStart\.setUTCHours\(0, 0, 0, 0\)/);
  assert.match(worker, /created_at >= \$4::timestamptz/);
  assert.doesNotMatch(worker, /l\.created_at >= now\(\)-interval '24 hours'/);
});
