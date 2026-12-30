import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const service = readFileSync(new URL('../src/services/level-one.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');

test('payable events use Event Time while installs use Install Time', () => {
  assert.match(service, /COALESCE\(r\.install_at, r\.occurred_at\) >= \(\$2::date::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /COALESCE\(r\.install_at, r\.occurred_at\) < \(\(\$3::date \+ 1\)::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /e\.occurred_at >= \(\$2::date::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /e\.occurred_at < \(\(\$3::date \+ 1\)::timestamp AT TIME ZONE \$4\)/);
  assert.match(service, /CREATE TEMP TABLE level_one_install_rows ON COMMIT DROP AS/);
  assert.match(service, /CREATE TEMP TABLE level_one_event_rows ON COMMIT DROP AS/);
  assert.match(service, /sourceUniqueUsers: sourceUserResult\.rows/);
});

test('source split identifies unique payable users and different event/install clocks', () => {
  assert.match(html, /Unique payable users/);
  assert.match(dashboard, /Events use Event Time; installs use Install Time/);
  assert.match(service, /DISTINCT ON \(COALESCE\(NULLIF\(transaction_id_hash/);
  assert.match(service, /exact source-row fingerprint as a safe fallback/);
});

test('click detail shows clicks, installs, CTI and coverage explicitly', () => {
  assert.match(html, /<th>Clicks<\/th><th>Installs · selected period<\/th><th>CTI rate<\/th><th>Matched date coverage<\/th>/);
  assert.match(dashboard, /partners_daily/);
  assert.match(dashboard, /rate uses dates where both clicks and installs are available/);
  assert.match(dashboard, /totalInstalls=r\.totalPeriodInstalls===null\?'Not synced'/);
});
