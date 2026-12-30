import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../views/dashboard.html', import.meta.url), 'utf8');

test('India map uses payable event counts and prints counts on larger state polygons', () => {
  assert.match(dashboard, /const events=Number\(row\.attributed_transactions\)\|\|0/);
  assert.match(dashboard, /india-event-count-label/);
  assert.match(dashboard, /fmt\(events\)/);
  assert.match(dashboard, /adjacent table lists every matched state/);
  assert.match(html, /id="levelOneGeoTable"/);
});
