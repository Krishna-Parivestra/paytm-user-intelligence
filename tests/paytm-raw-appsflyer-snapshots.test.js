import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('milestone snapshot ledger preserves each row by report position, not a payload hash', async () => {
  const migration = await read('db/migrations/012_paytm_appsflyer_event_snapshots.sql');
  const ingestion = await read('src/services/ingestion.js');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS appsflyer_event_report_rows/);
  assert.match(migration, /row_ordinal bigint NOT NULL/);
  assert.match(migration, /UNIQUE \(tenant_id,app_id,sync_job_id,report_type,row_ordinal\)/);
  assert.doesNotMatch(migration, /UNIQUE[^;]*payload_hash/i);
  assert.match(ingestion, /INSERT INTO appsflyer_event_report_rows/);
  assert.match(ingestion, /snapshotRowOffset\)\+start\+index/);
  assert.match(ingestion, /A partial\/failed report is not a complete snapshot/);
  assert.match(ingestion, /status === 'succeeded'/);
});

test('milestone counts use latest successful raw report snapshots without identity deduplication', async () => {
  const service = await read('src/services/payable-event-analytics.js');
  assert.match(service, /FROM appsflyer_event_report_rows e/);
  assert.match(service, /e\.occurred_at >= \(\$2::date::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /EXISTS \([\s\S]*FROM sync_logs l[\s\S]*l\.job_id=e\.sync_job_id[\s\S]*l\.status='succeeded'/);
  assert.match(service, /COUNT\(e\.id\)::int AS occurrences/);
  assert.match(service, /retargeting_events' AND cfg\.include_retargeting=true/);
  assert.doesNotMatch(service, /appsflyer_id_hash|customer_user_id_hash|transaction_id_hash|payload_hash/);
});

test('AppsFlyer requests are capped at five minutes and complete sync jobs at twenty', async () => {
  const config = await read('src/config.js');
  const compose = await read('docker-compose.yml');
  const worker = await read('src/worker/worker.js');
  const appsflyer = await read('src/integrations/appsflyer.js');
  assert.match(config, /APPSFLYER_REQUEST_TIMEOUT_MS[^\n]*default\(300000\)/);
  assert.match(config, /APPSFLYER_SYNC_JOB_TIMEOUT_MS[^\n]*default\(1200000\)/);
  assert.match(config, /appsflyerRequestTimeoutMs: Math\.min\([^\n]*300000\)/);
  assert.match(config, /syncJobTimeoutMs: Math\.min\([^\n]*1200000\)/);
  assert.match(compose, /APPSFLYER_REQUEST_TIMEOUT_MS/);
  assert.match(compose, /APPSFLYER_SYNC_JOB_TIMEOUT_MS/);
  assert.match(worker, /controller\.abort\(timeoutError\)/);
  assert.match(worker, /code: 'SYNC_TIMEOUT'/);
  assert.match(worker, /discardUnpublishedEventSnapshots/);
  assert.match(appsflyer, /AbortSignal\.any\(\[signal, timeoutSignal\]\)/);
  assert.match(appsflyer, /pipeline\(source, counter, parser, \{ signal: requestSignal \}\)/);
});

test('date selector and sync API retain flexible ranges within the supported 90-day window', async () => {
  const html = await read('views/dashboard.html');
  const dashboard = await read('public/dashboard.js');
  const api = await read('src/api/server.js');
  const runtime = await read('public/runtime.js');
  assert.match(html, /All available · 90 days/);
  assert.match(dashboard, /shiftISODate\(today,-89\)/);
  assert.match(dashboard, /custom/);
  assert.match(api, /req\.body\?\.from/);
  assert.match(api, /req\.body\?\.to/);
  assert.match(api, /most recent 90 days/);
  assert.match(runtime, /21 \* 60 \* 1000/);
});

test('snapshot rows avoid storing a second copy of raw AppsFlyer JSON and use a tenant-scoped migration', async () => {
  const ingestion = await read('src/services/ingestion.js');
  const migration = await read('db/migrations/013_paytm_event_snapshot_security.sql');
  assert.match(ingestion, /const chunkSize = 250/);
  assert.match(ingestion, /const isFraudReport = reportType\.startsWith\('p360_'\)/);
  assert.doesNotMatch(ingestion, /'event_revenue_currency','raw_payload'/);
  assert.match(migration, /ALTER TABLE appsflyer_event_report_rows ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /ALTER TABLE appsflyer_event_report_rows FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON appsflyer_event_report_rows TO paytm_app/);
  assert.match(migration, /GRANT USAGE, SELECT ON SEQUENCE appsflyer_event_report_rows_id_seq TO paytm_app/);
});

test('local Docker defaults impose modest resource limits and bounded AppsFlyer ingestion', async () => {
  const compose = await read('docker-compose.yml');
  const config = await read('src/config.js');
  const worker = await read('src/worker/worker.js');
  const pool = await read('src/db/pool.js');
  const runtime = await read('public/runtime.js');
  assert.match(compose, /mem_limit: \$\{DB_MEMORY_LIMIT:-768m\}/);
  assert.match(compose, /mem_limit: \$\{API_MEMORY_LIMIT:-512m\}/);
  assert.match(compose, /mem_limit: \$\{WORKER_MEMORY_LIMIT:-512m\}/);
  assert.match(compose, /shared_buffers=128MB/);
  assert.match(compose, /max-size: '10m'/);
  assert.match(config, /APPSFLYER_BATCH_SIZE[^\n]*default\(300\)/);
  assert.match(config, /APPSFLYER_REPORT_CONCURRENCY[^\n]*default\(1\)/);
  assert.match(config, /DB_POOL_MAX[^\n]*default\(4\)/);
  assert.match(worker, /batchSize: config\.appsflyerBatchSize/);
  assert.match(worker, /const effectiveConcurrency = \(lightweightSync \|\| goldEventOnly\) \? 1 : config\.appsflyerReportConcurrency/);
  assert.match(worker, /mapWithConcurrency\(plan, effectiveConcurrency/);
  assert.match(worker, /APPSFLYER_DAILY_QUOTA_EXCEEDED/);
  assert.match(worker, /in_app_events: \['APPSFLYER_DAILY_QUOTA_EXCEEDED'\]/);
  assert.match(worker, /created_at >= \$4::timestamptz/);
  assert.match(worker, /utcDayStart\.setUTCHours\(0, 0, 0, 0\)/);
  assert.match(worker, /sync\.report\.skipped_daily_quota_cooldown/);
  assert.match(worker, /const detail=String\(result\.error\.message\|\|''\)/);
  assert.match(pool, /max: config\.dbPoolMax/);
  assert.match(runtime, /const levelOneResult = await api/);
  assert.match(runtime, /const payableEventResult = await api/);
  assert.match(runtime, /await pause\(5000\)/);
});


test('migration 015 indexes successful report lookups used by snapshot analytics', async () => {
  const migration = await read('db/migrations/015_paytm_snapshot_success_lookup.sql');
  assert.match(migration, /idx_sync_logs_paytm_snapshot_success_job/);
  assert.match(migration, /ON sync_logs \(tenant_id, app_id, job_id, report_type\)/);
  assert.match(migration, /WHERE status = 'succeeded'/);
});
