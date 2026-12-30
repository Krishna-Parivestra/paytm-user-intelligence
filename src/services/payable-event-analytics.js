import { withTenant } from '../db/pool.js';
import { normalizeEventName } from '../utils/event-name.js';

const EVENT_REPORT_TYPES = ['in_app_events', 'retargeting_events'];
const FRAUD_REPORT_TYPES = ['p360_blocked_events', 'p360_post_attribution_events'];

function buildEventScope({ appId, from, to, timezone, campaignName, eventNames, filters = {} }) {
  const values = [appId, from, to, timezone, campaignName, eventNames, EVENT_REPORT_TYPES];
  const where = [
    `e.tenant_id=current_setting('app.tenant_id')::uuid`,
    `e.app_id=$1`,
    `e.report_type=ANY($7::text[])`,
    `regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')=ANY($6::text[])`,
    `e.occurred_at IS NOT NULL`,
    `e.occurred_at >= ($2::date::timestamp AT TIME ZONE $4)`,
    `e.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)`,
    `lower(btrim(COALESCE(e.campaign,'')))=lower(btrim($5))`,
  ];
  const add = (column, value, operator = '=') => {
    if (value === undefined || value === null || value === '' || value === 'all') return;
    values.push(operator === 'ILIKE' ? `%${String(value).slice(0, 120)}%` : value);
    where.push(`${column} ${operator} $${values.length}`);
  };
  add(`COALESCE(NULLIF(BTRIM(e.media_source),''),'Organic / Unattributed')`, filters.source);
  add(`COALESCE(NULLIF(BTRIM(e.region),''),'Unknown')`, filters.state, 'ILIKE');
  add(`COALESCE(NULLIF(BTRIM(e.device_brand),''),NULLIF(BTRIM(e.device_model),''),'Unknown OEM')`, filters.oem, 'ILIKE');
  add(`COALESCE(NULLIF(BTRIM(e.platform),''),'Unknown')`, filters.platform, 'ILIKE');
  if (filters.search) {
    const term = `%${String(filters.search).slice(0, 120)}%`;
    values.push(term);
    const n = values.length;
    where.push(`(COALESCE(e.media_source,'') ILIKE $${n} OR COALESCE(e.publisher_id,'') ILIKE $${n} OR COALESCE(e.sub_publisher_id,'') ILIKE $${n} OR COALESCE(e.region,'') ILIKE $${n} OR COALESCE(e.city,'') ILIKE $${n} OR COALESCE(e.device_model,'') ILIKE $${n} OR COALESCE(e.device_brand,'') ILIKE $${n})`);
  }

  // The snapshot table itself is already the canonical latest successful view:
  // writeSyncLog removes previous rows for the same report family/event dates and
  // removes this job's staging rows when a report fails. Filter event timestamps
  // directly to the selected window and require a successful report log. This
  // avoids the previous generated-series/latest-job join, which could make the
  // milestone cards appear unchanged when a user switched date windows.
  const cte = `WITH event_rows AS (
    SELECT e.id,cfg.event_name,e.report_type,e.occurred_at,
      COALESCE(NULLIF(BTRIM(e.media_source),''),'Organic / Unattributed') AS source,
      COALESCE(NULLIF(BTRIM(e.publisher_id),''),'(not set)') AS publisher,
      COALESCE(NULLIF(BTRIM(e.sub_publisher_id),''),'(not set)') AS sub_publisher,
      COALESCE(NULLIF(BTRIM(e.region),''),'Unknown') AS state,
      COALESCE(NULLIF(BTRIM(e.city),''),'Unknown') AS city,
      COALESCE(NULLIF(BTRIM(e.device_brand),''),NULLIF(BTRIM(e.device_model),''),'Unknown OEM') AS oem,
      COALESCE(NULLIF(BTRIM(e.device_model),''),'Unknown') AS device_model,
      COALESCE(NULLIF(BTRIM(e.platform),''),'Unknown') AS platform,
      COALESCE(NULLIF(BTRIM(e.os_version),''),'Unknown') AS os_version,
      '(not supplied)'::text AS device_price_band,
      e.event_revenue,e.event_revenue_currency AS currency
    FROM appsflyer_event_report_rows e
    JOIN app_event_configs cfg ON cfg.tenant_id=e.tenant_id AND cfg.app_id=e.app_id
      AND cfg.is_active=true AND cfg.is_payable=true
      AND regexp_replace(btrim(cfg.event_name), '[[:space:]]+', ' ', 'g')=regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')
    WHERE ${where.join(' AND ')}
      AND EXISTS (
        SELECT 1 FROM sync_logs l
        WHERE l.tenant_id=e.tenant_id AND l.app_id=e.app_id
          AND l.job_id=e.sync_job_id AND l.report_type=e.report_type AND l.status='succeeded'
      )
      AND (e.report_type='in_app_events' OR (e.report_type='retargeting_events' AND cfg.include_retargeting=true))
  )`;
  return { cte, values };
}

