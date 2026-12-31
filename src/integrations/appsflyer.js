import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parse as createCsvParser } from 'csv-parse';
import { parse } from 'csv-parse/sync';
import { config } from '../config.js';
import { hmacIdentifier, sanitisePayload } from '../security/crypto.js';
import { normalizeEventName, eventNameVariants } from '../utils/event-name.js';

const BASE = 'https://hq1.appsflyer.com/api/raw-data/export/app';
const AGG_BASE = 'https://hq1.appsflyer.com/api/agg-data/export/app';
const REPORTS = [
  { type: 'partners_daily', path: 'partners_by_date_report/v5', dateBasis: 'install', aggregate: true },
  { type: 'installs', path: 'installs_report/v5', dateBasis: 'install' },
  { type: 'organic_installs', path: 'organic_installs_report/v5', dateBasis: 'install' },
  { type: 'in_app_events', path: 'in_app_events_report/v5', dateBasis: 'event', eventFilter: true },
  { type: 'organic_in_app_events', path: 'organic_in_app_events_report/v5', dateBasis: 'event', eventFilter: true },
  { type: 'p360_blocked_installs', path: 'blocked_installs_report/v5', dateBasis: 'install' },
  { type: 'p360_post_attribution_installs', path: 'detection/v5', dateBasis: 'install', postAttribution: true, detectionWindow: true },
  { type: 'p360_blocked_events', path: 'blocked_in_app_events_report/v5', dateBasis: 'event', eventFilter: true },
  { type: 'p360_post_attribution_events', path: 'fraud-post-inapps/v5', dateBasis: 'event', eventFilter: true, postAttribution: true, additionalFields: ['rejected_reason_value'] },
  { type: 'retargeting_installs', path: 'installs-retarget/v5', dateBasis: 'install' },
  { type: 'retargeting_events', path: 'in-app-events-retarget/v5', dateBasis: 'event', eventFilter: true },
];

