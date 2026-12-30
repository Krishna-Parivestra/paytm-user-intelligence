import { withTenant } from '../db/pool.js';

const MATCH_CTES = `
  WITH installs AS (
    SELECT DISTINCT ON (i.appsflyer_id_hash)
      i.id,i.tenant_id,i.app_id,i.appsflyer_id_hash,i.customer_user_id_hash,
      COALESCE(i.install_at,i.occurred_at) AS install_at,
      COALESCE(i.media_source,'Organic / Unattributed') AS source,
      COALESCE(i.campaign,'(not set)') AS campaign,
      COALESCE(i.publisher_id,'(not set)') AS publisher,
      COALESCE(i.sub_publisher_id,'(not set)') AS sub_publisher,
      COALESCE(i.region,'Unknown') AS state,
      COALESCE(i.district,'Unknown') AS district,
      COALESCE(i.city,'Unknown') AS city,
      COALESCE(i.city_tier,'Unclassified') AS city_tier,
      COALESCE(i.device_model,'Unknown') AS device_model,
      COALESCE(NULLIF(i.device_brand,''),NULLIF(i.device_model,''),'Unknown OEM') AS oem,
      COALESCE(i.platform,'Unknown') AS platform,
      COALESCE(i.os_version,'Unknown') AS os_version,
      COALESCE(i.device_category,'Unknown') AS device_category,
      COALESCE(i.device_price_band,'Unclassified') AS device_price_band,
      i.ctit_seconds
    FROM raw_records i
    WHERE i.tenant_id=current_setting('app.tenant_id')::uuid
      AND i.app_id=$1 AND i.report_type IN ('installs','organic_installs','retargeting_installs')
      AND i.appsflyer_id_hash IS NOT NULL
      AND ((COALESCE(i.install_at,i.occurred_at) AT TIME ZONE $5)::date BETWEEN $2::date AND $3::date)
    ORDER BY i.appsflyer_id_hash,i.ingested_at DESC,i.id DESC
  ), payable_events AS (
    SELECT e.id AS event_id,e.appsflyer_id_hash,e.customer_user_id_hash,e.transaction_id_hash,e.occurred_at,
      i.source,i.campaign,i.publisher,i.sub_publisher,i.state,i.district,i.city,i.city_tier,
      i.device_model,i.oem,i.platform,i.os_version,i.device_category,i.device_price_band,i.ctit_seconds
    FROM raw_records e
    JOIN installs i ON (
      (e.appsflyer_id_hash IS NOT NULL AND i.appsflyer_id_hash=e.appsflyer_id_hash)
      OR (e.appsflyer_id_hash IS NULL AND e.customer_user_id_hash IS NOT NULL AND EXISTS (
        SELECT 1 FROM identity_links il WHERE il.tenant_id=e.tenant_id AND il.app_id=e.app_id
          AND il.appsflyer_id_hash=i.appsflyer_id_hash AND il.customer_user_id_hash=e.customer_user_id_hash
          AND il.valid_from<=e.occurred_at AND (il.valid_to IS NULL OR il.valid_to>e.occurred_at)
      ) AND (SELECT COUNT(DISTINCT il2.appsflyer_id_hash) FROM identity_links il2
        WHERE il2.tenant_id=e.tenant_id AND il2.app_id=e.app_id
          AND il2.customer_user_id_hash=e.customer_user_id_hash AND il2.appsflyer_id_hash IS NOT NULL
          AND il2.valid_from<=e.occurred_at AND (il2.valid_to IS NULL OR il2.valid_to>e.occurred_at))=1)
    )
    WHERE e.tenant_id=current_setting('app.tenant_id')::uuid AND e.app_id=$1
      AND e.report_type IN ('in_app_events','organic_in_app_events','retargeting_events')
      AND e.event_name=ANY($4::text[]) AND e.occurred_at>=i.install_at AND e.occurred_at<=now()
      AND NOT EXISTS (SELECT 1 FROM raw_records f WHERE f.tenant_id=e.tenant_id AND f.app_id=e.app_id
        AND f.report_type IN ('p360_blocked_events','p360_post_attribution_events')
        AND f.appsflyer_id_hash=e.appsflyer_id_hash AND f.event_name=e.event_name
        AND f.occurred_at IS NOT NULL AND abs(extract(epoch FROM (f.occurred_at-e.occurred_at)))<=300)
  ), matched_events AS (
    SELECT e.*,
      COALESCE(bt_exact.id,bt_identity.id) AS transaction_pk,
      COALESCE(bt_exact.transaction_ref_hash,bt_identity.transaction_ref_hash) AS transaction_ref_hash,
      COALESCE(bt_exact.user_key_hash,bt_identity.user_key_hash) AS user_key_hash,
      COALESCE(bt_exact.event_at,bt_identity.event_at) AS backend_event_at,
      COALESCE(bt_exact.status,bt_identity.status) AS transaction_status,
      COALESCE(bt_exact.is_reversed,bt_identity.is_reversed,false) AS is_reversed,
      COALESCE(bt_exact.is_refunded,bt_identity.is_refunded,false) AS is_refunded,
      COALESCE(bt_exact.is_self_transfer,bt_identity.is_self_transfer,false) AS is_self_transfer,
      COALESCE(bt_exact.is_valid,bt_identity.is_valid,true) AS is_valid,
      COALESCE(bt_exact.is_first_ever,bt_identity.is_first_ever) AS is_first_ever,
      COALESCE(bt_exact.amount,bt_identity.amount) AS amount,
      COALESCE(bt_exact.currency,bt_identity.currency) AS currency,
      COALESCE(bt_exact.transaction_type,bt_identity.transaction_type) AS transaction_type,
      COALESCE(bt_exact.transaction_category,bt_identity.transaction_category) AS transaction_category,
      COALESCE(bt_exact.customer_type,bt_identity.customer_type) AS transaction_customer_type,
      COALESCE(bt_exact.fraud_status,bt_identity.fraud_status,'unreviewed') AS transaction_fraud_status
    FROM payable_events e
    LEFT JOIN backend_transactions bt_exact
      ON bt_exact.tenant_id=current_setting('app.tenant_id')::uuid AND bt_exact.app_id=$1
      AND e.transaction_id_hash IS NOT NULL AND bt_exact.transaction_ref_hash=e.transaction_id_hash
      AND (e.appsflyer_id_hash IS NULL OR bt_exact.appsflyer_id_hash IS NULL OR bt_exact.appsflyer_id_hash=e.appsflyer_id_hash)
      AND (e.customer_user_id_hash IS NULL OR bt_exact.customer_user_id_hash IS NULL OR bt_exact.customer_user_id_hash=e.customer_user_id_hash)
    LEFT JOIN LATERAL (
      SELECT (array_agg(c.id))[1] AS id,(array_agg(c.transaction_ref_hash))[1] AS transaction_ref_hash,
        (array_agg(c.user_key_hash))[1] AS user_key_hash,(array_agg(c.event_at))[1] AS event_at,
        (array_agg(c.status))[1] AS status,(array_agg(c.is_reversed))[1] AS is_reversed,
        (array_agg(c.is_refunded))[1] AS is_refunded,(array_agg(c.is_self_transfer))[1] AS is_self_transfer,
        (array_agg(c.is_valid))[1] AS is_valid,(array_agg(c.is_first_ever))[1] AS is_first_ever,
        (array_agg(c.amount))[1] AS amount,(array_agg(c.currency))[1] AS currency,
        (array_agg(c.transaction_type))[1] AS transaction_type,(array_agg(c.transaction_category))[1] AS transaction_category,
        (array_agg(c.customer_type))[1] AS customer_type,(array_agg(c.fraud_status))[1] AS fraud_status
      FROM (
        SELECT bt.id,bt.transaction_ref_hash,bt.user_key_hash,bt.event_at,bt.status,bt.is_reversed,
          bt.is_refunded,bt.is_self_transfer,bt.is_valid,bt.is_first_ever,bt.amount,bt.currency,
          bt.transaction_type,bt.transaction_category,bt.customer_type,bt.fraud_status
        FROM backend_transactions bt
        WHERE bt.tenant_id=current_setting('app.tenant_id')::uuid AND bt.app_id=$1
          AND bt.event_at BETWEEN e.occurred_at-interval '15 minutes' AND e.occurred_at+interval '15 minutes'
          AND (
            (e.appsflyer_id_hash IS NOT NULL AND bt.appsflyer_id_hash=e.appsflyer_id_hash)
            OR (e.customer_user_id_hash IS NOT NULL AND bt.customer_user_id_hash=e.customer_user_id_hash)
            OR EXISTS (
              SELECT 1 FROM identity_links il WHERE il.tenant_id=bt.tenant_id AND il.app_id=bt.app_id
                AND il.user_key_hash=bt.user_key_hash
                AND ((e.appsflyer_id_hash IS NOT NULL AND il.appsflyer_id_hash=e.appsflyer_id_hash)
                  OR (e.customer_user_id_hash IS NOT NULL AND il.customer_user_id_hash=e.customer_user_id_hash))
                AND il.valid_from<=e.occurred_at AND (il.valid_to IS NULL OR il.valid_to>e.occurred_at)
            )
          )
        ORDER BY abs(extract(epoch FROM (bt.event_at-e.occurred_at))) ASC LIMIT 2
      ) c HAVING COUNT(*)=1
    ) bt_identity ON bt_exact.id IS NULL
  ), first_payers AS (
    SELECT DISTINCT ON (m.user_key_hash)
      m.user_key_hash,m.backend_event_at AS first_payment_at,m.source,m.campaign,m.publisher,m.sub_publisher,
      m.state,m.district,m.city,m.city_tier,m.device_model,m.oem,m.platform,m.os_version,
      m.device_category,m.device_price_band,m.ctit_seconds,m.transaction_customer_type,
      cp.customer_type AS profile_customer_type,cp.fraud_status AS profile_fraud_status,
      cp.state AS backend_state,cp.city AS backend_city,cp.district AS backend_district,
      cp.device_fingerprint_hash,cp.vpa_hash,
      COALESCE(cp.customer_type,m.transaction_customer_type,'UNKNOWN') AS customer_type
    FROM matched_events m
    LEFT JOIN customer_profiles cp ON cp.tenant_id=current_setting('app.tenant_id')::uuid
      AND cp.app_id=$1 AND cp.user_key_hash=m.user_key_hash
    WHERE m.user_key_hash IS NOT NULL AND m.transaction_pk IS NOT NULL
      AND upper(m.transaction_status)='SUCCESS' AND m.is_reversed=false AND m.is_refunded=false
      AND m.is_self_transfer=false AND m.is_valid=true AND m.is_first_ever=true
      AND upper(COALESCE(m.transaction_category,m.transaction_type,'')) NOT IN ('SELF_TRANSFER','REFUND')
      AND COALESCE(cp.fraud_status,m.transaction_fraud_status,'unreviewed')<>'confirmed'
      AND ($6='flag_only' OR m.ctit_seconds IS NULL OR (m.ctit_seconds>=10 AND m.ctit_seconds<=86400))
      AND NOT EXISTS (SELECT 1 FROM fraud_blacklist fb
        WHERE fb.tenant_id=current_setting('app.tenant_id')::uuid AND fb.status='active' AND (
          (fb.identity_type='user' AND fb.value_hash=m.user_key_hash) OR
          (fb.identity_type='device' AND cp.device_fingerprint_hash IS NOT NULL AND fb.value_hash=cp.device_fingerprint_hash) OR
          (fb.identity_type='vpa' AND cp.vpa_hash IS NOT NULL AND fb.value_hash=cp.vpa_hash)))
    ORDER BY m.user_key_hash,m.backend_event_at ASC,m.event_id ASC
  ), user_windows AS (
    SELECT fp.*,
      COALESCE(w.valid_tx_30d,0)::int AS valid_tx_30d,
      COALESCE(w.inr_tx_30d,0)::int AS inr_tx_30d,
      COALESCE(w.tpv_30d,0)::numeric AS tpv_30d,
      w.atv_30d,
      COALESCE(w.merchant_tx_30d,0)::int AS merchant_tx_30d,
      COALESCE(w.p2p_tx_30d,0)::int AS p2p_tx_30d,
      COALESCE(w.product_count_30d,0)::int AS product_count_30d,
      COALESCE(w.d30_checkpoint_tx,0)::int AS d30_checkpoint_tx,
      COALESCE(w.d90_checkpoint_tx,0)::int AS d90_checkpoint_tx,
      COALESCE(w.d180_checkpoint_tx,0)::int AS d180_checkpoint_tx
    FROM first_payers fp
    LEFT JOIN LATERAL (
      SELECT COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND upper(COALESCE(t.currency,''))='INR') AS inr_tx_30d,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days') AS valid_tx_30d,
        COALESCE(SUM(t.amount) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND upper(COALESCE(t.currency,''))='INR'),0) AS tpv_30d,
        AVG(t.amount) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND upper(COALESCE(t.currency,''))='INR') AS atv_30d,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND upper(COALESCE(t.transaction_category,t.transaction_type,'')) IN ('MERCHANT','MERCHANT_PAYMENT','ONLINE_MERCHANT','OFFLINE_MERCHANT')) AS merchant_tx_30d,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND upper(COALESCE(t.transaction_category,t.transaction_type,'')) IN ('P2P','UPI_P2P','PERSON_TO_PERSON')) AS p2p_tx_30d,
        COUNT(DISTINCT t.product_id) FILTER (WHERE t.event_at<fp.first_payment_at+interval '30 days' AND NULLIF(t.product_id,'') IS NOT NULL) AS product_count_30d,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at>=fp.first_payment_at+interval '27 days' AND t.event_at<fp.first_payment_at+interval '34 days') AS d30_checkpoint_tx,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at>=fp.first_payment_at+interval '87 days' AND t.event_at<fp.first_payment_at+interval '94 days') AS d90_checkpoint_tx,
        COUNT(DISTINCT t.transaction_ref_hash) FILTER (WHERE t.event_at>=fp.first_payment_at+interval '177 days' AND t.event_at<fp.first_payment_at+interval '184 days') AS d180_checkpoint_tx
      FROM backend_transactions t
      WHERE t.tenant_id=current_setting('app.tenant_id')::uuid AND t.app_id=$1 AND t.user_key_hash=fp.user_key_hash
        AND upper(t.status)='SUCCESS' AND t.is_reversed=false AND t.is_refunded=false
        AND t.is_self_transfer=false AND t.is_valid=true
        AND upper(COALESCE(t.transaction_category,t.transaction_type,'')) NOT IN ('SELF_TRANSFER','REFUND')
        AND COALESCE(t.fraud_status,'unreviewed')<>'confirmed'
        AND t.event_at>=fp.first_payment_at AND t.event_at<fp.first_payment_at+interval '184 days'
    ) w ON true
  )`;

