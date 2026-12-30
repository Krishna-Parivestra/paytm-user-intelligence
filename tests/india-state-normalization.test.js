import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/india-state-utils.js';

const { normalizeStateKey, stateNameFromFeature, stateAliasesFromFeature, matchStateCountsToFeatures } = globalThis.PhonePeIndiaStateUtils;

test('matches boundary STNAME values with AppsFlyer state labels', () => {
  const eventKeys = new Set([normalizeStateKey('West Bengal'), normalizeStateKey('Maharashtra')]);
  assert.equal(stateNameFromFeature({ properties: { STNAME: 'West Bengal', STNAME_SH: 'WB' } }), 'West Bengal');
  assert.equal(stateNameFromFeature({ properties: { STNAME: 'Maharashtra' } }), 'Maharashtra');
  assert.ok(eventKeys.has(normalizeStateKey('WB')));
});

test('matches state abbreviations, ISO subdivision codes and India suffixes', () => {
  const same = (a, b) => assert.equal(normalizeStateKey(a), normalizeStateKey(b));
  same('WB', 'West Bengal');
  same('IN-WB', 'West Bengal');
  same('IN-WB - West Bengal', 'West Bengal');
  same('West Bengal - WB', 'West Bengal');
  same('West Bengal State', 'West Bengal');
  same('West Bengal, India', 'West Bengal');
  same('MH', 'Maharashtra');
  same('IN-TN', 'Tamil Nadu');
  same('TG', 'Telangana');
  same('DL', 'Delhi');
});

test('normalizes legacy names and merged Union Territory labels', () => {
  const same = (a, b) => assert.equal(normalizeStateKey(a), normalizeStateKey(b));
  same('Andaman & Nicobar Islands', 'Andaman and Nicobar Island');
  same('Andaman and Nicobar', 'Andaman and Nicobar Islands');
  same('NCT of Delhi', 'Delhi');
  same('Orissa', 'Odisha');
  same('Uttaranchal', 'Uttarakhand');
  same('Pondicherry', 'Puducherry');
  same('Jammu & Kashmir', 'Jammu and Kashmir');
  same('Dadra & Nagar Haveli and Daman & Diu', 'Dadra and Nagar Haveli and Daman and Diu');
  same('Dadra & Nagar Haveli', 'Dadra and Nagar Haveli and Daman and Diu');
  same('Daman & Diu', 'Dadra and Nagar Haveli and Daman and Diu');
});

test('matches event state codes to boundary STNAME_SH and STCODE11 aliases', () => {
  const features = [
    { properties: { STNAME: 'West Bengal', STNAME_SH: 'WB', STCODE11: '19' }, geometry: { type: 'Polygon', coordinates: [] } },
    { properties: { STNAME: 'Maharashtra', STNAME_SH: 'MH', STCODE11: '27' }, geometry: { type: 'Polygon', coordinates: [] } }
  ];
  const counts = new Map([['IN-WB', 150], ['27', 75]]);
  const result = matchStateCountsToFeatures(features, counts);
  assert.equal(result.unmatched.length, 0);
  assert.equal(result.featureCounts.get('westbengal'), 150);
  assert.equal(result.featureCounts.get('maharashtra'), 75);
  assert.ok(stateAliasesFromFeature(features[0]).includes('westbengal'));
});

test('returns unknown event state names for diagnostics rather than silently dropping them', () => {
  const result = matchStateCountsToFeatures([{ properties: { STNAME: 'West Bengal' } }], new Map([['Kolkata District', 5]]));
  assert.deepEqual(result.unmatched, ['Kolkata District']);
  assert.equal(result.featureCounts.size, 0);
});


test('maps state names with parenthetical codes and mixed separators', () => {
  const features = [
    { properties: { STNAME: 'West Bengal', STNAME_SH: 'WB', STCODE11: '19' } },
    { properties: { STNAME: 'Tamil Nadu', STNAME_SH: 'TN', STCODE11: '33' } }
  ];
  const result = matchStateCountsToFeatures(features, new Map([['West Bengal (WB)', 12], ['IN-TN - Tamil Nadu', 8]]));
  assert.equal(result.unmatched.length, 0);
  assert.equal(result.featureCounts.get('westbengal'), 12);
  assert.equal(result.featureCounts.get('tamilnadu'), 8);
});
