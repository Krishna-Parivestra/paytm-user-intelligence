import pg from 'pg';
import bcrypt from 'bcryptjs';

const email = process.env.LOGIN_DIAG_EMAIL;
const password = process.env.LOGIN_DIAG_PASSWORD;

if (!email || !password) {
  throw new Error('Diagnostic credentials were not supplied.');
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1
});

try {
  const db = await pool.query(
    'SELECT current_database() AS database, current_user AS db_user'
  );

  const result = await pool.query(
    `SELECT email, is_active, is_platform_admin, password_hash
     FROM users
     WHERE lower(email) = lower($1)
     LIMIT 1`,
    [email]
  );

  const user = result.rows[0];

  console.log('\n--- PAYTM LOGIN DIAGNOSTIC ---');
  console.log('Database:', db.rows[0].database);
  console.log('Database role:', db.rows[0].db_user);
  console.log('Account found:', Boolean(user));

  if (user) {
    console.log('Account email:', user.email);
    console.log('Account active:', user.is_active);
    console.log('Platform admin:', user.is_platform_admin);
    console.log('Password hash valid format:', /^\$2[aby]\$/.test(user.password_hash));
    console.log(
      'Configured password matches database:',
      await bcrypt.compare(password, user.password_hash)
    );
  }

  console.log('--- END DIAGNOSTIC ---\n');
} finally {
  await pool.end();
}
