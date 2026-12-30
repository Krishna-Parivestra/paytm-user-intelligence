/**
 * AppsFlyer event names sometimes arrive with repeated spaces or tabs even
 * when the configured event name is visually identical. Collapse whitespace
 * for matching while retaining the configured display label in the catalogue.
 */
export function normalizeEventName(value) {
  return String(value ?? '').normalize('NFKC').replace(/[\s\u00a0]+/gu, ' ').trim();
}

/** Return exact + whitespace-normalised variants for exact-match consumers. */
export function eventNameVariants(values) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .flatMap(value => {
      const exact = String(value ?? '').trim();
      const normalized = normalizeEventName(value);
      return [exact, normalized].filter(Boolean);
    }))];
}
