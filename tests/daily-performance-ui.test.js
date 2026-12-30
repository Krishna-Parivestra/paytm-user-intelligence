import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/daily-performance-utils.js';

const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');
const { buildSourceClickInstallRows, buildClickInstallSummary } = globalThis.PhonePeDailyPerformance;

test('daily media-source performance keeps Installs and payable Events side by side', () => {
  const table = html.match(/<table><thead><tr>(.*?)<\/tr><\/thead><tbody id="dailyPerformanceTable"/s)?.[1] || '';
  const headers = [...table.matchAll(/<th>(.*?)<\/th>/g)].map(match => match[1]);
  assert.deepEqual(headers, ['Date', 'Media source', 'Clicks', 'Total attributions', 'Installs', 'Milestone occurrences (combined)', 'Click-to-install rate']);
  assert.match(dashboard, /const installCount=Number\(r\.installs\)\|\|Number\(r\.aggregateInstalls\)\|\|0/);
  assert.match(dashboard, /fmt\(installCount\).*fmt\(r\.payableEvents\)/s);
});

test('click-to-install detail aggregates installs only on dates with click data', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'Google Ads', clicks: null, installs: 20, payableEvents: 4 },
    { date: '2026-12-27', source: 'Google Ads', clicks: 100, installs: 10, payableEvents: 5 },
    { date: '2026-12-28', source: 'Google Ads', clicks: 200, installs: 20, payableEvents: 6 }
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].clicks, 300);
  assert.equal(rows[0].installs, 30);
  assert.equal(rows[0].totalPeriodInstalls, 50);
  assert.equal(rows[0].rate, 10);
  assert.equal(rows[0].coveredDays, 2);
  assert.equal(rows[0].totalDays, 3);
  assert.equal(rows[0].payableEvents, 15);
});

test('click-to-install detail prefers installs from the same Partners by Date aggregate as clicks', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'Google Ads', clicks: 100, installs: 12, aggregateInstalls: 9, aggregateInstallCountAvailable: true, payableEvents: 3 },
    { date: '2026-12-27', source: 'Google Ads', clicks: 100, installs: 15, aggregateInstalls: 11, aggregateInstallCountAvailable: true, payableEvents: 4 }
  ]);
  assert.equal(rows[0].clicks, 200);
  assert.equal(rows[0].installs, 20);
  assert.equal(rows[0].totalPeriodInstalls, 20);
  assert.equal(rows[0].rate, 10);
  assert.equal(rows[0].coveredDays, 2);
});

test('click-to-install detail keeps period installs visible when click data is unavailable', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'Meta Ads', clicks: null, installs: 7, payableEvents: 2 },
    { date: '2026-12-27', source: 'Meta Ads', clicks: null, installs: 5, payableEvents: 3 }
  ]);
  assert.equal(rows[0].clicks, null);
  assert.equal(rows[0].installs, null);
  assert.equal(rows[0].totalPeriodInstalls, 12);
  assert.equal(rows[0].rate, null);
  assert.equal(rows[0].coveredDays, 0);
  assert.equal(rows[0].totalDays, 2);
});

test('click-to-install detail shows separate date coverage for each media source', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'A', clicks: 100, installs: 10 },
    { date: '2026-12-27', source: 'B', clicks: null, installs: 9 }
  ]);
  const a = rows.find(row => row.source === 'A');
  const b = rows.find(row => row.source === 'B');
  assert.equal(a.clickCoverage, 1);
  assert.equal(b.clickCoverage, 0);
  assert.equal(b.totalPeriodInstalls, 9);
});


test('click-to-install detail does not calculate rate when install data is unavailable', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'Meta Ads', clicks: 100, installs: null, aggregateInstalls: null },
    { date: '2026-12-27', source: 'Meta Ads', clicks: 200, installs: null, aggregateInstalls: null }
  ]);
  assert.equal(rows[0].clicks, 300);
  assert.equal(rows[0].installs, null);
  assert.equal(rows[0].totalPeriodInstalls, null);
  assert.equal(rows[0].rate, null);
  assert.equal(rows[0].coveredDays, 0);
});

