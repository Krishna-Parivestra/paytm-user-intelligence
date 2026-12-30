import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');

test('Fraud card uses media-source event exposure instead of an Unknown OEM group', () => {
  assert.match(html, /Payable-event risk by media source/);
  assert.match(html, /id="sourceFraudBars"/);
  assert.doesNotMatch(html, /Payable-event fraud by OEM|id="oemFraudBars"/);
  const renderFraud = dashboard.slice(dashboard.indexOf('function renderFraud(){'), dashboard.indexOf('function renderRetention(){'));
  assert.match(renderFraud, /const knownSourceRows=sourceRows\.filter/);
  assert.match(renderFraud, /r\.post\+r\.blocked/);
  assert.doesNotMatch(renderFraud, /fraudData\.byOem|Unknown OEM/);
});

test('Fraud investigation guidance no longer asks users to investigate OEM cohorts', () => {
  const renderFraud = dashboard.slice(dashboard.indexOf('function renderFraud(){'), dashboard.indexOf('function renderRetention(){'));
  assert.match(renderFraud, /media-source and state cohorts/);
  assert.doesNotMatch(renderFraud, /affected OEM/);
});
