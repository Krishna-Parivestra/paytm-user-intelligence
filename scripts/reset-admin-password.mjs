import pg from 'pg';
import bcrypt from 'bcryptjs';

const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const url = process.env.DATABASE_ADMIN_URL;

if (!url || !email || !password || password.length < 16) {
  throw new Error('Invalid admin configuration.');
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();

try {
  await client.query('BEGIN');

  const hash = await bcrypt.hash(password, 12);

  const result = await client.query(
    'UPDATE users SET password_hash=$1, is_active=true WHERE lower(email)=lower($2) RETURNING id',
    [hash, email]
  );

  if (!result.rowCount) {
    throw new Error('Administrator account not found.');
  }

  await client.query(
    'UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
    [result.rows[0].id]
  );

  await client.query('COMMIT');

  console.log('Administrator password reset successfully.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
