import test from 'node:test';
import assert from 'node:assert/strict';
import { toIsoDateOnly } from '../src/utils/date-only.js';

test('keeps PostgreSQL DATE strings in canonical ISO format', () => {
  assert.equal(toIsoDateOnly('2026-12-13'), '2026-12-13');
});

test('normalises a PostgreSQL DATE returned as a JavaScript Date object', () => {
  assert.equal(toIsoDateOnly(new Date('2026-12-13T00:00:00.000Z')), '2026-12-13');
});

test('rejects locale-formatted dates instead of sending them to PostgreSQL', () => {
  assert.throws(() => toIsoDateOnly('Sun Dec 13', 'sync_jobs.date_from'), /YYYY-MM-DD/);
});

test('rejects invalid calendar dates', () => {
  assert.throws(() => toIsoDateOnly('2026-02-30'), /valid calendar date/);
});
