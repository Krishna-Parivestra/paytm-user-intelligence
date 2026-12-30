/**
 * Convert a PostgreSQL DATE value into a strict YYYY-MM-DD string.
 *
 * Prefer selecting DATE columns as ::text in SQL. This helper is a defensive
 * boundary for code paths where node-postgres may have returned a JS Date.
 * Locale-dependent Date#toString() output must never be sent back to SQL.
 */
export function toIsoDateOnly(value, fieldName = 'date') {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TypeError(`${fieldName} is an invalid Date object.`);
    }
    return value.toISOString().slice(0, 10);
  }

  if (typeof value !== 'string') {
    throw new TypeError(`${fieldName} must be a YYYY-MM-DD string or a valid Date object.`);
  }

  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new TypeError(`${fieldName} must use YYYY-MM-DD format; received ${JSON.stringify(text)}.`);
  }

  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new TypeError(`${fieldName} is not a valid calendar date: ${JSON.stringify(text)}.`);
  }
  return text;
}
