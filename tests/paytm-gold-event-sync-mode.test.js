import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('dedicated Gold SIP sync fetches only standard and retargeting in-app event reports', async () => {
  const worker = await read('src/worker/worker.js');
  const api = await read('src/api/server.js');
  const html = await read('views/dashboard.html');
  const runtime = await read('public/runtime.js');
  assert.match(worker, /job\.job_type === 'paytm_gold_event_sync'/);
  assert.match(worker, /\['in_app_events', \.\.\.\(job\.include_retargeting \? \['retargeting_events'\] : \[\]\)\]/);
  assert.match(worker, /goldEventOnly\?'paytm_gold_sip_events_only'/);
  assert.match(worker, /supersedeLegacyQueuedJobs/);
  assert.match(worker, /run_key LIKE 'auto-%' OR run_key LIKE 'backfill-%'/);
  assert.match(api, /app\.post\('\/api\/sync\/gold-events'/);
  assert.match(api, /'paytm_gold_event_sync'/);
  assert.match(html, /Lightweight sync · selected dates/);
  assert.match(html, /Full raw sync · unavailable in MVP/);
  assert.match(runtime, /endpoint='\/api\/sync\/lightweight'/);
  assert.match(runtime, /endpoint:'\/api\/sync\/run'/);
});

test('manual Gold event backfills use the lightweight job type and selected date range', async () => {
  const api = await read('src/api/server.js');
  assert.match(api, /INSERT INTO sync_jobs\(tenant_id,app_id,job_type,date_from,date_to,run_key,status\)[\s\S]*?'paytm_lightweight_sync'/);
  assert.match(api, /const from=String\(req\.body\?\.from \|\| ''\)/);
  assert.match(api, /const to=String\(req\.body\?\.to \|\| ''\)/);
  assert.match(api, /Manual lightweight backfill queued only for the selected date range/);
});

test('milestone insert metrics represent snapshot rows, not payload-hash inserts in the general warehouse', async () => {
  const ingestion = await read('src/services/ingestion.js');
  const worker = await read('src/worker/worker.js');
  assert.match(ingestion, /let snapshotInserted = 0/);
  assert.match(ingestion, /snapshotInserted \+= snapshotResult\.rowCount/);
  assert.match(ingestion, /inserted: isSnapshotReport \? snapshotInserted : inserted/);
  assert.match(ingestion, /rawRecordsInserted: inserted/);
  assert.match(worker, /rawRecordsInserted:stored\.rawRecordsInserted/);
  const appsflyer = await read('src/integrations/appsflyer.js');
  assert.match(appsflyer, /rawRecordsInserted \+= Number\(saved\?\.rawRecordsInserted/);
  assert.match(worker, /UPDATE sync_jobs SET rows_fetched=rows_fetched\+\$2,rows_inserted=rows_inserted\+\$3/);
});

test('sync is manual-only and old scheduled jobs are cancelled on worker startup', async () => {
  const config = await read('src/config.js');
  const worker = await read('src/worker/worker.js');
  const compose = await read('docker-compose.yml');
  assert.doesNotMatch(config, /APPSFLYER_AUTO_SYNC_ENABLED/);
  assert.doesNotMatch(worker, /enqueueScheduledJobs|setInterval\(\(\)=>enqueueScheduledJobs/);
  assert.match(worker, /async function cancelAutomaticJobs/);
  assert.match(worker, /gold-events-auto-%/);
  assert.match(worker, /sync.manual_only/);
  assert.doesNotMatch(compose, /APPSFLYER_AUTO_SYNC_ENABLED/);
});

test('manual sync endpoints reject absent date ranges instead of using a rolling default', async () => {
  const api = await read('src/api/server.js');
  const runtime = await read('public/runtime.js');
  assert.match(api, /const dateFrom=String\(req\.body\?\.from \|\| ''\)/);
  assert.match(api, /const dateTo=String\(req\.body\?\.to \|\| ''\)/);
  assert.match(api, /Select a From and To date in the dashboard before starting a sync/);
  assert.match(runtime, /commitFiltersForSync/);
  assert.match(runtime, /body:JSON\.stringify\(\{from:syncFilters\.from,to:syncFilters\.to\}\)/);
  assert.doesNotMatch(runtime, /setInterval\(\(\) => refreshData/);
});
