import { withTenant } from '../db/pool.js';
import { filterPaytmPayableCampaignRows } from '../utils/paytm-campaign.js';

const SNAPSHOT_REPORT_TYPES = new Set(['in_app_events','retargeting_events']);

const COLUMNS = [
  'tenant_id','app_id','report_type','payload_hash','appsflyer_id_hash','customer_user_id_hash','transaction_id_hash',
  'event_name','occurred_at','detection_at','install_at','click_at','ctit_seconds','media_source','campaign','adset','ad','publisher_id',
  'sub_publisher_id','device_model','device_brand','platform','os_version','country','region','city','district','city_tier','device_category','device_price_band','product_id','event_revenue','event_revenue_currency',
  'rejected_reason','rejected_sub_reason','valid_contributor','raw_payload'
];

function placeholders(rowCount, columnCount) {
  let index = 1;
  return Array.from({length: rowCount}, () => `(${Array.from({length:columnCount},()=>`$${index++}`).join(',')})`).join(',');
}

export async function storeRawRecords({ tenantId, appId, reportType, rows, payableEventNames = [], campaignName = 'parivestra_gold', syncJobId = null, snapshotRowOffset = 0 }) {
  if (!rows?.length) return { fetched: 0, accepted: 0, rejected: 0, inserted: 0, rawRecordsInserted: 0, snapshotInserted: 0, acceptedByEvent: {} };
  const fetched = rows.length;
  rows = filterPaytmPayableCampaignRows({ rows, reportType, payableEventNames, campaignName });
  const accepted = rows.length;
  const acceptedByEvent = {};
  for (const row of rows) {
    const name = String(row?.event_name || '(no event name)');
    acceptedByEvent[name] = (acceptedByEvent[name] || 0) + 1;
  }
  if (!rows.length) return { fetched, accepted: 0, rejected: fetched, inserted: 0, rawRecordsInserted: 0, snapshotInserted: 0, acceptedByEvent };
  let inserted = 0;
  let snapshotInserted = 0;
  await withTenant(tenantId, async client => {
    const chunkSize = 250;
    for (let start=0; start<rows.length; start+=chunkSize) {
      const chunk = rows.slice(start,start+chunkSize);
      const values = [];
      for (const row of chunk) {
        values.push(tenantId,appId,reportType,row.payload_hash,row.appsflyer_id_hash,row.customer_user_id_hash,row.transaction_id_hash,
          row.event_name,row.occurred_at,row.detection_at,row.install_at,row.click_at,row.ctit_seconds,row.media_source,row.campaign,row.adset,row.ad,row.publisher_id,
          row.sub_publisher_id,row.device_model,row.device_brand,row.platform,row.os_version,row.country,row.region,row.city,row.district,row.city_tier,row.device_category,row.device_price_band,row.product_id,row.event_revenue,row.event_revenue_currency,
          row.rejected_reason,row.rejected_sub_reason,row.valid_contributor,JSON.stringify(row.raw_payload || {}));
      }
      const isFraudReport = reportType.startsWith('p360_');
      const sql = `INSERT INTO raw_records(${COLUMNS.join(',')}) VALUES ${placeholders(chunk.length,COLUMNS.length)}
        ON CONFLICT (tenant_id,app_id,report_type,payload_hash) DO NOTHING${isFraudReport ? ' RETURNING id' : ''}`;
      const result = await client.query(sql, values);
      inserted += result.rowCount;
      // Avoid materialising returned UUIDs for the high-volume non-fraud reports.
      const fraudRows = isFraudReport ? result.rows.map(r => r.id) : [];

      // Keep a separate row-for-row snapshot for the three Paytm milestone
      // counters. Unlike raw_records, this table intentionally has no payload
      // hash uniqueness: identical AppsFlyer rows remain separate occurrences.
      if (syncJobId && ['in_app_events', 'retargeting_events'].includes(reportType)) {
        const snapshotColumns = [
          'tenant_id','app_id','sync_job_id','report_type','row_ordinal','event_name','occurred_at',
          'media_source','campaign','publisher_id','sub_publisher_id','device_model','device_brand',
          'platform','os_version','country','region','city','event_revenue','event_revenue_currency',
        ];
        const snapshotValues = [];
        chunk.forEach((row, index) => {
          snapshotValues.push(tenantId,appId,syncJobId,reportType,Number(snapshotRowOffset)+start+index,
            row.event_name,row.occurred_at,row.media_source,row.campaign,row.publisher_id,row.sub_publisher_id,
            row.device_model,row.device_brand,row.platform,row.os_version,row.country,row.region,row.city,
            row.event_revenue,row.event_revenue_currency);
        });
        const snapshotResult = await client.query(
          `INSERT INTO appsflyer_event_report_rows(${snapshotColumns.join(',')}) VALUES ${placeholders(chunk.length,snapshotColumns.length)}
           ON CONFLICT (tenant_id,app_id,sync_job_id,report_type,row_ordinal) DO UPDATE SET
             event_name=EXCLUDED.event_name,occurred_at=EXCLUDED.occurred_at,media_source=EXCLUDED.media_source,
             campaign=EXCLUDED.campaign,publisher_id=EXCLUDED.publisher_id,sub_publisher_id=EXCLUDED.sub_publisher_id,
             device_model=EXCLUDED.device_model,device_brand=EXCLUDED.device_brand,platform=EXCLUDED.platform,
             os_version=EXCLUDED.os_version,country=EXCLUDED.country,region=EXCLUDED.region,city=EXCLUDED.city,
             event_revenue=EXCLUDED.event_revenue,event_revenue_currency=EXCLUDED.event_revenue_currency`,
          snapshotValues
        );
        snapshotInserted += snapshotResult.rowCount;
      }
      if (fraudRows.length && reportType.startsWith('p360_')) {
        await client.query(
          `INSERT INTO fraud_signals(tenant_id,app_id,source_record_id,signal_type,reason,sub_reason,detection_at)
           SELECT $1,$2,r.id,r.report_type,r.rejected_reason,r.rejected_sub_reason,COALESCE(r.detection_at,r.occurred_at,r.ingested_at)
           FROM raw_records r WHERE r.tenant_id=$1 AND r.app_id=$2 AND r.id = ANY($3::uuid[])
           ON CONFLICT DO NOTHING`, [tenantId,appId,fraudRows]
        );
      }
    }
  });
  const isSnapshotReport = SNAPSHOT_REPORT_TYPES.has(reportType) && Boolean(syncJobId);
  return { fetched, accepted, rejected: fetched - accepted, inserted: isSnapshotReport ? snapshotInserted : inserted, rawRecordsInserted: inserted, snapshotInserted, acceptedByEvent };
}

