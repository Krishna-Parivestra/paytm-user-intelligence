import { normalizeEventName } from './event-name.js';

const PAYABLE_EVENT_REPORT_TYPES = new Set([
  'in_app_events',
  'organic_in_app_events',
  'p360_blocked_events',
  'p360_post_attribution_events',
  'retargeting_events',
]);

/**
 * Only configured payable event rows are retained for the Paytm campaign.
 * Install reports and non-payable report families are left unchanged.
 * Event names are matched after collapsing repeated whitespace; campaign comparison is case-insensitive.
 */
export function filterPaytmPayableCampaignRows({ rows, reportType, payableEventNames, campaignName = 'parivestra_gold' }) {
  if (!Array.isArray(rows) || !rows.length) return [];
  if (!PAYABLE_EVENT_REPORT_TYPES.has(String(reportType || ''))) return rows;
  const eventNames = new Set((payableEventNames || []).map(normalizeEventName).filter(Boolean));
  const targetCampaign = String(campaignName || '').trim().toLocaleLowerCase('en-IN');
  if (!eventNames.size || !targetCampaign) return [];
  return rows.filter(row => {
    const eventName = normalizeEventName(row?.event_name);
    const campaign = String(row?.campaign || '').trim().toLocaleLowerCase('en-IN');
    return eventNames.has(eventName) && campaign === targetCampaign;
  });
}
