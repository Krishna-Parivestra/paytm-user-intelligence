import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePartnersDailyPayload, calculateClickToInstallRate, calculateInstallClickRate } from '../src/utils/performance-metrics.js';

test('parses AppsFlyer Partners by Date daily metrics', () => {
  const parsed = parsePartnersDailyPayload({
    Date: '2026-12-27', 'Media Source (pid)': 'glintglinhl_int',
    Clicks: '10,000', 'Total Attributions': '250', Installs: '245',
  });
  assert.deepEqual(parsed, {date:'2026-12-27',source:'glintglinhl_int',clicks:10000,attributions:250,installs:245});
});

test('computes AppsFlyer click-to-install rate from attributions and clicks', () => {
  assert.equal(calculateClickToInstallRate(250, 10000), 2.5);
  assert.equal(calculateClickToInstallRate(0, 10000), 0);
  assert.equal(calculateClickToInstallRate(1, 0), null);
  assert.equal(calculateClickToInstallRate(null, 10000), null);
});

test('calculates install-to-click rate from actual installs and clicks', () => {
  assert.equal(calculateInstallClickRate(245, 10000), 2.45);
  assert.equal(calculateInstallClickRate(0, 10000), 0);
  assert.equal(calculateInstallClickRate(10, 0), null);
  assert.equal(calculateInstallClickRate(null, 10000), null);
});
