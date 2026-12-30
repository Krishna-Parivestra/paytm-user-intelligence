import { withTenant } from '../db/pool.js';
import { config } from '../config.js';

function oemExpression(alias = 'i') {
  return `CASE
    WHEN NULLIF(BTRIM(COALESCE(${alias}.device_brand,'')),'') IS NOT NULL THEN initcap(${alias}.device_brand)
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%iphone%' OR lower(COALESCE(${alias}.platform,''))='ios' THEN 'Apple'
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%samsung%' OR lower(COALESCE(${alias}.device_model,'')) LIKE '%galaxy%' OR lower(COALESCE(${alias}.device_model,'')) LIKE 'sm-%' THEN 'Samsung'
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%vivo%' THEN 'Vivo'
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%redmi%' OR lower(COALESCE(${alias}.device_model,'')) LIKE '%xiaomi%' OR lower(COALESCE(${alias}.device_model,'')) LIKE '%poco%' THEN 'Xiaomi'
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%oneplus%' THEN 'OnePlus'
    WHEN lower(COALESCE(${alias}.device_model,'')) LIKE '%motorola%' OR lower(COALESCE(${alias}.device_model,'')) LIKE '%moto%' THEN 'Motorola'
    ELSE COALESCE(NULLIF(${alias}.device_brand,''),NULLIF(${alias}.device_model,''),'Unknown OEM') END`;
}

const sourceExpr = alias => `COALESCE(NULLIF(${alias}.media_source,''),'Organic / Unattributed')`;
const campaignExpr = alias => `COALESCE(NULLIF(${alias}.campaign,''),'(not set)')`;
const publisherExpr = alias => `COALESCE(NULLIF(${alias}.publisher_id,''),'(not set)')`;
const deviceExpr = alias => `COALESCE(NULLIF(${alias}.device_model,''),'Unknown')`;
const stateExpr = alias => `COALESCE(NULLIF(${alias}.region,''),'Unknown')`;
const platformExpr = alias => `CASE WHEN lower(COALESCE(${alias}.platform,''))='ios' THEN 'iOS' ELSE COALESCE(NULLIF(${alias}.platform,''),'Android') END`;

/**
 * Client-facing acquisition view.
 * - Installs are grouped by install date.
 * - Payable events are grouped by AppsFlyer Event Time.
 * - Payable is the raw row count across all active configured payable event names.
 * - No install join, CTIT filter, Protect360 exclusion or backend validation is
 *   applied to the raw payable count. Missing install metadata never hides an event.
 */