function headerIndex(row) {
  const out = new Map();
  for (const [key, value] of Object.entries(row || {})) out.set(normalizeKey(key), value);
  return out;
}
function normalizeKey(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
function first(map, keys) {
  for (const key of keys) {
    const val = map.get(normalizeKey(key));
    if (val !== undefined && val !== null && String(val).trim() !== '') return String(val).trim();
  }
  return null;
}
function parseDate(value, timezone = config.timezone) {
  if (!value) return null;
  const text = String(value).trim();
  // AppsFlyer can return a timestamp with an explicit offset or a wall-clock
  // timestamp in the timezone supplied to the report request.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const explicit = new Date(text);
    return Number.isNaN(explicit.getTime()) ? null : explicit.toISOString();
  }
  const wallClockText = /^(\d{4})-(\d{2})-(\d{2})$/.test(text) ? `${text} 00:00:00` : text;
  const match = wallClockText.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (match) {
    const [, ys, mos, ds, hs, mis, ss, mss = '0'] = match;
    const parts = [Number(ys), Number(mos), Number(ds), Number(hs), Number(mis), Number(ss)];
    const millis = Number(mss.padEnd(3, '0'));
    const guess = Date.UTC(...parts, millis);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    const actual = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p => [p.type, p.value]));
    const representedAsUtc = Date.UTC(Number(actual.year), Number(actual.month), Number(actual.day),
      Number(actual.hour), Number(actual.minute), Number(actual.second), millis);
    const date = new Date(guess - (representedAsUtc - guess));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function parseEventValue(rowMap) {
  const raw = first(rowMap, ['Event Value', 'event_value']);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
function eventValueField(value, candidates) {
  const wanted = new Set(candidates.map(normalizeKey));
  const visit = obj => {
    if (!obj || typeof obj !== 'object') return null;
    for (const [key, val] of Object.entries(obj)) {
      if (wanted.has(normalizeKey(key)) && val !== null && val !== undefined && String(val).trim()) return String(val).trim();
    }
    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') { const found = visit(val); if (found) return found; }
    }
    return null;
  };
  return visit(value);
}
function parseNumeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) ? number : null;
}
function hashPayload(row, tenantId) {
  const stable = Object.entries(row).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v ?? ''}`).join('&');
  return hmacIdentifier(stable, tenantId);
}

export function normalizeAppsFlyerRow(reportType, row, tenantId = 'default') {
  const map = headerIndex(row);
  const eventValue = parseEventValue(map);
  const installAt = parseDate(first(map, ['Install Time','Install Time (UTC)','Install Timestamp']), config.timezone);
  const detectionAt = parseDate(first(map, ['Detection Time','Detection Date','Fraud Detection Time','Blocked Reason Date']), config.timezone);
  const occurredAt = parseDate(first(map, ['Event Time','Blocked Reason Date','Detection Time','Install Time','Date','Attribution Date','Install Date']), config.timezone);
  const clickAt = parseDate(first(map, ['Click Time','Attributed Touch Time','Last Click Time']), config.timezone);
  const appFlyerId = first(map, ['AppsFlyer ID','appsflyer_id']);
  const customerUserId = first(map, ['Customer User ID','customer_user_id']);
  const transactionId = first(map, ['af_order_id','transaction_id','Transaction ID','Order ID']) ||
    eventValueField(eventValue, ['transaction_id','transactionId','af_order_id','order_id','transaction_reference','merchant_transaction_id']);
  const eventName = first(map, ['Event Name','event_name']);
  const rawInstallMs = installAt ? new Date(installAt).getTime() : null;
  const rawClickMs = clickAt ? new Date(clickAt).getTime() : null;
  const ctit = rawInstallMs !== null && rawClickMs !== null ? Math.round((rawInstallMs - rawClickMs) / 1000) : null;
  const safePayload = sanitisePayload(row);
  return {
    report_type: reportType,
    payload_hash: hashPayload(row, tenantId),
    appsflyer_id_hash: hmacIdentifier(appFlyerId, tenantId),
    customer_user_id_hash: hmacIdentifier(customerUserId, tenantId),
    transaction_id_hash: hmacIdentifier(transactionId, tenantId),
    event_name: normalizeEventName(eventName) || eventName,
    occurred_at: occurredAt || detectionAt || installAt,
    detection_at: detectionAt,
    install_at: installAt,
    click_at: clickAt,
    ctit_seconds: ctit,
    media_source: first(map, ['Media Source','Media Source (pid)','media_source']),
    campaign: first(map, ['Campaign (c)','Campaign','campaign']),
    adset: first(map, ['Adset (adset)','Adset','Adset Name']),
    ad: first(map, ['Ad (ad)','Ad','Ad Name']),
    publisher_id: first(map, ['Site ID','af_siteid','Publisher ID']),
    sub_publisher_id: first(map, ['Sub Site ID','af_sub_siteid','Sub Publisher ID']),
    device_model: first(map, ['Device Model','device_model']),
    device_brand: first(map, ['Brand','Device Brand','Manufacturer','device_brand']),
    platform: first(map, ['Platform','platform']),
    os_version: first(map, ['OS Version','OS version','os_version']),
    country: first(map, ['Country Code','Country','country_code']),
    region: first(map, ['State','Region','state','region']),
    city: first(map, ['City','city']),
    district: first(map, ['District','district']),
    city_tier: first(map, ['City Tier','city_tier','City Category']),
    device_category: first(map, ['Device Category','Device Type','device_category']),
    device_price_band: first(map, ['Device Price Band','Price Band','device_price_band']),
    product_id: first(map, ['Product ID','Product Identifier','product_id']) || eventValueField(eventValue, ['product_id','product_identifier','product']),
    event_revenue: parseNumeric(first(map, ['Event Revenue','event_revenue','af_revenue']) || eventValueField(eventValue, ['af_revenue','event_revenue','transaction_amount'])),
    event_revenue_currency: first(map, ['Event Revenue Currency','Currency','event_revenue_currency']),
    rejected_reason: first(map, ['Rejected Reason','Blocked Reason','blocked_reason','Fraud Reason','Fraud Reason Code','rejected_reason']),
    rejected_sub_reason: first(map, ['Rejected Sub Reason','Blocked Sub Reason','blocked_sub_reason','Fraud Sub Reason','Blocked Reason Description','rejected_sub_reason']),
    // Protect360's rejected_reason_value identifies the valid attribution contributor;
    // it is not the fraud rejection reason. Keep it in a separate field for reconciliation.
    valid_contributor: first(map, ['Rejected Reason Value','rejected_reason_value','Valid Contributor']),
    raw_payload: safePayload,
  };
}

export function parseAppsFlyerCsv(csvText) {
  if (!csvText || !String(csvText).trim()) return [];
  if (/^\s*</.test(csvText)) throw new Error('AppsFlyer returned HTML instead of CSV. Check token permissions and endpoint.');
  return parse(csvText, { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true, trim: true });
}

function buildReportUrl({ appId, report, from, to, timezone, detectFrom, detectTo, maxRows, eventNames }) {
  const base = report.aggregate ? AGG_BASE : BASE;
  const url = new URL(`${base}/${encodeURIComponent(appId)}/${report.path}`);
  url.searchParams.set('from', from);
  url.searchParams.set('to', to);
  url.searchParams.set('timezone', timezone || config.timezone);
  if (report.aggregate) {
    // Partners by date is an aggregate LTV CSV endpoint. It redirects to a
    // signed report URL, which fetch() follows automatically. Do not send the
    // raw-data maximum_rows parameter to this API family.
    url.searchParams.set('category', 'standard');
    url.searchParams.set('currency', 'preferred');
  } else {
    url.searchParams.set('maximum_rows', String(maxRows || config.maxRows));
  }
  if (report.eventFilter && Array.isArray(eventNames) && eventNames.length) {
    url.searchParams.set('event_name', eventNameVariants(eventNames).join(','));
  }
  if (report.detectionWindow && detectFrom) url.searchParams.set('detect-from', detectFrom);
  if (report.detectionWindow && detectTo) url.searchParams.set('detect-to', detectTo);
  if (Array.isArray(report.additionalFields) && report.additionalFields.length) {
    url.searchParams.set('additional_fields', report.additionalFields.join(','));
  }
  return url;
}

function isTimeoutCause(cause) {
  return cause?.name === 'TimeoutError' || cause?.name === 'AbortError' ||
    cause?.code === 23 || cause?.code === 'ABORT_ERR' || cause?.code === 'UND_ERR_ABORTED';
}

async function responsePreview(response, maxBytes = 2048, signal) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let output = '';
  try {
    while (output.length < maxBytes && !signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      output += decoder.decode(value, { stream: true });
      if (Buffer.byteLength(output, 'utf8') >= maxBytes) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (signal?.aborted) throw signal.reason || Object.assign(new Error('AppsFlyer response read was aborted.'), { code: 'SYNC_ABORTED' });
  return output.slice(0, maxBytes).replace(/[\r\n\t]+/g, ' ').trim();
}

/**
 * Stream an AppsFlyer CSV directly into bounded batches. This avoids Response.text()
 * constructing a single enormous JavaScript string (the v0.2.2 failure mode), and
 * applies backpressure while each batch is committed to PostgreSQL.
 *
 * onBatch receives normalised rows and should resolve only after that batch is stored.
 * Rows committed before a later stream failure are safe to see again because raw_records
 * uses a tenant/app/report/payload-hash uniqueness constraint.
 */
export async function streamAppsFlyerReport({
  token, appId, tenantId = 'default', report, from, to, timezone, detectFrom, detectTo,
  maxRows, eventNames = [], onBatch = async () => ({ inserted: 0 }),
  batchSize = 500, signal,
}) {
  const url = buildReportUrl({ appId, report, from, to, timezone, detectFrom, detectTo, maxRows, eventNames });
  const timeoutMs = config.appsflyerRequestTimeoutMs;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const rowLimit = Number(maxRows || config.maxRows);
  const startedAt = Date.now();
  console.info(JSON.stringify({
    event: 'appsflyer.report.started', reportType: report.type,
    dateFrom: from, dateTo: to, timeoutMs, rowLimit,
    eventNameFilterMode: Array.isArray(eventNames) && eventNames.length
      ? 'appsflyer_query_filter' : (report.eventFilter ? 'local_after_raw_fetch' : 'none'),
    requestedEventFilterCount: Array.isArray(eventNames) ? eventNames.length : 0,
  }));

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/csv' },
      signal: requestSignal,
    });
  } catch (cause) {
    if (signal?.aborted) throw signal.reason || Object.assign(new Error('Sync was aborted.'), { code: 'SYNC_ABORTED' });
    const timedOut = isTimeoutCause(cause) || (requestSignal.aborted && isTimeoutCause(requestSignal.reason));
    const err = new Error(timedOut
      ? `AppsFlyer ${report.type} report timed out after ${timeoutMs}ms for ${from} to ${to}.`
      : `AppsFlyer ${report.type} request failed for ${from} to ${to}: ${cause?.message || 'network error'}`);
    err.code = timedOut ? 'APPSFLYER_TIMEOUT' : (cause?.code || 'APPSFLYER_NETWORK_ERROR');
    err.reportType = report.type; err.dateFrom = from; err.dateTo = to; err.cause = cause;
    console.error(JSON.stringify({
      event: timedOut ? 'appsflyer.report.timeout' : 'appsflyer.report.transport_error',
      reportType: report.type, dateFrom: from, dateTo: to,
      timeoutMs, durationMs: Date.now() - startedAt, code: String(err.code),
    }));
    throw err;
  }

  if (!response.ok) {
    const preview = await responsePreview(response, 2048, requestSignal);
    const responseText = String(preview || '');
    const dailyQuotaExceeded = report.type === 'in_app_events'
      && /maximum number of .*in-app event reports.*downloaded today|maximum number of .*reports.*downloaded today|daily report download limit|report download quota/i.test(responseText);
    const partnersDailyQuotaExceeded = report.type === 'partners_daily'
      && /limit reached for partners-daily-report|partners[- ]daily report.{0,80}(daily )?quota|aggregate.{0,40}report quota/i.test(responseText);
    const quotaMessage = partnersDailyQuotaExceeded
      ? 'AppsFlyer daily Partners by Date aggregate Pull API quota has been reached. No additional Partners by Date requests will be made for this app until the next UTC quota day.'
      : 'AppsFlyer daily In-App Events report quota has been reached for this app. No additional event-report retries were made. Try again after AppsFlyer resets the daily quota.';
    const err = new Error((dailyQuotaExceeded || partnersDailyQuotaExceeded)
      ? `${quotaMessage}${preview ? ` Response: ${preview}` : ''}`
      : `AppsFlyer ${report.type} request failed (${response.status}) for ${from} to ${to}.${preview ? ` Response: ${preview}` : ''}`);
    err.code = partnersDailyQuotaExceeded
      ? 'APPSFLYER_AGGREGATE_DAILY_QUOTA_EXCEEDED'
      : dailyQuotaExceeded ? 'APPSFLYER_DAILY_QUOTA_EXCEEDED' : `APPSFLYER_HTTP_${response.status}`;
    err.status = response.status;
    err.dailyQuotaExceeded = dailyQuotaExceeded || partnersDailyQuotaExceeded;
    err.reportType = report.type; err.dateFrom = from; err.dateTo = to;
    console.warn(JSON.stringify({
      event: 'appsflyer.report.http_error', reportType: report.type,
      dateFrom: from, dateTo: to, status: response.status,
      responsePreview: preview, durationMs: Date.now() - startedAt,
    }));
    throw err;
  }

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    const preview = await responsePreview(response, 2048, requestSignal);
    const err = new Error(`AppsFlyer ${report.type} returned HTML instead of CSV.${preview ? ` Response: ${preview}` : ''}`);
    err.code = 'APPSFLYER_NON_CSV_RESPONSE'; err.reportType = report.type;
    throw err;
  }
  if (!response.body) {
    return { fetched: 0, inserted: 0, bytes: 0, durationMs: Date.now() - startedAt };
  }

  let bytes = 0;
  let fetched = 0;
  let accepted = 0;
  let filtered = 0;
  const acceptedByEvent = {};
  let inserted = 0;
  let rawRecordsInserted = 0;
  let batch = [];
  let callbackError = null;
  const source = Readable.fromWeb(response.body);
  const counter = new Transform({
    transform(chunk, encoding, callback) {
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  const parser = createCsvParser({
    columns: true, skip_empty_lines: true, bom: true,
    relax_column_count: true, trim: true,
  });
  const pipelinePromise = pipeline(source, counter, parser, { signal: requestSignal });

  const flush = async () => {
    if (!batch.length) return;
    const current = batch;
    batch = [];
    try {
      if (requestSignal.aborted) throw requestSignal.reason || new Error('AppsFlyer report request was aborted.');
      const saved = await onBatch(current);
      const batchAccepted = Number(saved?.accepted ?? current.length);
      const batchFiltered = Number(saved?.rejected ?? Math.max(0, current.length - batchAccepted));
      accepted += batchAccepted;
      filtered += batchFiltered;
      for (const [name, count] of Object.entries(saved?.acceptedByEvent || {})) acceptedByEvent[name] = (acceptedByEvent[name] || 0) + Number(count || 0);
      inserted += Number(saved?.inserted ?? 0);
      rawRecordsInserted += Number(saved?.rawRecordsInserted ?? saved?.inserted ?? 0);
      console.info(JSON.stringify({
        event: 'appsflyer.report.batch_stored', reportType: report.type,
        dateFrom: from, dateTo: to, batchRows: current.length, rowsAccepted: batchAccepted,
        rowsFiltered: batchFiltered, acceptedByEvent: saved?.acceptedByEvent || {},
        batchInserted: Number(saved?.inserted ?? 0), rawRecordsInserted: Number(saved?.rawRecordsInserted ?? saved?.inserted ?? 0), rowsFetched: fetched, bytes,
      }));
    } catch (error) {
      callbackError = error;
      source.destroy(error);
      counter.destroy(error);
      parser.destroy(error);
      throw error;
    }
  };

  try {
    for await (const rawRow of parser) {
      if (fetched === 0) {
        const firstHeader = Object.keys(rawRow || {})[0] || '';
        if (firstHeader.trim().startsWith('<')) {
          const err = new Error('AppsFlyer returned HTML instead of CSV.');
          err.code = 'APPSFLYER_NON_CSV_RESPONSE';
          throw err;
        }
      }
      fetched += 1;
      batch.push(normalizeAppsFlyerRow(report.type, rawRow, tenantId));
      if (batch.length >= Math.max(1, Number(batchSize) || 500)) await flush();
    }
    await pipelinePromise;
    await flush();
  } catch (cause) {
    await pipelinePromise.catch(() => {});
    if (callbackError) throw callbackError;
    if (signal?.aborted) throw signal.reason || Object.assign(new Error('Sync was aborted.'), { code: 'SYNC_ABORTED' });
    const timedOut = isTimeoutCause(cause) || (requestSignal.aborted && isTimeoutCause(requestSignal.reason));
    const err = new Error(timedOut
      ? `AppsFlyer ${report.type} report timed out after ${timeoutMs}ms while streaming ${from} to ${to}.`
      : `AppsFlyer ${report.type} CSV stream failed for ${from} to ${to}: ${cause?.message || 'stream error'}`);
    err.code = timedOut ? 'APPSFLYER_TIMEOUT' : (cause?.code || 'APPSFLYER_STREAM_ERROR');
    err.reportType = report.type; err.dateFrom = from; err.dateTo = to; err.cause = cause;
    console.error(JSON.stringify({
      event: timedOut ? 'appsflyer.report.timeout' : 'appsflyer.report.stream_error',
      reportType: report.type, dateFrom: from, dateTo: to,
      timeoutMs, durationMs: Date.now() - startedAt,
      rowsFetched: fetched, rowsInserted: inserted, bytes, code: String(err.code),
    }));
    throw err;
  }

  const durationMs = Date.now() - startedAt;
  console.info(JSON.stringify({
    event: 'appsflyer.report.completed', reportType: report.type,
    dateFrom: from, dateTo: to, status: response.status,
    rows: fetched, rowsAccepted: accepted, rowsFiltered: filtered, acceptedByEvent, rowsInserted: inserted, bytes, durationMs,
  }));
  if (fetched >= rowLimit) {
    const err = new Error(`Report ${report.type} reached the ${rowLimit} row cap. The streamed rows were stored in batches; split this date interval into smaller windows before treating the report as complete.`);
    err.code = 'APPSFLYER_ROW_CAP'; err.reportType = report.type;
    err.dateFrom = from; err.dateTo = to; err.rowsFetched = fetched; err.rowsInserted = inserted;
    throw err;
  }
  return { fetched, accepted, filtered, acceptedByEvent, inserted, bytes, durationMs };
}


function isLikelyEventFilterError(error) {
  const body = String(error?.message || error || '').toLowerCase();
  return /event[_\s-]*name|invalid.{0,30}event|event.{0,30}(invalid|unknown|not found|not supported|does not exist|unavailable)|unknown event/.test(body);
}

/**
 * Mirror the proven Apps Script request strategy: request the configured payable
 * event names together via event_name, then retry one event at a time only when
 * AppsFlyer rejects the combined event filter. Every returned row is still
 * validated locally by the tenant/app/campaign ingestion filter.
 */
export async function streamAppsFlyerReportWithEventFallback(args) {
  try {
    return {
      ...(await streamAppsFlyerReport(args)),
      rejectedEventNames: [],
    };
  } catch (combinedError) {
    const names = Array.isArray(args.eventNames) ? args.eventNames : [];
    // Only retry when AppsFlyer explicitly rejected the event-name filter.
    // A generic HTTP 400 can mean a daily download quota, invalid date range,
    // permissions or another hard failure; retrying those burns more API quota.
    if (!args.report?.eventFilter || Number(combinedError.status) !== 400 || names.length < 2 || !isLikelyEventFilterError(combinedError)) {
      throw combinedError;
    }

    console.warn(JSON.stringify({
      event: 'appsflyer.report.event_filter_fallback_started',
      reportType: args.report.type,
      eventCount: names.length,
    }));

    const results = [];
    const rejectedEventNames = [];
    for (const eventName of names) {
      try {
        results.push(await streamAppsFlyerReport({ ...args, eventNames: [eventName] }));
      } catch (singleError) {
        if (Number(singleError.status) === 400 && isLikelyEventFilterError(singleError)) {
          rejectedEventNames.push(eventName);
          console.warn(JSON.stringify({
            event: 'appsflyer.report.event_filter_rejected',
            reportType: args.report.type,
            eventName,
          }));
          continue;
        }
        throw singleError;
      }
    }

    if (!results.length) throw combinedError;
    const aggregate = {
      fetched: 0,
      accepted: 0,
      filtered: 0,
      acceptedByEvent: {},
      inserted: 0,
      rawRecordsInserted: 0,
      bytes: 0,
      durationMs: 0,
      rejectedEventNames,
    };
    for (const result of results) {
      aggregate.fetched += Number(result.fetched || 0);
      aggregate.accepted += Number(result.accepted || 0);
      aggregate.filtered += Number(result.filtered || 0);
      aggregate.inserted += Number(result.inserted || 0);
      aggregate.rawRecordsInserted += Number(result.rawRecordsInserted ?? result.inserted ?? 0);
      aggregate.bytes += Number(result.bytes || 0);
      aggregate.durationMs += Number(result.durationMs || 0);
      for (const [name, count] of Object.entries(result.acceptedByEvent || {})) {
        aggregate.acceptedByEvent[name] = (aggregate.acceptedByEvent[name] || 0) + Number(count || 0);
      }
    }
    console.info(JSON.stringify({
      event: 'appsflyer.report.event_filter_fallback_completed',
      reportType: args.report.type,
      successfulEventFilters: results.length,
      rejectedEventNames,
      rowsFetched: aggregate.fetched,
      rowsAccepted: aggregate.accepted,
      rowsInserted: aggregate.inserted,
      rawRecordsInserted: aggregate.rawRecordsInserted,
    }));
    return aggregate;
  }
}

// Compatibility wrapper for small validation requests that need the actual rows back.
// The worker uses streamAppsFlyerReport with a database batch callback instead.
export async function fetchAppsFlyerReport(args) {
  const rows = [];
  await streamAppsFlyerReport({
    ...args,
    onBatch: async batch => { rows.push(...batch); return { inserted: 0 }; },
  });
  return rows;
}

export async function fetchAllReports({ token, appId, tenantId = 'default', from, to, timezone, includeRetargeting = false, eventNames = null }) {
  const results = [];
  const standardReports = REPORTS;
  for (const report of standardReports) {
    const dateFrom = report.postAttribution ? from : from;
    const dateTo = report.postAttribution ? to : to;
    const rows = await fetchAppsFlyerReport({ token, appId, tenantId, report, from: dateFrom, to: dateTo, timezone, eventNames, detectFrom: report.postAttribution ? from : undefined, detectTo: report.postAttribution ? to : undefined });
    results.push({ reportType: report.type, rows });
  }
  if (includeRetargeting) {
    const retargetReports = [
      { type: 'retargeting_installs', path: 'installs-retarget/v5', dateBasis: 'install' },
      { type: 'retargeting_events', path: 'in-app-events-retarget/v5', dateBasis: 'event', eventFilter: true },
    ];
    for (const report of retargetReports) {
      const rows = await fetchAppsFlyerReport({ token, appId, tenantId, report, from, to, timezone, eventNames });
      results.push({ reportType: report.type, rows });
    }
  }
  return results;
}

export const reportDefinitions = REPORTS;
