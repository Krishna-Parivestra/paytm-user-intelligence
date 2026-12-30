import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { queryControl } from '../db/pool.js';
import { sha256, secureEqual } from '../security/crypto.js';
import { config } from '../config.js';

export const SESSION_COOKIE = config.cookieSecure ? '__Host-pp_session' : 'pp_session';
export const CSRF_COOKIE = 'pp_csrf';
const SESSION_HOURS = 12;

export async function createSession(userId, req, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await queryControl(
    `INSERT INTO user_sessions(user_id,session_token_hash,csrf_token_hash,expires_at,user_agent)
     VALUES($1,$2,$3,$4,$5)`,
    [userId, sha256(token), sha256(csrf), expiresAt, String(req.headers['user-agent'] || '').slice(0,400)]
  );
  const base = { secure: config.cookieSecure, sameSite: 'strict', path: '/' };
  res.cookie(SESSION_COOKIE, token, { ...base, httpOnly: true, expires: expiresAt });
  res.cookie(CSRF_COOKIE, csrf, { ...base, httpOnly: false, expires: expiresAt });
}

export async function getSession(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const result = await queryControl(
    `SELECT s.id AS session_id,s.csrf_token_hash,s.expires_at,u.id,u.email,u.display_name,u.is_platform_admin,u.is_active
     FROM user_sessions s JOIN users u ON u.id=s.user_id
     WHERE s.session_token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.is_active=true`,
    [sha256(token)]
  );
  const user = result.rows[0];
  if (!user) return null;
  await queryControl('UPDATE user_sessions SET last_seen_at=now() WHERE id=$1', [user.session_id]);
  const memberships = await queryControl(
    `SELECT t.id AS tenant_id,t.name AS tenant_name,t.slug,m.role
     FROM tenant_memberships m JOIN tenants t ON t.id=m.tenant_id
     WHERE m.user_id=$1 AND t.status='active' ORDER BY t.name`, [user.id]
  );
  return {
    id: user.id, email: user.email, displayName: user.display_name,
    isPlatformAdmin: user.is_platform_admin, sessionId: user.session_id,
    csrfTokenHash: user.csrf_token_hash, memberships: memberships.rows,
  };
}

export async function verifyLogin(email, password) {
  const result = await queryControl(
    'SELECT id,email,display_name,password_hash,is_platform_admin,is_active FROM users WHERE lower(email)=lower($1) LIMIT 1',
    [email]
  );
  const user = result.rows[0];
  if (!user || !user.is_active) return null;
  const matches = await bcrypt.compare(password, user.password_hash);
  if (!matches) return null;
  await queryControl('UPDATE users SET last_login_at=now() WHERE id=$1', [user.id]);
  return user;
}

export async function revokeSession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) await queryControl('UPDATE user_sessions SET revoked_at=now() WHERE session_token_hash=$1 AND revoked_at IS NULL', [sha256(token)]);
  const base = { secure: config.cookieSecure, sameSite: 'strict', path: '/' };
  res.clearCookie(SESSION_COOKIE, { ...base, httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false });
}

export async function validateCsrf(req, res, next) {
  const cookie = req.cookies?.[CSRF_COOKIE];
  const header = req.get('x-csrf-token');
  const session = req.auth;
  if (!cookie || !header || !secureEqual(cookie, header) || !secureEqual(sha256(cookie), session?.csrfTokenHash)) {
    return res.status(403).json({ error: 'CSRF_VALIDATION_FAILED', message: 'Refresh the page and try again.' });
  }
  next();
}