export async function getCohorts({ tenantId, appId, from, to, timezone = config.timezone, eventNames, eventName = config.payableEventName, source, oem, state, platform, search }) {
  return withTenant(tenantId, async client => {
    const payableEventNames = [...new Set((Array.isArray(eventNames) ? eventNames : [eventName]).map(value => String(value || '')).filter(Boolean))];
    const params = [appId, from, to, payableEventNames, timezone, config.paytmCampaignName];
    const installWhere = [
      `COALESCE(i.install_at,i.occurred_at) >= ($2::date::timestamp AT TIME ZONE $5)`,
      `COALESCE(i.install_at,i.occurred_at) < (($3::date + 1)::timestamp AT TIME ZONE $5)`,
    ];
    const eventWhere = [
      `e.occurred_at >= ($2::date::timestamp AT TIME ZONE $5)`,
      `e.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $5)`,
      `e.occurred_at IS NOT NULL`,
      `e.occurred_at <= now()`,
      `lower(btrim(COALESCE(e.campaign,'')))=lower($6)`,
    ];

    let sourceParam = null, oemParam = null, stateParam = null, platformParam = null, searchParam = null;
    if (source) {
      params.push(source); sourceParam = `$${params.length}`;
      installWhere.push(`${sourceExpr('i')}=${sourceParam}`);
      eventWhere.push(`${sourceExpr('e')}=${sourceParam}`);
    }
    if (oem) {
      params.push(oem); oemParam = `$${params.length}`;
      installWhere.push(`${oemExpression('i')} ILIKE ${oemParam}`);
      eventWhere.push(`${oemExpression('e')} ILIKE ${oemParam}`);
    }
    if (state) {
      params.push(state); stateParam = `$${params.length}`;
      installWhere.push(`${stateExpr('i')} ILIKE ${stateParam}`);
      eventWhere.push(`${stateExpr('e')} ILIKE ${stateParam}`);
    }
    if (platform) {
      params.push(platform); platformParam = `$${params.length}`;
      installWhere.push(`${platformExpr('i')} ILIKE ${platformParam}`);
      eventWhere.push(`${platformExpr('e')} ILIKE ${platformParam}`);
    }
    if (search) {
      params.push(`%${String(search).slice(0, 120)}%`); searchParam = `$${params.length}`;
      const searchExpr = alias => `(
        COALESCE(${alias}.media_source,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.campaign,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.publisher_id,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.sub_publisher_id,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.device_model,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.device_brand,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.region,'') ILIKE ${searchParam} OR
        COALESCE(${alias}.city,'') ILIKE ${searchParam}
      )`;
      installWhere.push(searchExpr('i'));
      eventWhere.push(searchExpr('e'));
    }

    const sql = `
      WITH install_rows AS (
        SELECT DISTINCT ON (COALESCE(i.appsflyer_id_hash,'missing:'||i.id::text))
          date_trunc('month',COALESCE(i.install_at,i.occurred_at) AT TIME ZONE $5)::date AS month_start,
          ${sourceExpr('i')} AS source,
          ${campaignExpr('i')} AS campaign,
          ${publisherExpr('i')} AS publisher,
          ${deviceExpr('i')} AS device_model,
          ${oemExpression('i')} AS oem,
          ${stateExpr('i')} AS state,
          ${platformExpr('i')} AS platform,
          i.appsflyer_id_hash,
          i.ctit_seconds
        FROM raw_records i
        WHERE i.tenant_id=current_setting('app.tenant_id')::uuid
          AND i.app_id=$1
          AND i.report_type IN ('installs','organic_installs','retargeting_installs')
          AND ${installWhere.join(' AND ')}
        ORDER BY COALESCE(i.appsflyer_id_hash,'missing:'||i.id::text),i.ingested_at DESC,i.id DESC
      ),
      install_groups AS (
        SELECT month_start,source,campaign,publisher,device_model,oem,state,platform,
          COUNT(*)::int AS installs,
          COUNT(DISTINCT appsflyer_id_hash)::int AS unique_installs,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND (ctit_seconds<10 OR ctit_seconds>86400))::int AS ctit_flags
        FROM install_rows
        GROUP BY month_start,source,campaign,publisher,device_model,oem,state,platform
      ),
      payable_event_rows AS (
        SELECT date_trunc('month',e.occurred_at AT TIME ZONE $5)::date AS month_start,
          ${sourceExpr('e')} AS source,
          ${campaignExpr('e')} AS campaign,
          ${publisherExpr('e')} AS publisher,
          ${deviceExpr('e')} AS device_model,
          ${oemExpression('e')} AS oem,
          ${stateExpr('e')} AS state,
          ${platformExpr('e')} AS platform,
          e.id AS event_id,
          e.appsflyer_id_hash,
          e.customer_user_id_hash,
          e.transaction_id_hash,
          e.ctit_seconds
        FROM raw_records e
        WHERE e.tenant_id=current_setting('app.tenant_id')::uuid
          AND e.app_id=$1
          AND e.report_type IN ('in_app_events','organic_in_app_events','retargeting_events')
          AND e.event_name=ANY($4::text[])
          AND ${eventWhere.join(' AND ')}
      ),
      payable_groups AS (
        SELECT month_start,source,campaign,publisher,device_model,oem,state,platform,
          COUNT(*)::int AS raw_payable,
          COUNT(*)::int AS payable,
          COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash,transaction_id_hash,'event:'||event_id::text))::int AS unique_payable,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND (ctit_seconds<10 OR ctit_seconds>86400))::int AS ctit_flagged_payable
        FROM payable_event_rows
        GROUP BY month_start,source,campaign,publisher,device_model,oem,state,platform
      ),
      group_keys AS (
        SELECT month_start,source,campaign,publisher,device_model,oem,state,platform FROM install_groups
        UNION
        SELECT month_start,source,campaign,publisher,device_model,oem,state,platform FROM payable_groups
      )
      SELECT to_char(g.month_start,'YYYY-MM') AS month,
        g.source,g.campaign,g.publisher,g.device_model AS "deviceModel",g.oem,g.state,g.platform,
        COALESCE(i.installs,0)::int AS installs,
        COALESCE(i.unique_installs,0)::int AS "uniqueInstalls",
        COALESCE(p.raw_payable,0)::int AS "rawPayable",
        COALESCE(p.payable,0)::int AS payable,
        COALESCE(p.unique_payable,0)::int AS "uniquePayable",
        COALESCE(p.ctit_flagged_payable,0)::int AS "ctitFlaggedPayable",
        0::int AS "matchedPayable",0::int AS "exactMatches",0::int AS "identityMatches",
        0::int AS validated,0::int AS "billableInstalls",0::int AS "p360ExcludedInstalls",
        0::int AS "validTx",0::int AS "valueTx",0::numeric AS tpv,NULL::numeric AS atv,NULL::text AS "valueCurrency",
        0::int AS "fraudInstall",0::int AS "blockedInstall",0::int AS "blockedEvent",
        0::int AS "postAttributionEvent",0::int AS "fraudEvent",0::int AS "attributablePostFraud",
        COALESCE(i.ctit_flags,0)::int AS ctit,NULL::numeric AS spend,
        NULL::numeric AS d30,0::int AS "d30Base",0::int AS "d30Retained",
        NULL::numeric AS d90,0::int AS "d90Base",0::int AS "d90Retained",
        NULL::numeric AS d180,0::int AS "d180Base",0::int AS "d180Retained",
        NULL::numeric AS repeat,0::int AS "repeatBase"
      FROM group_keys g
      LEFT JOIN install_groups i USING(month_start,source,campaign,publisher,device_model,oem,state,platform)
      LEFT JOIN payable_groups p USING(month_start,source,campaign,publisher,device_model,oem,state,platform)
      ORDER BY g.month_start DESC,COALESCE(p.payable,0) DESC,COALESCE(i.installs,0) DESC
      LIMIT 2000`;

    const result = await client.query(sql, params);
    return result.rows.map(row => ({ ...row, appId, month: row.month }));
  });
}