export async function writeSyncLog({ tenantId, appId, jobId, reportType, from, to, status, fetched=0, inserted=0, errorCode=null, timezone='Asia/Kolkata' }) {
  await withTenant(tenantId, async client => {
    await client.query(
      `INSERT INTO sync_logs(tenant_id,app_id,job_id,report_type,date_from,date_to,status,rows_fetched,rows_inserted,error_code)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [tenantId,appId,jobId,reportType,from,to,status,fetched,inserted,errorCode]
    );
    // A new successful pull supersedes old snapshots only for the exact event
    // report family and date interval it refreshed. Identical rows inside the
    // new report remain intact; overlapping historical copies are pruned.
    if (['in_app_events','retargeting_events'].includes(reportType)) {
      if (status === 'succeeded') {
        await client.query(`DELETE FROM appsflyer_event_report_rows
          WHERE tenant_id=$1 AND app_id=$2 AND report_type=$3 AND sync_job_id<>$4
            AND occurred_at IS NOT NULL
            AND (occurred_at AT TIME ZONE $5)::date BETWEEN $6::date AND $7::date`,
          [tenantId,appId,reportType,jobId,timezone,from,to]);
      } else {
        // A partial/failed report is not a complete snapshot. Keep the prior
        // successful date snapshot visible and remove this run's staging rows.
        await client.query(`DELETE FROM appsflyer_event_report_rows
          WHERE tenant_id=$1 AND app_id=$2 AND report_type=$3 AND sync_job_id=$4`,
          [tenantId,appId,reportType,jobId]);
      }
    }
  });
}
