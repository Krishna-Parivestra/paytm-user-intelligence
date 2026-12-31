import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { rateLimit } from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { config } from '../config.js';
import { appPool, queryControl, withTenant, closePools } from '../db/pool.js';
import { attachAuth, requireAuth, requireTenant, requireRole } from './middleware.js';
import { createSession, verifyLogin, revokeSession, validateCsrf } from '../auth/session.js';
import { encryptSecret, decryptSecret, hmacIdentifier, sha256 } from '../security/crypto.js';
import { getCohorts, getDataAvailability, getFraudIntelligence } from '../services/analytics.js';
import { getQualityIntelligence, getEventExplorer, createAiTrainingSnapshots } from '../services/extended-analytics.js';
import { getLevelOneAttribution } from '../services/level-one.js';
import { getRetentionMilestones } from '../services/retention-milestones.js';
import { getPayableEventAnalytics } from '../services/payable-event-analytics.js';
import { PAYTM_GOLD_SIP_EVENTS } from '../config/paytm-gold-sip.js';
import { streamAppsFlyerReportWithEventFallback, reportDefinitions } from '../integrations/appsflyer.js';
import { csvDocument } from '../utils/csv.js';
import { eventNameVariants } from '../utils/event-name.js';
import { dispatchGitHubSyncRunner } from '../services/github-sync-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname,'../../public');
const viewsDir = path.resolve(__dirname,'../../views');
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.NODE_ENV === 'production' ? 1 : false);
app.use((req,res,next)=>{
  req.id = req.get('x-request-id') || crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'], connectSrc: ["'self'", 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'], fontSrc: ["'self'"],
      objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
function sameOriginGuard(req, res, next) {
  if (!['POST','PUT','PATCH','DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite === 'cross-site') return res.status(403).json({ error:'CROSS_SITE_REQUEST_BLOCKED' });
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(config.APP_ORIGIN).origin) {
        return res.status(403).json({ error:'ORIGIN_NOT_ALLOWED' });
      }
    } catch { return res.status(403).json({ error:'INVALID_ORIGIN' }); }
  }
  next();
}
app.use(sameOriginGuard);
app.use(morgan(config.NODE_ENV === 'production' ? 'combined' : 'dev', { skip: req => req.path === '/healthz' }));
app.use('/api', (req,res,next)=>{
  res.setHeader('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Surrogate-Control','no-store');
  res.setHeader('Pragma','no-cache');
  next();
});
app.use(attachAuth);
app.use(express.static(publicDir, { index: false, dotfiles: 'deny', fallthrough: true, maxAge: config.NODE_ENV === 'production' ? '1h' : 0 }));

const loginLimiter = rateLimit({ windowMs: 15*60*1000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false, message: { error:'LOGIN_RATE_LIMIT', message:'Too many sign-in attempts. Try again later.' } });
const mutationLimiter = rateLimit({ windowMs: 60*1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const loginSchema = z.object({ email:z.string().email().max(254), password:z.string().min(1).max(200) });
const validTimezone = value => { try { new Intl.DateTimeFormat('en-US', { timeZone:value }); return true; } catch { return false; } };
const integrationSchema = z.object({
  appName:z.string().trim().min(2).max(120), appId:z.string().trim().min(3).max(255), apiToken:z.string().trim().min(10).max(4096),
  timezone:z.string().trim().min(3).max(80).refine(validTimezone, 'Use a valid IANA timezone.').default(config.timezone), includeRetargeting:z.boolean().default(true),
});
const transactionSchema = z.object({
  transaction_id:z.string().min(1).max(300), user_key:z.string().min(1).max(300),
  appsflyer_id:z.string().max(300).optional().nullable(), customer_user_id:z.string().max(300).optional().nullable(),
  event_time:z.string().datetime({offset:true}), status:z.enum(['SUCCESS','FAILED','PENDING','REVERSED','REFUNDED']),
  amount:z.number().nonnegative().max(1e15).optional().nullable(), currency:z.string().length(3).optional().nullable(),
  transaction_type:z.string().max(100).optional().nullable(), transaction_category:z.string().max(100).optional().nullable(),
  product_id:z.string().max(150).optional().nullable(), customer_type:z.enum(['NEW','REACTIVATED','EXISTING']).optional().nullable(),
  account_created_at:z.string().datetime({offset:true}).optional().nullable(),
  first_successful_transaction_at:z.string().datetime({offset:true}).optional().nullable(),
  identity_valid_from:z.string().datetime({offset:true}).optional().nullable(),
  identity_valid_to:z.string().datetime({offset:true}).optional().nullable(),
  is_first_ever:z.boolean().optional().nullable(), is_reversed:z.boolean().default(false),
  is_refunded:z.boolean().default(false), is_self_transfer:z.boolean().default(false), is_valid:z.boolean().default(true),
  exclusion_reason:z.string().max(300).optional().nullable(),
  fraud_status:z.enum(['UNREVIEWED','UNDER_INVESTIGATION','CONFIRMED','CLEARED']).default('UNREVIEWED'),
  fraud_reference:z.string().max(200).optional().nullable(),
  district:z.string().max(150).optional().nullable(), city:z.string().max(150).optional().nullable(),
  state:z.string().max(150).optional().nullable(), city_tier:z.string().max(50).optional().nullable(),
  device_fingerprint:z.string().max(300).optional().nullable(), vpa:z.string().max(300).optional().nullable(),
}).superRefine((row,ctx)=>{
  if(row.identity_valid_from && row.identity_valid_to && Date.parse(row.identity_valid_to)<=Date.parse(row.identity_valid_from)) {
    ctx.addIssue({code:'custom',message:'identity_valid_to must be later than identity_valid_from.',path:['identity_valid_to']});
  }
});
const spendSchema = z.object({
  spend_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/), media_source:z.string().trim().min(1).max(255),
  campaign:z.string().max(255).optional().nullable(), publisher_id:z.string().max(255).optional().nullable(),
  sub_publisher_id:z.string().max(255).optional().nullable(), amount:z.number().nonnegative().max(1e15),
  currency:z.string().length(3), source_system:z.string().trim().min(1).max(100),
});
const appEventsSchema = z.object({
  appId:z.string().uuid(), captureAllEvents:z.boolean().default(false),
  events:z.array(z.object({
    eventName:z.string().trim().min(1).max(255), eventRole:z.enum(['payable','funnel','lifecycle','other']).default('other'),
    isPayable:z.boolean().default(false),
    retentionDay:z.union([z.literal(1),z.literal(30),z.literal(60)]).nullable().optional(),
    includeRetargeting:z.boolean().default(true), isActive:z.boolean().default(true),
  })).min(1).max(100),
}).superRefine((value,ctx)=>{
  if(!value.events.some(x=>x.isPayable&&x.isActive)) ctx.addIssue({code:'custom',message:'Configure at least one active payable event.',path:['events']});
  const names=value.events.map(x=>x.eventName.toLowerCase());
  if(new Set(names).size!==names.length) ctx.addIssue({code:'custom',message:'Event names must be unique (case-insensitive).',path:['events']});
  const retentionDays=value.events.filter(x=>x.retentionDay!==null&&x.retentionDay!==undefined);
  if(retentionDays.some(x=>!x.isPayable||!x.isActive)) ctx.addIssue({code:'custom',message:'Retention milestone events must be active and payable.',path:['events']});
  if(new Set(retentionDays.map(x=>x.retentionDay)).size!==retentionDays.length) ctx.addIssue({code:'custom',message:'Only one active event can be assigned to each retention day (1, 30 or 60).',path:['events']});
});
const appPolicySchema = z.object({appId:z.string().uuid(),captureAllEvents:z.boolean().optional().default(false),ctitPolicy:z.enum(['flag_only','exclude_flagged'])});
const aiPolicySchema = z.object({aiMode:z.enum(['disabled','private_retrieval','tenant_training']),sharedBenchmarkingOptIn:z.literal(false).default(false)});

function localDate(date = new Date(), timezone = config.timezone) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  const v = Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}
function shiftDate(iso, days) { const d=new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); }
function asyncRoute(handler) { return (req,res,next)=>Promise.resolve(handler(req,res,next)).catch(next); }
function audit(tenantId,userId,action,resourceType=null,resourceId=null,metadata={}) {
  const sql=`INSERT INTO audit_logs(tenant_id,actor_user_id,action,resource_type,resource_id,metadata) VALUES($1,$2,$3,$4,$5,$6)`;
  const values=[tenantId,userId,action,resourceType,resourceId,metadata];
  const write=tenantId ? withTenant(tenantId,client=>client.query(sql,values)) : queryControl(sql,values);
  write.catch(err=>console.error('audit insert failed',err.message));
}
async function selectedApp(req) {
  const requested = req.get('x-app-id') || req.query.appId || req.body?.appId;
  return withTenant(req.tenantId, async client => {
    const result = requested
      ? await client.query('SELECT * FROM apps WHERE id=$1 AND is_active=true',[requested])
      : await client.query('SELECT * FROM apps WHERE is_active=true ORDER BY created_at LIMIT 1');
    return result.rows[0] || null;
  });
}