export async function getQualityIntelligence({ tenantId, appId, from, to, timezone, eventNames, eventName, ctitPolicy = 'flag_only' }) {
  return withTenant(tenantId, async client => {
    const payableEventNames=[...new Set((Array.isArray(eventNames)?eventNames:[eventName]).map(value=>String(value||'')).filter(Boolean))];
    const params=[appId,from,to,payableEventNames,timezone,ctitPolicy];
    const dimensions=await client.query(`
      WITH install_rows AS (
        SELECT DISTINCT ON (appsflyer_id_hash) id,appsflyer_id_hash,media_source,campaign,publisher_id,sub_publisher_id,
          region,district,city,city_tier,device_brand,device_model,platform,os_version,device_category,device_price_band,ctit_seconds,
          EXISTS (SELECT 1 FROM raw_records f WHERE f.tenant_id=i.tenant_id AND f.app_id=i.app_id
            AND f.appsflyer_id_hash=i.appsflyer_id_hash AND f.report_type='p360_blocked_installs') AS p360_blocked,
          EXISTS (SELECT 1 FROM raw_records f WHERE f.tenant_id=i.tenant_id AND f.app_id=i.app_id
            AND f.appsflyer_id_hash=i.appsflyer_id_hash AND f.report_type='p360_post_attribution_installs') AS p360_post_attribution,
          EXISTS (SELECT 1 FROM raw_records f WHERE f.tenant_id=i.tenant_id AND f.app_id=i.app_id
            AND f.appsflyer_id_hash=i.appsflyer_id_hash
            AND f.report_type IN ('p360_blocked_installs','p360_post_attribution_installs')) AS p360_excluded
        FROM raw_records i
        WHERE i.tenant_id=current_setting('app.tenant_id')::uuid AND i.app_id=$1
          AND i.report_type IN ('installs','organic_installs','retargeting_installs') AND appsflyer_id_hash IS NOT NULL
          AND ((COALESCE(install_at,occurred_at) AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date)
        ORDER BY appsflyer_id_hash,ingested_at DESC,id DESC
      )
      SELECT COALESCE(media_source,'Organic / Unattributed') AS source,
        COALESCE(campaign,'(not set)') AS campaign,COALESCE(publisher_id,'(not set)') AS publisher,
        COALESCE(sub_publisher_id,'(not set)') AS sub_publisher,
        COALESCE(region,'Unknown') AS state,COALESCE(district,'Unknown') AS district,
        COALESCE(city,'Unknown') AS city,COALESCE(city_tier,'Unclassified') AS city_tier,
        COALESCE(NULLIF(device_brand,''),device_model,'Unknown OEM') AS oem,COALESCE(device_model,'Unknown') AS device_model,
        COALESCE(platform,'Unknown') AS platform,COALESCE(os_version,'Unknown') AS os_version,
        COALESCE(device_category,'Unknown') AS device_category,COALESCE(device_price_band,'Unclassified') AS device_price_band,
        COUNT(*)::int AS installs,
        COUNT(*) FILTER(WHERE ctit_seconds IS NOT NULL AND (ctit_seconds<10 OR ctit_seconds>86400))::int AS ctit_flagged,
        COUNT(*) FILTER(WHERE ctit_seconds IS NULL)::int AS ctit_unavailable,
        COUNT(DISTINCT appsflyer_id_hash) FILTER(WHERE p360_blocked)::int AS p360_blocked_installs,
        COUNT(DISTINCT appsflyer_id_hash) FILTER(WHERE p360_post_attribution)::int AS p360_post_attribution_installs,
        COUNT(DISTINCT appsflyer_id_hash) FILTER(WHERE p360_excluded)::int AS p360_excluded_installs,
        COUNT(DISTINCT appsflyer_id_hash) FILTER(WHERE ($5='flag_only' OR ctit_seconds IS NULL OR (ctit_seconds>=10 AND ctit_seconds<=86400)) AND NOT p360_excluded)::int AS billable_installs
      FROM install_rows
      GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13,14
      ORDER BY installs DESC LIMIT 2000`,[appId,from,to,timezone,ctitPolicy]);

    const sourceQuality=await client.query(`${MATCH_CTES}
      , event_groups AS (
        SELECT source,publisher,sub_publisher,COUNT(DISTINCT event_id)::int AS payable_events,
          COUNT(DISTINCT event_id) FILTER(WHERE $6='flag_only' OR ctit_seconds IS NULL OR (ctit_seconds>=10 AND ctit_seconds<=86400))::int AS ctit_adjusted_payable_events,
          COUNT(DISTINCT COALESCE(customer_user_id_hash,appsflyer_id_hash,event_id::text))::int AS unique_payable,
          COUNT(DISTINCT transaction_pk)::int AS matched_transactions
        FROM matched_events GROUP BY source,publisher,sub_publisher
      ), payer_groups AS (
        SELECT source,publisher,sub_publisher,COUNT(*)::int AS validated_users,
          COUNT(*) FILTER(WHERE customer_type='NEW')::int AS new_users,
          COUNT(*) FILTER(WHERE customer_type='REACTIVATED')::int AS reactivated_users,
          COUNT(*) FILTER(WHERE customer_type='EXISTING')::int AS existing_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days')::int AS matured_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND valid_tx_30d>1)::int AS retained_30d_users,
          CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days')>0 THEN
            100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND valid_tx_30d>1)
              / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days') END AS d30_repeat_retention,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days')::int AS d30_checkpoint_matured_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days' AND d30_checkpoint_tx>0)::int AS d30_checkpoint_retained_users,
          CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days')>0 THEN
            100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days' AND d30_checkpoint_tx>0)
              / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days') END AS d30_checkpoint_retention,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days')::int AS d90_checkpoint_matured_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days' AND d90_checkpoint_tx>0)::int AS d90_checkpoint_retained_users,
          CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days')>0 THEN
            100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days' AND d90_checkpoint_tx>0)
              / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days') END AS d90_checkpoint_retention,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days')::int AS d180_checkpoint_matured_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days' AND d180_checkpoint_tx>0)::int AS d180_checkpoint_retained_users,
          CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days')>0 THEN
            100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days' AND d180_checkpoint_tx>0)
              / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days') END AS d180_checkpoint_retention,
          AVG(valid_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS repeat_frequency_30d,
          SUM(tpv_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS tpv_30d,
          SUM(inr_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS inr_tx_30d,
          CASE WHEN SUM(inr_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days')>0 THEN
            SUM(tpv_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') /
            SUM(inr_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') END AS atv_30d,
          SUM(merchant_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS merchant_tx_30d,
          SUM(p2p_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS p2p_tx_30d,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND product_count_30d>1)::int AS cross_product_users,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND (
            (NULLIF(backend_state,'') IS NOT NULL AND state<>'Unknown') OR
            (NULLIF(backend_city,'') IS NOT NULL AND city<>'Unknown') OR
            (NULLIF(backend_district,'') IS NOT NULL AND district<>'Unknown')))::int AS geo_checkable,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND (
            (NULLIF(backend_state,'') IS NOT NULL AND state<>'Unknown') OR
            (NULLIF(backend_city,'') IS NOT NULL AND city<>'Unknown') OR
            (NULLIF(backend_district,'') IS NOT NULL AND district<>'Unknown')) AND
            (NULLIF(backend_state,'') IS NULL OR state='Unknown' OR lower(trim(backend_state))=lower(trim(state)) OR
             NULLIF(state,'') IS NULL) AND
            (NULLIF(backend_city,'') IS NULL OR city='Unknown' OR lower(trim(backend_city))=lower(trim(city)) OR
             NULLIF(city,'') IS NULL) AND
            (NULLIF(backend_district,'') IS NULL OR district='Unknown' OR lower(trim(backend_district))=lower(trim(district)) OR
             NULLIF(district,'') IS NULL))::int AS geo_matches,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_state,'') IS NOT NULL AND state<>'Unknown')::int AS state_checkable,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_state,'') IS NOT NULL AND state<>'Unknown'
            AND lower(trim(backend_state))=lower(trim(state)))::int AS state_matches,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_district,'') IS NOT NULL AND district<>'Unknown')::int AS district_checkable,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_district,'') IS NOT NULL AND district<>'Unknown'
            AND lower(trim(backend_district))=lower(trim(district)))::int AS district_matches,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_city,'') IS NOT NULL AND city<>'Unknown')::int AS city_checkable,
          COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND NULLIF(backend_city,'') IS NOT NULL AND city<>'Unknown'
            AND lower(trim(backend_city))=lower(trim(city)))::int AS city_matches
        FROM user_windows GROUP BY source,publisher,sub_publisher
      ), spend_groups AS (
        SELECT media_source AS source,publisher_id AS publisher,COALESCE(sub_publisher_id,'(not set)') AS sub_publisher,
          SUM(amount) FILTER(WHERE upper(currency)='INR') AS spend_inr
        FROM marketing_spend WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
          AND spend_date BETWEEN $2::date AND $3::date GROUP BY media_source,publisher_id,COALESCE(sub_publisher_id,'(not set)')
      )
      SELECT COALESCE(e.source,p.source,s.source) AS source,COALESCE(e.publisher,p.publisher,s.publisher,'(not set)') AS publisher,
        COALESCE(e.sub_publisher,p.sub_publisher,s.sub_publisher,'(not set)') AS sub_publisher,
        COALESCE(e.payable_events,0) AS payable_events,COALESCE(e.ctit_adjusted_payable_events,0) AS ctit_adjusted_payable_events,
        COALESCE(e.unique_payable,0) AS unique_payable,
        COALESCE(e.unique_payable,0) AS appsflyer_ftu,
        COALESCE(e.unique_payable,0)-COALESCE(p.new_users,0) AS ftu_new_gap,
        COALESCE(e.matched_transactions,0) AS matched_transactions,COALESCE(p.validated_users,0) AS validated_users,
        COALESCE(p.new_users,0) AS new_users,COALESCE(p.reactivated_users,0) AS reactivated_users,
        COALESCE(p.existing_users,0) AS existing_users,COALESCE(p.matured_users,0) AS matured_users,
        COALESCE(p.retained_30d_users,0) AS retained_30d_users,p.d30_repeat_retention,
        COALESCE(p.d30_checkpoint_matured_users,0) AS d30_checkpoint_matured_users,
        COALESCE(p.d30_checkpoint_retained_users,0) AS d30_checkpoint_retained_users,p.d30_checkpoint_retention,
        COALESCE(p.d90_checkpoint_matured_users,0) AS d90_checkpoint_matured_users,
        COALESCE(p.d90_checkpoint_retained_users,0) AS d90_checkpoint_retained_users,p.d90_checkpoint_retention,
        COALESCE(p.d180_checkpoint_matured_users,0) AS d180_checkpoint_matured_users,
        COALESCE(p.d180_checkpoint_retained_users,0) AS d180_checkpoint_retained_users,p.d180_checkpoint_retention,
        p.repeat_frequency_30d,COALESCE(p.tpv_30d,0) AS tpv_30d,COALESCE(p.inr_tx_30d,0) AS inr_tx_30d,p.atv_30d,
        COALESCE(p.merchant_tx_30d,0) AS merchant_tx_30d,COALESCE(p.p2p_tx_30d,0) AS p2p_tx_30d,
        CASE WHEN COALESCE(p.merchant_tx_30d,0)+COALESCE(p.p2p_tx_30d,0)>0 THEN
          100.0*COALESCE(p.merchant_tx_30d,0)/(COALESCE(p.merchant_tx_30d,0)+COALESCE(p.p2p_tx_30d,0)) END AS merchant_tx_share_pct,
        CASE WHEN COALESCE(p.merchant_tx_30d,0)+COALESCE(p.p2p_tx_30d,0)>0 THEN
          100.0*COALESCE(p.p2p_tx_30d,0)/(COALESCE(p.merchant_tx_30d,0)+COALESCE(p.p2p_tx_30d,0)) END AS p2p_tx_share_pct,
        COALESCE(p.cross_product_users,0) AS cross_product_users,
        COALESCE(p.geo_checkable,0) AS geo_checkable,COALESCE(p.geo_matches,0) AS geo_matches,
        CASE WHEN COALESCE(p.geo_checkable,0)>0 THEN 100.0*p.geo_matches/p.geo_checkable END AS geo_validation_rate,
        COALESCE(p.state_checkable,0) AS state_checkable,COALESCE(p.state_matches,0) AS state_matches,
        CASE WHEN COALESCE(p.state_checkable,0)>0 THEN 100.0*p.state_matches/p.state_checkable END AS state_validation_rate,
        COALESCE(p.district_checkable,0) AS district_checkable,COALESCE(p.district_matches,0) AS district_matches,
        CASE WHEN COALESCE(p.district_checkable,0)>0 THEN 100.0*p.district_matches/p.district_checkable END AS district_validation_rate,
        COALESCE(p.city_checkable,0) AS city_checkable,COALESCE(p.city_matches,0) AS city_matches,
        CASE WHEN COALESCE(p.city_checkable,0)>0 THEN 100.0*p.city_matches/p.city_checkable END AS city_validation_rate,
        COALESCE(p.cross_product_users,0)::numeric / NULLIF(p.matured_users,0)*100 AS cross_product_adoption_rate,
        COALESCE(s.spend_inr,0) AS spend_inr,
        CASE WHEN COALESCE(p.validated_users,0)>0 THEN COALESCE(s.spend_inr,0)/p.validated_users END AS cost_per_qau
      FROM event_groups e FULL OUTER JOIN payer_groups p USING(source,publisher,sub_publisher)
      FULL OUTER JOIN spend_groups s ON s.source=COALESCE(e.source,p.source)
        AND COALESCE(s.publisher,'(not set)')=COALESCE(e.publisher,p.publisher,'(not set)')
        AND s.sub_publisher=COALESCE(e.sub_publisher,p.sub_publisher,'(not set)')
      ORDER BY COALESCE(p.d30_repeat_retention,-1) DESC,COALESCE(p.validated_users,0) DESC LIMIT 1000`,params);

    const segmentQuality=await client.query(`${MATCH_CTES}
      SELECT source,state,city_tier,oem,device_model,platform,os_version,device_category,device_price_band,
        COUNT(*)::int AS quality_users,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days')::int AS matured_users,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND valid_tx_30d>1)::int AS retained_30d_users,
        CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days')>0 THEN
          100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND valid_tx_30d>1)
            / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days') END AS d30_repeat_retention,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days')::int AS d30_checkpoint_matured_users,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days' AND d30_checkpoint_tx>0)::int AS d30_checkpoint_retained_users,
        CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days')>0 THEN
          100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days' AND d30_checkpoint_tx>0)
            / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '34 days') END AS d30_checkpoint_retention,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days')::int AS d90_checkpoint_matured_users,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days' AND d90_checkpoint_tx>0)::int AS d90_checkpoint_retained_users,
        CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days')>0 THEN
          100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days' AND d90_checkpoint_tx>0)
            / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '94 days') END AS d90_checkpoint_retention,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days')::int AS d180_checkpoint_matured_users,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days' AND d180_checkpoint_tx>0)::int AS d180_checkpoint_retained_users,
        CASE WHEN COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days')>0 THEN
          100.0*COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days' AND d180_checkpoint_tx>0)
            / COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '184 days') END AS d180_checkpoint_retention,
        AVG(valid_tx_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS repeat_frequency_30d,
        AVG(atv_30d) FILTER(WHERE first_payment_at<=now()-interval '30 days') AS atv_30d,
        COUNT(*) FILTER(WHERE first_payment_at<=now()-interval '30 days' AND product_count_30d>1)::int AS cross_product_users
      FROM user_windows GROUP BY source,state,city_tier,oem,device_model,platform,os_version,device_category,device_price_band
      ORDER BY quality_users DESC LIMIT 2000`,params);

    const transactionMix=await client.query(`${MATCH_CTES}
      , window_transactions AS (
        SELECT fp.source,fp.publisher,fp.sub_publisher,
          COALESCE(NULLIF(t.transaction_category,''),NULLIF(t.transaction_type,''),'UNCLASSIFIED') AS category,
          COALESCE(NULLIF(t.product_id,''),'Unspecified') AS product_id,
          COUNT(DISTINCT t.transaction_ref_hash)::int AS transactions,
          COUNT(DISTINCT t.user_key_hash)::int AS users,
          COALESCE(SUM(t.amount) FILTER(WHERE upper(COALESCE(t.currency,''))='INR'),0) AS tpv_inr
        FROM first_payers fp JOIN backend_transactions t
          ON t.tenant_id=current_setting('app.tenant_id')::uuid AND t.app_id=$1 AND t.user_key_hash=fp.user_key_hash
          AND t.event_at>=fp.first_payment_at AND t.event_at<fp.first_payment_at+interval '30 days'
          AND upper(t.status)='SUCCESS' AND t.is_reversed=false AND t.is_refunded=false AND t.is_self_transfer=false AND t.is_valid=true
          AND upper(COALESCE(t.transaction_category,t.transaction_type,'')) NOT IN ('SELF_TRANSFER','REFUND')
          AND COALESCE(t.fraud_status,'unreviewed')<>'confirmed'
        WHERE fp.first_payment_at<=now()-interval '30 days'
        GROUP BY fp.source,fp.publisher,fp.sub_publisher,4,5
      ) SELECT *,100.0*transactions/NULLIF(SUM(transactions) OVER(PARTITION BY source,publisher,sub_publisher),0) AS transaction_share_pct
        FROM window_transactions ORDER BY transactions DESC LIMIT 1000`,params);

    const blacklist=await client.query(`SELECT identity_type,status,COUNT(*)::int AS records
      FROM fraud_blacklist WHERE tenant_id=current_setting('app.tenant_id')::uuid
      GROUP BY identity_type,status ORDER BY identity_type,status`);
    const backendStatus=await client.query(`SELECT COUNT(*)::int AS transaction_rows,
      COUNT(DISTINCT user_key_hash)::int AS distinct_users,MAX(event_at) AS latest_transaction_at
      FROM backend_transactions WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1`,[appId]);
    const spend=await client.query(`SELECT COUNT(*)::int AS rows,MAX(spend_date) AS latest_spend_date,
      COALESCE(SUM(amount) FILTER(WHERE upper(currency)='INR'),0) AS total_inr
      FROM marketing_spend WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
        AND spend_date BETWEEN $2::date AND $3::date`,[appId,from,to]);

    return {
      dimensions: dimensions.rows,
      sourceQuality: sourceQuality.rows,
      segmentQuality: segmentQuality.rows,
      transactionMix: transactionMix.rows,
      blacklist: blacklist.rows,
      backendStatus: {
        connected: Number(backendStatus.rows[0]?.transaction_rows || 0)>0,
        transactionRows: Number(backendStatus.rows[0]?.transaction_rows || 0),
        distinctUsers: Number(backendStatus.rows[0]?.distinct_users || 0),
        validatedUsers: sourceQuality.rows.reduce((n,row)=>n+Number(row.validated_users||0),0),
        matchedTransactions: sourceQuality.rows.reduce((n,row)=>n+Number(row.matched_transactions||0),0),
        latestTransactionAt: backendStatus.rows[0]?.latest_transaction_at || null,
      },
      spend: spend.rows[0],
      policy: { ctitPolicy, ctitFlagOnlyByDefault: ctitPolicy==='flag_only',
        ctitRule: 'Flag CTIT < 10 seconds or > 24 hours. Exclusion applies only when the tenant explicitly selects exclude_flagged.' },
    };
  });
}

