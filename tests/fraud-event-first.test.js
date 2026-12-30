import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const analytics = readFileSync(new URL('../src/services/analytics.js', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api/server.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');

test('Fraud & Trust Protect360 query is scoped to every active payable event for the selected app', () => {
  assert.match(analytics, /export async function getFraudIntelligence\(\{[^}]*eventNames/);
  assert.match(analytics, /reportTypes = \[\s*'p360_blocked_events',\s*'p360_post_attribution_events'/);
  assert.match(analytics, /r\.event_name=ANY\(\$6::text\[\]\)/);
  assert.match(api, /getFraudIntelligence\(\{[^}]*eventNames/);
});

test('Fraud & Trust KPIs and source table are payable-event focused, not install focused', () => {
  assert.match(html, /Blocked payable events/);
  assert.match(html, /Post-attribution payable events/);
  assert.match(html, /Attributed payable events/);
  assert.match(html, /<th>Blocked payable events<\/th><th>Post-attribution payable events<\/th><th>Attributed payable events<\/th>/);
  assert.match(dashboard, /cardMetric\('Blocked payable events'/);
  assert.match(dashboard, /cardMetric\('Post-attribution payable events'/);
  assert.doesNotMatch(dashboard.slice(dashboard.indexOf('function renderFraud(){'), dashboard.indexOf('function renderRetention(){')), /Post-attribution install fraud|Blocked installs|installRate|p360_post_attribution_installs/);
});

test('high-risk cohort compares payable events and includes media source', () => {
  assert.match(html, /<th>Device model<\/th><th>Media source<\/th><th>State<\/th><th>Attributed payable events<\/th>/);
  assert.match(dashboard, /const payableEvents=sum\(matching,'payable'\)/);
  assert.match(dashboard, /postAttributionEvents/);
});
