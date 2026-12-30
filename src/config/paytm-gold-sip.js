/** Default AppsFlyer event catalogue for the Paytm Gold SIP integration.
 * Event names are intentionally kept exactly as supplied by the business owner.
 */
export const PAYTM_GOLD_SIP_EVENTS = Object.freeze([
  Object.freeze({
    eventName: "GOLD_first_time_SIP_(Appsflyer)_26MAY'26",
    eventRole: 'payable',
    isPayable: true,
    retentionDay: 1,
    includeRetargeting: true,
    isActive: true,
  }),
  Object.freeze({
    eventName: 'GOLD First time GOLD SIP_(Appsflyer)_30ins',
    eventRole: 'payable',
    isPayable: true,
    retentionDay: 30,
    includeRetargeting: true,
    isActive: true,
  }),
  Object.freeze({
    eventName: 'GOLD First time GOLD SIP_(Appsflyer)_60ins',
    eventRole: 'payable',
    isPayable: true,
    retentionDay: 60,
    includeRetargeting: true,
    isActive: true,
  }),
]);