async function payableEventNamesForApp(tenantId, appRow) {
  const result=await withTenant(tenantId,client=>client.query(`
    SELECT event_name FROM app_event_configs
    WHERE app_id=$1 AND is_active=true AND is_payable=true
    ORDER BY retention_day NULLS LAST,event_name`,[appRow.id]));
  const names=result.rows.map(row=>String(row.event_name||'').trim()).filter(Boolean);
  return names.length ? eventNameVariants(names) : eventNameVariants(PAYTM_GOLD_SIP_EVENTS.map(event=>event.eventName));
}

async function dispatchQueuedSyncIfNeeded(job) {
  if (!job || job.status !== 'queued') {
    return { runner: { mode: config.syncRunner, dispatched: false, reason: 'job_not_queued' }, failed: false };
  }
  const runner = await dispatchGitHubSyncRunner();
  return { runner, failed: runner.mode === 'github_actions' && !runner.dispatched };
}

app.get('/healthz', asyncRoute(async (_req,res)=>{
  await appPool.query('SELECT 1');
  res.json({status:'ok',service:'paytm-bi-api',time:new Date().toISOString()});
}));

app.get('/', (req,res)=>res.sendFile(path.join(req.auth?viewsDir:publicDir,req.auth?'dashboard.html':'login.html')));
app.get('/login', (_req,res)=>res.sendFile(path.join(publicDir,'login.html')));
app.get('/dashboard', (req,res)=>{
  if (!req.auth) return res.redirect('/login');
  res.sendFile(path.join(viewsDir,'dashboard.html'));
});

// Authentication: no public self-registration. Provision users through the bootstrap/admin workflow.
app.post('/api/auth/login', loginLimiter, asyncRoute(async (req,res)=>{
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'INVALID_LOGIN',message:'Enter a valid email and password.'});
  const user = await verifyLogin(parsed.data.email,parsed.data.password);
  if (!user) return res.status(401).json({error:'INVALID_CREDENTIALS',message:'Email or password is incorrect.'});
  await createSession(user.id,req,res);
  audit(null,user.id,'auth.login','user',user.id,{email_domain:user.email.split('@').at(-1)});
  res.json({user:{id:user.id,email:user.email,displayName:user.display_name,isPlatformAdmin:user.is_platform_admin}});
}));

app.get('/api/auth/me', requireAuth, asyncRoute(async (req,res)=>{
  res.json({user:{id:req.auth.id,email:req.auth.email,displayName:req.auth.displayName,isPlatformAdmin:req.auth.isPlatformAdmin},tenants:req.auth.memberships});
}));
app.post('/api/auth/logout', requireAuth, validateCsrf, asyncRoute(async (req,res)=>{
  await revokeSession(req,res); audit(null,req.auth.id,'auth.logout','session',req.auth.sessionId);
  res.json({ok:true});
}));

// Select and validate tenant context. Every business-data query runs inside withTenant(), setting RLS context.
app.use('/api', (req,res,next)=>{
  if (req.path.startsWith('/auth/') || req.path==='/auth/me') return next();
  next();
});
app.use('/api', requireAuth);
app.use('/api', requireTenant);
app.use('/api', (req,res,next)=>{
  if (['POST','PUT','PATCH','DELETE'].includes(req.method) && req.path!=='/auth/login') return validateCsrf(req,res,next);
  next();
});

app.get('/api/tenants', asyncRoute(async (req,res)=>res.json({tenants:req.auth.memberships})));
app.get('/api/apps', asyncRoute(async (req,res)=>{
  const rows=await withTenant(req.tenantId,client=>client.query('SELECT id,app_name,appsflyer_app_id,timezone,payable_event_name,include_retargeting,capture_all_events,ctit_policy,is_active,created_at FROM apps WHERE is_active=true ORDER BY app_name'));
  res.json({apps:rows.rows});
}));

app.post('/api/integrations/appsflyer', mutationLimiter, requireRole('tenant_owner'), asyncRoute(async (req,res)=>{
  const parsed=integrationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'INVALID_INTEGRATION',details:parsed.error.issues.map(i=>({path:i.path,message:i.message}))});
  const {appName,appId,apiToken,timezone,includeRetargeting}=parsed.data;
  const paytmGoldSip=/paytm/i.test(appName);
  if (!paytmGoldSip) return res.status(400).json({error:'PAYTM_ONLY',message:'This standalone dashboard accepts Paytm applications only.'});
  const defaultEvents=PAYTM_GOLD_SIP_EVENTS;
  const legacyFallbackEventName='__MULTIPLE_PAYABLE_EVENTS__';
  const configuredPayableEventNames=defaultEvents.filter(event=>event.isPayable&&event.isActive).map(event=>event.eventName);
  const result=await withTenant(req.tenantId,async client=>{
    const a=await client.query(`INSERT INTO apps(tenant_id,app_name,appsflyer_app_id,timezone,payable_event_name,include_retargeting,capture_all_events)
      VALUES($1,$2,$3,$4,$5,$6,false) ON CONFLICT(tenant_id,appsflyer_app_id) DO UPDATE SET app_name=EXCLUDED.app_name,timezone=EXCLUDED.timezone,payable_event_name=EXCLUDED.payable_event_name,include_retargeting=EXCLUDED.include_retargeting,capture_all_events=false,updated_at=now()
      RETURNING id,app_name,appsflyer_app_id,timezone,payable_event_name,include_retargeting`,[req.tenantId,appName,appId,timezone,legacyFallbackEventName,includeRetargeting]);
    const appRow=a.rows[0];
    await client.query('UPDATE app_event_configs SET is_primary=false,is_active=false,updated_at=now() WHERE app_id=$1',[appRow.id]);
    for(const event of defaultEvents){
      await client.query(`INSERT INTO app_event_configs(tenant_id,app_id,event_name,event_role,is_payable,is_primary,include_retargeting,is_active,retention_day)
        VALUES($1,$2,$3,$4,$5,false,$6,$7,$8) ON CONFLICT(tenant_id,app_id,event_name) DO UPDATE SET
        event_role=EXCLUDED.event_role,is_payable=EXCLUDED.is_payable,is_primary=false,
        include_retargeting=EXCLUDED.include_retargeting,is_active=EXCLUDED.is_active,retention_day=EXCLUDED.retention_day,updated_at=now()`,
        [req.tenantId,appRow.id,event.eventName,event.eventRole,event.isPayable,Boolean(event.includeRetargeting),event.isActive,event.retentionDay??null]);
    }
    const encrypted=encryptSecret(apiToken);
    const fingerprint=sha256(apiToken).slice(0,16);
    await client.query(`INSERT INTO integrations(tenant_id,app_id,provider,encrypted_secret,secret_fingerprint,status)
      VALUES($1,$2,'appsflyer',$3,$4,'configured') ON CONFLICT(tenant_id,app_id,provider) DO UPDATE SET encrypted_secret=EXCLUDED.encrypted_secret,secret_fingerprint=EXCLUDED.secret_fingerprint,status='configured',updated_at=now()`,
      [req.tenantId,appRow.id,encrypted,fingerprint]);
    return appRow;
  });
  audit(req.tenantId,req.auth.id,'integration.appsflyer.configured','app',result.id,{payable_event_names:configuredPayableEventNames,paytm_gold_sip_preset:paytmGoldSip});
  res.status(201).json({app:result,secretStored:true,secretReturned:false,eventPreset:paytmGoldSip?'paytm_gold_sip':null,payableEventNames:configuredPayableEventNames});
}));

app.get('/api/integrations', asyncRoute(async (req,res)=>{
  const result=await withTenant(req.tenantId,client=>client.query(`SELECT a.id AS app_id,a.app_name,a.appsflyer_app_id,a.timezone,a.payable_event_name,a.include_retargeting,a.capture_all_events,a.ctit_policy,
      i.provider,i.status,i.secret_fingerprint,i.last_tested_at,i.last_error_code,i.last_error_at
    FROM apps a LEFT JOIN integrations i ON i.app_id=a.id AND i.tenant_id=a.tenant_id WHERE a.is_active=true ORDER BY a.app_name`));
  res.json({integrations:result.rows});
}));

