import { queryControl } from '../db/pool.js';
import { getSession } from '../auth/session.js';

export async function attachAuth(req, res, next) {
  try { req.auth = await getSession(req); next(); }
  catch (error) { next(error); }
}

export function requireAuth(req, res, next) {
  if (!req.auth) return res.status(401).json({ error:'AUTH_REQUIRED', message:'Sign in to continue.' });
  next();
}

export async function requireTenant(req, res, next) {
  try {
    const requested = req.get('x-tenant-id') || req.query.tenantId || req.body?.tenantId;
    const memberships = req.auth.memberships || [];
    let tenant = requested ? memberships.find(m=>m.tenant_id===requested) : memberships[0];
    if (!tenant && req.auth.isPlatformAdmin && requested) {
      const found = await queryControl("SELECT id AS tenant_id,name AS tenant_name,slug,'platform_admin' AS role FROM tenants WHERE id=$1 AND status='active'",[requested]);
      tenant = found.rows[0];
    }
    if (!tenant) return res.status(403).json({ error:'TENANT_ACCESS_DENIED', message:'No active tenant membership for this request.' });
    req.tenantId = tenant.tenant_id;
    req.tenantRole = tenant.role;
    next();
  } catch (error) { next(error); }
}

export function requireRole(...roles) {
  return (req,res,next) => {
    if (req.auth?.isPlatformAdmin) return next();
    if (!roles.includes(req.tenantRole)) return res.status(403).json({error:'INSUFFICIENT_ROLE',message:'Your role cannot perform this action.'});
    next();
  };
}
