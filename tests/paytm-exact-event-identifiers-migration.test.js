import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('migration replaces the Paytm three-space Day 30/60 aliases with exact one-space CSV identifiers', async () => {
  const sql = await readFile(new URL('../db/migrations/010_paytm_exact_appsflyer_event_identifiers.sql', import.meta.url), 'utf8');
  assert.match(sql, /GOLD First time GOLD SIP_\(Appsflyer\)_30ins/);
  assert.match(sql, /GOLD First time GOLD SIP_\(Appsflyer\)_60ins/);
  assert.match(sql, /DELETE FROM app_event_configs old/);
  assert.match(sql, /UPDATE app_event_configs old[\s\S]*?retention_day=NULL/);
  assert.ok(sql.indexOf('UPDATE app_event_configs old') < sql.indexOf('INSERT INTO app_event_configs('), 'whitespace aliases must be deactivated before canonical milestones are inserted');
  assert.match(sql, /is_primary=false/);
  assert.match(sql, /SET status='queued', attempts=0, started_at=NULL, finished_at=NULL/);
  assert.match(sql, /010_paytm_exact_appsflyer_event_identifiers/);
});