export async function getEventExplorer({ tenantId, appId, from, to, timezone = 'Asia/Kolkata' }) {
  return withTenant(tenantId, async client => {
    const result=await client.query(`SELECT COALESCE(event_name,'(unnamed event)') AS event_name,
      report_type,COALESCE(media_source,'Organic / Unattributed') AS source,
      (occurred_at AT TIME ZONE $4)::date AS event_date,
      COUNT(*)::int AS occurrences,COUNT(DISTINCT COALESCE(appsflyer_id_hash,customer_user_id_hash))::int AS unique_users,
      COALESCE(SUM(event_revenue),0) AS event_revenue,event_revenue_currency AS currency
      FROM raw_records WHERE tenant_id=current_setting('app.tenant_id')::uuid AND app_id=$1
        AND report_type IN ('in_app_events','organic_in_app_events','retargeting_events')
        AND (occurred_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
      GROUP BY 1,2,3,4,8 ORDER BY event_date DESC,occurrences DESC LIMIT 3000`,[appId,from,to,timezone]);
    return result.rows;
  });
}

export async function createAiTrainingSnapshots({ tenantId, appId, from, to, qualityRows, allowTraining }) {
  return withTenant(tenantId, async client => {
    const policy=await client.query(`SELECT ai_mode FROM tenant_ai_policies WHERE tenant_id=$1`,[tenantId]);
    if(policy.rows[0]?.ai_mode!=='tenant_training') throw Object.assign(new Error('Tenant-authorised training mode is not enabled.'),{code:'TENANT_TRAINING_NOT_ENABLED'});
    const eligible=Boolean(allowTraining);
    let stored=0;
    for (const row of qualityRows) {
      const dimensionValue=[row.source,row.publisher,row.sub_publisher].map(v=>String(v||'')).join(' | ').slice(0,500);
      const features={
        payableEvents:Number(row.payable_events||0),uniquePayable:Number(row.unique_payable||0),
        matchedTransactions:Number(row.matched_transactions||0),validatedUsers:Number(row.validated_users||0),
        newUsers:Number(row.new_users||0),reactivatedUsers:Number(row.reactivated_users||0),existingUsers:Number(row.existing_users||0),
        maturedUsers:Number(row.matured_users||0),retained30dUsers:Number(row.retained_30d_users||0),
        d30RepeatRetention:row.d30_repeat_retention===null?null:Number(row.d30_repeat_retention),
        repeatFrequency30d:row.repeat_frequency_30d===null?null:Number(row.repeat_frequency_30d),
        tpv30d:Number(row.tpv_30d||0),atv30d:row.atv_30d===null?null:Number(row.atv_30d),
        merchantTransactions:Number(row.merchant_tx_30d||0),p2pTransactions:Number(row.p2p_tx_30d||0),
        crossProductUsers:Number(row.cross_product_users||0),spendInr:Number(row.spend_inr||0),
      };
      await client.query(`INSERT INTO ai_training_snapshots(tenant_id,app_id,period_start,period_end,dimension_type,dimension_value,features,eligible_for_tenant_training)
        VALUES($1,$2,$3,$4,'source_publisher',$5,$6::jsonb,$7)
        ON CONFLICT(tenant_id,app_id,period_start,period_end,dimension_type,dimension_value)
        DO UPDATE SET features=EXCLUDED.features,eligible_for_tenant_training=EXCLUDED.eligible_for_tenant_training,created_at=now()`,
      [tenantId,appId,from,to,dimensionValue,JSON.stringify(features),eligible]);
      stored++;
    }
    return {stored,eligibleForTenantTraining:eligible,aiMode:policy.rows[0]?.ai_mode||'disabled'};
  });
}