app.post('/api/integrations/appsflyer/test', mutationLimiter, requireRole('tenant_owner'), asyncRoute(async (req,res)=>{
  const appId=req.body?.appId;
  const data=await withTenant(req.tenantId,client=>client.query(`SELECT a.id,a.appsflyer_app_id,a.timezone,a.payable_event_name,i.encrypted_secret,
      ARRAY(SELECT ec.event_name FROM app_event_configs ec WHERE ec.tenant_id=a.tenant_id AND ec.app_id=a.id
        AND ec.is_active=true AND ec.is_payable=true ORDER BY ec.retention_day NULLS LAST,ec.event_name) AS payable_event_names
    FROM apps a JOIN integrations i ON i.app_id=a.id AND i.tenant_id=a.tenant_id
    WHERE a.id=$1 AND i.provider='appsflyer'`,[appId]));
  const item=data.rows[0];
  if (!item) return res.status(404).json({error:'INTEGRATION_NOT_FOUND'});
  const token=decryptSecret(item.encrypted_secret);
  const day=shiftDate(localDate(new Date(),item.timezone),-1);
  const report=reportDefinitions.find(r=>r.type==='in_app_events');
  // Validate the same event-filtered Pull API request used by the working
  // Apps Script automation, including individual-event fallback on HTTP 400.
  try {
    await streamAppsFlyerReportWithEventFallback({token,appId:item.appsflyer_app_id,tenantId:req.tenantId,report,from:day,to:day,timezone:item.timezone,
      eventNames:eventNameVariants(item.payable_event_names||[]),maxRows:config.maxRows,batchSize:config.appsflyerBatchSize,onBatch:async()=>({inserted:0})});
    await withTenant(req.tenantId,client=>client.query(`UPDATE integrations SET status='connected',last_tested_at=now(),last_error_code=NULL,last_error_at=NULL WHERE app_id=$1 AND provider='appsflyer'`,[item.id]));
    audit(req.tenantId,req.auth.id,'integration.appsflyer.tested','app',item.id,{result:'success'});
    res.json({ok:true,message:'AppsFlyer authentication and report access were verified.'});
  } catch(error) {
    await withTenant(req.tenantId,client=>client.query(`UPDATE integrations SET status='error',last_tested_at=now(),last_error_code=$2,last_error_at=now() WHERE app_id=$1 AND provider='appsflyer'`,[item.id,error.code||'APPSFLYER_TEST_FAILED']));
    audit(req.tenantId,req.auth.id,'integration.appsflyer.tested','app',item.id,{result:'failed',code:error.code||'APPSFLYER_TEST_FAILED'});
    res.status(502).json({error:'APPSFLYER_TEST_FAILED',message:'AppsFlyer test failed. Check the server sync log and report permissions; the token is never returned.'});
  }
}));

app.post('/api/sync/lightweight', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  const appRow=await selectedApp(req);
  if (!appRow) return res.status(404).json({error:'APP_NOT_FOUND',message:'Configure an AppsFlyer app first.'});
  const today=localDate(new Date(),appRow.timezone);
  const dateFrom=String(req.body?.from || '');
  const dateTo=String(req.body?.to || '');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(dateTo)||dateFrom>dateTo||dateTo>today||dateFrom<shiftDate(today,-89))
    return res.status(400).json({error:'INVALID_SYNC_RANGE',message:'Select a valid From and To date within the most recent 90 days before starting the lightweight sync.'});
  const runKey=`lightweight-${crypto.randomUUID()}`;
  const result=await withTenant(req.tenantId,async client=>{
    await client.query('SELECT id FROM apps WHERE id=$1 FOR UPDATE',[appRow.id]);
    const active=await client.query(`SELECT id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at
      FROM sync_jobs WHERE tenant_id=$1 AND app_id=$2 AND status IN ('queued','running')
      ORDER BY queued_at LIMIT 1`,[req.tenantId,appRow.id]);
    if(active.rowCount) return {job:active.rows[0],alreadyActive:true};
    const inserted=await client.query(`INSERT INTO sync_jobs(tenant_id,app_id,job_type,date_from,date_to,run_key,status)
      VALUES($1,$2,'paytm_lightweight_sync',$3,$4,$5,'queued') RETURNING id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at`,
      [req.tenantId,appRow.id,dateFrom,dateTo,runKey]);
    return {job:inserted.rows[0],alreadyActive:false};
  });
  if(!result.alreadyActive) audit(req.tenantId,req.auth.id,'sync.lightweight_requested','sync_job',result.job.id,
    {app_id:appRow.id,date_from:dateFrom,date_to:dateTo,mode:'paytm_lightweight_aggregate_and_payable_events'});
  const dispatch = await dispatchQueuedSyncIfNeeded(result.job);
  if (dispatch.failed) return res.status(503).json({error:'GITHUB_SYNC_DISPATCH_FAILED',message:dispatch.runner.error,job:result.job});
  res.status(202).json({job:result.job,alreadyActive:result.alreadyActive,runner:dispatch.runner,
    message:result.alreadyActive?'A sync is already queued or running for this app.':'Lightweight sync queued: Partners by Date aggregate metrics plus configured In-App Events and Retargeting Events. Raw Installs, organic installs and Protect360 feeds are excluded.'});
}));

app.post('/api/sync/run', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  if (!config.allowFullRawInstallSync) return res.status(403).json({error:'FULL_RAW_SYNC_DISABLED',message:'Full raw Installs and Protect360 sync is disabled for this MVP to control storage and report volume. Use Lightweight sync for Partners by Date and payable events.'});
  const appRow=await selectedApp(req);
  if (!appRow) return res.status(404).json({error:'APP_NOT_FOUND',message:'Configure an AppsFlyer app first.'});
  const today=localDate(new Date(),appRow.timezone);
  const dateFrom=String(req.body?.from || '');
  const dateTo=String(req.body?.to || '');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(dateTo)||dateFrom>dateTo||dateTo>today||dateFrom<shiftDate(today,-89))
    return res.status(400).json({error:'INVALID_SYNC_RANGE',message:'Select a From and To date in the dashboard before starting a sync. The selected range must be valid, not in the future, and within the most recent 90 days.'});
  const runKey=`manual-${crypto.randomUUID()}`;
  const result=await withTenant(req.tenantId,async client=>{
    // Serialize manual clicks per app so repeated clicks cannot queue duplicates.
    await client.query('SELECT id FROM apps WHERE id=$1 FOR UPDATE',[appRow.id]);
    const active=await client.query(`SELECT id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at
      FROM sync_jobs WHERE tenant_id=$1 AND app_id=$2 AND status IN ('queued','running')
      ORDER BY queued_at LIMIT 1`,[req.tenantId,appRow.id]);
    if(active.rowCount) return {job:active.rows[0],alreadyActive:true};
    const inserted=await client.query(`INSERT INTO sync_jobs(tenant_id,app_id,date_from,date_to,run_key,status)
      VALUES($1,$2,$3,$4,$5,'queued') RETURNING id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at`,
      [req.tenantId,appRow.id,dateFrom,dateTo,runKey]);
    return {job:inserted.rows[0],alreadyActive:false};
  });
  if(!result.alreadyActive) audit(req.tenantId,req.auth.id,'sync.requested','sync_job',result.job.id,
    {app_id:appRow.id,date_from:dateFrom,date_to:dateTo,mode:'level_one_attribution_and_protect360'});
  const dispatch = await dispatchQueuedSyncIfNeeded(result.job);
  if (dispatch.failed) return res.status(503).json({error:'GITHUB_SYNC_DISPATCH_FAILED',message:dispatch.runner.error,job:result.job});
  res.status(202).json({job:result.job,alreadyActive:result.alreadyActive,runner:dispatch.runner,
    message:result.alreadyActive?'A sync is already queued or running for this app.':'Sync queued for the selected dates: date-wise partner performance, installs, payable events, organic and Protect360 feeds will be fetched with bounded concurrency.'});
}));

