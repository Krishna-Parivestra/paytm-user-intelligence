(function (root) {
  'use strict';

  function installValueFor(row) {
    // Prefer Installs from the same Partners by Date aggregate as Clicks. Fall
    // back to raw install rows only when the aggregate Installs metric is absent.
    if (row.aggregateInstallCountAvailable === true || row.aggregateInstalls !== null && row.aggregateInstalls !== undefined) {
      const value = Number(row.aggregateInstalls);
      return Number.isFinite(value) ? value : null;
    }
    if (row.installCountAvailable === true) {
      const value = Number(row.installs);
      return Number.isFinite(value) ? value : null;
    }
    // Rows built by the API include explicit availability flags. Respect a
    // false flag even though the numeric display field defaults to zero.
    if ('installCountAvailable' in row || 'aggregateInstallCountAvailable' in row) return null;
    // Small standalone callers/tests may provide only an explicit numeric field.
    if (row.installs !== null && row.installs !== undefined) {
      const value = Number(row.installs);
      return Number.isFinite(value) ? value : null;
    }
    return null;
  }

  function buildSourceClickInstallRows(rows) {
    const map = new Map();
    for (const row of rows || []) {
      const source = row.source || 'Unknown';
      const date = String(row.date || '').slice(0, 10) || '(unknown date)';
      if (!map.has(source)) map.set(source, {
        source, clicks: 0, clickRows: 0, payableEvents: 0,
        matchedInstalls: 0, matchedClicks: 0, matchedDays: new Set(),
        clickDays: new Set(), installDays: new Set(), allDays: new Set(),
        totalPeriodInstalls: 0, hasInstallValue: false
      });
      const item = map.get(source);
      item.allDays.add(date);
      const installs = installValueFor(row);
      const clickAvailable = row.clicks !== null && row.clicks !== undefined && Number.isFinite(Number(row.clicks));
      item.payableEvents += Number(row.payableEvents ?? row.events) || 0;

      if (installs !== null) {
        item.hasInstallValue = true;
        item.totalPeriodInstalls += installs;
        item.installDays.add(date);
      }
      if (clickAvailable) {
        const clicks = Number(row.clicks);
        item.clicks += clicks;
        item.clickRows += 1;
        item.clickDays.add(date);
        if (installs !== null) {
          item.matchedClicks += clicks;
          item.matchedInstalls += installs;
          item.matchedDays.add(date);
        }
      }
    }

    return [...map.values()].map(item => {
      const totalDays = item.allDays.size;
      const matchedDays = item.matchedDays.size;
      return {
        source: item.source,
        clicks: item.clickRows ? item.clicks : null,
        installs: matchedDays ? item.matchedInstalls : null,
        totalPeriodInstalls: item.hasInstallValue ? item.totalPeriodInstalls : null,
        payableEvents: item.payableEvents,
        events: item.payableEvents,
        coveredDays: matchedDays,
        clickDays: item.clickDays.size,
        installDays: item.installDays.size,
        totalDays,
        clickCoverage: totalDays ? item.clickDays.size / totalDays : 0,
        matchedCoverage: totalDays ? matchedDays / totalDays : 0,
        rate: matchedDays && item.matchedClicks > 0 ? item.matchedInstalls / item.matchedClicks * 100 : null
      };
    }).sort((a, b) => b.payableEvents - a.payableEvents || (b.totalPeriodInstalls || 0) - (a.totalPeriodInstalls || 0));
  }

  function buildClickInstallSummary(rows) {
    const sourceDays = new Set();
    const matchedSourceDays = new Set();
    let clicks = 0;
    let installs = 0;
    let hasClicks = false;
    let hasInstalls = false;
    let dimensionLimited = false;

    for (const row of rows || []) {
      const date = String(row.date || '').slice(0, 10);
      if (!date) continue;
      const source = row.source || 'Unknown';
      const key = `${date}|${source}`;
      if (row.aggregateBreakdownLimited) dimensionLimited = true;
      const installValue = installValueFor(row);
      const clickAvailable = row.clicks !== null && row.clicks !== undefined && Number.isFinite(Number(row.clicks));
      if (installValue !== null || clickAvailable) sourceDays.add(key);
      if (installValue !== null) hasInstalls = true;
      if (clickAvailable) hasClicks = true;
      // Partner clicks are only comparable with installs on the same
      // date/source grain. Do not mix a raw-install total from unmatched dates
      // into a denominator that covers a different reporting population.
      if (!row.aggregateBreakdownLimited && installValue !== null && clickAvailable) {
        matchedSourceDays.add(key);
        installs += installValue;
        clicks += Number(row.clicks);
      }
    }

    return {
      installs,
      clicks,
      rate: matchedSourceDays.size && clicks > 0 ? installs / clicks * 100 : null,
      matchedSourceDays: matchedSourceDays.size,
      sourceDays: sourceDays.size,
      hasClicks,
      hasInstalls,
      dimensionLimited,
    };
  }

  root.PhonePeDailyPerformance = { buildSourceClickInstallRows, buildClickInstallSummary };
})(typeof window !== 'undefined' ? window : globalThis);
