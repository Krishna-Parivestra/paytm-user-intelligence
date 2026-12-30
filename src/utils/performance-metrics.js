const keyOf = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function pick(payload, aliases) {
  if (!payload || typeof payload !== 'object') return null;
  const wanted = new Set(aliases.map(keyOf));
  for (const [key, value] of Object.entries(payload)) {
    if (wanted.has(keyOf(key)) && value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}

export function parseAggregateNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export function parsePartnersDailyPayload(payload) {
  const date = pick(payload, ['Date', 'Attribution Date', 'Install Date', 'date']);
  const source = pick(payload, ['Media Source', 'Media Source (pid)', 'pid', 'Media source', 'source']);
  return {
    date: date ? String(date).slice(0, 10) : null,
    source: source ? String(source).trim() : null,
    clicks: parseAggregateNumber(pick(payload, ['Clicks', 'Click Count', 'clicks'])),
    attributions: parseAggregateNumber(pick(payload, ['Total Attributions', 'Attributions', 'Conversions', 'Total Conversions'])),
    installs: parseAggregateNumber(pick(payload, ['Installs', 'Total Installs', 'Install Count'])),
  };
}

// AppsFlyer defines click-to-install rate as Attributions / Clicks * 100.
// A missing click denominator must remain unavailable, not become zero.
export function calculateClickToInstallRate(attributions, clicks) {
  const numerator = parseAggregateNumber(attributions);
  const denominator = parseAggregateNumber(clicks);
  if (numerator === null || denominator === null || denominator <= 0) return null;
  return numerator / denominator * 100;
}

// Install-to-click rate requested for Paytm's click -> install view.
// Kept separate from AppsFlyer's attributions/clicks CTI metric because
// total attributions may include conversion types other than first installs.
export function calculateInstallClickRate(installs, clicks) {
  const numerator = parseAggregateNumber(installs);
  const denominator = parseAggregateNumber(clicks);
  if (numerator === null || denominator === null || denominator <= 0) return null;
  return numerator / denominator * 100;
}
