import 'dotenv/config';
import crypto from 'node:crypto';
import { workerPool, withTenant, closePools } from '../db/pool.js';
import { config } from '../config.js';
import { decryptSecret } from '../security/crypto.js';
import { streamAppsFlyerReportWithEventFallback, reportDefinitions } from '../integrations/appsflyer.js';
import { storeRawRecords, writeSyncLog } from '../services/ingestion.js';
import { toIsoDateOnly } from '../utils/date-only.js';
import { eventNameVariants } from '../utils/event-name.js';

if (!workerPool) throw new Error('WORKER_DATABASE_URL is required for the background worker.');

// Worker lifecycle state shared by queue polling and graceful shutdown.
let busy = false;
let stopping = false;
let activeJobAbortController = null;
const SNAPSHOT_REPORT_TYPES = new Set(['in_app_events','retargeting_events']);

function todayFor(timezone) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const values=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function shiftDate(iso,days){const d=new Date(`${iso}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function dateRange(from,to){const result=[];for(let d=from;d<=to;d=shiftDate(d,1))result.push(d);return result;}

async function claimJob(){
  const client=await workerPool.connect();
  try{
    await client.query('BEGIN');
    const result=await client.query(`SELECT j.id,j.tenant_id,j.app_id,j.job_type,
        j.date_from::text AS date_from,j.date_to::text AS date_to,
        a.appsflyer_app_id,a.timezone,a.include_retargeting,
        ARRAY(SELECT ec.event_name FROM app_event_configs ec WHERE ec.tenant_id=a.tenant_id AND ec.app_id=a.id
          AND ec.is_active=true AND ec.is_payable=true ORDER BY ec.retention_day NULLS LAST,ec.event_name) AS payable_event_names,
        i.encrypted_secret,i.id AS integration_id
      FROM sync_jobs j JOIN apps a ON a.id=j.app_id AND a.tenant_id=j.tenant_id
      JOIN integrations i ON i.app_id=a.id AND i.tenant_id=a.tenant_id AND i.provider='appsflyer'
      WHERE j.status='queued' AND a.is_active=true
      ORDER BY CASE WHEN j.job_type IN ('paytm_gold_event_sync','paytm_lightweight_sync') THEN 0 ELSE 1 END,j.queued_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`);
    if(!result.rowCount){await client.query('COMMIT');return null;}
    const job=result.rows[0];
    await client.query(`UPDATE sync_jobs SET status='running',attempts=attempts+1,started_at=now(),error_code=NULL,error_message=NULL WHERE id=$1`,[job.id]);
    await client.query('COMMIT');
    return job;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
  finally{client.release();}
}

async function fetchAndStoreWithDailyFallback({
  token, appId, tenantId, appDbId, report, from, to, timezone,
  detectFrom, detectTo, eventNames, payableEventNames, depth = 0, syncJobId = null,
  snapshotState = { nextOrdinal: 0 }, signal,
}) {
  try {
    return await streamAppsFlyerReportWithEventFallback({
      token, appId, tenantId, report, from, to, timezone,
      detectFrom, detectTo, eventNames,
      batchSize: config.appsflyerBatchSize,
      signal,
      onBatch: async rows => {
        const saved = await storeRawRecords({
          tenantId, appId: appDbId, reportType: report.type, rows, payableEventNames,
          campaignName: config.paytmCampaignName,
          syncJobId: SNAPSHOT_REPORT_TYPES.has(report.type) ? syncJobId : null,
          snapshotRowOffset: snapshotState.nextOrdinal,
        });
        if (SNAPSHOT_REPORT_TYPES.has(report.type)) snapshotState.nextOrdinal += Number(saved.accepted || 0);
        return saved;
      },
    });
  } catch (error) {
    const partitionable = ['APPSFLYER_ROW_CAP', 'APPSFLYER_TIMEOUT', 'APPSFLYER_RESPONSE_TOO_LARGE'].includes(error.code);
    // Payable event snapshots are treated as a single report response. If one
    // takes too long or hits the row cap, fail it rather than mixing partial
    // parent and child pulls into a misleading raw row total.
    const canPartition = partitionable && !SNAPSHOT_REPORT_TYPES.has(report.type) && from < to && depth < 8;
    if (!canPartition) {
      if (!error.reportType) error.reportType = report.type;
      if (!error.dateFrom) error.dateFrom = from;
      if (!error.dateTo) error.dateTo = to;
      throw error;
    }

    // Rows from an incomplete parent request may already be committed. Re-fetching
    // smaller windows is safe because raw_records deduplicates by payload_hash.
    const days = dateRange(from, to);
    const midpoint = Math.floor((days.length - 1) / 2);
    const leftTo = days[midpoint];
    const rightFrom = shiftDate(leftTo, 1);
    console.warn(JSON.stringify({
      event: 'appsflyer.report.partitioned', reportType: report.type,
      originalFrom: from, originalTo: to, reason: error.code,
      leftFrom: from, leftTo, rightFrom, rightTo: to, depth,
    }));
    const left = await fetchAndStoreWithDailyFallback({
      token, appId, tenantId, appDbId, report, from, to: leftTo,
      timezone, detectFrom, detectTo, eventNames, payableEventNames, depth: depth + 1, syncJobId, snapshotState, signal,
    });
    const right = await fetchAndStoreWithDailyFallback({
      token, appId, tenantId, appDbId, report, from: rightFrom, to,
      timezone, detectFrom, detectTo, eventNames, payableEventNames, depth: depth + 1, syncJobId, snapshotState, signal,
    });
    const acceptedByEvent = { ...(left.acceptedByEvent || {}) };
    for (const [name, count] of Object.entries(right.acceptedByEvent || {})) {
      acceptedByEvent[name] = (acceptedByEvent[name] || 0) + Number(count || 0);
    }
    return {
      fetched: left.fetched + right.fetched,
      accepted: (left.accepted || 0) + (right.accepted || 0),
      filtered: (left.filtered || 0) + (right.filtered || 0),
      acceptedByEvent,
      inserted: left.inserted + right.inserted,
      bytes: left.bytes + right.bytes,
      durationMs: left.durationMs + right.durationMs,
      rejectedEventNames: [...new Set([...(left.rejectedEventNames || []), ...(right.rejectedEventNames || [])])],
    };
  }
}

async function mapWithConcurrency(items, limit, mapper, signal) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      if (signal?.aborted) throw signal.reason || Object.assign(new Error('Sync aborted.'), { code: 'SYNC_ABORTED' });
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  const settled = await Promise.allSettled(runners);
  const rejected = settled.find(item => item.status === 'rejected');
  if (rejected) throw rejected.reason;
  if (signal?.aborted) throw signal.reason || Object.assign(new Error('Sync aborted.'), { code: 'SYNC_ABORTED' });
  return results;
}

async function executeJob(job, signal){
  const token=decryptSecret(job.encrypted_secret);
  const dateFrom=toIsoDateOnly(job.date_from,'sync_jobs.date_from');
  const dateTo=toIsoDateOnly(job.date_to,'sync_jobs.date_to');
  const payableEventNames=eventNameVariants(Array.isArray(job.payable_event_names) ? job.payable_event_names : []);
  if(!payableEventNames.length) throw new Error('The app has no configured payable events.');

  // Lightweight mode is the default MVP path: aggregate Partners by Date
  // (clicks + aggregate installs) plus the configured payable event reports.
  // It intentionally avoids raw Installs and Protect360 downloads, which can be
  // very large. Gold-event-only mode remains available for event-only refreshes.
  const lightweightSync = job.job_type === 'paytm_lightweight_sync';
  const goldEventOnly = job.job_type === 'paytm_gold_event_sync';
  const fullRawSync = !lightweightSync && !goldEventOnly;
  if (fullRawSync && !config.allowFullRawInstallSync) {
    throw Object.assign(
      new Error('Full raw Installs / Protect360 sync is disabled for this MVP. Use the default lightweight sync, or explicitly enable ALLOW_FULL_RAW_INSTALL_SYNC when raw install-level analysis is required.'),
      { code: 'FULL_RAW_SYNC_DISABLED' },
    );
  }
  const planTypes = lightweightSync
    ? ['partners_daily', 'in_app_events', ...(job.include_retargeting ? ['retargeting_events'] : [])]
    : goldEventOnly
      ? ['in_app_events', ...(job.include_retargeting ? ['retargeting_events'] : [])]
      : [
          'partners_daily',
          'installs',
          'in_app_events',
          'organic_installs',
          'p360_blocked_installs',
          'p360_post_attribution_installs',
          'p360_blocked_events',
          'p360_post_attribution_events',
          ...(job.include_retargeting ? ['retargeting_installs','retargeting_events'] : []),
        ];
  // In lightweight mode, payable-event reports are required while Partners by
  // Date is an aggregate enhancement. A daily aggregate quota must not discard
  // otherwise successful payable-event ingestion; the job is marked partial.
  const requiredTypes = lightweightSync
    ? new Set(planTypes.filter(type => type !== 'partners_daily'))
    : goldEventOnly
      ? new Set(planTypes)
      : new Set(['installs','in_app_events', ...(job.include_retargeting ? ['retargeting_events'] : [])]);
  const plan = planTypes.map(type => {
    const report = reportDefinitions.find(item => item.type === type);
    if (!report) throw new Error(`AppsFlyer report definition is missing: ${type}`);
    // Match the advertiser's proven Google Sheets automation: send all configured
    // payable event names in AppsFlyer's event_name query parameter. If a combined
    // filter is rejected as an event-name error, the integration retries each name
    // individually. storeRawRecords still enforces exact event + campaign matching.
    const eventNames = report.eventFilter ? payableEventNames : [];
    return { report, eventNames, required: requiredTypes.has(type) };
  });

  const effectiveConcurrency = (lightweightSync || goldEventOnly) ? 1 : config.appsflyerReportConcurrency;
  console.info(JSON.stringify({
    event:'sync.started',jobId:job.id,dateFrom,dateTo,
    reports:plan.map(item=>item.report.type),payableEventNames,
    eventFilterMode:'appsflyer_query_filter_with_individual_retry_only_for_event_name_errors_and_local_validation',
    mode:lightweightSync?'paytm_lightweight_aggregate_and_payable_events':(goldEventOnly?'paytm_gold_sip_events_only':'level_one_attribution_and_protect360'),concurrency:effectiveConcurrency,batchSize:config.appsflyerBatchSize,
  }));

  const results = await mapWithConcurrency(plan, effectiveConcurrency, async ({report,eventNames,required}) => {
    if(report.type==='p360_post_attribution_installs'){
      const recent=await withTenant(job.tenant_id,client=>client.query(
        `SELECT created_at FROM sync_logs WHERE app_id=$1 AND report_type=$2 AND status='succeeded'
         AND created_at>=now()-interval '20 hours' ORDER BY created_at DESC LIMIT 1`,
        [job.app_id,report.type]
      ));
      if(recent.rowCount){
        console.info(JSON.stringify({event:'sync.report.skipped_recent_success',jobId:job.id,reportType:report.type,lastSuccessfulAt:recent.rows[0].created_at}));
        return {ok:true,required,reportType:report.type,skipped:true,fetched:0,inserted:0,bytes:0,durationMs:0};
      }
    }
    // Protect360 post-attribution installs are detection-date driven. Pull the
    // latest 60 completed install dates and use the previous completed day as
    // the detection window, rather than treating the selected dashboard range
    // as the detection window. Other report families use the requested range.
    let reportFrom=dateFrom, reportTo=dateTo, detectFrom, detectTo;
    if(report.type==='p360_post_attribution_installs'){
      const previousCompletedDay=shiftDate(todayFor(job.timezone||config.timezone),-1);
      reportFrom=shiftDate(previousCompletedDay,-59);
      reportTo=previousCompletedDay;
      detectFrom=previousCompletedDay;
      detectTo=previousCompletedDay;
    }
    console.info(JSON.stringify({event:'sync.report.started',jobId:job.id,reportType:report.type,dateFrom:reportFrom,dateTo:reportTo,detectFrom,detectTo,eventNames:eventNames||[],localEventFilter:Boolean(report.eventFilter)}));
    const snapshotState = { nextOrdinal: 0 };
    if (SNAPSHOT_REPORT_TYPES.has(report.type)) {
      await withTenant(job.tenant_id, async client => {
        await client.query('DELETE FROM appsflyer_event_report_rows WHERE tenant_id=$1 AND app_id=$2 AND sync_job_id=$3 AND report_type=$4', [job.tenant_id,job.app_id,job.id,report.type]);
        await client.query('DELETE FROM sync_logs WHERE tenant_id=$1 AND app_id=$2 AND job_id=$3 AND report_type=$4', [job.tenant_id,job.app_id,job.id,report.type]);
      });
    }
    try {
      // AppsFlyer report quotas reset at 00:00 UTC. Use a UTC-midnight
      // timestamp calculated in JavaScript and passed as a bind parameter; this
      // keeps the guard SQL simple and avoids timezone-expression parser issues.
      // Partners by Date has a separate aggregate Pull API quota from raw events.
      const quotaCodesByReport = {
        in_app_events: ['APPSFLYER_DAILY_QUOTA_EXCEEDED'],
        // Include generic 403 for the current UTC day to honor the already-recorded
        // v1.2.5 "Limit reached for partners-daily-report" response.
        partners_daily: ['APPSFLYER_AGGREGATE_DAILY_QUOTA_EXCEEDED', 'APPSFLYER_HTTP_403'],
      };
      const quotaCodes = quotaCodesByReport[report.type];
      if (quotaCodes) {
        const utcDayStart = new Date();
        utcDayStart.setUTCHours(0, 0, 0, 0);
        const recentQuotaFailure = await withTenant(job.tenant_id, client => client.query(
          `SELECT created_at
             FROM sync_logs
            WHERE tenant_id=current_setting('app.tenant_id')::uuid
              AND app_id=$1
              AND report_type=$2
              AND status='failed'
              AND error_code = ANY($3::text[])
              AND created_at >= $4::timestamptz
            ORDER BY created_at DESC
            LIMIT 1`,
          [job.app_id, report.type, quotaCodes, utcDayStart]
        ));
        if (recentQuotaFailure.rowCount) {
          const lastFailureAt = recentQuotaFailure.rows[0].created_at;
          const cooldownError = new Error(`AppsFlyer reported the daily ${report.type} quota limit at ${new Date(lastFailureAt).toISOString()}. This report was not requested again during the current UTC quota day. Other report families can still sync.`);
          cooldownError.code = report.type === 'partners_daily'
            ? 'APPSFLYER_AGGREGATE_DAILY_QUOTA_COOLDOWN'
            : 'APPSFLYER_DAILY_QUOTA_COOLDOWN';
          console.info(JSON.stringify({
            event: 'sync.report.skipped_daily_quota_cooldown', jobId: job.id,
            reportType: report.type, lastQuotaFailureAt: lastFailureAt,
            cooldownResetsAt: new Date(utcDayStart.getTime() + 86400000).toISOString(),
          }));
          throw cooldownError;
        }
      }
      const stored=await fetchAndStoreWithDailyFallback({
        token,appId:job.appsflyer_app_id,tenantId:job.tenant_id,appDbId:job.app_id,
        report,from:reportFrom,to:reportTo,timezone:job.timezone,eventNames,payableEventNames,
        detectFrom,detectTo,syncJobId:job.id,snapshotState,signal,
      });
      await writeSyncLog({tenantId:job.tenant_id,appId:job.app_id,jobId:job.id,reportType:report.type,
        from:reportFrom,to:reportTo,status:stored.rejectedEventNames?.length?'partial':'succeeded',fetched:stored.fetched,inserted:stored.inserted,timezone:job.timezone});
      console.info(JSON.stringify({event:'sync.report.stored',jobId:job.id,reportType:report.type,
        rowsFetched:stored.fetched,rowsAccepted:stored.accepted,rowsFiltered:stored.filtered,acceptedByEvent:stored.acceptedByEvent,rowsInserted:stored.inserted,rawRecordsInserted:stored.rawRecordsInserted,
        rejectedEventNames:stored.rejectedEventNames||[],durationMs:stored.durationMs}));
      await workerPool.query(`UPDATE sync_jobs SET rows_fetched=rows_fetched+$2,rows_inserted=rows_inserted+$3 WHERE id=$1`,
        [job.id,Number(stored.fetched||0),Number(stored.inserted||0)]);
      return {ok:true,required,reportType:report.type,...stored,partial:Boolean(stored.rejectedEventNames?.length)};
    } catch(error) {
      if (signal?.aborted) throw signal.reason || error;
      console.error(JSON.stringify({event:'sync.report.failed',jobId:job.id,reportType:report.type,
        required,code:String(error.code||'REPORT_FAILED'),message:error.message,
        databasePosition:error.position||null,databaseRoutine:error.routine||null}));
      await writeSyncLog({tenantId:job.tenant_id,appId:job.app_id,jobId:job.id,reportType:report.type,
        from:reportFrom,to:reportTo,status:'failed',errorCode:error.code||'REPORT_FAILED',timezone:job.timezone}).catch(()=>{});
      return {ok:false,required,reportType:report.type,error};
    }
  }, signal);

  const rowsFetched=results.reduce((sum,result)=>sum+(result.ok?result.fetched:0),0);
  const rowsInserted=results.reduce((sum,result)=>sum+(result.ok?result.inserted:0),0);

  const requiredFailures=results.filter(result=>!result.ok&&result.required);
  const optionalFailures=results.filter(result=>!result.ok&&!result.required);
  const partialEventFilters=results.filter(result=>result.ok&&result.partial);
  const allErrors=results.filter(result=>!result.ok);
  if(requiredFailures.length){
    const message=requiredFailures.map(result=>{
      const code=result.error.code||'REPORT_FAILED';
      const detail=String(result.error.message||'').trim();
      return `${result.reportType}:${code}${detail?`: ${detail}`:''}`;
    }).join('; ').slice(0,1500);
    const first=requiredFailures[0].error;
    await workerPool.query(`UPDATE sync_jobs SET status='failed',finished_at=now(),error_code=$2,error_message=$3 WHERE id=$1`,
      [job.id,first.code||'REQUIRED_REPORT_FAILED',message]);
    await withTenant(job.tenant_id,client=>client.query(
      `UPDATE integrations SET status='error',last_error_code=$2,last_error_at=now(),updated_at=now() WHERE id=$1`,
      [job.integration_id,first.code||'REQUIRED_REPORT_FAILED'])).catch(()=>{});
    throw first;
  }

  const finalStatus=(optionalFailures.length||partialEventFilters.length)?'partial':'succeeded';
  const errorParts = [
    ...allErrors.map(result=>`${result.reportType}:${result.error.code||'REPORT_FAILED'}`),
    ...partialEventFilters.map(result=>`${result.reportType}:EVENT_FILTER_REJECTED:${(result.rejectedEventNames||[]).join(',')}`),
  ];
  const errorMessage=errorParts.length?errorParts.join('; ').slice(0,1500):null;
  await workerPool.query(`UPDATE sync_jobs SET status=$2,finished_at=now(),error_code=$3,error_message=$4 WHERE id=$1`,[
    job.id,finalStatus,optionalFailures[0]?.error?.code||(partialEventFilters.length?'APPSFLYER_EVENT_FILTER_PARTIAL':null),errorMessage,
  ]);
  await withTenant(job.tenant_id,client=>client.query(
    `UPDATE integrations SET status='connected',last_error_code=NULL,last_error_at=NULL,updated_at=now() WHERE id=$1`,
    [job.integration_id]));
  console.log(JSON.stringify({event:'sync.completed',jobId:job.id,tenantId:job.tenant_id,appId:job.appsflyer_app_id,
    dateFrom,dateTo,payableEventNames,status:finalStatus,rowsFetched,rowsInserted,
    reports:Object.fromEntries(results.map(result=>[result.reportType,result.skipped?'skipped_recent_success':result.ok?(result.partial?'partial':'succeeded'):'failed']))}));
}

async function processJob(job){
  const controller = new AbortController();
  activeJobAbortController = controller;
  const timeoutMs = config.syncJobTimeoutMs;
  const timer = setTimeout(() => {
    const timeoutError = Object.assign(new Error(`Sync exceeded the ${Math.round(timeoutMs/60000)} minute job limit and was stopped.`), { code: 'SYNC_TIMEOUT' });
    console.error(JSON.stringify({event:'sync.job_timeout',jobId:job.id,jobType:job.job_type,timeoutMs}));
    controller.abort(timeoutError);
  }, timeoutMs);
  timer.unref?.();
  try {
    await executeJob(job, controller.signal);
  } finally {
    clearTimeout(timer);
    if (activeJobAbortController === controller) activeJobAbortController = null;
  }
}


async function discardUnpublishedEventSnapshots(job) {
  await withTenant(job.tenant_id, client => client.query(`
    DELETE FROM appsflyer_event_report_rows r
    WHERE r.tenant_id=$1 AND r.app_id=$2 AND r.sync_job_id=$3
      AND NOT EXISTS (
        SELECT 1 FROM sync_logs l
        WHERE l.tenant_id=r.tenant_id AND l.app_id=r.app_id
          AND l.job_id=r.sync_job_id AND l.report_type=r.report_type
          AND l.status='succeeded'
      )`, [job.tenant_id, job.app_id, job.id]));
}

async function processQueue(){
  if(busy||stopping)return {processed:0,failed:0};
  busy=true;
  let processed=0, failed=0;
  try{
    while(!stopping){
      const job=await claimJob();
      if(!job)break;
      try{await processJob(job);processed++;}
      catch(error){
        failed++;
        console.error('Sync job failed',{jobId:job.id,code:error.code,message:error.message});
        await workerPool.query(`UPDATE sync_jobs SET status='failed',finished_at=now(),error_code=$2,error_message=$3 WHERE id=$1`,[job.id,error.code||'SYNC_FAILED',String(error.message).slice(0,1500)]);
        await discardUnpublishedEventSnapshots(job).catch(cleanupError=>console.error('Incomplete AppsFlyer snapshot cleanup failed',cleanupError.message));
        await withTenant(job.tenant_id,client=>client.query(`UPDATE integrations SET status='error',last_error_code=$2,last_error_at=now(),updated_at=now() WHERE id=$1`,[job.integration_id,error.code||'SYNC_FAILED'])).catch(()=>{});
      }
    }
  }finally{busy=false;}
  return {processed,failed};
}

async function supersedeLegacyQueuedJobs(){
  // Older releases queued broad automatic/backfill jobs under the default type.
  // Cancel those legacy jobs; a user can request a fresh selected-range sync.
  // Explicit manual full-workspace sync jobs (manual-*) are left untouched.
  const result=await workerPool.query(`UPDATE sync_jobs
    SET status='cancelled',finished_at=now(),error_code='LEGACY_AUTO_JOB_DISABLED',
        error_message='Legacy automatic/backfill job cancelled. Start a manual sync for the selected dashboard date range if needed.'
    WHERE status='queued' AND job_type='appsflyer_sync'
      AND (run_key LIKE 'auto-%' OR run_key LIKE 'backfill-%')
    RETURNING id`);
  if(result.rowCount) console.warn(JSON.stringify({event:'sync.legacy_jobs_superseded',count:result.rowCount}));
}


async function cancelAutomaticJobs(){
  // This release is strictly manual-triggered. Cancel automatic jobs left by
  // older releases. Explicit manual sync/backfill jobs are not affected.
  const result=await workerPool.query(`UPDATE sync_jobs
    SET status='cancelled',finished_at=now(),error_code='AUTO_SYNC_DISABLED',
        error_message='Automatic AppsFlyer sync is disabled. Start a manual sync after selecting the dashboard date range.'
    WHERE status IN ('queued','running')
      AND (run_key LIKE 'gold-events-auto-%' OR run_key LIKE 'auto-%')
    RETURNING id`);
  if(result.rowCount) console.info(JSON.stringify({event:'sync.automatic_jobs_cancelled',count:result.rowCount}));
}

async function recoverStaleJobs(){
  const stale=await workerPool.query(`UPDATE sync_jobs
    SET status='failed',finished_at=now(),error_code='SYNC_TIMEOUT',
        error_message='The worker restarted or the sync exceeded its hard time limit. Start a new sync for this date range.'
    WHERE status='running' AND started_at<now()-($1::int * interval '1 millisecond')
    RETURNING id,tenant_id,app_id`, [config.syncJobTimeoutMs + 60000]);
  for (const job of stale.rows) {
    await withTenant(job.tenant_id, client => client.query(`
      DELETE FROM appsflyer_event_report_rows r
      WHERE r.tenant_id=$1 AND r.app_id=$2 AND r.sync_job_id=$3
        AND NOT EXISTS (
          SELECT 1 FROM sync_logs l
          WHERE l.tenant_id=r.tenant_id AND l.app_id=r.app_id
            AND l.job_id=r.sync_job_id AND l.report_type=r.report_type
            AND l.status='succeeded'
        )`, [job.tenant_id,job.app_id,job.id])).catch(error=>console.error('Stale snapshot cleanup failed',error.message));
  }
  if(stale.rowCount) console.warn(JSON.stringify({event:'sync.stale_jobs_recovered',count:stale.rowCount}));
}

console.log('Paytm BI worker started. Waiting for manually requested sync jobs.');
await recoverStaleJobs().catch(err=>console.error('Stale-job recovery failed',err.message));
await supersedeLegacyQueuedJobs().catch(err=>console.error('Legacy queued-job cleanup failed',err.message));
await cancelAutomaticJobs().catch(err=>console.error('Automatic-job cleanup failed',err.message));
console.info(JSON.stringify({event:'sync.manual_only',hint:'No scheduled AppsFlyer sync is configured. Start a sync manually from the dashboard date range.'}));

const oneShot = process.env.WORKER_ONESHOT === 'true';
let poller = null;
let staleJobWatchdog = null;
let shutdownPromise;
async function shutdown(signal='SIGTERM'){
  if(shutdownPromise)return shutdownPromise;
  stopping=true;
  if(poller)clearInterval(poller);
  if(staleJobWatchdog)clearInterval(staleJobWatchdog);
  activeJobAbortController?.abort(Object.assign(new Error('Worker shutdown interrupted the active sync job.'), { code: 'WORKER_SHUTDOWN' }));
  shutdownPromise=(async()=>{
    console.info(JSON.stringify({event:'worker.shutdown.started',signal,busy}));
    const deadline=Date.now()+15000;
    while(busy&&Date.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    if(busy)console.error('Worker shutdown drain window expired while a sync job was still active.');
    await closePools();
    console.info(JSON.stringify({event:'worker.shutdown.completed',signal,drained:!busy}));
    process.exit(0);
  })();
  return shutdownPromise;
}
process.on('SIGTERM',()=>shutdown('SIGTERM').catch(err=>{console.error('Worker shutdown failed',err);process.exit(1);}));
process.on('SIGINT',()=>shutdown('SIGINT').catch(err=>{console.error('Worker shutdown failed',err);process.exit(1);}));

if (oneShot) {
  console.info(JSON.stringify({event:'worker.one_shot.started'}));
  let summary = { processed: 0, failed: 0 };
  try {
    summary = await processQueue();
  } catch (error) {
    summary = { processed: 0, failed: 1 };
    console.error('One-shot worker failed', error);
  } finally {
    await closePools();
  }
  console.info(JSON.stringify({event:'worker.one_shot.completed',...summary}));
  if (summary.failed > 0) process.exitCode = 1;
} else {
  // Local Docker mode retains a small idle queue listener. Hosted mode uses
  // WORKER_ONESHOT=true and exits immediately after manually queued work.
  poller=setInterval(()=>processQueue().catch(err=>console.error('Queue poll failed',err.message)),10000);
  staleJobWatchdog=setInterval(()=>recoverStaleJobs().catch(err=>console.error('Stale-job watchdog failed',err.message)),60000);
  processQueue().catch(err=>console.error('Initial queue process failed',err.message));
}
