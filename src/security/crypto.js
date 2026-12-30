import crypto from 'node:crypto';
import { config } from '../config.js';

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function hmacIdentifier(value, tenantId = 'default') {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  const tenantKey = crypto.createHmac('sha256', config.identityHmacKey).update(`tenant:${tenantId}`).digest();
  return crypto.createHmac('sha256', tenantKey).update(trimmed).digest('hex');
}

export function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.appEncryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload) {
  const [version, ivB64, tagB64, ciphertextB64] = String(payload || '').split(':');
  if (version !== 'v1' || !ivB64 || !tagB64 || !ciphertextB64) throw new Error('Unsupported encrypted secret format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.appEncryptionKey, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextB64, 'base64')), decipher.final()]).toString('utf8');
}

const ALLOWED_RAW_PAYLOAD_KEYS = new Set([
  'installtime','installtimestamp','eventtime','clicktime','attributedtouchtime','lastclicktime','date','attributiondate','installdate',
  'mediasource','mediasourcepid','campaign','campaignc','campaignid','adset','adsetadset','adsetname',
  'ad','adidad','adid','adname','channel','siteid','afsiteid','subsiteid','afsubsiteid','publisherid',
  // Aggregate Partners by Date metrics. These are non-identifying counters and
  // must be retained so the UI can calculate daily source-level CTI accurately.
  'clicks','clickcount','totalclicks','attributions','totalattributions','conversions','totalconversions',
  'installs','totalinstalls','installcount',
  'devicemodel','devicebrand','brand','manufacturer','platform','osversion','country','countrycode',
  'state','region','city','district','citytier','devicecategory','devicepriceband','productid','productidentifier',
  'eventname','eventrevenue','eventrevenuecurrency','currency',
  'rejectedreason','rejectedreasonvalue','rejectedsubreason','blockedreasondescription',
  'detectiontime','detectiondate','frauddetectiontime','fraudreason','fraudreasoncode','fraudsubreason'
]);

export function sanitisePayload(row) {
  const safe = {};
  for (const [key, value] of Object.entries(row || {})) {
    const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ALLOWED_RAW_PAYLOAD_KEYS.has(normalized)) safe[key] = value;
  }
  return safe;
}

export function secureEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
