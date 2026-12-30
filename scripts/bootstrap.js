import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const {Pool}=pg;
const url=process.env.DATABASE_ADMIN_URL;
const tenantName=process.env.BOOTSTRAP_TENANT_NAME;
const tenantSlug=process.env.BOOTSTRAP_TENANT_SLUG;
const email=process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password=process.env.BOOTSTRAP_ADMIN_PASSWORD;
if(!url||!tenantName||!tenantSlug||!email||!password) throw new Error('Set DATABASE_ADMIN_URL, BOOTSTRAP_TENANT_NAME, BOOTSTRAP_TENANT_SLUG, BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD in .env.');
if(password.length<16) throw new Error('Bootstrap password must be at least 16 characters.');
const pool=new Pool({connectionString:url,max:1});
const client=await pool.connect();
try{
  const userHash=await bcrypt.hash(password,12);
  await client.query('BEGIN');
  const tenant=await client.query(`INSERT INTO tenants(name,slug) VALUES($1,$2) ON CONFLICT(slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`,[tenantName,tenantSlug]);
  const user=await client.query(`INSERT INTO users(email,display_name,password_hash,is_platform_admin) VALUES($1,$2,$3,true)
    ON CONFLICT(email) DO UPDATE SET display_name=EXCLUDED.display_name,is_platform_admin=true,is_active=true RETURNING id`,[email,'Platform Administrator',userHash]);
  await client.query(`INSERT INTO tenant_memberships(tenant_id,user_id,role) VALUES($1,$2,'tenant_owner') ON CONFLICT(tenant_id,user_id) DO UPDATE SET role='tenant_owner'`,[tenant.rows[0].id,user.rows[0].id]);
  await client.query('COMMIT');
  console.log(`Bootstrap complete. Tenant slug: ${tenantSlug}. Admin email: ${email}.`);
  console.log('No AppsFlyer token or transaction data was added. Sign in and configure the integration from the dashboard.');
}catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Bootstrap failed:',error.message);process.exitCode=1;}
finally{client.release();await pool.end();}
