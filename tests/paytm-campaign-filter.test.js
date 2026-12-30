import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPaytmPayableCampaignRows } from '../src/utils/paytm-campaign.js';

const events = [
  "GOLD_first_time_SIP_(Appsflyer)_26MAY'26",
  'GOLD First time GOLD SIP_(Appsflyer)_30ins',
  'GOLD First time GOLD SIP_(Appsflyer)_60ins',
];

test('Paytm payable report rows keep only configured events from parivestra_gold', () => {
  const rows = [
    { event_name: events[0], campaign: 'parivestra_gold', id: 1 },
    { event_name: 'GOLD First time GOLD SIP_(Appsflyer)_30ins', campaign: 'PARIVESTRA_GOLD', id: 2 },
    { event_name: 'GOLD First time GOLD SIP_(Appsflyer)_60ins', campaign: 'parivestra_gold', id: 3 },
    { event_name: 'GOLD First time  GOLD SIP_(Appsflyer)_30ins', campaign: 'other_campaign', id: 6 },
    { event_name: 'OTHER_EVENT', campaign: 'parivestra_gold', id: 4 },
    { event_name: events[0], campaign: '', id: 5 },
  ];
  const result = filterPaytmPayableCampaignRows({ rows, reportType: 'in_app_events', payableEventNames: events });
  assert.deepEqual(result.map(row => row.id), [1, 2, 3]);
});

test('campaign filter does not remove install or non-event report records', () => {
  const rows = [{ event_name: null, campaign: 'other_campaign' }];
  assert.equal(filterPaytmPayableCampaignRows({ rows, reportType: 'installs', payableEventNames: events }).length, 1);
});

test('Paytm filter fails closed for configured payable events without an event catalogue', () => {
  const rows = [{ event_name: events[0], campaign: 'parivestra_gold' }];
  assert.deepEqual(filterPaytmPayableCampaignRows({ rows, reportType: 'in_app_events', payableEventNames: [] }), []);
});