/** Lightweight availability summary. It intentionally avoids expensive per-event
 * identity/transaction matching on the client-facing dashboard refresh. */
export async function getDataAvailability({ tenantId, appId, eventNames, eventName = config.payableEventName }) {
  return withTenant(tenantId, async client => {
    const payableEventNames = [...new Set((Array.isArray(eventNames) ? eventNames : [eventName]).map(value => String(value || '')).filter(Boolean))];
    const [reportResult, syncResult, backendResult, matchingResult] = await Promise.all([
      client.query(`SELECT report_type,MAX(ingested_at) AS last_ingested,COUNT(*)::int AS row_count
        FROM raw_records WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
          AND (report_type NOT IN ('p360_blocked_events','p360_post_attribution_events')
            OR event_name=ANY($2::text[]))
        GROUP BY report_type ORDER BY report_type`, [appId, payableEventNames]),
      client.query(`SELECT DISTINCT ON (report_type) report_type,status,created_at,error_code
        FROM sync_logs WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
        ORDER BY report_type,created_at DESC`, [appId]),
      client.query(`SELECT COUNT(*)::int AS transactions FROM backend_transactions
        WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1`, [appId]),
      client.query(`SELECT COUNT(DISTINCT e.id)::int AS matched
        FROM raw_records e JOIN backend_transactions bt
          ON bt.tenant_id=e.tenant_id AND bt.app_id=e.app_id
          AND e.transaction_id_hash IS NOT NULL
          AND bt.transaction_ref_hash=e.transaction_id_hash
        WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
          AND e.report_type IN ('in_app_events','organic_in_app_events','retargeting_events') AND e.event_name=ANY($2::text[])`, [appId, payableEventNames]),
    ]);
    const reportMap = Object.fromEntries(reportResult.rows.map(r => [r.report_type, {
      lastIngested: r.last_ingested, rowCount: r.row_count,
    }]));
    for (const log of syncResult.rows) {
      reportMap[log.report_type] = {
        ...(reportMap[log.report_type] || { rowCount: 0, lastIngested: null }),
        lastStatus: log.status, lastAttemptAt: log.created_at, lastErrorCode: log.error_code,
      };
    }
    const p360Keys = ['p360_blocked_installs','p360_post_attribution_installs','p360_blocked_events','p360_post_attribution_events'];
    const nowMs = Date.now();
    const p360Complete = p360Keys.every(k => reportMap[k]?.lastStatus === 'succeeded' &&
      reportMap[k]?.lastAttemptAt && (nowMs - new Date(reportMap[k].lastAttemptAt).getTime()) < 36*60*60*1000);
    // Existing restored datasets may contain P360 rows without recent sync-log entries.
    // Treat those as available for analysis, while retaining p360Complete as a freshness signal.
    const p360Available = p360Keys.some(k => Number(reportMap[k]?.rowCount || 0) > 0 || reportMap[k]?.lastStatus === 'succeeded');
    const backendRows = Number(backendResult.rows[0]?.transactions || 0);
    const matched = Number(matchingResult.rows[0]?.matched || 0);
    return {
      reports: reportMap,
      p360Complete,
      p360Available,
      backend: backendRows > 0,
      backendMatching: matched > 0,
      backendRows,
      matchedPayableEvents: matched,
      retention: false, retentionD30: false, retentionD90: false, retentionD180: false,
      maturedFirstPayers: 0,
      spend: false,
      lastSync: syncResult.rows.reduce((max,r) => !max || new Date(r.created_at) > new Date(max) ? r.created_at : max, null),
    };
  });
}