app.post('/api/sync/gold-events', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  const appRow=await selectedApp(req);
  if (!appRow) return res.status(404).json({error:'APP_NOT_FOUND',message:'Configure an AppsFlyer app first.'});
  const today=localDate(new Date(),appRow.timezone);
  const dateFrom=String(req.body?.from || '');
  const dateTo=String(req.body?.to || '');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(dateTo)||dateFrom>dateTo||dateTo>today||dateFrom<shiftDate(today,-89))
    return res.status(400).json({error:'INVALID_SYNC_RANGE',message:'Select a From and To date in the dashboard before syncing Gold SIP events. The selected range must be valid, not in the future, and within the most recent 90 days.'});
  const runKey=`gold-events-${crypto.randomUUID()}`;
  const result=await withTenant(req.tenantId,async client=>{
    await client.query('SELECT id FROM apps WHERE id=$1 FOR UPDATE',[appRow.id]);
    const active=await client.query(`SELECT id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at
      FROM sync_jobs WHERE tenant_id=$1 AND app_id=$2 AND status IN ('queued','running')
      ORDER BY queued_at LIMIT 1`,[req.tenantId,appRow.id]);
    if(active.rowCount) return {job:active.rows[0],alreadyActive:true};
    const inserted=await client.query(`INSERT INTO sync_jobs(tenant_id,app_id,job_type,date_from,date_to,run_key,status)
      VALUES($1,$2,'paytm_gold_event_sync',$3,$4,$5,'queued')
      RETURNING id,status,date_from::text AS date_from,date_to::text AS date_to,queued_at`,
      [req.tenantId,appRow.id,dateFrom,dateTo,runKey]);
    return {job:inserted.rows[0],alreadyActive:false};
  });
  if(!result.alreadyActive) audit(req.tenantId,req.auth.id,'sync.gold_events_requested','sync_job',result.job.id,
    {app_id:appRow.id,date_from:dateFrom,date_to:dateTo,mode:'paytm_lightweight_aggregate_and_payable_events'});
  const dispatch = await dispatchQueuedSyncIfNeeded(result.job);
  if (dispatch.failed) return res.status(503).json({error:'GITHUB_SYNC_DISPATCH_FAILED',message:dispatch.runner.error,job:result.job});
  res.status(202).json({job:result.job,alreadyActive:result.alreadyActive,runner:dispatch.runner,
    message:result.alreadyActive?'A sync is already queued or running for this app.':'Gold SIP event sync queued for the selected dates: only standard In-App Events and Retargeting Events will be fetched.'});
}));

app.post('/api/sync/backfill', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  const appRow=await selectedApp(req);
  if (!appRow) return res.status(404).json({error:'APP_NOT_FOUND',message:'Configure an AppsFlyer app first.'});
  const today=localDate(new Date(),appRow.timezone);
  const from=String(req.body?.from || '');
  const to=String(req.body?.to || '');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today||from<shiftDate(today,-89))
    return res.status(400).json({error:'INVALID_BACKFILL_RANGE',message:'Select a From and To date in the dashboard. Backfill only queues the selected range, within the most recent 90 calendar days.'});
  const chunks=[];
  for(let d=from;d<=to;){const end=shiftDate(d,Math.min(2,Math.floor((new Date(`${to}T00:00:00Z`)-new Date(`${d}T00:00:00Z`))/86400000)));chunks.push([d,end]);d=shiftDate(end,1);}
  const ids=[];
  const activeJob=await withTenant(req.tenantId,async client=>{
    await client.query('SELECT id FROM apps WHERE id=$1 FOR UPDATE',[appRow.id]);
    const active=await client.query(`SELECT id,status,date_from::text AS date_from,date_to::text AS date_to
      FROM sync_jobs WHERE tenant_id=$1 AND app_id=$2 AND status IN ('queued','running')
      ORDER BY queued_at LIMIT 1`,[req.tenantId,appRow.id]);
    if(active.rowCount) return active.rows[0];
    for(const [start,end] of chunks){
      const result=await client.query(`INSERT INTO sync_jobs(tenant_id,app_id,job_type,date_from,date_to,run_key,status)
        VALUES($1,$2,'paytm_lightweight_sync',$3,$4,$5,'queued') RETURNING id`,
        [req.tenantId,appRow.id,start,end,`lightweight-backfill-${crypto.randomUUID()}`]);
      if(result.rows[0]) ids.push(result.rows[0].id);
    }
    return null;
  });
  if(activeJob) return res.status(409).json({error:'SYNC_ALREADY_ACTIVE',message:`A sync is already ${activeJob.status} for ${activeJob.date_from} to ${activeJob.date_to}. Wait for it to finish before queueing another range.`});
  audit(req.tenantId,req.auth.id,'sync.backfill_requested','app',appRow.id,{from,to,chunks:ids.length});
  const dispatch = ids.length ? await dispatchGitHubSyncRunner() : {mode:config.syncRunner,dispatched:false};
  if (dispatch.mode === 'github_actions' && !dispatch.dispatched) {
    return res.status(503).json({error:'GITHUB_SYNC_DISPATCH_FAILED',message:dispatch.error,queuedJobs:ids.length,from,to});
  }
  res.status(202).json({queuedJobs:ids.length,from,to,runner:dispatch,message:'Manual lightweight backfill queued only for the selected date range, in three-day windows (Partners by Date + payable events; no raw Installs).'});
}));

app.get('/api/sync/jobs', asyncRoute(async (req,res)=>{
  const appId=req.query.appId||null;
  const rows=await withTenant(req.tenantId,client=>client.query(`SELECT id,app_id,job_type,status,date_from::text AS date_from,date_to::text AS date_to,attempts,queued_at,started_at,finished_at,rows_fetched,rows_inserted,error_code,error_message
    FROM sync_jobs WHERE ($1::uuid IS NULL OR app_id=$1) ORDER BY queued_at DESC LIMIT 30`,[appId]));
  res.json({jobs:rows.rows});
}));

app.get('/api/dashboard/cohorts', asyncRoute(async (req,res)=>{
  const appRow=await selectedApp(req);
  if (!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=req.query.from || shiftDate(today,-364);
  const to=req.query.to || today;
  const fromValid=/^\d{4}-\d{2}-\d{2}$/.test(from),toValid=/^\d{4}-\d{2}-\d{2}$/.test(to);
  if (!fromValid||!toValid||from>to||to>today) return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const eventNames=await payableEventNamesForApp(req.tenantId,appRow);
  const [rows,availability]=await Promise.all([
    getCohorts({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames,ctitPolicy:appRow.ctit_policy,source:req.query.source,oem:req.query.oem,state:req.query.state,platform:req.query.platform,search:req.query.search}),
    getDataAvailability({tenantId:req.tenantId,appId:appRow.id,eventNames,ctitPolicy:appRow.ctit_policy}),
  ]);
  res.json({rows,meta:{app:{id:appRow.id,name:appRow.app_name,appsflyerAppId:appRow.appsflyer_app_id},eventNames,from,to,availability,source:'live_warehouse'}});
}));

app.get('/api/dashboard/level-one',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=req.query.from||shiftDate(today,-29),to=req.query.to||today;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const eventNames=await payableEventNamesForApp(req.tenantId,appRow);
  const data=await getLevelOneAttribution({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames,sourceFilter:req.query.source||'',oemFilter:req.query.oem||'',stateFilter:req.query.state||'',platformFilter:req.query.platform||'',searchFilter:req.query.search||''});
  res.json({data,meta:{from,to,app:{id:appRow.id,name:appRow.app_name},eventNames}});
}));

app.get('/api/dashboard/fraud',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=String(req.query.from||''),to=String(req.query.to||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const eventNames=await payableEventNamesForApp(req.tenantId,appRow);
  const data=await getFraudIntelligence({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames,source:req.query.source,oem:req.query.oem,state:req.query.state,platform:req.query.platform,search:req.query.search});
  res.json({data,meta:{from,to,eventNames,app:{id:appRow.id,name:appRow.app_name}}});
}));

app.get('/api/schema', asyncRoute(async (req,res)=>{
  const result=await withTenant(req.tenantId,client=>client.query('SELECT id,display_name,business_definition,formula,source_systems,grain,status FROM metric_registry ORDER BY id'));
  const appRow=await selectedApp(req);
  res.json({metrics:result.rows,payableEventNames:appRow?await payableEventNamesForApp(req.tenantId,appRow):[]});
}));

