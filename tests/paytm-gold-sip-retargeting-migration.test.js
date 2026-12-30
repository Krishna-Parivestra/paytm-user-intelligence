import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('v1.1.7 migration enables Retargeting for the Paytm app and all three payable milestones without deleting data', async () => {
  const sql = await read('db/migrations/011_paytm_gold_sip_raw_event_counting.sql');
  assert.match(sql, /SET include_retargeting=true/);
  assert.match(sql, /GOLD_first_time_SIP_\(Appsflyer\)_26MAY/);
  assert.match(sql, /GOLD First time GOLD SIP_\(Appsflyer\)_30ins/);
  assert.match(sql, /GOLD First time GOLD SIP_\(Appsflyer\)_60ins/);
  assert.doesNotMatch(sql, /DELETE FROM raw_records|TRUNCATE|DROP TABLE/);
});
