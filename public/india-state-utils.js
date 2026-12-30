(function (root) {
  'use strict';

  const STATE_ALIASES = new Map();
  // Census 2011 state codes, used by STCODE11 in the bundled India boundary dataset.
  const STATE_CENSUS_CODES = new Map([
    ['01','jammuandkashmir'],['02','himachalpradesh'],['03','punjab'],['04','chandigarh'],
    ['05','uttarakhand'],['06','haryana'],['07','delhi'],['08','rajasthan'],
    ['09','uttarpradesh'],['10','bihar'],['11','sikkim'],['12','arunachalpradesh'],
    ['13','nagaland'],['14','manipur'],['15','mizoram'],['16','tripura'],
    ['17','meghalaya'],['18','assam'],['19','westbengal'],['20','jharkhand'],
    ['21','odisha'],['22','chhattisgarh'],['23','madhyapradesh'],['24','gujarat'],
    ['25','damananddiu'],['26','dadraandnagarhaveli'],['27','maharashtra'],
    ['28','andhrapradesh'],['29','karnataka'],['30','goa'],['31','lakshadweep'],
    ['32','kerala'],['33','tamilnadu'],['34','puducherry'],['35','andamanandnicobar'],
    ['36','telangana'],['37','ladakh']
  ]);

  function bareKey(value) {
    return String(value ?? '')
      .trim()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]/g, '');
  }

  function addAliases(canonical, aliases = []) {
    const target = bareKey(canonical);
    STATE_ALIASES.set(target, target);
    for (const alias of aliases) STATE_ALIASES.set(bareKey(alias), target);
  }

  addAliases('Andaman and Nicobar Islands', [
    'Andaman and Nicobar','Andaman & Nicobar','Andaman & Nicobar Islands','Andaman and Nicobar Island',
    'Andaman & Nicobar Island','Andaman Nicobar Islands','Andaman Nicobar','A&N Islands','AN','IN-AN','IN-AN-ANDAMAN-NICOBAR'
  ]);
  addAliases('Andhra Pradesh', ['AP','IN-AP']);
  addAliases('Arunachal Pradesh', ['AR','IN-AR']);
  addAliases('Assam', ['AS','IN-AS']);
  addAliases('Bihar', ['BR','IN-BR']);
  addAliases('Chandigarh', ['CH','IN-CH']);
  addAliases('Chhattisgarh', ['Chattisgarh','Chhatisgarh','CG','IN-CG']);
  addAliases('Dadra and Nagar Haveli and Daman and Diu', [
    'Dadra & Nagar Haveli and Daman & Diu','Dadra Nagar Haveli and Daman Diu',
    'Dadra & Nagar Haveli','Dadra Nagar Haveli','Daman & Diu','Daman and Diu',
    'DNHDD','DH','IN-DH','IN-DN','IN-DD'
  ]);
  addAliases('Delhi', ['NCT of Delhi','NCT Delhi','National Capital Territory of Delhi','New Delhi','DL','IN-DL']);
  addAliases('Goa', ['GA','IN-GA']);
  addAliases('Gujarat', ['GJ','IN-GJ']);
  addAliases('Haryana', ['HR','IN-HR']);
  addAliases('Himachal Pradesh', ['HP','IN-HP']);
  addAliases('Jammu and Kashmir', ['Jammu & Kashmir','Jammu Kashmir','Jammu and Kashimr','JK','IN-JK']);
  addAliases('Jharkhand', ['JH','IN-JH']);
  addAliases('Karnataka', ['KA','IN-KA']);
  addAliases('Kerala', ['KL','IN-KL']);
  addAliases('Ladakh', ['LA','IN-LA']);
  addAliases('Lakshadweep', ['LD','IN-LD']);
  addAliases('Madhya Pradesh', ['MP','IN-MP']);
  addAliases('Maharashtra', ['MH','IN-MH']);
  addAliases('Manipur', ['MN','IN-MN']);
  addAliases('Meghalaya', ['ML','IN-ML']);
  addAliases('Mizoram', ['MZ','IN-MZ']);
  addAliases('Nagaland', ['NL','IN-NL']);
  addAliases('Odisha', ['Orissa','OD','OR','IN-OD','IN-OR']);
  addAliases('Puducherry', ['Pondicherry','PY','IN-PY']);
  addAliases('Punjab', ['PB','IN-PB']);
  addAliases('Rajasthan', ['RJ','IN-RJ']);
  addAliases('Sikkim', ['SK','IN-SK']);
  addAliases('Tamil Nadu', ['Tamilnadu','TN','IN-TN']);
  addAliases('Telangana', ['Telengana','TG','TS','IN-TG','IN-TS']);
  addAliases('Tripura', ['TR','IN-TR']);
  addAliases('Uttar Pradesh', ['UP','IN-UP']);
  addAliases('Uttarakhand', ['Uttaranchal','UK','UA','IN-UK','IN-UA']);
  addAliases('West Bengal', ['WB','IN-WB']);

  function normalizeStateKey(value) {
    let raw = String(value ?? '').trim();
    if (!raw) return '';
    raw = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    raw = raw.replace(/^\s*(?:state\s+of|union\s+territory\s+of|ut\s+of)\s+/i, '');
    raw = raw.replace(/^\s*nct\s+of\s+/i, 'NCT ');
    raw = raw.replace(/^\s*(?:india|ind)\s*[-_:/]\s*/i, '');
    raw = raw.replace(/\s*[,|/]\s*(?:india|in)\s*$/i, '');
    raw = raw.replace(/\s*\(\s*india\s*\)\s*$/i, '');
    raw = raw.replace(/\s+(?:state|union\s+territory|ut)\s*$/i, '');
    raw = raw.replace(/^\s+|\s+$/g, '');

    const candidates = [raw];
    // Strip parenthetical ISO/Census labels while retaining the readable state name.
    const withoutParen = raw.replace(/\s*\([^)]*\)\s*$/g, '').trim();
    if (withoutParen && withoutParen !== raw) candidates.push(withoutParen);
    // Handle `WB - West Bengal`, `IN-WB - West Bengal`, and `West Bengal - WB`.
    const leadingCode = raw.match(/^(?:IN[-_])?([A-Za-z]{2,3})\s*[-:/]\s*(.+)$/i);
    if (leadingCode) candidates.push(leadingCode[1], leadingCode[2]);
    const trailingCode = raw.match(/^(.+?)\s*[-:/]\s*(?:IN[-_])?([A-Za-z]{2,3})$/i);
    if (trailingCode) candidates.push(trailingCode[1], trailingCode[2]);
    const numericSuffix = raw.match(/^(.+?)\s*[-:/]\s*(\d{1,2})$/);
    if (numericSuffix) candidates.push(numericSuffix[1], numericSuffix[2]);
    const numericParen = raw.match(/^(.+?)\s*\(\s*(\d{1,2})\s*\)$/);
    if (numericParen) candidates.push(numericParen[1], numericParen[2]);
    // AppsFlyer/source systems occasionally join alternate labels with punctuation.
    for (const part of raw.split(/[|,;/]/).map(x => x.trim()).filter(Boolean)) candidates.push(part);

    for (const candidate of candidates) {
      const key = bareKey(candidate);
      if (!key) continue;
      if (STATE_ALIASES.has(key)) return STATE_ALIASES.get(key);
      if (/^\d{1,2}$/.test(key)) {
        const censusCode = key.padStart(2, '0');
        if (STATE_CENSUS_CODES.has(censusCode)) return STATE_CENSUS_CODES.get(censusCode);
      }
      if (key.startsWith('in') && STATE_ALIASES.has(key.slice(2))) return STATE_ALIASES.get(key.slice(2));
    }
    return bareKey(raw);
  }

  function propertyCaseInsensitive(properties, names) {
    const entries = Object.entries(properties || {});
    for (const wanted of names) {
      const found = entries.find(([key, value]) => key.toLowerCase() === wanted.toLowerCase() && value !== null && value !== undefined && String(value).trim());
      if (found) return String(found[1]).trim();
    }
    return '';
  }

  function stateNameFromFeature(feature) {
    const properties = feature?.properties || {};
    return propertyCaseInsensitive(properties, [
      'STNAME','STNAME_SH','ST_NM','State_Name','state_name','STATE_NAME','STATE','state','NAME_1','name_1','name','Name'
    ]) || 'Unknown';
  }

  function stateAliasesFromFeature(feature) {
    const properties = feature?.properties || {};
    const aliases = new Set();
    const nameFields = [
      'STNAME','STNAME_SH','ST_NM','State_Name','state_name','STATE_NAME','STATE','NAME_1','name_1','name','Name','state_en'
    ];
    for (const field of nameFields) {
      const value = propertyCaseInsensitive(properties, [field]);
      if (value) aliases.add(normalizeStateKey(value));
    }
    const censusCode = propertyCaseInsensitive(properties, ['STCODE11','st_code11','census_state_code']);
    if (censusCode) aliases.add(normalizeStateKey(censusCode));
    // Include common alternate ISO/state-code fields from other boundary providers.
    const isoCode = propertyCaseInsensitive(properties, ['ISO_3166_2','iso_3166_2','iso_code','state_code','ST_CODE']);
    if (isoCode) aliases.add(normalizeStateKey(isoCode));
    return [...aliases].filter(Boolean);
  }

  function resolveFeatureKey(dataKey, featureRecords) {
    for (const record of featureRecords) if (record.aliases.has(dataKey)) return record.key;

    // Conservative fallback for suffixed labels such as `West Bengal State` or
    // labels carrying a known district/country suffix. Only accept a unique match.
    const candidates = new Set();
    for (const record of featureRecords) {
      for (const alias of record.aliases) {
        if (alias.length < 6) continue;
        if (dataKey.startsWith(alias) && /^(?:state|unionterritory|india|in|ut)$/.test(dataKey.slice(alias.length))) candidates.add(record.key);
        if (dataKey.endsWith(alias) && /^(?:state|unionterritory|india|in|ut)$/.test(dataKey.slice(0, -alias.length))) candidates.add(record.key);
      }
    }
    return candidates.size === 1 ? [...candidates][0] : null;
  }

  function matchStateCountsToFeatures(features, counts) {
    const featureRecords = (features || []).map(feature => {
      const name = stateNameFromFeature(feature);
      const key = normalizeStateKey(name);
      const aliases = new Set([key, ...stateAliasesFromFeature(feature)]);
      return { feature, name, key, aliases };
    });

    const featureCounts = new Map();
    const unmatched = [];
    const matched = [];
    for (const [rawKey, value] of counts instanceof Map ? counts.entries() : Object.entries(counts || {})) {
      const dataKey = normalizeStateKey(rawKey);
      const featureKey = resolveFeatureKey(dataKey, featureRecords);
      if (!featureKey) {
        unmatched.push(String(rawKey));
        continue;
      }
      featureCounts.set(featureKey, (featureCounts.get(featureKey) || 0) + (Number(value) || 0));
      matched.push({ dataLabel: String(rawKey), featureKey, value: Number(value) || 0 });
    }
    return { featureCounts, unmatched, matched, featureRecords };
  }

  root.PhonePeIndiaStateUtils = {
    normalizeStateKey,
    stateNameFromFeature,
    stateAliasesFromFeature,
    matchStateCountsToFeatures
  };
})(typeof window !== 'undefined' ? window : globalThis);