// Paytm backend transaction import contract. Direct identifiers are HMACed before storage.
app.post('/api/backend/transactions/bulk', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  const rows=req.body?.rows;
  const appId=req.body?.appId;
  if (!Array.isArray(rows)||rows.length===0||rows.length>5000) return res.status(400).json({error:'INVALID_BATCH',message:'Provide 1–5,000 transaction rows.'});
  const parsed=[];
  for(let i=0;i<rows.length;i++){
    const v=transactionSchema.safeParse(rows[i]);
    if(!v.success) return res.status(400).json({error:'INVALID_TRANSACTION_ROW',row:i+1,details:v.error.issues.map(x=>({path:x.path,message:x.message}))});
    parsed.push(v.data);
  }
  let upserted=0,profilesUpserted=0,blacklistAdded=0;
  await withTenant(req.tenantId,async client=>{
    const appCheck=await client.query('SELECT id FROM apps WHERE id=$1 AND is_active=true',[appId]);
    if(!appCheck.rowCount) throw Object.assign(new Error('APP_NOT_FOUND'),{status:404,code:'APP_NOT_FOUND'});
    for(const row of parsed){
      const transactionHash=hmacIdentifier(row.transaction_id,req.tenantId);
      const userHash=hmacIdentifier(row.user_key,req.tenantId);
      const afHash=hmacIdentifier(row.appsflyer_id,req.tenantId);
      const cuidHash=hmacIdentifier(row.customer_user_id,req.tenantId);
      const deviceHash=hmacIdentifier(row.device_fingerprint,req.tenantId);
      const vpaHash=hmacIdentifier(row.vpa,req.tenantId);
      const rowHash=hmacIdentifier(JSON.stringify(row),req.tenantId);
      const transactionCategory=(row.transaction_category||row.transaction_type||'').trim().toUpperCase()||null;
      const isRefunded=row.is_refunded || row.status==='REFUNDED';
      const isReversed=row.is_reversed || row.status==='REVERSED';
      const isSelfTransfer=row.is_self_transfer || transactionCategory==='SELF_TRANSFER';
      const isValid=row.is_valid && !isRefunded && !isReversed && !isSelfTransfer && row.status==='SUCCESS';
      const fraudStatus=row.fraud_status.toLowerCase();
      const out=await client.query(`INSERT INTO backend_transactions(
        tenant_id,app_id,transaction_ref_hash,user_key_hash,appsflyer_id_hash,customer_user_id_hash,event_at,status,amount,currency,
        transaction_type,is_first_ever,is_reversed,source_row_hash,customer_type,account_created_at,first_successful_transaction_at,
        transaction_category,product_id,is_refunded,is_self_transfer,is_valid,exclusion_reason,fraud_status,district,city,state,city_tier,
        device_fingerprint_hash,vpa_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)
        ON CONFLICT(tenant_id,app_id,transaction_ref_hash) DO UPDATE SET
          user_key_hash=EXCLUDED.user_key_hash,appsflyer_id_hash=EXCLUDED.appsflyer_id_hash,customer_user_id_hash=EXCLUDED.customer_user_id_hash,
          event_at=EXCLUDED.event_at,status=EXCLUDED.status,amount=EXCLUDED.amount,currency=EXCLUDED.currency,transaction_type=EXCLUDED.transaction_type,
          is_first_ever=EXCLUDED.is_first_ever,is_reversed=EXCLUDED.is_reversed,source_row_hash=EXCLUDED.source_row_hash,
          customer_type=EXCLUDED.customer_type,account_created_at=EXCLUDED.account_created_at,
          first_successful_transaction_at=EXCLUDED.first_successful_transaction_at,transaction_category=EXCLUDED.transaction_category,
          product_id=EXCLUDED.product_id,is_refunded=EXCLUDED.is_refunded,is_self_transfer=EXCLUDED.is_self_transfer,
          is_valid=EXCLUDED.is_valid,exclusion_reason=EXCLUDED.exclusion_reason,fraud_status=EXCLUDED.fraud_status,
          district=EXCLUDED.district,city=EXCLUDED.city,state=EXCLUDED.state,city_tier=EXCLUDED.city_tier,
          device_fingerprint_hash=EXCLUDED.device_fingerprint_hash,vpa_hash=EXCLUDED.vpa_hash
        RETURNING id`,[
          req.tenantId,appId,transactionHash,userHash,afHash,cuidHash,row.event_time,row.status,row.amount,row.currency?.toUpperCase()||null,
          row.transaction_type,row.is_first_ever,isReversed,rowHash,row.customer_type||null,row.account_created_at||null,
          row.first_successful_transaction_at||null,transactionCategory,row.product_id||null,isRefunded,isSelfTransfer,isValid,
          row.exclusion_reason||(!isValid?'Excluded by transaction validity rules':null),fraudStatus,row.district||null,row.city||null,row.state||null,
          row.city_tier||null,deviceHash,vpaHash
        ]);
      if(out.rowCount) upserted++;
      if(afHash||cuidHash){
        // A historical backend import must not create an identity link that starts only today.
        // Prefer an explicit validity window; otherwise use account creation / first payment /
        // transaction time as a conservative effective start. A supplied end time closes it.
        const identityValidFrom=row.identity_valid_from||row.account_created_at||row.first_successful_transaction_at||row.event_time;
        const identityValidTo=row.identity_valid_to||null;
        await client.query(`INSERT INTO identity_links(
            tenant_id,app_id,appsflyer_id_hash,customer_user_id_hash,user_key_hash,valid_from,valid_to,source)
          VALUES($1,$2,$3,$4,$5,$6,$7,'backend_transaction_import')
          ON CONFLICT (tenant_id,app_id,(COALESCE(appsflyer_id_hash,'')),(COALESCE(customer_user_id_hash,'')),user_key_hash)
          DO UPDATE SET
            valid_from=LEAST(identity_links.valid_from,EXCLUDED.valid_from),
            valid_to=CASE WHEN $8::boolean THEN
              CASE WHEN identity_links.valid_to IS NULL OR EXCLUDED.valid_to IS NULL THEN NULL
                ELSE GREATEST(identity_links.valid_to,EXCLUDED.valid_to) END
              ELSE identity_links.valid_to END`,
          [req.tenantId,appId,afHash,cuidHash,userHash,identityValidFrom,identityValidTo,
            Boolean(row.identity_valid_from || row.identity_valid_to)]);
      }
      const profile=await client.query(`INSERT INTO customer_profiles(tenant_id,app_id,user_key_hash,appsflyer_id_hash,customer_user_id_hash,
          account_created_at,customer_type,first_successful_transaction_at,fraud_status,fraud_reference,district,city,state,city_tier,
          device_fingerprint_hash,vpa_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT(tenant_id,app_id,user_key_hash) DO UPDATE SET
          appsflyer_id_hash=COALESCE(EXCLUDED.appsflyer_id_hash,customer_profiles.appsflyer_id_hash),
          customer_user_id_hash=COALESCE(EXCLUDED.customer_user_id_hash,customer_profiles.customer_user_id_hash),
          account_created_at=COALESCE(EXCLUDED.account_created_at,customer_profiles.account_created_at),
          customer_type=COALESCE(EXCLUDED.customer_type,customer_profiles.customer_type),
          first_successful_transaction_at=COALESCE(EXCLUDED.first_successful_transaction_at,customer_profiles.first_successful_transaction_at),
          fraud_status=CASE WHEN EXCLUDED.fraud_status='confirmed' THEN 'confirmed' WHEN EXCLUDED.fraud_status='cleared' THEN 'cleared' ELSE customer_profiles.fraud_status END,
          fraud_reference=COALESCE(EXCLUDED.fraud_reference,customer_profiles.fraud_reference),
          district=COALESCE(EXCLUDED.district,customer_profiles.district),city=COALESCE(EXCLUDED.city,customer_profiles.city),
          state=COALESCE(EXCLUDED.state,customer_profiles.state),city_tier=COALESCE(EXCLUDED.city_tier,customer_profiles.city_tier),
          device_fingerprint_hash=COALESCE(EXCLUDED.device_fingerprint_hash,customer_profiles.device_fingerprint_hash),
          vpa_hash=COALESCE(EXCLUDED.vpa_hash,customer_profiles.vpa_hash),updated_at=now() RETURNING id`,[
            req.tenantId,appId,userHash,afHash,cuidHash,row.account_created_at||null,row.customer_type||null,
            row.first_successful_transaction_at||null,fraudStatus,row.fraud_reference||null,row.district||null,row.city||null,
            row.state||null,row.city_tier||null,deviceHash,vpaHash
          ]);
      if(profile.rowCount) profilesUpserted++;
      if(fraudStatus==='confirmed'){
        for(const [identityType,valueHash] of [['device',deviceHash],['vpa',vpaHash],['user',userHash]]){
          if(!valueHash) continue;
          const added=await client.query(`INSERT INTO fraud_blacklist(tenant_id,identity_type,value_hash,reason,source)
            VALUES($1,$2,$3,COALESCE($4,'Confirmed backend fraud feedback'),'backend_feedback')
            ON CONFLICT(tenant_id,identity_type,value_hash) DO UPDATE SET status='active',cleared_at=NULL,reason=EXCLUDED.reason
            RETURNING id`,[req.tenantId,identityType,valueHash,row.exclusion_reason||row.fraud_reference||null]);
          if(added.rowCount) blacklistAdded++;
        }
      }
    }
  });
  audit(req.tenantId,req.auth.id,'backend.transactions.imported','app',appId,{rows:parsed.length,upserted,profilesUpserted,blacklistAdded});
  res.status(202).json({received:parsed.length,upserted,profilesUpserted,blacklistAdded,identifiersStoredAsHmac:true});
}));

