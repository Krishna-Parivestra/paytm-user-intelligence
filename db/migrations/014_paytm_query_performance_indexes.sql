BEGIN;

-- Event snapshot lookups are tenant/app/report/job/time scoped. The separate
-- normalized-name/campaign index supports the exact milestone filter without
-- forcing a full scan through the regexp/lower expressions.
CREATE INDEX IF NOT EXISTS idx_paytm_event_snapshot_job_time
  ON appsflyer_event_report_rows (tenant_id, app_id, report_type, sync_job_id, occurred_at);

CREATE INDEX IF NOT EXISTS idx_paytm_event_snapshot_name_campaign_time
  ON appsflyer_event_report_rows (
    tenant_id, app_id, report_type,
    (regexp_replace(btrim(event_name), '[[:space:]]+', ' ', 'g')),
    (lower(btrim(COALESCE(campaign,'')))), occurred_at
  );

-- The Level 1 view filters by COALESCE(install_at, occurred_at) and repeatedly
-- looks up the nearest install for an AppsFlyer ID. Keep these as partial
-- indexes to avoid indexing unrelated event rows.
CREATE INDEX IF NOT EXISTS idx_raw_records_install_effective_time
  ON raw_records (tenant_id, app_id, (COALESCE(install_at, occurred_at)))
  WHERE report_type IN ('installs','organic_installs','retargeting_installs');

CREATE INDEX IF NOT EXISTS idx_raw_records_install_appsflyer_lookup
  ON raw_records (tenant_id, app_id, appsflyer_id_hash,
    (COALESCE(install_at, occurred_at)) DESC, ingested_at DESC, id DESC)
  WHERE report_type IN ('installs','organic_installs','retargeting_installs');

CREATE INDEX IF NOT EXISTS idx_raw_records_p360_appsflyer_lookup
  ON raw_records (tenant_id, app_id, appsflyer_id_hash)
  WHERE report_type IN ('p360_blocked_installs','p360_post_attribution_installs');

INSERT INTO schema_migrations(version)
VALUES ('014_paytm_query_performance_indexes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
