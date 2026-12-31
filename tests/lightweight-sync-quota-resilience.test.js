import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('lightweight mode keeps payable events required but Partners by Date optional', async () => {
  const worker = await read('src/worker/worker.js');
  assert.match(worker, /const requiredTypes = lightweightSync[\s\S]*?new Set\(planTypes\.filter\(type => type !== 'partners_daily'\)\)/);
});

test('Partners by Date quota response is classified explicitly', async () => {
  const appsflyer = await read('src/integrations/appsflyer.js');
  assert.match(appsflyer, /report\.type === 'partners_daily'[\s\S]*?limit reached for partners-daily-report/i);
  assert.match(appsflyer, /APPSFLYER_AGGREGATE_DAILY_QUOTA_EXCEEDED/);
});

test('daily quota guard uses a simple tenant-scoped query with a UTC-midnight bind value', async () => {
  const worker = await read('src/worker/worker.js');
  assert.match(worker, /utcDayStart\.setUTCHours\(0, 0, 0, 0\)/);
  assert.match(worker, /SELECT created_at[\s\S]*?FROM sync_logs[\s\S]*?WHERE tenant_id=current_setting\('app\.tenant_id'\)::uuid[\s\S]*?created_at >= \$4::timestamptz/);
  assert.doesNotMatch(worker, /JOIN sync_jobs j ON j\.id=l\.job_id[\s\S]{0,400}WHERE l\.tenant_id/);
});

test('Partners by Date cooldown honours the existing v1.2.5 HTTP 403 record for the current UTC day', async () => {
  const worker = await read('src/worker/worker.js');
  assert.match(worker, /partners_daily:[\s\S]*?APPSFLYER_AGGREGATE_DAILY_QUOTA_EXCEEDED[\s\S]*?APPSFLYER_HTTP_403/);
  assert.match(worker, /sync\.report\.skipped_daily_quota_cooldown/);
});

test('raw Installs remain excluded from the default lightweight plan', async () => {
  const worker = await read('src/worker/worker.js');
  assert.match(worker, /\['partners_daily', 'in_app_events', \.\.\.\(job\.include_retargeting \? \['retargeting_events'\] : \[\]\)\]/);
  assert.doesNotMatch(worker, /const lightweightSync[\s\S]{0,250}\['partners_daily', 'installs'/);
});
