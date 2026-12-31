import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development','test','production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  APP_ORIGIN: z.string().url().default('http://localhost:8081'),
  COOKIE_SECURE: z.enum(['true','false']).default('false'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  WORKER_DATABASE_URL: z.string().optional(),
  SYNC_RUNNER: z.enum(['local_worker','github_actions']).default('local_worker'),
  ALLOW_FULL_RAW_INSTALL_SYNC: z.enum(['true','false']).default('false'),
  GITHUB_SYNC_TOKEN: z.string().optional(),
  GITHUB_SYNC_REPOSITORY: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional(),
  GITHUB_SYNC_WORKFLOW: z.string().default('manual-sync.yml'),
  GITHUB_SYNC_REF: z.string().default('main'),
  APP_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 32-byte hex'),
  IDENTITY_HMAC_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 32-byte hex'),
  PAYTM_CAMPAIGN_NAME: z.string().trim().min(1).default('parivestra_gold'),
  APPSFLYER_TIMEZONE: z.string().default('Asia/Kolkata'),
  APPSFLYER_MAX_ROWS: z.coerce.number().int().min(1000).max(1000000).default(250000),
  APPSFLYER_BATCH_SIZE: z.coerce.number().int().min(50).max(2000).default(300),
  APPSFLYER_REPORT_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(12).default(4),
  WORKER_DB_POOL_MAX: z.coerce.number().int().min(1).max(4).default(2),
  // Requests and complete sync jobs have hard upper bounds. Existing .env values above 5 minutes are safely clamped below.
  APPSFLYER_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(30000).max(900000).default(300000),
  APPSFLYER_SYNC_JOB_TIMEOUT_MS: z.coerce.number().int().min(60000).max(1200000).default(1200000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const messages = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${messages}`);
}

export const config = {
  ...parsed.data,
  // Localhost deployments can use HTTP when COOKIE_SECURE=false, even with production optimisations enabled.
  // Set COOKIE_SECURE=true behind HTTPS in a public deployment.
  cookieSecure: parsed.data.COOKIE_SECURE === 'true',
  appEncryptionKey: Buffer.from(parsed.data.APP_ENCRYPTION_KEY, 'hex'),
  identityHmacKey: Buffer.from(parsed.data.IDENTITY_HMAC_KEY, 'hex'),
  payableEventName: '',
  paytmCampaignName: parsed.data.PAYTM_CAMPAIGN_NAME,
  timezone: parsed.data.APPSFLYER_TIMEZONE,
  maxRows: parsed.data.APPSFLYER_MAX_ROWS,
  appsflyerBatchSize: parsed.data.APPSFLYER_BATCH_SIZE,
  appsflyerReportConcurrency: parsed.data.APPSFLYER_REPORT_CONCURRENCY,
  dbPoolMax: parsed.data.DB_POOL_MAX,
  workerDbPoolMax: parsed.data.WORKER_DB_POOL_MAX,
  syncRunner: parsed.data.SYNC_RUNNER,
  allowFullRawInstallSync: parsed.data.ALLOW_FULL_RAW_INSTALL_SYNC === 'true',
  githubSyncToken: parsed.data.GITHUB_SYNC_TOKEN,
  githubSyncRepository: parsed.data.GITHUB_SYNC_REPOSITORY,
  githubSyncWorkflow: parsed.data.GITHUB_SYNC_WORKFLOW,
  githubSyncRef: parsed.data.GITHUB_SYNC_REF,
  appsflyerRequestTimeoutMs: Math.min(parsed.data.APPSFLYER_REQUEST_TIMEOUT_MS, 300000),
  syncJobTimeoutMs: Math.min(parsed.data.APPSFLYER_SYNC_JOB_TIMEOUT_MS, 1200000),
};

// This standalone deployment is Paytm-only. The persisted Paytm event catalogue is authoritative after integration setup.