test('CTI ignores default zero installs when the API marks install data unavailable', () => {
  const rows = buildSourceClickInstallRows([
    { date: '2026-12-26', source: 'Google Ads', clicks: 100, installs: 0, installCountAvailable: false, aggregateInstalls: null, aggregateInstallCountAvailable: false }
  ]);
  assert.equal(rows[0].clicks, 100);
  assert.equal(rows[0].totalPeriodInstalls, null);
  assert.equal(rows[0].rate, null);
  assert.equal(rows[0].coveredDays, 0);
});


test('selected-period CTI summary calculates a weighted installs-over-clicks rate', () => {
  const summary = buildClickInstallSummary([
    { date: '2026-12-01', source: 'Google Ads', clicks: 1000, installs: 20, aggregateInstalls: 18, aggregateInstallCountAvailable: true },
    { date: '2026-12-01', source: 'Meta Ads', clicks: 500, installs: 10, aggregateInstalls: 9, aggregateInstallCountAvailable: true },
    { date: '2026-12-02', source: 'Google Ads', clicks: 500, installs: 20, aggregateInstalls: 17, aggregateInstallCountAvailable: true },
  ]);
  assert.equal(summary.clicks, 2000);
  assert.equal(summary.installs, 44);
  assert.equal(summary.rate, 44 / 2000 * 100);
  assert.equal(summary.matchedSourceDays, 3);
  assert.equal(summary.sourceDays, 3);
});

test('selected-period CTI summary prefers same-grain partner installs and excludes unmatched dates', () => {
  const summary = buildClickInstallSummary([
    { date: '2026-12-01', source: 'Google Ads', clicks: 1000, installs: 80, aggregateInstalls: 40, aggregateInstallCountAvailable: true },
    { date: '2026-12-02', source: 'Google Ads', clicks: 500, installs: 20, aggregateInstalls: null, aggregateInstallCountAvailable: false, installCountAvailable: false },
    { date: '2026-12-03', source: 'Google Ads', clicks: null, installs: 12, installCountAvailable: true },
  ]);
  assert.equal(summary.clicks, 1000);
  assert.equal(summary.installs, 40);
  assert.equal(summary.rate, 4);
  assert.equal(summary.matchedSourceDays, 1);
  assert.equal(summary.sourceDays, 3);
});

test('selected-period CTI summary withholds rate when dashboard dimensions cannot match aggregate clicks', () => {
  const summary = buildClickInstallSummary([
    { date: '2026-12-01', source: 'Google Ads', clicks: null, installs: 10, installCountAvailable: true, aggregateBreakdownLimited: true },
  ]);
  assert.equal(summary.rate, null);
  assert.equal(summary.dimensionLimited, true);
});

test('click-to-install rate is visible in the global dashboard strip and Level One source split', () => {
  assert.match(html, /id="globalCtiKpis"/);
  assert.match(html, /id="globalCtiNote"/);
  const sourceTable = html.match(/<table><thead><tr>(.*?)<\/tr><\/thead><tbody id="levelOneSourceTable"/s)?.[1] || '';
  assert.match(sourceTable, /<th>Clicks<\/th>/);
  assert.match(sourceTable, /<th>Click-to-install rate<\/th>/);
  assert.match(dashboard, /cardMetric\('Click-to-install rate'/);
});

test('milestone cards show the exact Event Time window and a loading state for new filters', () => {
  assert.match(html, /id="payableEventRangeLabel"/);
  assert.match(dashboard, /Event Time: \$\{html\(data\.meta\?\.from/);
  assert.match(dashboard, /function setPayableEventLoading\(from,to\)/);
  assert.match(dashboard, /payableEventDailyTable.*payableEventSourceTable.*payableEventGeoTable/s);
  assert.match(dashboard, /Loading selected range/);
});
