import { withTenant } from '../db/pool.js';
import { config } from '../config.js';
import { normalizeEventName } from '../utils/event-name.js';

const REQUIRED_DAYS = [1, 30, 60];
const EVENT_REPORT_TYPES = ['in_app_events', 'retargeting_events'];

function asNumber(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function sum(rows, key) {
  return rows.reduce((total, row) => total + asNumber(row[key]), 0);
}

function percent(numerator, denominator) {
  return denominator > 0 ? (100 * numerator) / denominator : null;
}

function aggregateRows(rows, keys) {
  const groups = new Map();
  for (const row of rows) {
    const key = keys.map(name => row[name] ?? '').join('|');
    let item = groups.get(key);
    if (!item) {
      item = Object.fromEntries(keys.map(name => [name, row[name]]));
      for (const name of [
        'day1_users', 'd30_matured_users', 'd30_retained_users', 'd30_event_occurrences',
        'd60_matured_users', 'd60_retained_users', 'd60_event_occurrences',
      ]) item[name] = 0;
      item.d30_lag_day_sum = 0;
      item.d30_lag_users = 0;
      item.d60_lag_day_sum = 0;
      item.d60_lag_users = 0;
      groups.set(key, item);
    }
    for (const name of [
      'day1_users', 'd30_matured_users', 'd30_retained_users', 'd30_event_occurrences',
      'd60_matured_users', 'd60_retained_users', 'd60_event_occurrences',
    ]) item[name] += asNumber(row[name]);
    const d30Lag = Number(row.avg_days_to_d30);
    if (Number.isFinite(d30Lag) && asNumber(row.d30_retained_users) > 0) {
      item.d30_lag_day_sum += d30Lag * asNumber(row.d30_retained_users);
      item.d30_lag_users += asNumber(row.d30_retained_users);
    }
    const d60Lag = Number(row.avg_days_to_d60);
    if (Number.isFinite(d60Lag) && asNumber(row.d60_retained_users) > 0) {
      item.d60_lag_day_sum += d60Lag * asNumber(row.d60_retained_users);
      item.d60_lag_users += asNumber(row.d60_retained_users);
    }
  }
  return [...groups.values()].map(row => ({
    ...row,
    d30_retention_pct: percent(row.d30_retained_users, row.d30_matured_users),
    d60_retention_pct: percent(row.d60_retained_users, row.d60_matured_users),
    avg_days_to_d30: row.d30_lag_users ? row.d30_lag_day_sum / row.d30_lag_users : null,
    avg_days_to_d60: row.d60_lag_users ? row.d60_lag_day_sum / row.d60_lag_users : null,
  })).sort((a, b) => b.day1_users - a.day1_users);
}

/**
 * Retention is measured from the application-configured Day 1 AppsFlyer event.
 * The Day 30 / Day 60 event names are treated as milestone evidence; a milestone
 * only matches when its event time is at least 30 / 60 full days after Day 1.
 * Denominators include only Day 1 users whose 30/60-day observation period has
 * elapsed. User identity remains pseudonymous and is scoped to tenant + app.
 */
export async function getRetentionMilestones({ tenantId, appId, from, to, timezone = 'Asia/Kolkata' }) {
  return withTenant(tenantId, async client => {
    const configured = await client.query(`
      SELECT retention_day,event_name
      FROM app_event_configs
      WHERE tenant_id=current_setting('app.tenant_id')::uuid
        AND app_id=$1 AND is_active=true AND is_payable=true
        AND retention_day = ANY($2::smallint[])
      ORDER BY retention_day`, [appId, REQUIRED_DAYS]);

    const eventsByDay = new Map(configured.rows.map(row => [Number(row.retention_day), row.event_name]));
    const missingDays = REQUIRED_DAYS.filter(day => !eventsByDay.has(day));
    if (missingDays.length) {
      return {
        configured: false,
        missingDays,
        eventDefinitions: configured.rows.map(row => ({ retentionDay: Number(row.retention_day), eventName: row.event_name })),
        message: 'Configure active payable Day 1, Day 30 and Day 60 events in Data & settings to enable event-based retention.',
      };
    }

    const day1Event = normalizeEventName(eventsByDay.get(1));
    const day30Event = normalizeEventName(eventsByDay.get(30));
    const day60Event = normalizeEventName(eventsByDay.get(60));
    const result = await client.query(`
      WITH day1_events AS (
        SELECT e.id,e.appsflyer_id_hash,e.customer_user_id_hash,
          COALESCE(e.customer_user_id_hash,e.appsflyer_id_hash) AS user_key,
          e.occurred_at AS cohort_at,
          COALESCE(NULLIF(BTRIM(e.media_source),''),'Organic / Unattributed') AS source,
          COALESCE(NULLIF(BTRIM(e.publisher_id),''),'(not set)') AS publisher
        FROM raw_records e
        WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
          AND e.report_type=ANY($5::text[]) AND regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')=$6
          AND e.occurred_at IS NOT NULL AND e.occurred_at<=now()
          AND (e.occurred_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
          AND lower(btrim(COALESCE(e.campaign,'')))=lower($9)
      ), ranked_day1 AS (
        SELECT *,ROW_NUMBER() OVER(PARTITION BY user_key ORDER BY cohort_at,id) AS user_rank
        FROM day1_events WHERE user_key IS NOT NULL
      ), day1_cohort AS (
        SELECT * FROM ranked_day1 WHERE user_rank=1
      ), followed_users AS (
        SELECT d1.*,d30.event_at AS day30_at,COALESCE(d30.event_occurrences,0)::int AS day30_event_occurrences,
          d60.event_at AS day60_at,COALESCE(d60.event_occurrences,0)::int AS day60_event_occurrences
        FROM day1_cohort d1
        LEFT JOIN LATERAL (
          SELECT MIN(e.occurred_at) AS event_at,COUNT(DISTINCT e.payload_hash)::int AS event_occurrences
          FROM raw_records e
          WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
            AND e.report_type=ANY($5::text[]) AND regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')=$7
            AND e.occurred_at>=d1.cohort_at+interval '30 days' AND e.occurred_at<=now()
            AND lower(btrim(COALESCE(e.campaign,'')))=lower($9)
            AND ((d1.customer_user_id_hash IS NOT NULL AND e.customer_user_id_hash=d1.customer_user_id_hash)
              OR (d1.appsflyer_id_hash IS NOT NULL AND e.appsflyer_id_hash=d1.appsflyer_id_hash))
        ) d30 ON true
        LEFT JOIN LATERAL (
          SELECT MIN(e.occurred_at) AS event_at,COUNT(DISTINCT e.payload_hash)::int AS event_occurrences
          FROM raw_records e
          WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
            AND e.report_type=ANY($5::text[]) AND regexp_replace(btrim(e.event_name), '[[:space:]]+', ' ', 'g')=$8
            AND e.occurred_at>=d1.cohort_at+interval '60 days' AND e.occurred_at<=now()
            AND lower(btrim(COALESCE(e.campaign,'')))=lower($9)
            AND ((d1.customer_user_id_hash IS NOT NULL AND e.customer_user_id_hash=d1.customer_user_id_hash)
              OR (d1.appsflyer_id_hash IS NOT NULL AND e.appsflyer_id_hash=d1.appsflyer_id_hash))
        ) d60 ON true
      )
      SELECT to_char(date_trunc('month',cohort_at AT TIME ZONE $4),'YYYY-MM') AS cohort_month,
        source,publisher,COUNT(*)::int AS day1_users,
        COUNT(*) FILTER(WHERE cohort_at<=now()-interval '30 days')::int AS d30_matured_users,
        COUNT(*) FILTER(WHERE cohort_at<=now()-interval '30 days' AND day30_at IS NOT NULL)::int AS d30_retained_users,
        COALESCE(SUM(day30_event_occurrences) FILTER(WHERE cohort_at<=now()-interval '30 days'),0)::int AS d30_event_occurrences,
        AVG(extract(epoch FROM (day30_at-cohort_at))/86400.0) FILTER(WHERE cohort_at<=now()-interval '30 days' AND day30_at IS NOT NULL) AS avg_days_to_d30,
        COUNT(*) FILTER(WHERE cohort_at<=now()-interval '60 days')::int AS d60_matured_users,
        COUNT(*) FILTER(WHERE cohort_at<=now()-interval '60 days' AND day60_at IS NOT NULL)::int AS d60_retained_users,
        COALESCE(SUM(day60_event_occurrences) FILTER(WHERE cohort_at<=now()-interval '60 days'),0)::int AS d60_event_occurrences,
        AVG(extract(epoch FROM (day60_at-cohort_at))/86400.0) FILTER(WHERE cohort_at<=now()-interval '60 days' AND day60_at IS NOT NULL) AS avg_days_to_d60
      FROM followed_users
      GROUP BY 1,2,3
      ORDER BY cohort_month DESC,day1_users DESC`,
      [appId, from, to, timezone, EVENT_REPORT_TYPES, day1Event, day30Event, day60Event, config.paytmCampaignName]);

    const bySource = aggregateRows(result.rows, ['source', 'publisher']);
    const byMonth = aggregateRows(result.rows, ['cohort_month']);
    const day1Users = sum(bySource, 'day1_users');
    const d30MaturedUsers = sum(bySource, 'd30_matured_users');
    const d30RetainedUsers = sum(bySource, 'd30_retained_users');
    const d60MaturedUsers = sum(bySource, 'd60_matured_users');
    const d60RetainedUsers = sum(bySource, 'd60_retained_users');

    return {
      configured: true,
      eventDefinitions: REQUIRED_DAYS.map(day => ({ retentionDay: day, eventName: eventsByDay.get(day) })),
      summary: {
        day1Users,
        d30MaturedUsers,
        d30RetainedUsers,
        d30EventOccurrences: sum(bySource, 'd30_event_occurrences'),
        d30RetentionPct: percent(d30RetainedUsers, d30MaturedUsers),
        avgDaysToD30: (() => {
          const retained = sum(bySource, 'd30_retained_users');
          return retained ? bySource.reduce((total, row) => total + (Number(row.avg_days_to_d30 || 0) * asNumber(row.d30_retained_users)), 0) / retained : null;
        })(),
        d60MaturedUsers,
        d60RetainedUsers,
        d60EventOccurrences: sum(bySource, 'd60_event_occurrences'),
        d60RetentionPct: percent(d60RetainedUsers, d60MaturedUsers),
        avgDaysToD60: (() => {
          const retained = sum(bySource, 'd60_retained_users');
          return retained ? bySource.reduce((total, row) => total + (Number(row.avg_days_to_d60 || 0) * asNumber(row.d60_retained_users)), 0) / retained : null;
        })(),
      },
      bySource,
      byMonth,
      meta: { from, to, timezone, cohortEvent: day1Event, d30Event: day30Event, d60Event: day60Event,
        identityRule: 'Customer User ID hash when present, otherwise AppsFlyer ID hash; no raw identifiers are returned.',
        retentionRule: 'Only Day 1 cohort users at least 30/60 elapsed days old enter the corresponding denominator. A configured Day 30/60 event at least 30/60 full days after the Day 1 cohort event is the retention signal.',
      },
    };
  });
}
