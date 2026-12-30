/** Escape one value for a standards-compliant CSV cell. */
export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula injection from untrusted AppsFlyer/backend text fields.
  // Numeric values are kept numeric; text beginning with a formula marker is forced to text.
  if (typeof value === 'string' && /^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build a UTF-8 CSV document with CRLF rows and an Excel-friendly BOM. */
export function csvDocument(headers, rows) {
  if (!Array.isArray(headers) || !headers.length) throw new TypeError('CSV headers must be a non-empty array.');
  if (!Array.isArray(rows)) throw new TypeError('CSV rows must be an array.');
  const width = headers.length;
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== width) {
      throw new TypeError(`CSV row ${index + 1} must contain exactly ${width} cells.`);
    }
  }
  return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