app.post('/api/backend/spend/bulk', mutationLimiter, requireRole('tenant_owner','analyst'), asyncRoute(async (req,res)=>{
  const appId=req.body?.appId,rows=req.body?.rows;
  if(!Array.isArray(rows)||rows.length<1||rows.length>5000) return res.status(400).json({error:'INVALID_BATCH',message:'Provide 1–5,000 spend rows.'});
  const parsed=[];
  for(let i=0;i<rows.length;i++){
    const v=spendSchema.safeParse(rows[i]);
    if(!v.success) return res.status(400).json({error:'INVALID_SPEND_ROW',row:i+1,details:v.error.issues.map(x=>({path:x.path,message:x.message}))});
    parsed.push(v.data);
  }
  let upserted=0;
  await withTenant(req.tenantId,async client=>{
    const check=await client.query('SELECT id FROM apps WHERE id=$1 AND is_active=true',[appId]);
    if(!check.rowCount) throw Object.assign(new Error('APP_NOT_FOUND'),{status:404,code:'APP_NOT_FOUND'});
    for(const row of parsed){
      const sourceRowHash=hmacIdentifier(JSON.stringify(row),req.tenantId);
      const result=await client.query(`INSERT INTO marketing_spend(tenant_id,app_id,spend_date,media_source,campaign,publisher_id,sub_publisher_id,amount,currency,source_system,source_row_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT(tenant_id,app_id,source_system,source_row_hash) DO UPDATE SET
          spend_date=EXCLUDED.spend_date,media_source=EXCLUDED.media_source,campaign=EXCLUDED.campaign,
          publisher_id=EXCLUDED.publisher_id,sub_publisher_id=EXCLUDED.sub_publisher_id,amount=EXCLUDED.amount,currency=EXCLUDED.currency
        RETURNING id`,[req.tenantId,appId,row.spend_date,row.media_source,row.campaign||null,row.publisher_id||null,
          row.sub_publisher_id||null,row.amount,row.currency.toUpperCase(),row.source_system,sourceRowHash]);
      upserted+=result.rowCount;
    }
  });
  audit(req.tenantId,req.auth.id,'backend.spend.imported','app',appId,{rows:parsed.length,upserted});
  res.status(202).json({received:parsed.length,upserted});
}));

app.get('/api/fraud/blacklist',asyncRoute(async(req,res)=>{
  const result=await withTenant(req.tenantId,client=>client.query(`SELECT id,identity_type,reason,source,status,created_at,cleared_at
    FROM fraud_blacklist WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 500`,[req.tenantId]));
  res.json({items:result.rows});
}));