/** Raw AppsFlyer row reporting for each configured Paytm payable milestone. */
export async function getPayableEventAnalytics({ tenantId, appId, from, to, timezone = 'Asia/Kolkata', campaignName = 'parivestra_gold', filters = {} }) {
  return withTenant(tenantId, async client => {
    const configured = await client.query(`
      SELECT event_name,retention_day
      FROM app_event_configs
      WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
        AND is_active=true AND is_payable=true
      ORDER BY retention_day NULLS LAST,event_name`, [appId]);
    const eventNames = [...new Set(configured.rows.map(row => normalizeEventName(row.event_name)).filter(Boolean))];
    if (!eventNames.length) return { configured: false, events: [], daily: [], bySource: [], byGeo: [], byDevice: [], revenue: [], reportFamilies: [], fraud: [], meta: { from, to, campaignName } };

    const { cte, values } = buildEventScope({ appId, from, to, timezone, campaignName, eventNames, filters });

    // Build the filtered event population once per request. Previously every
    // dashboard breakdown reran the same snapshot-day, config and campaign joins.
    // This temporary table is transaction-scoped and is dropped automatically
    // by withTenant() on COMMIT; it is not persistent data.
    await client.query(`CREATE TEMP TABLE paytm_current_event_rows ON COMMIT DROP AS ${cte} SELECT * FROM event_rows`, values);
    await client.query('ANALYZE paytm_current_event_rows');

    const queryTasks = [
      () => client.query(`
        SELECT c.event_name,c.retention_day,COUNT(e.id)::int AS occurrences
        FROM app_event_configs c
        LEFT JOIN paytm_current_event_rows e ON e.event_name=c.event_name
        WHERE c.tenant_id=current_setting('app.tenant_id')::uuid AND c.app_id=$1
          AND c.is_active=true AND c.is_payable=true
        GROUP BY c.event_name,c.retention_day
        ORDER BY c.retention_day NULLS LAST,c.event_name`, [appId]),
      () => client.query(`
        SELECT to_char(e.occurred_at AT TIME ZONE $1,'YYYY-MM-DD') AS date,e.event_name,
          COUNT(*)::int AS occurrences
        FROM paytm_current_event_rows e GROUP BY 1,2 ORDER BY 1 DESC,2`, [timezone]),
      () => client.query(`
        SELECT e.event_name,e.source,e.publisher,e.sub_publisher,COUNT(*)::int AS occurrences
        FROM paytm_current_event_rows e GROUP BY 1,2,3,4 ORDER BY e.event_name,occurrences DESC,e.source LIMIT 250`),
      () => client.query(`
        SELECT e.event_name,e.state,e.city,COUNT(*)::int AS occurrences
        FROM paytm_current_event_rows e GROUP BY 1,2,3 ORDER BY e.event_name,occurrences DESC LIMIT 250`),
      () => client.query(`
        SELECT e.event_name,e.oem,e.device_model,e.platform,e.os_version,e.device_price_band,
          COUNT(*)::int AS occurrences
        FROM paytm_current_event_rows e GROUP BY 1,2,3,4,5,6 ORDER BY e.event_name,occurrences DESC LIMIT 250`),
      () => client.query(`
        SELECT e.event_name,COALESCE(NULLIF(e.currency,''),'(currency not supplied)') AS currency,
          COUNT(*) FILTER(WHERE e.event_revenue IS NOT NULL)::int AS revenue_rows,
          COALESCE(SUM(e.event_revenue),0)::numeric AS event_revenue
        FROM paytm_current_event_rows e GROUP BY 1,2 ORDER BY 1,2`),
      () => client.query(`
        SELECT c.event_name,e.report_type,COUNT(*)::int AS raw_report_rows
        FROM paytm_current_event_rows e JOIN app_event_configs c ON c.tenant_id=current_setting('app.tenant_id')::uuid
          AND c.app_id=$1 AND c.is_active=true AND c.is_payable=true
          AND c.event_name=e.event_name
        GROUP BY c.event_name,e.report_type ORDER BY c.event_name,e.report_type`, [appId]),
      () => client.query(`SELECT c.event_name,e.report_type,
          COALESCE(NULLIF(BTRIM(e.media_source),''),'Organic / Unattributed') AS source,
          COUNT(*)::int AS records
        FROM raw_records e JOIN app_event_configs c ON c.tenant_id=e.tenant_id AND c.app_id=e.app_id
          AND c.is_active=true AND c.is_payable=true
          AND regexp_replace(btrim(c.event_name), '[[:space:]]+', ' ', 'g')=regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')
        WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
          AND e.report_type=ANY($6::text[]) AND regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')=ANY($5::text[])
          AND COALESCE(e.occurred_at,e.detection_at,e.install_at) IS NOT NULL
          AND COALESCE(e.occurred_at,e.detection_at,e.install_at) >= ($2::date::timestamp AT TIME ZONE $4)
          AND COALESCE(e.occurred_at,e.detection_at,e.install_at) < (($3::date + 1)::timestamp AT TIME ZONE $4)
          AND lower(btrim(COALESCE(e.campaign,'')))=lower(btrim($7))
          AND ($8::text IS NULL OR e.media_source=$8)
        GROUP BY c.event_name,e.report_type,source ORDER BY c.event_name,e.report_type,records DESC`,
        [appId,from,to,timezone,eventNames,FRAUD_REPORT_TYPES,campaignName,filters.source || null]),
    ];
    const queryResults = [];
    for (const runQuery of queryTasks) queryResults.push(await runQuery());
    const [summary, daily, bySource, byGeo, byDevice, revenue, reportFamilies, fraud] = queryResults;

    const reportRowsByEvent = new Map();
    for (const row of reportFamilies.rows) reportRowsByEvent.set(row.event_name, (reportRowsByEvent.get(row.event_name) || 0) + Number(row.raw_report_rows || 0));
    const eventDefinitions = configured.rows.map(row => ({ eventName: row.event_name, retentionDay: row.retention_day === null ? null : Number(row.retention_day) }));
    return {
      configured: true,
      events: summary.rows.map(row => ({
        ...row,
        retention_day: row.retention_day === null ? null : Number(row.retention_day),
        occurrences: Number(row.occurrences || 0),
        source_report_rows: Number(reportRowsByEvent.get(row.event_name) || 0),
      })),
      daily: daily.rows.map(row => ({ ...row, occurrences: Number(row.occurrences || 0) })),
      bySource: bySource.rows.map(row => ({ ...row, occurrences: Number(row.occurrences || 0) })),
      byGeo: byGeo.rows.map(row => ({ ...row, occurrences: Number(row.occurrences || 0) })),
      byDevice: byDevice.rows.map(row => ({ ...row, occurrences: Number(row.occurrences || 0) })),
      revenue: revenue.rows.map(row => ({ ...row, revenue_rows: Number(row.revenue_rows || 0), event_revenue: Number(row.event_revenue || 0) })),
      reportFamilies: reportFamilies.rows.map(row => ({ ...row, raw_report_rows: Number(row.raw_report_rows || 0) })),
      fraud: fraud.rows.map(row => ({ ...row, records: Number(row.records || 0) })),
      eventDefinitions,
      meta: {
        from, to, timezone, campaignName,
        counting: 'Each matching row from the successful AppsFlyer In-App Events report and, when enabled, Retargeting In-App Events report is counted separately. No AppsFlyer ID matching, identity deduplication or cross-report deduplication is used. The latest successful report snapshot is selected per report family and event date so rerunning the same range does not add a second copy.',
      },
    };
  });
}
