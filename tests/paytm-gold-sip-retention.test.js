import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAYTM_GOLD_SIP_EVENTS } from '../src/config/paytm-gold-sip.js';

const worker = readFileSync(new URL('../src/worker/worker.js', import.meta.url), 'utf8');
const retention = readFileSync(new URL('../src/services/retention-milestones.js', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api/server.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');
const runtime = readFileSync(new URL('../public/runtime.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');

test('Paytm Gold SIP event preset preserves all exact event names and milestone days', () => {
  assert.deepEqual(PAYTM_GOLD_SIP_EVENTS.map(event => event.retentionDay), [1, 30, 60]);
  assert.deepEqual(PAYTM_GOLD_SIP_EVENTS.map(event => event.eventName), [
    "GOLD_first_time_SIP_(Appsflyer)_26MAY'26",
    'GOLD First time GOLD SIP_(Appsflyer)_30ins',
    'GOLD First time GOLD SIP_(Appsflyer)_60ins',
  ]);
  assert.ok(PAYTM_GOLD_SIP_EVENTS.every(event => event.isPayable && event.isActive));
  assert.ok(PAYTM_GOLD_SIP_EVENTS.every(event => !Object.hasOwn(event, 'isPrimary')));
});

test('worker ingests all active payable event names for the selected app', () => {
  assert.match(worker, /ARRAY\(SELECT ec\.event_name FROM app_event_configs ec/);
  assert.match(worker, /const eventNames = report\.eventFilter \? payableEventNames : \[\]/);
});

test('Paytm retention is cohort-based, identity matched and maturity adjusted', () => {
  assert.match(retention, /retention_day = ANY\(\$2::smallint\[\]\)/);
  assert.equal((retention.match(/regexp_replace\(btrim\(e\.event_name\), '\[\[:space:\]\]\+', ' ', 'g'\)=\$[678]/g) || []).length, 3);
  assert.match(retention, /cohort_at<=now\(\)-interval '30 days'/);
  assert.match(retention, /cohort_at<=now\(\)-interval '60 days'/);
  assert.match(retention, /occurred_at AT TIME ZONE \$4\)::date BETWEEN \$2::date AND \$3::date/);
  assert.match(retention, /SELECT \* FROM ranked_day1 WHERE user_rank=1[\s\S]*cohort_at AT TIME ZONE \$4/);
  assert.match(retention, /e\.occurred_at>=d1\.cohort_at\+interval '30 days'/);
  assert.match(retention, /e\.occurred_at>=d1\.cohort_at\+interval '60 days'/);
  assert.match(retention, /e\.customer_user_id_hash=d1\.customer_user_id_hash/);
  assert.match(retention, /e\.appsflyer_id_hash=d1\.appsflyer_id_hash/);
});

test('Paytm retention endpoint and light-blue application skin are wired', () => {
  assert.match(api, /app\.get\('\/api\/dashboard\/retention'/);
  assert.match(runtime, /includeRetention:currentPage==='retention'/);
  assert.match(runtime, /document\.body\.dataset\.appTheme = 'paytm'/);
  assert.match(styles, /body\[data-app-theme="paytm"\]/);
  assert.match(html, /id="paytmMilestoneRetention"/);
  assert.match(html, /Payable event catalogue/);
  assert.match(runtime, /currentApp = result\.app/);
  assert.match(dashboard, /function renderPaytmRetention\(\)/);
});