app.post('/api/fraud/blacklist/:id/clear',mutationLimiter,requireRole('tenant_owner'),asyncRoute(async(req,res)=>{
  const result=await withTenant(req.tenantId,async client=>{
    const item=await client.query(`UPDATE fraud_blacklist SET status='cleared',cleared_at=now()
      WHERE id=$1 AND tenant_id=$2 RETURNING id,identity_type,value_hash,status,cleared_at`,[req.params.id,req.tenantId]);
    if(!item.rowCount) return item;
    const row=item.rows[0];
    if(row.identity_type==='user'){
      await client.query(`UPDATE customer_profiles SET fraud_status='cleared',updated_at=now() WHERE tenant_id=$1 AND user_key_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
      await client.query(`UPDATE backend_transactions SET fraud_status='cleared' WHERE tenant_id=$1 AND user_key_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
    }else if(row.identity_type==='device'){
      await client.query(`UPDATE customer_profiles SET fraud_status='cleared',updated_at=now() WHERE tenant_id=$1 AND device_fingerprint_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
      await client.query(`UPDATE backend_transactions SET fraud_status='cleared' WHERE tenant_id=$1 AND device_fingerprint_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
    }else if(row.identity_type==='vpa'){
      await client.query(`UPDATE customer_profiles SET fraud_status='cleared',updated_at=now() WHERE tenant_id=$1 AND vpa_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
      await client.query(`UPDATE backend_transactions SET fraud_status='cleared' WHERE tenant_id=$1 AND vpa_hash=$2 AND fraud_status='confirmed'`,[req.tenantId,row.value_hash]);
    }
    return item;
  });
  if(!result.rowCount) return res.status(404).json({error:'BLACKLIST_RECORD_NOT_FOUND'});
  audit(req.tenantId,req.auth.id,'fraud.blacklist.cleared','fraud_blacklist',req.params.id);
  res.json({item:result.rows[0]});
}));

app.get('/api/apps/events',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_FOUND'});
  const rows=await withTenant(req.tenantId,client=>client.query(`SELECT event_name,event_role,is_payable,include_retargeting,is_active,retention_day
    FROM app_event_configs WHERE app_id=$1 ORDER BY retention_day NULLS LAST,event_name`,[appRow.id]));
  res.json({events:rows.rows,captureAllEvents:false,ctitPolicy:appRow.ctit_policy,payableEventNames:rows.rows.filter(row=>row.is_active&&row.is_payable).map(row=>row.event_name)});
}));

app.put('/api/apps/events',mutationLimiter,requireRole('tenant_owner'),asyncRoute(async(req,res)=>{
  const parsed=appEventsSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:'INVALID_EVENT_CONFIGURATION',details:parsed.error.issues.map(x=>({path:x.path,message:x.message}))});
  const appRow=await withTenant(req.tenantId,client=>client.query('SELECT id FROM apps WHERE id=$1 AND is_active=true',[parsed.data.appId]));
  if(!appRow.rowCount) return res.status(404).json({error:'APP_NOT_FOUND'});
  const activePayableEvents=parsed.data.events.filter(x=>x.isPayable&&x.isActive);
  const payableEventNames=activePayableEvents.map(x=>x.eventName);
  const legacyFallbackEventName='__MULTIPLE_PAYABLE_EVENTS__';
  await withTenant(req.tenantId,async client=>{
    await client.query('UPDATE app_event_configs SET is_primary=false,is_active=false,updated_at=now() WHERE app_id=$1',[parsed.data.appId]);
    for(const event of parsed.data.events){
      await client.query(`INSERT INTO app_event_configs(tenant_id,app_id,event_name,event_role,is_payable,is_primary,include_retargeting,is_active,retention_day)
        VALUES($1,$2,$3,$4,$5,false,$6,$7,$8) ON CONFLICT(tenant_id,app_id,event_name) DO UPDATE SET
        event_role=EXCLUDED.event_role,is_payable=EXCLUDED.is_payable,is_primary=false,
        include_retargeting=EXCLUDED.include_retargeting,is_active=EXCLUDED.is_active,retention_day=EXCLUDED.retention_day,updated_at=now()`,
        [req.tenantId,parsed.data.appId,event.eventName,event.eventRole,event.isPayable,event.includeRetargeting,event.isActive,event.retentionDay??null]);
    }
    await client.query(`UPDATE apps SET payable_event_name=$2,capture_all_events=$3,updated_at=now() WHERE id=$1`,
      [parsed.data.appId,legacyFallbackEventName,false]);
  });
  audit(req.tenantId,req.auth.id,'app.events.updated','app',parsed.data.appId,{event_count:parsed.data.events.length,payable_event_names:payableEventNames,capture_all_events:false});
  res.json({ok:true,payableEventNames,captureAllEvents:false});
}));

app.put('/api/apps/policy',mutationLimiter,requireRole('tenant_owner'),asyncRoute(async(req,res)=>{
  const parsed=appPolicySchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:'INVALID_APP_POLICY'});
  const result=await withTenant(req.tenantId,client=>client.query(`UPDATE apps SET capture_all_events=false,ctit_policy=$2,updated_at=now()
    WHERE id=$1 AND is_active=true RETURNING id,capture_all_events,ctit_policy`,[parsed.data.appId,parsed.data.ctitPolicy]));
  if(!result.rowCount) return res.status(404).json({error:'APP_NOT_FOUND'});
  audit(req.tenantId,req.auth.id,'app.policy.updated','app',parsed.data.appId,parsed.data);
  res.json({app:result.rows[0]});
}));

app.get('/api/dashboard/payable-events',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=String(req.query.from||''),to=String(req.query.to||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE',message:'Choose a valid From and To date. Payable-event results are always scoped to the selected reporting window.'});
  const data=await getPayableEventAnalytics({
    tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,
    campaignName:config.paytmCampaignName,
    filters:{source:req.query.source,state:req.query.state,oem:req.query.oem,platform:req.query.platform,search:req.query.search},
  });
  res.json({data,meta:{from,to,campaignName:config.paytmCampaignName,app:{id:appRow.id,name:appRow.app_name}}});
}));

app.get('/api/dashboard/intelligence',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=req.query.from||shiftDate(today,-364),to=req.query.to||today;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today) return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const eventNames=await payableEventNamesForApp(req.tenantId,appRow);
  const data=await getQualityIntelligence({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames,ctitPolicy:appRow.ctit_policy});
  res.json({data,meta:{from,to,app:{id:appRow.id,name:appRow.app_name},eventNames}});
}));

app.get('/api/dashboard/retention',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=req.query.from||shiftDate(today,-364),to=req.query.to||today;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const data=await getRetentionMilestones({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone});
  res.json({data,meta:{from,to,app:{id:appRow.id,name:appRow.app_name}}});
}));

app.get('/api/dashboard/events',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone),from=req.query.from||shiftDate(today,-29),to=req.query.to||today;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today) return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const rows=await getEventExplorer({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone});
  res.json({rows,meta:{from,to,eventCount:rows.length}});
}));

app.get('/api/data/raw-records',asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=String(req.query.from||shiftDate(today,-29)),to=String(req.query.to||today);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const supported=new Set(['installs','organic_installs','in_app_events','organic_in_app_events','retargeting_installs','retargeting_events',
    'p360_blocked_installs','p360_post_attribution_installs','p360_blocked_events','p360_post_attribution_events']);
  const reportType=String(req.query.reportType||'').trim();
  if(reportType&&!supported.has(reportType)) return res.status(400).json({error:'INVALID_REPORT_TYPE'});
  const search=String(req.query.search||'').trim().slice(0,120);
  const page=Math.max(1,Math.min(10000,Number.parseInt(req.query.page||'1',10)||1));
  const pageSize=Math.max(10,Math.min(200,Number.parseInt(req.query.pageSize||'100',10)||100));
  const values=[appRow.id,from,to,appRow.timezone];
  const where=[`tenant_id=current_setting('app.tenant_id')::uuid`,`app_id=$1`,
    `((CASE WHEN report_type IN ('installs','organic_installs','retargeting_installs','p360_blocked_installs','p360_post_attribution_installs')
      THEN COALESCE(install_at,occurred_at,detection_at) ELSE COALESCE(occurred_at,detection_at,install_at) END AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date)`];
  if(reportType){values.push(reportType);where.push(`report_type=$${values.length}`);}
  if(search){values.push(`%${search.replace(/[\\%_]/g,'\\$&')}%`);const n=values.length;
    where.push(`(COALESCE(event_name,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(media_source,'') ILIKE $${n} ESCAPE '\\' OR\n      COALESCE(campaign,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(publisher_id,'') ILIKE $${n} ESCAPE '\\' OR\n      COALESCE(sub_publisher_id,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(device_model,'') ILIKE $${n} ESCAPE '\\' OR\n      COALESCE(region,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(city,'') ILIKE $${n} ESCAPE '\\' OR\n      COALESCE(district,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(rejected_reason,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(valid_contributor,'') ILIKE $${n} ESCAPE '\\')`);
  }
  const filter=where.join(' AND ');
  const data=await withTenant(req.tenantId,async client=>{
    const count=await client.query(`SELECT COUNT(*)::int AS total FROM raw_records WHERE ${filter}`,values);
    const dataValues=[...values,pageSize,(page-1)*pageSize];
    const rows=await client.query(`SELECT id,report_type,event_name,occurred_at,install_at,detection_at,
      media_source AS source,campaign,publisher_id AS publisher,sub_publisher_id AS sub_publisher,
      LEFT(COALESCE(appsflyer_id_hash,customer_user_id_hash),12) AS user_ref,
      device_model,platform,os_version,region AS state,district,city,ctit_seconds,event_revenue,event_revenue_currency AS currency,
      rejected_reason,valid_contributor FROM raw_records WHERE ${filter}
      ORDER BY CASE WHEN report_type IN ('installs','organic_installs','retargeting_installs','p360_blocked_installs','p360_post_attribution_installs')
        THEN COALESCE(install_at,occurred_at,detection_at) ELSE COALESCE(occurred_at,detection_at,install_at) END DESC NULLS LAST,id DESC
      LIMIT $${dataValues.length-1} OFFSET $${dataValues.length}`,dataValues);
    return {items:rows.rows,total:Number(count.rows[0].total)};
  });
  res.json({items:data.items,meta:{page,pageSize,total:data.total,pages:Math.ceil(data.total/pageSize),from,to,reportType:reportType||null,search:search||null}});
}));

// Export only the minimised warehouse projection. Direct identifiers and raw Event Value
// are never included; user_ref is a short prefix of a tenant-scoped HMAC.
app.get('/api/data/raw-records/export.csv',requireRole('tenant_owner','analyst'),asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone);
  const from=String(req.query.from||shiftDate(today,-29)),to=String(req.query.to||today);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const reportType=String(req.query.reportType||'').trim();
  const supported=new Set(['installs','organic_installs','in_app_events','organic_in_app_events','retargeting_installs','retargeting_events',
    'p360_blocked_installs','p360_post_attribution_installs','p360_blocked_events','p360_post_attribution_events']);
  if(reportType&&!supported.has(reportType)) return res.status(400).json({error:'INVALID_REPORT_TYPE'});
  const search=String(req.query.search||'').trim().slice(0,120);
  const limit=Math.max(100,Math.min(50000,Number.parseInt(req.query.limit||'20000',10)||20000));
  const values=[appRow.id,from,to,appRow.timezone];
  const where=[`tenant_id=current_setting('app.tenant_id')::uuid`,`app_id=$1`,
    `((CASE WHEN report_type IN ('installs','organic_installs','retargeting_installs','p360_blocked_installs','p360_post_attribution_installs')
      THEN COALESCE(install_at,occurred_at,detection_at) ELSE COALESCE(occurred_at,detection_at,install_at) END AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date)`];
  if(reportType){values.push(reportType);where.push(`report_type=$${values.length}`);}
  if(search){values.push(`%${search.replace(/[\\%_]/g,'\\$&')}%`);const n=values.length;
    where.push(`(COALESCE(event_name,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(media_source,'') ILIKE $${n} ESCAPE '\\' OR
      COALESCE(campaign,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(publisher_id,'') ILIKE $${n} ESCAPE '\\' OR
      COALESCE(sub_publisher_id,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(device_model,'') ILIKE $${n} ESCAPE '\\' OR
      COALESCE(region,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(city,'') ILIKE $${n} ESCAPE '\\' OR
      COALESCE(district,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(rejected_reason,'') ILIKE $${n} ESCAPE '\\' OR COALESCE(valid_contributor,'') ILIKE $${n} ESCAPE '\\')`);
  }
  const exportResult=await withTenant(req.tenantId,client=>client.query(`SELECT
      COALESCE(install_at,occurred_at,detection_at) AS install_or_event_time,report_type,event_name,occurred_at,detection_at,
      media_source,campaign,publisher_id,sub_publisher_id,LEFT(COALESCE(appsflyer_id_hash,customer_user_id_hash),12) AS user_ref,
      device_brand,device_model,platform,os_version,region AS state,district,city,city_tier,device_category,device_price_band,
      ctit_seconds,event_revenue,event_revenue_currency,rejected_reason,rejected_sub_reason,valid_contributor
    FROM raw_records WHERE ${where.join(' AND ')}
    ORDER BY COALESCE(occurred_at,detection_at,install_at) DESC NULLS LAST,id DESC LIMIT $${values.length+1}`,[...values,limit+1]));
  const truncated=exportResult.rows.length>limit;
  const selected=exportResult.rows.slice(0,limit);
  const headers=['install_or_event_time','report_type','event_name','occurred_at','detection_at','media_source','campaign','publisher_id','sub_publisher_id','pseudonymous_user_ref',
    'device_brand','device_model','platform','os_version','state','district','city','city_tier','device_category','device_price_band','ctit_seconds','event_revenue','event_revenue_currency','rejected_reason','rejected_sub_reason','valid_contributor'];
  const numericColumns=new Set(['ctit_seconds','event_revenue']);
  const rows=selected.map(row=>headers.map(key=>{
    const value=row[key==='pseudonymous_user_ref'?'user_ref':key];
    if(numericColumns.has(key)&&value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))) return Number(value);
    return value;
  }));
  const file=csvDocument(headers,rows);
  const filename=`paytm-raw-records-${appRow.appsflyer_app_id}-${from}-to-${to}.csv`.replace(/[^a-zA-Z0-9._-]/g,'_');
  res.set({ 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':`attachment; filename=\"${filename}\"`,
    'Cache-Control':'no-store','X-Export-Row-Count':String(selected.length),'X-Export-Truncated':String(truncated) });
  res.send(file);
}));

// Curated tenant-scoped aggregate context for a separately configured LLM service.
// This route never returns raw identifiers, raw event payloads, or unrestricted SQL access.
app.get('/api/ai/context',requireRole('tenant_owner','analyst'),asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const policyResult=await withTenant(req.tenantId,client=>client.query(
    `SELECT ai_mode,shared_benchmarking_opt_in FROM tenant_ai_policies WHERE tenant_id=$1`,[req.tenantId]
  ));
  const aiMode=policyResult.rows[0]?.ai_mode||'disabled';
  if(aiMode==='disabled') return res.status(403).json({error:'AI_POLICY_DISABLED',message:'A tenant owner must enable an AI mode before requesting analytics context.'});
  const today=localDate(new Date(),appRow.timezone),from=String(req.query.from||shiftDate(today,-29)),to=String(req.query.to||today);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today)
    return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const [intelligence,events,freshness,metrics]=await Promise.all([
    getQualityIntelligence({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames:await payableEventNamesForApp(req.tenantId,appRow),ctitPolicy:appRow.ctit_policy}),
    getEventExplorer({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone}),
    withTenant(req.tenantId,client=>client.query(`SELECT report_type,MAX(created_at) FILTER(WHERE status='succeeded') AS last_success,
      SUM(rows_inserted) FILTER(WHERE status='succeeded')::bigint AS inserted_rows
      FROM sync_logs WHERE app_id=$1 AND date_from<=$2::date AND date_to>=$3::date
      GROUP BY report_type ORDER BY report_type`,[appRow.id,to,from])),
    withTenant(req.tenantId,client=>client.query(`SELECT id,display_name,business_definition,formula,status FROM metric_registry ORDER BY id`)),
  ]);
  res.json({schemaVersion:1,generatedAt:new Date().toISOString(),tenantScope:'server_verified',aiMode,
    sharedBenchmarkingOptIn:false,app:{name:appRow.app_name,appsflyerAppId:appRow.appsflyer_app_id,timezone:appRow.timezone,payableEvents:await payableEventNamesForApp(req.tenantId,appRow)},
    period:{from,to},metricDefinitions:metrics.rows,dataFreshness:freshness.rows,
    aggregates:{sourceQuality:intelligence.sourceQuality.slice(0,1000),segmentQuality:intelligence.segmentQuality.slice(0,1000),
      acquisitionDimensions:intelligence.dimensions.slice(0,1000),transactionMix:intelligence.transactionMix.slice(0,1000),
      eventSummary:events.slice(0,2000),fraudBlacklistCounts:intelligence.blacklist,spend:intelligence.spend},
    interpretation:{qau:'Provisional backend-validated first-ever payer under the tenant-selected validity and CTIT policy.',
      retention:'30-day repeat retention is separate from D30/D90/D180 checkpoint metrics.',
      limitations:['No app-open/session retention without an activity feed.','Currency conversion is not applied; transaction value is INR-only.','Merchant/P2P classification depends on the approved category dictionary.','No shared cross-tenant training or benchmarking is enabled.']}});
}));

app.get('/api/ai/policy',asyncRoute(async(req,res)=>{
  const result=await withTenant(req.tenantId,async client=>{
    await client.query('INSERT INTO tenant_ai_policies(tenant_id) VALUES($1) ON CONFLICT DO NOTHING',[req.tenantId]);
    return client.query(`SELECT ai_mode,shared_benchmarking_opt_in,approved_at,updated_at FROM tenant_ai_policies WHERE tenant_id=$1`,[req.tenantId]);
  });
  res.json({policy:result.rows[0]});
}));

app.put('/api/ai/policy',mutationLimiter,requireRole('tenant_owner'),asyncRoute(async(req,res)=>{
  const parsed=aiPolicySchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:'INVALID_AI_POLICY'});
  const result=await withTenant(req.tenantId,client=>client.query(`INSERT INTO tenant_ai_policies(tenant_id,ai_mode,shared_benchmarking_opt_in,approved_at,approved_by,updated_at)
    VALUES($1,$2,false,CASE WHEN $2='disabled' THEN NULL ELSE now() END,CASE WHEN $2='disabled' THEN NULL ELSE $3::uuid END,now())
    ON CONFLICT(tenant_id) DO UPDATE SET ai_mode=EXCLUDED.ai_mode,shared_benchmarking_opt_in=false,
      approved_at=EXCLUDED.approved_at,approved_by=EXCLUDED.approved_by,updated_at=now()
    RETURNING ai_mode,shared_benchmarking_opt_in,approved_at,updated_at`,[req.tenantId,parsed.data.aiMode,req.auth.id]));
  audit(req.tenantId,req.auth.id,'ai.policy.updated','tenant',req.tenantId,{ai_mode:parsed.data.aiMode,shared_benchmarking_opt_in:false});
  res.json({policy:result.rows[0]});
}));

app.post('/api/ai/snapshots/build',mutationLimiter,requireRole('tenant_owner'),asyncRoute(async(req,res)=>{
  const appRow=await selectedApp(req);
  if(!appRow) return res.status(404).json({error:'APP_NOT_CONFIGURED'});
  const today=localDate(new Date(),appRow.timezone),from=req.body?.from||shiftDate(today,-29),to=req.body?.to||today;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||to>today) return res.status(400).json({error:'INVALID_DATE_RANGE'});
  const aiPolicy=await withTenant(req.tenantId,client=>client.query(`SELECT ai_mode FROM tenant_ai_policies WHERE tenant_id=$1`,[req.tenantId]));
  if(aiPolicy.rows[0]?.ai_mode!=='tenant_training') return res.status(409).json({error:'TENANT_TRAINING_NOT_ENABLED',message:'Select and save Tenant-authorised training before creating training snapshots.'});
  const eventNames=await payableEventNamesForApp(req.tenantId,appRow);
  const intelligence=await getQualityIntelligence({tenantId:req.tenantId,appId:appRow.id,from,to,timezone:appRow.timezone,eventNames,ctitPolicy:appRow.ctit_policy});
  const result=await createAiTrainingSnapshots({tenantId:req.tenantId,appId:appRow.id,from,to,qualityRows:intelligence.sourceQuality,allowTraining:true});
  audit(req.tenantId,req.auth.id,'ai.snapshots.built','app',appRow.id,{from,to,stored:result.stored,eligible_for_training:result.eligibleForTenantTraining});
  res.status(201).json(result);
}));

app.get('/api/ai/snapshots',asyncRoute(async(req,res)=>{
  const result=await withTenant(req.tenantId,client=>client.query(`SELECT period_start,period_end,dimension_type,dimension_value,features,eligible_for_tenant_training,created_at
    FROM ai_training_snapshots WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 200`,[req.tenantId]));
  res.json({snapshots:result.rows});
}));

app.get('/api/admin/tenant-context',requireRole('tenant_owner'),asyncRoute(async(req,res)=>res.json({tenantId:req.tenantId,role:req.tenantRole})));

app.use('/api',(_req,res)=>res.status(404).json({error:'NOT_FOUND'}));
app.use((err,req,res,_next)=>{
  const status=Number(err.status)||500;
  const isDbAcquireTimeout = /timeout exceeded when trying to connect/i.test(String(err.message || ''));
  const errorCode = err.code || (isDbAcquireTimeout ? 'DB_CONNECTION_TIMEOUT' : 'INTERNAL_ERROR');
  const publicMessage = status < 500
    ? err.message
    : (isDbAcquireTimeout
        ? 'The database is busy processing other dashboard or sync work. Wait for the active operation to finish, then retry.'
        : 'The request could not be completed. Check server logs for the correlation details.');
  if(status>=500) console.error('Unhandled request error', {code:errorCode,message:err.message,requestId:req.id});
  res.status(status).json({error:errorCode,message:publicMessage,requestId:req.id});
});

const server = process.env.VERCEL === '1' ? null : app.listen(config.PORT,()=>console.log(`Paytm BI API listening on :${config.PORT}`));
export default app;
let apiShutdownPromise;
async function shutdown(signal='SIGTERM'){
  if(apiShutdownPromise)return apiShutdownPromise;
  apiShutdownPromise=(async()=>{
    console.info(`Shutting down Paytm BI API after ${signal}...`);
    if (server) await new Promise(resolve=>server.close(resolve));
    await closePools();
    process.exit(0);
  })();
  return apiShutdownPromise;
}
process.on('SIGTERM',()=>shutdown('SIGTERM').catch(err=>{console.error('API shutdown failed',err);process.exit(1);}));
process.on('SIGINT',()=>shutdown('SIGINT').catch(err=>{console.error('API shutdown failed',err);process.exit(1);}));