/**
 * Event-first Protect360 view. The Fraud & Trust workspace is paid-event focused,
 * so only the two in-app event report families are returned and both are scoped
 * to all active configured payable events. Install-level Protect360 reports
 * remain available in Level 1 acquisition diagnostics, not in this workspace.
 */
export async function getFraudIntelligence({ tenantId, appId, from, to, timezone = config.timezone, eventNames, eventName = config.payableEventName, source, oem, state, platform, search }) {
  return withTenant(tenantId, async client => {
    const reportTypes = [
      'p360_blocked_events',
      'p360_post_attribution_events',
    ];
    const payableEventNames = [...new Set((Array.isArray(eventNames) ? eventNames : [eventName]).map(value => String(value || '')).filter(Boolean))];
    const values = [appId, from, to, timezone, reportTypes, payableEventNames];
    const filters = [];
    if (source) { values.push(source); filters.push(`${sourceExpr('r')}=$${values.length}`); }
    if (oem) { values.push(oem); filters.push(`${oemExpression('r')} ILIKE $${values.length}`); }
    if (state) { values.push(state); filters.push(`${stateExpr('r')} ILIKE $${values.length}`); }
    if (platform) { values.push(platform); filters.push(`${platformExpr('r')}=$${values.length}`); }
    if (search) {
      values.push(`%${String(search).replace(/[\%_]/g,'\\$&')}%`);
      filters.push(`concat_ws(' ',${sourceExpr('r')},${campaignExpr('r')},${publisherExpr('r')},${deviceExpr('r')},${oemExpression('r')},${stateExpr('r')},${platformExpr('r')}) ILIKE $${values.length}`);
    }
    const result = await client.query(`
      SELECT r.report_type,
        to_char(date_trunc('month',(
          CASE WHEN r.report_type IN ('p360_blocked_installs','p360_post_attribution_installs')
            THEN COALESCE(r.install_at,r.occurred_at,r.detection_at)
            ELSE COALESCE(r.occurred_at,r.detection_at,r.install_at) END
        ) AT TIME ZONE $4),'YYYY-MM') AS month,
        COALESCE(NULLIF(BTRIM(r.media_source),''),'Unknown source') AS source,
        COALESCE(NULLIF(BTRIM(r.campaign),''),'(not set)') AS campaign,
        COALESCE(NULLIF(BTRIM(r.publisher_id),''),'(not set)') AS publisher,
        COALESCE(NULLIF(BTRIM(r.device_model),''),'Unknown device') AS device_model,
        ${oemExpression('r')} AS oem,
        COALESCE(NULLIF(BTRIM(r.region),''),'Unknown') AS state,
        CASE WHEN lower(COALESCE(r.platform,''))='ios' THEN 'iOS'
          ELSE COALESCE(NULLIF(r.platform,''),'Android') END AS platform,
        COUNT(*)::int AS row_count,
        COUNT(DISTINCT COALESCE(r.appsflyer_id_hash,r.customer_user_id_hash,r.transaction_id_hash,'row:'||r.id::text))::int AS unique_rows
      FROM raw_records r
      WHERE r.tenant_id=current_setting('app.tenant_id')::uuid
        AND r.app_id=$1 AND r.report_type=ANY($5::text[])
        AND r.event_name=ANY($6::text[])
        ${filters.length ? `AND ${filters.join(' AND ')}` : ''}
        AND ((CASE WHEN r.report_type IN ('p360_blocked_installs','p360_post_attribution_installs')
          THEN COALESCE(r.install_at,r.occurred_at,r.detection_at)
          ELSE COALESCE(r.occurred_at,r.detection_at,r.install_at) END AT TIME ZONE $4)::date
          BETWEEN $2::date AND $3::date)
      GROUP BY 1,2,3,4,5,6,7,8,9
      ORDER BY 1,2 DESC,10 DESC
      LIMIT 10000`, values);

    const summary = Object.fromEntries(reportTypes.map(type => [type, 0]));
    const bySource = new Map();
    const byOem = new Map();
    const riskCohorts = new Map();
    for (const row of result.rows) {
      const value = Number(row.row_count || 0);
      summary[row.report_type] = (summary[row.report_type] || 0) + value;
      const add = (map, key, label) => {
        if (!map.has(key)) map.set(key, { [label]: key,
          p360_blocked_events: 0, p360_post_attribution_events: 0 });
        map.get(key)[row.report_type] += value;
      };
      add(bySource, row.source, 'source');
      add(byOem, row.oem, 'oem');
      const key = [row.month,row.device_model,row.state,row.source,row.publisher,row.oem].join('|');
      if (!riskCohorts.has(key)) riskCohorts.set(key, {
        month: row.month, deviceModel: row.device_model, state: row.state,
        source: row.source, publisher: row.publisher, oem: row.oem,
        blockedEvents: 0, postAttributionEvents: 0,
      });
      const target = riskCohorts.get(key);
      if (row.report_type === 'p360_blocked_events') target.blockedEvents += value;
      if (row.report_type === 'p360_post_attribution_events') target.postAttributionEvents += value;
    }
    return {
      summary,
      bySource: [...bySource.values()].sort((a,b) =>
        b.p360_post_attribution_events+b.p360_blocked_events - a.p360_post_attribution_events-a.p360_blocked_events),
      byOem: [...byOem.values()].sort((a,b) =>
        b.p360_post_attribution_events+b.p360_blocked_events - a.p360_post_attribution_events-a.p360_blocked_events),
      riskCohorts: [...riskCohorts.values()].sort((a,b) =>
        (b.postAttributionEvents+b.blockedEvents)-(a.postAttributionEvents+a.blockedEvents)).slice(0,500),
      eventNames: payableEventNames,
    };
  });
}
