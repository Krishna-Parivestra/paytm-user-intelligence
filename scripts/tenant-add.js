import 'dotenv/config';
import crypto from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const { Pool } = pg;
const args = Object.fromEntries(process.argv.slice(2).reduce((all, arg, i, list) => {
  if (arg.startsWith('--')) all.push([arg.slice(2), list[i + 1] && !list[i + 1].startsWith('--') ? list[i + 1] : '']);
  return all;
}, []));
const name = args.name?.trim();
const slug = args.slug?.trim().toLowerCase();
const ownerEmail = args['owner-email']?.trim().toLowerCase();
const ownerName = args['owner-name']?.trim() || 'Client Owner';
const connectionString = process.env.DATABASE_ADMIN_URL;
if (!connectionString || !name || !slug || !ownerEmail) {
  console.error('Usage: npm run tenant:add -- --name "Client Name" --slug client-slug --owner-email owner@example.com [--owner-name "Name"]');
  console.error('DATABASE_ADMIN_URL must be set. The database owner credential is used only by this provisioning command.');
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) throw new Error('Slug must contain 2–49 lowercase letters, numbers or hyphens.');
const pool = new Pool({ connectionString, max: 1 });
const client = await pool.connect();
let generatedPassword = null;
try {
  await client.query('BEGIN');
  const tenantResult = await client.query(
    `INSERT INTO tenants(name,slug) VALUES($1,$2)
     ON CONFLICT(slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [name, slug]
  );
  const existing = await client.query('SELECT id FROM users WHERE lower(email)=lower($1)', [ownerEmail]);
  let userId;
  if (existing.rowCount) {
    userId = existing.rows[0].id;
  } else {
    generatedPassword = process.env.NEW_TENANT_OWNER_PASSWORD || crypto.randomBytes(24).toString('base64url');
    if (generatedPassword.length < 16) throw new Error('NEW_TENANT_OWNER_PASSWORD must be at least 16 characters.');
    const passwordHash = await bcrypt.hash(generatedPassword, 12);
    const user = await client.query(
      `INSERT INTO users(email,display_name,password_hash,is_platform_admin) VALUES($1,$2,$3,false) RETURNING id`,
      [ownerEmail, ownerName, passwordHash]
    );
    userId = user.rows[0].id;
  }
  await client.query(
    `INSERT INTO tenant_memberships(tenant_id,user_id,role) VALUES($1,$2,'tenant_owner')
     ON CONFLICT(tenant_id,user_id) DO UPDATE SET role='tenant_owner'`,
    [tenantResult.rows[0].id, userId]
  );
  await client.query('COMMIT');
  console.log(`Tenant provisioned: ${name} (${slug})`);
  console.log(`Owner account: ${ownerEmail}`);
  if (generatedPassword) {
    console.log('\nTemporary initial password (shown once):');
    console.log(generatedPassword);
    console.log('\nShare this securely with the owner and have them rotate it before production use.');
  } else {
    console.log('The existing account was added as tenant_owner; its password was not changed.');
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  client.release();
  await pool.end();
}
