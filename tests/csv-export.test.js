import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, csvDocument } from '../src/utils/csv.js';

test('escapes commas, quotes and newlines in CSV cells', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('A, B'), '"A, B"');
  assert.equal(csvCell('He said "yes"'), '"He said ""yes"""');
  assert.equal(csvCell('line 1\nline 2'), '"line 1\nline 2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('=HYPERLINK("https://example.test")'), "\"'=HYPERLINK(\"\"https://example.test\"\")\"");
  assert.equal(csvCell('  @SUM(A1:A2)'), "'  @SUM(A1:A2)");
  assert.equal(csvCell(-25), '-25');
});

test('writes UTF-8 BOM, CRLF rows, and validates row widths', () => {
  const csv = csvDocument(['name', 'amount'], [['Alpha, Inc.', 12], ['Beta', null]]);
  assert.equal(csv, '\uFEFFname,amount\r\n"Alpha, Inc.",12\r\nBeta,\r\n');
  assert.throws(() => csvDocument(['a', 'b'], [['only one']]), /exactly 2 cells/);
});
