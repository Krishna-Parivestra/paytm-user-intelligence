import { withTenant } from '../db/pool.js';
import { parsePartnersDailyPayload, calculateClickToInstallRate, calculateInstallClickRate } from '../utils/performance-metrics.js';

/**
 * Level 1 attribution view. Installs use install time; payable events use Event
 * Time. Event attribution prefers the matching install's last-click dimensions.
 * AppsFlyer events remain raw attributed events until separately validated by
 * the Paytm backend.
 */
export async function getLevelOneAttribution({ tenantId, appId, from, to, timezone = 'Asia/Kolkata', eventNames, eventName, sourceFilter = '', oemFilter = '', stateFilter = '', platformFilter = '', searchFilter = '' }) {
  return withTenant(tenantId, async client => {
    const payableEventNames = [...new Set((Array.isArray(eventNames) ? eventNames : [eventName]).map(value => String(value || '')).filter(Boolean))];
    const params = [appId, from, to, timezone, payableEventNames];
    const installCte = `
      WITH install_rows AS (
        SELECT DISTINCT ON (COALESCE(r.appsflyer_id_hash, 'row:' || r.id::text))
          r.id, r.appsflyer_id_hash, r.customer_user_id_hash,
          COALESCE(NULLIF(BTRIM(r.media_source), ''), 'Organic / Unattributed') AS source,
          COALESCE(NULLIF(BTRIM(r.publisher_id), ''), '(not set)') AS publisher,
          COALESCE(NULLIF(BTRIM(r.sub_publisher_id), ''), '(not set)') AS sub_publisher,
          COALESCE(NULLIF(BTRIM(r.region), ''), 'Unknown') AS state,
          COALESCE(NULLIF(BTRIM(r.device_brand), ''), 'Unknown OEM') AS oem,
          COALESCE(NULLIF(BTRIM(r.device_model), ''), 'Unknown') AS device_model,
          CASE WHEN lower(COALESCE(r.platform, '')) = 'ios' THEN 'iOS'
               ELSE COALESCE(NULLIF(BTRIM(r.platform), ''), 'Unknown') END AS platform,
          COALESCE(NULLIF(BTRIM(r.os_version), ''), 'Unknown') AS os_version,
          COALESCE(NULLIF(BTRIM(r.device_price_band), ''), 'Unclassified') AS device_price_band,
          r.ctit_seconds,
          COALESCE(r.install_at, r.occurred_at) AS install_at,
          EXISTS (
            SELECT 1 FROM raw_records f
            WHERE f.tenant_id = r.tenant_id AND f.app_id = r.app_id
              AND f.report_type IN ('p360_blocked_installs','p360_post_attribution_installs')
              AND f.appsflyer_id_hash = r.appsflyer_id_hash
          ) AS p360_excluded
        FROM raw_records r
        WHERE r.tenant_id = current_setting('app.tenant_id')::uuid
          AND r.app_id = $1
          AND r.report_type IN ('installs','organic_installs','retargeting_installs')
          AND COALESCE(r.install_at, r.occurred_at) IS NOT NULL
          AND COALESCE(r.install_at, r.occurred_at) >= ($2::date::timestamp AT TIME ZONE $4)
          AND COALESCE(r.install_at, r.occurred_at) < (($3::date + 1)::timestamp AT TIME ZONE $4)
        ORDER BY COALESCE(r.appsflyer_id_hash, 'row:' || r.id::text), COALESCE(r.install_at,r.occurred_at) DESC, r.ingested_at DESC, r.id DESC
      ), event_candidates AS (
        SELECT e.id AS event_id, e.payload_hash, e.transaction_id_hash, e.report_type,
          e.appsflyer_id_hash, e.customer_user_id_hash,
          COALESCE(NULLIF(BTRIM(i.source), ''), NULLIF(BTRIM(e.media_source), ''), 'Organic / Unattributed') AS source,
          COALESCE(NULLIF(BTRIM(i.publisher), ''), NULLIF(BTRIM(e.publisher_id), ''), '(not set)') AS publisher,
          COALESCE(NULLIF(BTRIM(i.sub_publisher), ''), NULLIF(BTRIM(e.sub_publisher_id), ''), '(not set)') AS sub_publisher,
          COALESCE(NULLIF(BTRIM(i.state), ''), NULLIF(BTRIM(e.region), ''), 'Unknown') AS state,
          COALESCE(NULLIF(BTRIM(i.oem), ''), NULLIF(BTRIM(e.device_brand), ''), 'Unknown OEM') AS oem,
          COALESCE(NULLIF(BTRIM(i.device_model), ''), NULLIF(BTRIM(e.device_model), ''), 'Unknown') AS device_model,
          COALESCE(NULLIF(BTRIM(i.platform), ''), CASE WHEN lower(COALESCE(e.platform,''))='ios' THEN 'iOS' ELSE NULLIF(BTRIM(e.platform),'') END, 'Unknown') AS platform,
          COALESCE(NULLIF(BTRIM(i.os_version), ''), NULLIF(BTRIM(e.os_version), ''), 'Unknown') AS os_version,
          COALESCE(NULLIF(BTRIM(i.device_price_band), ''), 'Unclassified') AS device_price_band,
          e.occurred_at
        FROM raw_records e
        LEFT JOIN LATERAL (
          SELECT r.media_source AS source, r.publisher_id AS publisher,
            r.sub_publisher_id AS sub_publisher, r.region AS state,
            NULLIF(BTRIM(r.device_brand),'') AS oem,
            r.device_model, r.platform, r.os_version, r.device_price_band
          FROM raw_records r
          WHERE r.tenant_id=e.tenant_id AND r.app_id=e.app_id
            AND r.report_type IN ('installs','organic_installs','retargeting_installs')
            AND r.appsflyer_id_hash=e.appsflyer_id_hash
            AND COALESCE(r.install_at,r.occurred_at) <= e.occurred_at
          ORDER BY COALESCE(r.install_at,r.occurred_at) DESC, r.ingested_at DESC, r.id DESC
          LIMIT 1
        ) i ON TRUE
        WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
          AND e.report_type IN ('in_app_events','organic_in_app_events','retargeting_events')
          AND e.event_name=ANY($5::text[]) AND e.occurred_at IS NOT NULL
          AND e.occurred_at >= ($2::date::timestamp AT TIME ZONE $4)
          AND e.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
      ), event_rows AS (
        -- A transaction can appear in more than one AppsFlyer report family.
        -- Deduplicate cross-report copies using its transaction reference, with
        -- the exact source-row fingerprint as a safe fallback when no reference exists.
        SELECT DISTINCT ON (COALESCE(NULLIF(transaction_id_hash, ''), payload_hash)) *
        FROM event_candidates
        ORDER BY COALESCE(NULLIF(transaction_id_hash, ''), payload_hash),
          CASE report_type WHEN 'in_app_events' THEN 0 WHEN 'organic_in_app_events' THEN 1 ELSE 2 END,
          event_id
      )`;

    // Materialise the expensive base populations once per request. The previous
    // version embedded the same install/event CTE in eight separate aggregate
    // queries, multiplying scans and lateral lookups on every dashboard refresh.
    await client.query(`CREATE TEMP TABLE level_one_install_rows ON COMMIT DROP AS ${installCte} SELECT * FROM install_rows`, params);
    await client.query(`CREATE TEMP TABLE level_one_event_rows ON COMMIT DROP AS ${installCte} SELECT * FROM event_rows`, params);
    await client.query('ANALYZE level_one_install_rows');
    await client.query('ANALYZE level_one_event_rows');

    const sourceTasks = [
      () => client.query(`
        WITH combined AS (
          SELECT source,publisher,sub_publisher,COUNT(*)::int AS installs,0::int AS attributed_transactions,0::int AS unique_transacting_users
          FROM level_one_install_rows GROUP BY source,publisher,sub_publisher
          UNION ALL
          SELECT source,publisher,sub_publisher,0::int,COUNT(*)::int,
            COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash,'event:'||event_id::text))::int
          FROM level_one_event_rows GROUP BY source,publisher,sub_publisher
        )
        SELECT source,publisher,sub_publisher,SUM(installs)::int AS installs,
          SUM(attributed_transactions)::int AS attributed_transactions,
          SUM(unique_transacting_users)::int AS unique_transacting_users
        FROM combined GROUP BY source,publisher,sub_publisher
        ORDER BY SUM(attributed_transactions) DESC,SUM(installs) DESC LIMIT 2000`),
      () => client.query(`
        SELECT source,
          COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash,'event:'||event_id::text))::int AS unique_transacting_users
        FROM level_one_event_rows GROUP BY source ORDER BY source`),
      () => client.query(`
        WITH combined AS (
          SELECT state,COUNT(*)::int AS installs,0::int AS attributed_transactions,0::int AS unique_transacting_users
          FROM level_one_install_rows GROUP BY state
          UNION ALL
          SELECT state,0::int,COUNT(*)::int,
            COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash,'event:'||event_id::text))::int
          FROM level_one_event_rows GROUP BY state
        )
        SELECT state,SUM(installs)::int AS installs,SUM(attributed_transactions)::int AS attributed_transactions,
          SUM(unique_transacting_users)::int AS unique_transacting_users
        FROM combined GROUP BY state ORDER BY SUM(attributed_transactions) DESC,SUM(installs) DESC LIMIT 500`),
      () => client.query(`
        WITH combined AS (
          SELECT oem,device_model,platform,os_version,device_price_band,
            COUNT(*)::int AS installs,0::int AS attributed_transactions
          FROM level_one_install_rows GROUP BY oem,device_model,platform,os_version,device_price_band
          UNION ALL
          SELECT oem,device_model,platform,os_version,device_price_band,
            0::int,COUNT(*)::int
          FROM level_one_event_rows GROUP BY oem,device_model,platform,os_version,device_price_band
        )
        SELECT oem,device_model,platform,os_version,device_price_band,
          SUM(installs)::int AS installs,SUM(attributed_transactions)::int AS attributed_transactions
        FROM combined GROUP BY oem,device_model,platform,os_version,device_price_band
        ORDER BY SUM(attributed_transactions) DESC,SUM(installs) DESC LIMIT 1000`),
      () => client.query(`
        SELECT COUNT(*)::int AS installs,
          COUNT(*) FILTER(WHERE ctit_seconds IS NOT NULL AND ctit_seconds<10)::int AS ctit_under_10s,
          COUNT(*) FILTER(WHERE ctit_seconds IS NOT NULL AND ctit_seconds>86400)::int AS ctit_over_24h,
          COUNT(*) FILTER(WHERE ctit_seconds IS NULL)::int AS ctit_missing,
          COUNT(*) FILTER(WHERE p360_excluded)::int AS p360_excluded_installs,
          COUNT(*) FILTER(WHERE NOT p360_excluded AND (ctit_seconds IS NULL OR (ctit_seconds>=10 AND ctit_seconds<=86400)))::int AS provisional_billable_candidates
        FROM level_one_install_rows`),
      () => client.query(`
        SELECT source,
          COUNT(*)::int AS installs,
          COUNT(ctit_seconds)::int AS ctit_assessed,
          ROUND(AVG(ctit_seconds))::int AS average_ctit_seconds,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ctit_seconds) FILTER (WHERE ctit_seconds IS NOT NULL) AS median_ctit_seconds,
          PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY ctit_seconds) FILTER (WHERE ctit_seconds IS NOT NULL) AS p90_ctit_seconds,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND ctit_seconds<10)::int AS ctit_under_10s,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND ctit_seconds>=10 AND ctit_seconds<=86400)::int AS ctit_in_range,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND ctit_seconds>86400)::int AS ctit_over_24h,
          COUNT(*) FILTER (WHERE ctit_seconds IS NULL)::int AS ctit_missing,
          COUNT(*) FILTER (WHERE p360_excluded)::int AS p360_excluded_installs
        FROM level_one_install_rows
        WHERE ($1::text IS NULL OR source=$1)
          AND ($2::text IS NULL OR oem=$2)
          AND ($3::text IS NULL OR state=$3)
          AND ($4::text IS NULL OR platform=$4)
          AND ($5::text IS NULL OR CONCAT_WS(' ',source,oem,state,device_model,platform,os_version) ILIKE $5)
        GROUP BY source
        ORDER BY COUNT(*) DESC,source ASC LIMIT 200`, [sourceFilter || null, oemFilter || null, stateFilter || null, platformFilter || null, searchFilter ? `%${searchFilter}%` : null]),
      () => client.query(`SELECT report_type,COUNT(*)::int AS records,
          COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash,transaction_id_hash,'row:'||id::text))::int AS unique_entities
        FROM raw_records
        WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
          AND report_type IN ('p360_blocked_installs','p360_post_attribution_installs','p360_blocked_events','p360_post_attribution_events')
          AND (report_type NOT IN ('p360_blocked_events','p360_post_attribution_events')
            OR event_name=ANY($5::text[]))
          AND (CASE WHEN report_type IN ('p360_blocked_installs','p360_post_attribution_installs')
            THEN COALESCE(install_at,occurred_at,detection_at) ELSE COALESCE(occurred_at,detection_at,install_at) END) >= ($2::date::timestamp AT TIME ZONE $4)
          AND (CASE WHEN report_type IN ('p360_blocked_installs','p360_post_attribution_installs')
            THEN COALESCE(install_at,occurred_at,detection_at) ELSE COALESCE(occurred_at,detection_at,install_at) END) < (($3::date + 1)::timestamp AT TIME ZONE $4)
        GROUP BY report_type ORDER BY report_type`, [appId, from, to, timezone, payableEventNames]),
      () => client.query(`SELECT report_type,COUNT(*)::int AS records,MAX(ingested_at) AS last_ingested
        FROM raw_records WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
        GROUP BY report_type`, [appId]),
    ];
    const sourceResults = [];
    for (const runQuery of sourceTasks) sourceResults.push(await runQuery());
    const [sourceResult, sourceUserResult, geoResult, deviceResult, ctitResult, ctitSourceResult, fraudResult, availabilityResult] = sourceResults;

    const dailyFilters = [sourceFilter || null, oemFilter || null, stateFilter || null, platformFilter || null, searchFilter ? `%${searchFilter}%` : null];
    const dailyTasks = [
      () => client.query(`
        SELECT to_char(install_at AT TIME ZONE $1, 'YYYY-MM-DD') AS date, source,
          COUNT(*)::int AS installs,
          COUNT(ctit_seconds)::int AS ctit_assessed,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND ctit_seconds >= 3600 AND ctit_seconds < 90000)::int AS ctit_over_60m,
          COUNT(*) FILTER (WHERE ctit_seconds IS NOT NULL AND ctit_seconds >= 18000 AND ctit_seconds < 90000)::int AS ctit_over_5h
        FROM level_one_install_rows
        WHERE ($2::text IS NULL OR source=$2)
          AND ($3::text IS NULL OR oem=$3)
          AND ($4::text IS NULL OR state=$4)
          AND ($5::text IS NULL OR platform=$5)
          AND ($6::text IS NULL OR CONCAT_WS(' ',source,oem,state,device_model,platform,os_version) ILIKE $6)
        GROUP BY 1,2`, [timezone, ...dailyFilters]),
      () => client.query(`
        SELECT to_char(occurred_at AT TIME ZONE $1, 'YYYY-MM-DD') AS date, source,
          COUNT(*)::int AS payable_events
        FROM level_one_event_rows
        WHERE ($2::text IS NULL OR source=$2)
          AND ($3::text IS NULL OR oem=$3)
          AND ($4::text IS NULL OR state=$4)
          AND ($5::text IS NULL OR platform=$5)
          AND ($6::text IS NULL OR CONCAT_WS(' ',source,oem,state,device_model,platform,os_version) ILIKE $6)
        GROUP BY 1,2`, [timezone, ...dailyFilters]),
      () => client.query(`SELECT to_char(r.occurred_at AT TIME ZONE $4, 'YYYY-MM-DD') AS date,
          COALESCE(NULLIF(BTRIM(r.media_source), ''), 'Organic / Unattributed') AS source,
          r.raw_payload
        FROM raw_records r
        WHERE r.tenant_id=current_setting('app.tenant_id')::uuid AND r.app_id=$1
          AND r.report_type='partners_daily' AND r.occurred_at IS NOT NULL
          AND r.occurred_at >= ($2::date::timestamp AT TIME ZONE $4)
          AND r.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
        ORDER BY r.occurred_at DESC`, [appId, from, to, timezone]),
    ];
    const dailyResults = [];
    for (const runQuery of dailyTasks) dailyResults.push(await runQuery());
    const [dailyInstallResult, dailyEventResult, partnersDailyResult] = dailyResults;

    const dailyMap = new Map();
    const getDaily = (date, source) => {
      const key = `${date}|${source}`;
      if (!dailyMap.has(key)) dailyMap.set(key, {
        date, source, clicks: null, attributions: null, aggregateInstalls: null,
        installs: 0, installCountAvailable: false, aggregateInstallCountAvailable: false, clickCountAvailable: false,
        payableEvents: 0, ctitAssessed: 0, ctitOver60m: 0, ctitOver5h: 0,
      });
      return dailyMap.get(key);
    };
    const matchesDailySearch = value => !searchFilter || String(value || '').toLowerCase().includes(searchFilter.toLowerCase());
    const hasNonSourceDimensions = Boolean(oemFilter || stateFilter || platformFilter || searchFilter);
    const metricSums = new Map();
    for (const row of partnersDailyResult.rows) {
      const item = parsePartnersDailyPayload(row.raw_payload || {});
      const date = item.date || row.date;
      const source = item.source || row.source || 'Organic / Unattributed';
      if (!date || date < from || date > to) continue;
      if (sourceFilter && source !== sourceFilter) continue;
      const campaignText = Object.entries(row.raw_payload || {}).filter(([key]) => /campaign/i.test(key)).map(([,value]) => String(value || '')).join(' ');
      if (!matchesDailySearch(source) && !matchesDailySearch(campaignText)) continue;
      const entry = getDaily(date, source);
      const key = `${date}|${source}`;
      if (!metricSums.has(key)) metricSums.set(key, { clicks: 0, clickRows: 0, attributions: 0, attributionRows: 0, aggregateInstalls: 0, installRows: 0 });
      const sum = metricSums.get(key);
      if (item.clicks !== null) { sum.clicks += item.clicks; sum.clickRows += 1; }
      if (item.attributions !== null) { sum.attributions += item.attributions; sum.attributionRows += 1; }
      if (item.installs !== null) { sum.aggregateInstalls += item.installs; sum.installRows += 1; }
      // Entry creation also ensures aggregate-only rows stay visible if raw
      // install/event data has not yet arrived for that day.
      void entry;
    }
    for (const [key, sum] of metricSums) {
      const [date, source] = key.split('|');
      const entry = getDaily(date, source);
      // Device/state/platform filters cannot be applied to AppsFlyer's
      // date/source aggregate feed. Avoid showing an unfiltered denominator
      // beside a filtered install count.
      entry.clicks = hasNonSourceDimensions || !sum.clickRows ? null : sum.clicks;
      entry.clickCountAvailable = !hasNonSourceDimensions && sum.clickRows > 0;
      entry.attributions = hasNonSourceDimensions || !sum.attributionRows ? null : sum.attributions;
      entry.aggregateInstalls = hasNonSourceDimensions || !sum.installRows ? null : sum.aggregateInstalls;
      entry.aggregateInstallCountAvailable = !hasNonSourceDimensions && sum.installRows > 0;
    }
    for (const row of dailyInstallResult.rows) {
      const entry = getDaily(row.date, row.source);
      entry.installs = Number(row.installs || 0);
      entry.installCountAvailable = true;
      entry.ctitAssessed = Number(row.ctit_assessed || 0);
      entry.ctitOver60m = Number(row.ctit_over_60m || 0);
      entry.ctitOver5h = Number(row.ctit_over_5h || 0);
    }
    for (const row of dailyEventResult.rows) {
      getDaily(row.date, row.source).payableEvents = Number(row.payable_events || 0);
    }
    const dailyPerformance = [...dailyMap.values()].map(row => ({
      ...row,
      ctiRate: calculateClickToInstallRate(row.attributions, row.clicks),
      installClickRate: calculateInstallClickRate(
        row.aggregateInstallCountAvailable && row.aggregateInstalls !== null ? row.aggregateInstalls :
          (row.installCountAvailable ? row.installs : null), row.clicks),
      ctitOver60mRate: row.ctitAssessed ? row.ctitOver60m / row.ctitAssessed * 100 : null,
      ctitOver5hRate: row.ctitAssessed ? row.ctitOver5h / row.ctitAssessed * 100 : null,
      aggregateBreakdownLimited: hasNonSourceDimensions,
    })).sort((a,b) => b.date.localeCompare(a.date) || a.source.localeCompare(b.source));

    // If raw Installs are absent (the default lightweight sync), use the
    // Partners by Date aggregate Installs metric for source-level totals.
    // Keep those totals in dedicated aggregate rows so publisher/sub-publisher
    // detail from payable events is not falsely allocated across those installs.
    const rawInstallsBySource = new Map();
    for (const row of dailyInstallResult.rows) {
      const source = String(row.source || 'Organic / Unattributed');
      rawInstallsBySource.set(source, (rawInstallsBySource.get(source) || 0) + Number(row.installs || 0));
    }
    const aggregateInstallsBySource = new Map();
    for (const row of partnersDailyResult.rows) {
      const item = parsePartnersDailyPayload(row.raw_payload || {});
      const source = item.source || row.source || 'Organic / Unattributed';
      if (item.installs === null || !source) continue;
      aggregateInstallsBySource.set(source, (aggregateInstallsBySource.get(source) || 0) + item.installs);
    }
    const sourceSplitOutput = [...sourceResult.rows];
    for (const [source, installs] of aggregateInstallsBySource) {
      if ((rawInstallsBySource.get(source) || 0) > 0) continue;
      sourceSplitOutput.push({
        source, publisher: '(aggregate)', sub_publisher: '(aggregate)', installs,
        attributed_transactions: 0, unique_transacting_users: 0,
      });
    }
    const rawInstallDetailsAvailable = dailyInstallResult.rows.length > 0;

    const ctit = ctitResult.rows[0] || {};
    const fraud = Object.fromEntries(fraudResult.rows.map(row => [row.report_type, row]));
    const availability = Object.fromEntries(availabilityResult.rows.map(row => [row.report_type, row]));
    return {
      sourceSplit: sourceSplitOutput,
      sourceUniqueUsers: sourceUserResult.rows,
      geoSplit: geoResult.rows,
      deviceSplit: deviceResult.rows,
      fraud: {
        p360_blocked_installs: fraud.p360_blocked_installs || null,
        p360_post_attribution_installs: fraud.p360_post_attribution_installs || null,
        p360_blocked_events: fraud.p360_blocked_events || null,
        p360_post_attribution_events: fraud.p360_post_attribution_events || null,
      },
      ctit: {
        bySource: ctitSourceResult.rows.map(row => ({
          source: row.source,
          installs: Number(row.installs || 0),
          assessed: Number(row.ctit_assessed || 0),
          averageSeconds: row.average_ctit_seconds === null ? null : Number(row.average_ctit_seconds),
          medianSeconds: row.median_ctit_seconds === null ? null : Number(row.median_ctit_seconds),
          p90Seconds: row.p90_ctit_seconds === null ? null : Number(row.p90_ctit_seconds),
          under10s: Number(row.ctit_under_10s || 0),
          inRange: Number(row.ctit_in_range || 0),
          over24h: Number(row.ctit_over_24h || 0),
          missing: Number(row.ctit_missing || 0),
          protect360Excluded: Number(row.p360_excluded_installs || 0),
        })),
        installs: Number(ctit.installs || 0),
        under10s: Number(ctit.ctit_under_10s || 0),
        over24h: Number(ctit.ctit_over_24h || 0),
        missing: Number(ctit.ctit_missing || 0),
        p360Excluded: Number(ctit.p360_excluded_installs || 0),
        provisionalBillableCandidates: Number(ctit.provisional_billable_candidates || 0),
        policy: 'Provisional clean candidates exclude Protect360-linked installs and CTIT below 10 seconds or above 24 hours. The >24-hour bucket is withheld conservatively; statistical flat-tail classification still needs an agreed rule.',
      },
      reportAvailability: availability,
      rawInstallDetailsAvailable,
      dailyPerformance,
      meta: { eventNames: payableEventNames, from, to, attributionBasis: 'AppsFlyer install attribution; payable rows grouped by Event Time' },
    };
  });
}
