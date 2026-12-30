import pg from 'pg';
import { config } from '../config.js';

const { Pool } = pg;
const common = {
  max: config.dbPoolMax,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
  statement_timeout: 60000,
  application_name: 'paytm-bi-api',
};
export const appPool = new Pool({ connectionString: config.DATABASE_URL, ...common });
export const adminPool = config.DATABASE_ADMIN_URL ? new Pool({ connectionString: config.DATABASE_ADMIN_URL, ...common, max: 1, application_name: 'paytm-bi-admin' }) : null;
export const workerPool = config.WORKER_DATABASE_URL ? new Pool({ connectionString: config.WORKER_DATABASE_URL, ...common, max: config.workerDbPoolMax, application_name:'paytm-bi-worker' }) : null;

appPool.on('error', (err) => console.error('Unexpected app DB pool error', err.message));

export async function withTenant(tenantId, fn) {
  if (!tenantId) throw new Error('Tenant context is required');
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function queryControl(text, values = []) {
  return appPool.query(text, values);
}

export async function closePools() {
  await Promise.all([appPool.end(), adminPool?.end(), workerPool?.end()].filter(Boolean));
}
