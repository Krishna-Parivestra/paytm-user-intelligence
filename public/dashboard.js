
(()=>{
'use strict';
let eventName='';
// No sample cohort rows are shipped. Cohort values are populated only from the live Paytm data APIs.
let cohorts=[];
const $=id=>document.getElementById(id),sum=(a,k)=>a.reduce((s,x)=>s+(Number(x[k])||0),0),avg=(a,k,w='installs')=>sum(a,w)?a.reduce((s,x)=>s+(Number(x[k])||0)*(Number(x[w])||0),0)/sum(a,w):0;
const html=value=>String(value??'').replace(/[&<>\"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
const fmt=n=>Math.round(Number(n)||0).toLocaleString('en-IN'),pct=n=>(n===null||n===undefined||!Number.isFinite(Number(n))?'—':`${Number(n).toFixed(1)}%`),money=n=>`₹${Math.round(Number(n)||0).toLocaleString('en-IN')}`;
let sources=[...new Set(cohorts.map(x=>x.source))],oems=[...new Set(cohorts.map(x=>x.oem))],states=[...new Set(cohorts.map(x=>x.state))];
let liveMode=false,liveAvailability={backend:false,retention:false,spend:false,reports:{}};
let currentPage='acquisition',applied={date:'last30',from:null,to:null,source:'all',oem:'all',state:'all',platform:'all',search:'',searchField:'all'};
let fraudData={summary:{},bySource:[],byOem:[],riskCohorts:[]},fraudLoaded=false,activeDataAppId=null;
let extendedData=null,levelOneData=null,payableEventAnalytics=null,eventRows=[],rawRecordRows=[],rawRecordMeta={},aiPolicy={ai_mode:'disabled'},appEventConfig={events:[],captureAllEvents:false,payableEventNames:[],ctitPolicy:'flag_only'},milestoneRetentionData=null,activeAppName='Paytm';
function matchesSearch(x){if(!applied.search)return true;const keyMap={mediaSource:'source'};const fields=applied.searchField==='all'?['source','campaign','publisher','deviceModel','oem','state','platform','appId']: [keyMap[applied.searchField]||applied.searchField];return fields.some(k=>String(x[k]||'').toLowerCase().includes(applied.search.toLowerCase()))}
function inAppliedDateRange(row){
  const from=applied.from,to=applied.to;
  if(!from||!to)return true;
  // Monthly aggregates are included when they overlap the selected interval;
  // live warehouse rows are already filtered server-side.
  const month=String(row.month||'');
  if(/^\d{4}-\d{2}$/.test(month)){
    const [year,monthNumber]=month.split('-').map(Number);
    const monthStart=`${month}-01`;
    const monthEnd=`${month}-${String(new Date(Date.UTC(year,monthNumber,0)).getUTCDate()).padStart(2,'0')}`;
    return monthStart<=to&&monthEnd>=from;
  }
  const date=String(row.date||row.installDate||'').slice(0,10);
  return !date||(date>=from&&date<=to);
}
function filtered(){return cohorts.filter(x=>inAppliedDateRange(x)&&(applied.source==='all'||x.source===applied.source)&&(applied.oem==='all'||x.oem===applied.oem)&&(applied.state==='all'||x.state===applied.state)&&(applied.platform==='all'||x.platform===applied.platform)&&matchesSearch(x))}
function cohortRate(a,field,baseField,retainedField){const countFieldsExist=a.some(x=>x[baseField]!==undefined&&x[baseField]!==null);if(countFieldsExist){const base=sum(a,baseField),retained=sum(a,retainedField);return base?100*retained/base:null}return avg(a,field)}
function weighted(a){return {installs:sum(a,'installs'),payable:sum(a,'payable'),uniquePayable:sum(a,'uniquePayable'),validated:sum(a,'validated'),spend:sum(a,'spend'),fraudInstall:sum(a,'fraudInstall'),blockedInstall:sum(a,'blockedInstall'),fraudEvent:sum(a,'fraudEvent'),blockedEvent:sum(a,'blockedEvent'),postAttributionEvent:sum(a,'postAttributionEvent'),ctit:sum(a,'ctit'),validTx:sum(a,'validTx'),tpv:sum(a,'tpv'),d30:cohortRate(a,'d30','d30Base','d30Retained'),d90:cohortRate(a,'d90','d90Base','d90Retained'),d180:cohortRate(a,'d180','d180Base','d180Retained'),repeat:a.some(x=>x.repeatBase!==undefined&&x.repeatBase!==null)?(sum(a,'repeatBase')?a.reduce((v,x)=>v+(Number(x.repeat)||0)*(Number(x.repeatBase)||0),0)/sum(a,'repeatBase'):null):avg(a,'repeat'),atv:avg(a,'atv','valueTx' in (a[0]||{})?'valueTx':'validTx')}}
function cardMetric(label,value,meta,delta='',tone='purple'){const tint={purple:'var(--brand-tint)',green:'#e8f6ef',red:'#fff0f1',amber:'#fff5df',blue:'var(--info-bg)'}[tone]||'var(--brand-tint)';return `<div class="card kpi" style="--tint:${tint}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div>${delta?`<div class="delta ${delta.startsWith('↓')?'bad':''}">${delta}</div>`:''}<div class="kpi-meta">${meta}</div></div>`}
function bar(label,value,max,valueLabel,colour='purple'){const c=colour==='red'?'#c34b5d':colour==='green'?'#16845b':colour==='blue'?'#3478c9':'var(--brand)';return `<div class="bar-row"><div class="bar-label" title="${html(label)}">${html(label)}</div><div class="track"><div class="fill" style="width:${Math.max(0,Math.min(100,value/Math.max(1,max)*100))}%;background:${c}"></div></div><div class="bar-value">${valueLabel}</div></div>`}
function durationLabel(seconds){if(seconds===null||seconds===undefined||!Number.isFinite(Number(seconds)))return '—';const s=Math.max(0,Math.round(Number(seconds)));if(s<60)return `${s}s`;if(s<3600)return `${Math.floor(s/60)}m ${String(s%60).padStart(2,'0')}s`;const h=Math.floor(s/3600),m=Math.floor((s%3600)/60);return `${h}h ${m}m`;}
function activePayableEvents(){const rows=(appEventConfig.events||[]).filter(e=>Boolean(e.is_active??e.isActive)&&Boolean(e.is_payable??e.isPayable));return rows.map(e=>String(e.event_name||e.eventName||'').trim()).filter(Boolean);}
function milestoneLabel(eventNameValue, definitions=payableEventAnalytics?.eventDefinitions||[]){
  const item=definitions.find(e=>e.eventName===eventNameValue);
  return item?.retentionDay?`Day ${item.retentionDay}`:'Payable event';
}
function renderPayableEventAnalytics(){
  const data=payableEventAnalytics||{};
  const defs=data.eventDefinitions||[];
  const summary=data.events||[];
  const cards=$('payableEventSummaryCards');
  const rangeLabel=$('payableEventRangeLabel');
  if(rangeLabel)rangeLabel.textContent=data.meta?.from&&data.meta?.to
    ? `Showing Event Time ${data.meta.from} → ${data.meta.to} · Campaign: ${data.meta.campaignName||'parivestra_gold'}`
    : 'Awaiting selected reporting window · Campaign: parivestra_gold';
  if(cards){
    if(!data.configured||!defs.length){cards.innerHTML='<div class="card empty">Configure the three payable events and connect AppsFlyer to see separate milestone performance.</div>';}
    else cards.innerHTML=defs.map(def=>{
      const row=summary.find(item=>item.event_name===def.eventName)||{};
      const day=def.retentionDay?`Day ${def.retentionDay}`:'Payable event';
      const familyRows=(data.reportFamilies||[]).filter(item=>item.event_name===def.eventName);
      const standardRows=familyRows.filter(item=>item.report_type==='in_app_events').reduce((sum,item)=>sum+Number(item.raw_report_rows||0),0);
      const retargetRows=familyRows.filter(item=>item.report_type==='retargeting_events').reduce((sum,item)=>sum+Number(item.raw_report_rows||0),0);
      return `<div class="card kpi event-milestone-card"><div class="kpi-label">${html(day)} · ${def.retentionDay===1?'Initial Gold SIP':def.retentionDay===30?'30-day Gold SIP':'60-day Gold SIP'}</div><div class="kpi-value">${fmt(row.occurrences||0)}</div><div class="kpi-meta">Event Time: ${html(data.meta?.from||'—')} → ${html(data.meta?.to||'—')}</div><div class="kpi-meta">AppsFlyer report rows · no user matching or deduplication</div><div class="kpi-meta">In-App: ${fmt(standardRows)} · Retargeting: ${fmt(retargetRows)}</div><div class="event-name-code"><code>${html(def.eventName)}</code></div></div>`;
    }).join('');
  }
  const definitions=defs;
  const milestone=name=>html(milestoneLabel(name,definitions));
  const daily=$('payableEventDailyTable');
  if(daily)daily.innerHTML=(data.daily||[]).length?(data.daily||[]).slice(0,1000).map(r=>`<tr><td>${html(r.date||'—')}</td><td><strong>${milestone(r.event_name)}</strong><div class="muted-cell">${html(r.event_name||'')}</div></td><td>${fmt(r.occurrences)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty-cell">No separate milestone events in the selected reporting window.</td></tr>';
  const source=$('payableEventSourceTable');
  if(source)source.innerHTML=(data.bySource||[]).length?(data.bySource||[]).slice(0,1200).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong><div class="muted-cell">${html(r.event_name||'')}</div></td><td>${html(r.source||'—')}</td><td>${html(r.publisher||'—')}<div class="muted-cell">${html(r.sub_publisher||'')}</div></td><td>${fmt(r.occurrences)}</td></tr>`).join(''):'<tr><td colspan="4" class="empty-cell">No media-source or publisher breakdown available.</td></tr>';
  const geo=$('payableEventGeoTable');
  if(geo)geo.innerHTML=(data.byGeo||[]).length?(data.byGeo||[]).slice(0,1200).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong></td><td>${html(r.state||'—')}</td><td>${html(r.city||'—')}</td><td>${fmt(r.occurrences)}</td></tr>`).join(''):'<tr><td colspan="4" class="empty-cell">No state or city dimensions were supplied for these events.</td></tr>';
  const device=$('payableEventDeviceTable');
  if(device)device.innerHTML=(data.byDevice||[]).length?(data.byDevice||[]).slice(0,1200).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong></td><td>${html(r.oem||'—')}</td><td>${html(r.device_model||'—')}</td><td>${html(r.platform||'—')} / ${html(r.os_version||'—')}</td><td>${fmt(r.occurrences)}</td></tr>`).join(''):'<tr><td colspan="5" class="empty-cell">No device dimensions were supplied for these events.</td></tr>';
  const revenue=$('payableEventRevenueTable');
  if(revenue)revenue.innerHTML=(data.revenue||[]).some(r=>Number(r.revenue_rows)>0)?(data.revenue||[]).filter(r=>Number(r.revenue_rows)>0).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong></td><td>${html(r.currency||'—')}</td><td>${fmt(r.revenue_rows)}</td><td>${Number(r.event_revenue||0).toLocaleString('en-IN',{maximumFractionDigits:2})}</td></tr>`).join(''):'<tr><td colspan="4" class="empty-cell">AppsFlyer did not supply event revenue for these payable events.</td></tr>';
  const fraud=$('payableEventFraudTable');
  if(fraud)fraud.innerHTML=(data.fraud||[]).length?(data.fraud||[]).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong></td><td>${r.report_type==='p360_blocked_events'?'Blocked events':'Post-attribution events'}</td><td>${html(r.source||'—')}</td><td>${fmt(r.records)}</td></tr>`).join(''):'<tr><td colspan="4" class="empty-cell">No matching Protect360 event records in this period, or those reports have not been synced.</td></tr>';
  const reports=$('payableEventReportTable');
  if(reports)reports.innerHTML=(data.reportFamilies||[]).length?(data.reportFamilies||[]).map(r=>`<tr><td><strong>${milestone(r.event_name)}</strong></td><td>${html(r.report_type||'—')}</td><td>${fmt(r.raw_report_rows)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty-cell">No report-family records available yet.</td></tr>';
  const note=$('payableEventAnalyticsNote');
  if(note&&data.meta)note.textContent=`Campaign filter: ${data.meta.campaignName}. Reporting range: ${data.meta.from} to ${data.meta.to}. ${data.meta.counting||''}`;
}
function renderAcquisition(){
  const a=filtered(),w=weighted(a);
  const dailyRows=Array.isArray(levelOneData?.dailyPerformance)?levelOneData.dailyPerformance:[];
  const hasLiveDaily=liveMode&&Boolean(levelOneData);
  const selectedRows=dailyRows.filter(r=>{
    const day=String(r.date||'').slice(0,10);
    // Apply the currently selected window locally as well as server-side.
    // This prevents a late/stale response from leaving an old date (e.g. Dec 26)
    // in the payable-event KPI and daily trend.
    if(!day || (applied.from && day<applied.from) || (applied.to && day>applied.to))return false;
    if(applied.source!=='all'&&r.source!==applied.source)return false;
    return true;
  });
  const dailyInstalls=selectedRows.reduce((n,r)=>n+(Number(r.installs)||Number(r.aggregateInstalls)||0),0);
  const dailyPayable=selectedRows.reduce((n,r)=>n+(Number(r.payableEvents)||0),0);
  const displayInstalls=hasLiveDaily?dailyInstalls:w.installs;
  const displayPayable=hasLiveDaily?dailyPayable:w.payable;
  const ctiSummary=window.PhonePeDailyPerformance?.buildClickInstallSummary?.(selectedRows)||{rate:null,clicks:0,installs:0,matchedSourceDays:0,sourceDays:0,dimensionLimited:false};
  $('acqKpis').innerHTML=[
    cardMetric('Attributed installs',liveMode?fmt(displayInstalls):'—',liveMode?'Partners by Date aggregate':'No AppsFlyer data loaded','Selected date range','purple'),
    cardMetric('Combined milestone occurrences',liveMode?fmt(displayPayable):'—',liveMode?`Reference total across ${activePayableEvents().length} separate events`:'No AppsFlyer data loaded','Not a unique-customer count','green'),
    cardMetric('Click-to-install rate',liveMode&&ctiSummary.rate!==null?pct(ctiSummary.rate):'—',ctiSummary.dimensionLimited?'Clear state, OEM, platform and search filters':`${fmt(ctiSummary.installs)} installs ÷ ${fmt(ctiSummary.clicks)} clicks`,`${fmt(ctiSummary.matchedSourceDays)}/${fmt(ctiSummary.sourceDays)} source-days matched`,'blue')
  ].join('');

  const stages=[['Installs',liveMode?fmt(displayInstalls):'—',displayInstalls],['Milestone occurrences · combined',liveMode?fmt(displayPayable):'—',displayPayable]];
  const max=Math.max(1,...stages.map(x=>x[2]||0));
  $('funnel').innerHTML=stages.map(x=>`<div class="funnel-row"><div class="funnel-name">${html(x[0])}</div><div class="funnel-track"><div class="funnel-fill" style="width:${x[2]/max*100}%"></div></div><div class="funnel-count">${x[1]}</div></div>`).join('');
  $('funnelInsight').innerHTML=liveMode
    ? `<strong>Selected reporting window.</strong> Installs and clicks come from AppsFlyer Partners by Date aggregate rows; payable events use Event Time. Raw install-level records are not downloaded in lightweight mode.`
    : 'Connect Paytm AppsFlyer and sync reports to display real campaign data.';

  const dailyTable=$('dailyPerformanceTable');
  if(dailyTable){
    dailyTable.innerHTML=selectedRows.length?selectedRows.map(r=>{
      const dateLabel=String(r.date||'').slice(0,10);
      const dateText=dateLabel?new Date(`${dateLabel}T00:00:00Z`).toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}):'—';
      const rate=r.installClickRate===null||r.installClickRate===undefined?'—':`${Number(r.installClickRate).toFixed(2)}%`;
      const installCount=Number(r.installs)||Number(r.aggregateInstalls)||0;
      return `<tr><td>${html(dateText)}</td><td><strong>${html(r.source||'Unknown')}</strong></td><td>${r.clicks===null||r.clicks===undefined?'—':fmt(r.clicks)}</td><td>${r.attributions===null||r.attributions===undefined?'—':fmt(r.attributions)}</td><td><strong>${fmt(installCount)}</strong></td><td><strong>${fmt(r.payableEvents)}</strong></td><td><strong>${rate}</strong></td></tr>`;
    }).join(''):'<tr><td colspan="7" class="empty-cell">No daily media-source rows in the selected date range.</td></tr>';
  }
  const note=$('dailyPerformanceNote');
  if(note){
    const noAggregate=selectedRows.length&&selectedRows.every(r=>r.clicks===null||r.attributions===null);
    const dimFiltered=selectedRows.some(r=>r.aggregateBreakdownLimited);
    note.textContent=dimFiltered
      ? 'Clicks and attributions are aggregate date/source metrics. Clear OEM, state and platform filters to compare their rate at the same breakdown.'
      : noAggregate
        ? 'Partners by Date aggregate metrics are not available under the current filters. Clear device/state/platform filters to compare source-day click and install totals.'
        : 'Clicks and aggregate installs come from Partners by Date at date/source level. CTI = aggregate installs ÷ clicks × 100; payable events are counted by Event Time.';
  }

  let trend=[];
  if(hasLiveDaily){
    const byDate=new Map();
    for(const row of selectedRows){const key=String(row.date||'').slice(0,10);if(!key)continue;byDate.set(key,(byDate.get(key)||0)+(Number(row.payableEvents)||0));}
    trend=[...byDate.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,value])=>({date,value}));
  }else{
    const months=[...new Set(a.map(x=>x.month).filter(Boolean))].sort().slice(-12);
    trend=months.map(month=>({date:month,value:sum(a.filter(x=>x.month===month),'payable')}));
  }
  const maxTrend=Math.max(1,...trend.map(x=>x.value));
  const labelFor=x=>/^\d{4}-\d{2}-\d{2}$/.test(x.date)
    ? new Date(`${x.date}T00:00:00Z`).toLocaleDateString('en-IN',{day:'2-digit',month:'short',timeZone:'UTC'})
    : new Date(`${x.date}-01T00:00:00Z`).toLocaleDateString('en-IN',{month:'short',year:'2-digit',timeZone:'UTC'});
  $('acqTrend').innerHTML=trend.map(x=>bar(labelFor(x),x.value,maxTrend,fmt(x.value),'green')).join('')||'<div class="empty">No payable-event rows in the selected date range.</div>';
}

const buildSourceClickInstallRows=rows=>{if(!window.PhonePeDailyPerformance){console.error('Daily performance helper did not load.');return [];}return window.PhonePeDailyPerformance.buildSourceClickInstallRows(rows);};

function selectedDailyRowsForLevelOne(){
  const rows=Array.isArray(levelOneData?.dailyPerformance)?levelOneData.dailyPerformance:[];
  return rows.filter(r=>{
    const day=String(r.date||'').slice(0,10);
    if(!day||(applied.from&&day<applied.from)||(applied.to&&day>applied.to))return false;
    if(applied.source!=='all'&&r.source!==applied.source)return false;
    return true;
  });
}

function renderGlobalCti(){
  const host=$('globalCtiKpis');
  if(!host)return;
  const rows=selectedDailyRowsForLevelOne();
  const summary=window.PhonePeDailyPerformance?.buildClickInstallSummary?.(rows)||{rate:null,clicks:0,installs:0,matchedSourceDays:0,sourceDays:0,dimensionLimited:false,hasClicks:false,hasInstalls:false};
  const available=Boolean(levelOneData)&&rows.length>0;
  const value=available&&summary.rate!==null?pct(summary.rate):'—';
  let meta='Sync Partners by Date and install reports to calculate this rate.';
  if(summary.dimensionLimited)meta='Clear State, OEM, Platform and Search filters; click totals are source-level aggregates.';
  else if(available&&summary.rate!==null)meta=`${fmt(summary.installs)} matched installs ÷ ${fmt(summary.clicks)} matched clicks`;
  else if(available&&summary.hasClicks&&!summary.hasInstalls)meta='Clicks are available, but matching install counts are not yet synced.';
  else if(available&&summary.hasInstalls&&!summary.hasClicks)meta='Install counts are available, but Partners by Date click data is not synced.';
  const note=$('globalCtiNote');
  if(note)note.textContent=`${applied.from||'—'} → ${applied.to||'—'} · ${fmt(summary.matchedSourceDays)}/${fmt(summary.sourceDays)} matched source-days`;
  host.innerHTML=[cardMetric('Click-to-install rate',value,meta,'Installs ÷ clicks × 100','blue'),cardMetric('Matched acquisition volume',available&&summary.rate!==null?`${fmt(summary.installs)} / ${fmt(summary.clicks)}`:'—','Matched installs / clicks',`${fmt(summary.matchedSourceDays)} source-days with both metrics`,'green')].join('');
}

function renderLevelOne(){
  const kpis=$('levelOneKpis');
  if(!levelOneData){
    if(kpis)kpis.innerHTML=[cardMetric('Attributed installs','—','AppsFlyer'),cardMetric('Attributed payable events','—','AppsFlyer event reports','','green'),cardMetric('Click-to-install rate','—','Partners by Date + install data','','blue'),cardMetric('Protect360 feeds','—','Not synced','', 'red'),cardMetric('CTIT review','—','Not available','','amber')].join('');
    renderGlobalCti();
    for(const [id,span] of [['levelOneSourceTable',6],['levelOneGeoTable',3],['levelOneDeviceTable',7],['levelOneFraudTable',4]]){const el=$(id);if(el)el.innerHTML=`<tr><td colspan="${span}" class="empty-cell">Not connected</td></tr>`;}
    if($('levelOneCtitStats'))$('levelOneCtitStats').innerHTML='<div class="empty">Not available</div>';
    if($('ctiSourceSummary'))$('ctiSourceSummary').innerHTML='<tr><td colspan="6" class="empty-cell">Waiting for click and install data.</td></tr>';
    if($('ctiSourceNote'))$('ctiSourceNote').textContent='Clicks come from AppsFlyer Partners by Date. Sync that report to populate CTI.';
    if($('ctitSourceBars'))$('ctitSourceBars').innerHTML='<div class="empty">Connect AppsFlyer to view CTIT by media source.</div>';
    if($('ctitSourceTable'))$('ctitSourceTable').innerHTML='<tr><td colspan="9" class="empty-cell">Waiting for AppsFlyer install data.</td></tr>';
    indiaMapRenderId+=1;const mapHost=$('indiaStateMap');if(mapHost)mapHost.innerHTML='<div class="map-loading">Connect AppsFlyer to load state event data.</div>';
    return;
  }
  const data=levelOneData;
  const selectedDailyRows=selectedDailyRowsForLevelOne();
  const ctiSourceRows=buildSourceClickInstallRows(selectedDailyRows);
  const ctiSourceMap=new Map(ctiSourceRows.map(row=>[row.source,row]));
  const ctiSummary=window.PhonePeDailyPerformance?.buildClickInstallSummary?.(selectedDailyRows)||{rate:null,clicks:0,installs:0,matchedSourceDays:0,sourceDays:0,dimensionLimited:false};
  const sourceMap=new Map();
  for(const r of (data.sourceSplit||[])){
    if(applied.source!=='all'&&r.source!==applied.source)continue;
    if(!matchesSearch({source:r.source,campaign:'',publisher:'',deviceModel:'',oem:'',state:'',platform:'',appId:''}))continue;
    const key=r.source||'Unknown';
    const row=sourceMap.get(key)||{source:key,installs:0,attributed_transactions:0};
    row.installs+=Number(r.installs)||0;
    row.attributed_transactions+=Number(r.attributed_transactions)||0;
    sourceMap.set(key,row);
  }
  for(const clickRow of ctiSourceRows){
    if(!sourceMap.has(clickRow.source))sourceMap.set(clickRow.source,{source:clickRow.source,installs:0,attributed_transactions:0});
  }
  const sourceUniqueUsers=new Map((data.sourceUniqueUsers||[]).map(row=>[row.source,Number(row.unique_transacting_users)||0]));
  const sourceRows=[...sourceMap.values()].map(row=>{
    const cti=ctiSourceMap.get(row.source)||{};
    return {...row,clicks:cti.clicks,ctiRate:cti.rate,unique_transacting_users:sourceUniqueUsers.get(row.source)||0};
  }).sort((a,b)=>b.attributed_transactions-a.attributed_transactions||b.installs-a.installs);
  const geoRows=(data.geoSplit||[]).filter(r=>(applied.state==='all'||r.state===applied.state)&&matchesSearch({source:'',campaign:r.state,deviceModel:'',oem:'',state:r.state,platform:'',appId:''}));
  const deviceRows=(data.deviceSplit||[]).filter(r=>r.oem&&r.oem!=='Unknown OEM'&&(applied.oem==='all'||r.oem===applied.oem)&&(applied.platform==='all'||r.platform===applied.platform)&&matchesSearch({source:'',campaign:'',deviceModel:r.device_model,oem:r.oem,state:'',platform:r.platform,appId:''}));
  const allSource=data.sourceSplit||[];
  const installs=allSource.reduce((n,r)=>n+(Number(r.installs)||0),0);
  const payable=allSource.reduce((n,r)=>n+(Number(r.attributed_transactions)||0),0);
  const fraud=data.fraud||{};
  const fraudTypes=[
    ['Blocked installs','p360_blocked_installs'],
    ['Post-attribution installs','p360_post_attribution_installs'],
    ['Blocked events','p360_blocked_events'],
    ['Post-attribution events','p360_post_attribution_events']
  ];
  const fraudKnown=fraudTypes.filter(([,key])=>fraud[key]!==null&&fraud[key]!==undefined).length;
  const ctit=data.ctit||{};
  const rawInstallDetailsAvailable=data.rawInstallDetailsAvailable!==false;
  const flagged=(Number(ctit.under10s)||0)+(Number(ctit.over24h)||0);
  if(kpis)kpis.innerHTML=[
    cardMetric('Attributed installs',fmt(installs),'Install date','', 'purple'),
    cardMetric('Attributed payable events',fmt(payable),'All active configured payable events','', 'green'),
    cardMetric('Click-to-install rate',ctiSummary.rate===null?'—':pct(ctiSummary.rate),ctiSummary.dimensionLimited?'Clear State, OEM, Platform and Search filters':`${fmt(ctiSummary.installs)} matched installs ÷ ${fmt(ctiSummary.clicks)} matched clicks`,`${fmt(ctiSummary.matchedSourceDays)}/${fmt(ctiSummary.sourceDays)} source-days matched`,'blue'),
    cardMetric('Protect360 feeds',`${fraudKnown}/4`,'Report families with data','', 'red'),
    cardMetric('CTIT review flags',rawInstallDetailsAvailable?fmt(flagged):'Not included',rawInstallDetailsAvailable?'Under 10s + over 24h':'Requires raw Installs report, disabled in lightweight mode','', 'amber')
  ].join('');
  renderGlobalCti();

  const src=$('levelOneSourceTable');
  if(src)src.innerHTML=sourceRows.length?sourceRows.slice(0,500).map(r=>`<tr><td><strong>${html(r.source)}</strong></td><td>${r.clicks===null||r.clicks===undefined?'—':fmt(r.clicks)}</td><td>${fmt(r.installs)}</td><td>${r.ctiRate===null||r.ctiRate===undefined?'—':pct(r.ctiRate)}</td><td>${fmt(r.attributed_transactions)}</td><td>${fmt(r.unique_transacting_users)}</td></tr>`).join(''):'<tr><td colspan="6" class="empty-cell">No media-source rows in this period.</td></tr>';
  const sourceNote=$('levelOneSourceNote');
  if(sourceNote)sourceNote.textContent='The payable-event column is combined across configured milestones. Source-level install totals use Partners by Date aggregates; individual publisher/device install details require raw Installs, which are disabled in lightweight mode. Events use Event Time; installs use Install Time. Partners by Date installs are aggregate metrics; raw install-level details are disabled in lightweight mode.';
  const geo=$('levelOneGeoTable');
  if(geo)geo.innerHTML=geoRows.length?geoRows.slice(0,100).map(r=>`<tr><td><button class="geo-select" type="button" data-state-select="${html(r.state||'Unknown')}">${html(r.state||'Unknown')}</button></td><td><strong>${fmt(r.attributed_transactions)}</strong></td><td>${pct(payable?100*Number(r.attributed_transactions||0)/payable:null)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty-cell">No state event data in this period.</td></tr>';
  renderIndiaEventMap(geoRows);
  const device=$('levelOneDeviceTable');
  if(device)device.innerHTML=deviceRows.length?deviceRows.slice(0,500).map(r=>`<tr><td>${html(r.oem)}</td><td><strong>${html(r.device_model||'Unknown')}</strong></td><td>${html(r.platform||'Unknown')}</td><td>${html(r.os_version||'Unknown')}</td><td>${html(r.device_price_band||'Unclassified')}</td><td>${fmt(r.installs)}</td><td>${fmt(r.attributed_transactions)}</td></tr>`).join(''):'<tr><td colspan="7" class="empty-cell">If there is an OEM, it will appear in the list.</td></tr>';
  const fraudBody=$('levelOneFraudTable');
  if(fraudBody)fraudBody.innerHTML=fraudTypes.map(([label,key])=>{
    const item=fraud[key],syncMeta=liveAvailability.reports?.[key]||{};
    const synced=Number(data.reportAvailability?.[key]?.records||0)>0||syncMeta.lastStatus==='succeeded';
    return `<tr><td>${html(label)}</td><td>${item?fmt(item.records):synced?'0':'—'}</td><td>${item?fmt(item.unique_entities):synced?'0':'—'}</td><td>${synced?'Synced':'Not synced'}</td></tr>`;
  }).join('');
  const ctiSourceSummary=$('ctiSourceSummary');
  const ctiSourceNote=$('ctiSourceNote');
  if(ctiSourceNote){
    const hasClicks=ctiSourceRows.some(r=>r.clicks!==null);
    const allCovered=ctiSourceRows.length&&ctiSourceRows.every(r=>r.coveredDays===r.totalDays);
    const dimensionLimited=selectedDailyRows.some(row=>row.aggregateBreakdownLimited);
    const partnerRows=Number(data.reportAvailability?.partners_daily?.records||0);
    ctiSourceNote.textContent=dimensionLimited
      ? 'Clicks are date/source aggregates. Clear state, OEM, platform and search filters to display a comparable CTI rate.'
      : !hasClicks
        ? (partnerRows===0
          ? 'No Partners by Date report rows are stored for this app. Run Sync now and check that the AppsFlyer token can access Partners by Date.'
          : 'Partners by Date rows exist, but no Clicks field was recognised for this selection. Check the report columns and selected dates.')
        : allCovered
          ? 'CTI rate = installs ÷ clicks × 100. Clicks and installs cover all selected source-dates.'
          : 'CTI rate = installs ÷ clicks × 100. The rate uses dates where both clicks and installs are available; coverage shows matched dates. Installs are taken from Partners by Date when available, otherwise raw install rows.';
  }
  if(ctiSourceSummary)ctiSourceSummary.innerHTML=ctiSourceRows.length?ctiSourceRows.map(r=>{const totalInstalls=r.totalPeriodInstalls===null?'Not synced':fmt(r.totalPeriodInstalls);const matchedInstalls=r.installs===null?'No matched install data':`${fmt(r.installs)} installs on matched dates`;return `<tr><td><strong>${html(r.source)}</strong></td><td>${r.clicks===null?'Not synced':fmt(r.clicks)}</td><td>${totalInstalls}<span class="ctit-sub">${html(matchedInstalls)}</span></td><td><strong>${r.rate===null?'—':pct(r.rate)}</strong></td><td>${fmt(r.coveredDays)}/${fmt(r.totalDays)} matched days</td><td>${fmt(r.payableEvents)}</td></tr>`;}).join(''):'<tr><td colspan="6" class="empty-cell">No click or install rows for the selected period.</td></tr>';
  const ctitStats=$('levelOneCtitStats');
  if(ctitStats)ctitStats.innerHTML=rawInstallDetailsAvailable?[
    ['Installs assessed',fmt(ctit.installs)],
    ['Under 10 seconds',fmt(ctit.under10s)],
    ['Over 24 hours',fmt(ctit.over24h)],
    ['CTIT missing',fmt(ctit.missing)],
    ['Protect360 excluded',fmt(ctit.p360Excluded)],
    ['Provisional clean',fmt(ctit.provisionalBillableCandidates)]
  ].map(([label,value])=>`<div class="split-stat"><small>${html(label)}</small><b>${value}</b></div>`).join(''):'<div class="empty">CTIT requires raw Click Time and Install Time records. Raw Installs are disabled in lightweight sync.</div>';
  const note=$('levelOneCtitNote');
  if(note)note.textContent=rawInstallDetailsAvailable?'Under 10s and over 24h are review flags, not automatic fraud decisions.':'CTIT is unavailable in lightweight mode because individual install timestamps are not downloaded.';

  const ctitRows=(ctit.bySource||[])
    .filter(r=>matchesSearch({source:r.source,campaign:'',publisher:'',deviceModel:'',oem:'',state:'',platform:'',appId:''}))
    .sort((a,b)=>(Number(b.installs)||0)-(Number(a.installs)||0));
  const ctitTable=$('ctitSourceTable');
  if(ctitTable){
    ctitTable.innerHTML=!rawInstallDetailsAvailable?'<tr><td colspan="9" class="empty-cell">CTIT details require raw Installs data, which is disabled in lightweight mode.</td></tr>':ctitRows.length?ctitRows.map(r=>{
      const installs=Number(r.installs)||0,assessed=Number(r.assessed)||0;
      const under=Number(r.under10s)||0,over=Number(r.over24h)||0;
      return `<tr>
        <td><strong>${html(r.source||'Unknown')}</strong></td>
        <td>${fmt(installs)}</td>
        <td>${fmt(assessed)} <span class="ctit-sub">${pct(installs?100*assessed/installs:null)}</span></td>
        <td>${durationLabel(r.averageSeconds)}</td>
        <td><strong>${durationLabel(r.medianSeconds)}</strong></td>
        <td>${durationLabel(r.p90Seconds)}</td>
        <td><span>${fmt(under)}</span><span class="ctit-sub">${pct(assessed?100*under/assessed:null)}</span></td>
        <td><span>${fmt(over)}</span><span class="ctit-sub">${pct(assessed?100*over/assessed:null)}</span></td>
        <td>${fmt(r.missing)}</td>
      </tr>`;
    }).join(''):'<tr><td colspan="9" class="empty-cell">No CTIT records for the selected filters.</td></tr>';
  }
  const bars=$('ctitSourceBars');
  if(bars){
    const chartRows=ctitRows.filter(r=>r.medianSeconds!==null&&r.medianSeconds!==undefined);
    const maxMedian=Math.max(1,...chartRows.map(r=>Number(r.medianSeconds)||0));
    bars.innerHTML=!rawInstallDetailsAvailable?'<div class="empty">CTIT requires raw install timestamps and is disabled in lightweight mode.</div>':chartRows.length?chartRows.slice(0,8).map(r=>bar(r.source,Number(r.medianSeconds)||0,maxMedian,durationLabel(r.medianSeconds),'purple')).join(''):'<div class="empty">Median CTIT is not available for these sources.</div>';
  }
}

function renderFraud(){
  const a=filtered(),reports=liveAvailability.reports||{},summary=fraudData?.summary||{};
  const typeInfo={blockedEvent:'p360_blocked_events',postEvent:'p360_post_attribution_events'};
  const reportValue=type=>{
    const meta=reports[type]||{};
    const value=Number(summary[type]||0);
    return fraudLoaded&&(Number(meta.rowCount||0)>0||value>0||meta.lastStatus==='succeeded')?value:null;
  };
  const blockedEvent=reportValue(typeInfo.blockedEvent),postEvent=reportValue(typeInfo.postEvent);
  const payableBase=sum(a,'payable');
  const postEventRate=postEvent===null||!payableBase?null:100*postEvent/payableBase;
  $('fraudKpis').innerHTML=[
    cardMetric('Attributed payable events',liveMode?fmt(payableBase):'—','All active configured payable events','Event Time · selected period','green'),
    cardMetric('Blocked payable events',blockedEvent===null?'Not synced':fmt(blockedEvent),'Protect360 blocked records for the payable event','Separate blocked-event report','amber'),
    cardMetric('Post-attribution payable events',postEvent===null?'Not synced':fmt(postEvent),'Payable events later detected by Protect360','Separate post-attribution report','red'),
    cardMetric('Post-attribution event rate',postEventRate===null?'—':pct(postEventRate),'Post-attribution payable event records ÷ attributed payable event rows','Indicative; event-based denominator','purple')
  ].join('');

  const sourceRows=(fraudData.bySource||[]).map(r=>{
    const sourcePayable=sum(a.filter(x=>x.source===r.source),'payable');
    const blocked=Number(r.p360_blocked_events||0),post=Number(r.p360_post_attribution_events||0);
    return {source:r.source,blocked,post,payable:sourcePayable,rate:sourcePayable?100*post/sourcePayable:null};
  }).sort((x,y)=>y.post+y.blocked-x.post-x.blocked);

  // A missing OEM is not an analytical segment. Use the known source attribution
  // already present in the payable-event Protect360 rows instead of rendering
  // a synthetic device-brand category.
  const knownSourceRows=sourceRows.filter(r=>r.source&&!['unknown source','unknown','(not set)','not set'].includes(String(r.source).trim().toLowerCase()));
  const sourceBarRows=knownSourceRows.filter(r=>r.post>0||r.blocked>0).slice(0,8);
  const sourceBars=$('sourceFraudBars');
  if(sourceBars) sourceBars.innerHTML=sourceBarRows.length
    ? sourceBarRows.map(r=>bar(r.source,r.post+r.blocked,Math.max(1,...sourceBarRows.map(x=>x.post+x.blocked)),`${fmt(r.post)} post-attribution · ${fmt(r.blocked)} blocked`,'red')).join('')
    : '<div class="empty">No media-source-attributed Protect360 payable-event records for this reporting window.</div>';
  const sourceInsight=$('sourceFraudInsight');
  if(sourceInsight) sourceInsight.textContent=sourceBarRows.length
    ? `Showing ${sourceBarRows.length} attributed media source(s), ranked by blocked plus post-attribution payable-event records.`
    : 'No source-attributed event-risk rows are available. This is not evidence of zero fraud.';
  $('sourceFraudTable').innerHTML=sourceRows.length?sourceRows.map(r=>`<tr><td><strong>${html(r.source)}</strong></td><td>${blockedEvent===null?'—':fmt(r.blocked)}</td><td>${postEvent===null?'—':fmt(r.post)}</td><td>${fmt(r.payable)}</td><td>${r.rate===null?'—':pct(r.rate)}</td></tr>`).join(''):'<tr><td colspan="5">No payable-event Protect360 source records in this reporting window.</td></tr>';

  const risk=(fraudData.riskCohorts||[]).filter(r=>!['unknown device','unknown','(not set)','not set',''].includes(String(r.deviceModel||'').trim().toLowerCase())).slice(0,200).map(r=>{
    const matching=a.filter(x=>x.month===r.month&&x.deviceModel===r.deviceModel&&x.state===r.state&&x.source===r.source&&x.publisher===r.publisher);
    const payableEvents=sum(matching,'payable');
    const post=Number(r.postAttributionEvents||0),blocked=Number(r.blockedEvents||0);
    return {...r,payableEvents,post,blocked,rate:payableEvents?100*post/payableEvents:null};
  }).sort((x,y)=>(y.post+y.blocked)-(x.post+x.blocked)).slice(0,100);
  $('riskCohorts').innerHTML=risk.length?risk.map(r=>{
    const status=(r.post||r.blocked)?'Event flagged':'No event flags';
    const tone=(r.post||r.blocked)?'warn':'';
    return `<tr><td><strong>${html(r.deviceModel)}</strong></td><td>${html(r.source||'Unknown source')}</td><td>${html(r.state||'Unknown')}</td><td>${fmt(r.payableEvents)}</td><td>${fmt(r.blocked)}</td><td>${fmt(r.post)}</td><td>${r.rate===null?'—':pct(r.rate)}</td><td><span class="status-text ${tone}">${status}</span></td></tr>`;
  }).join(''):'<tr><td colspan="8">No known-device payable-event Protect360 cohorts in this reporting window.</td></tr>';
  const top=risk.find(r=>r.post>0)||risk.find(r=>r.blocked>0);
  $('fraudInference').innerHTML=top?`<strong>Event review candidate:</strong> ${html(top.deviceModel)} · ${html(top.state)} · ${html(top.source)} has ${fmt(top.post)} post-attribution and ${fmt(top.blocked)} blocked payable-event records. ${top.rate===null?'A like-for-like payable-event denominator is unavailable.':`The post-attribution event rate against the matched payable-event cohort is ${pct(top.rate)}.`} Validate source composition and backend outcomes before taking action.`:'Protect360 payable-event records are displayed as separate report populations. No automated fraud conclusion is made when there is insufficient data.';
  const backendRows=Number(liveAvailability.backendRows||extendedData?.backendStatus?.transactionRows||0);
  $('eventTrustStats').innerHTML=[
    ['Unique payable users',liveMode?fmt(sum(a,'uniquePayable')):'—'],
    ['Attributed payable events',liveMode?fmt(payableBase):'—'],
    ['Backend transaction rows',backendRows?fmt(backendRows):'Not connected'],
    ['Blocked payable events',blockedEvent===null?'Not synced':fmt(blockedEvent)],
    ['Post-attribution payable events',postEvent===null?'Not synced':fmt(postEvent)]
  ].map(x=>`<div class="split-stat"><small>${x[0]}</small><b>${x[1]}</b></div>`).join('');
  $('riskActions').innerHTML=[['1','Review payable-event exposure by source','Compare blocked and post-attribution payable-event records with the source event volume.'],['2','Validate event-to-transaction matching','Inspect missing transaction references and backend success, reversal and refund outcomes.'],['3','Investigate affected media-source and state cohorts','Use source and geography as review context, not as standalone fraud proof.']].map(x=>`<div class="risk-action"><span class="rank">${x[0]}</span><div><strong>${x[1]}</strong><div class="muted-cell">${x[2]}</div></div></div>`).join('');
}
function renderPaytmRetention(){
  const data=milestoneRetentionData||{},summary=data.summary||{},events=data.eventDefinitions||[];
  const defs=$('milestoneEventDefinitions');
  if(defs)defs.innerHTML=events.length?events.slice().sort((a,b)=>Number(a.retentionDay)-Number(b.retentionDay)).map(e=>`<span class="event-milestone-chip"><b>Day ${fmt(e.retentionDay)}</b><code>${html(e.eventName)}</code></span>`).join(''):'<span class="muted-cell">No milestone event definitions returned.</span>';
  const status=$('retentionStatus');
  if(!data.configured){
    if(status){status.textContent='Event mapping incomplete';status.className='tag amber';}
    const missing=(data.missingDays||[1,30,60]).map(day=>`Day ${day}`).join(', ');
    $('retentionNotice').hidden=false;
    $('retentionNotice').textContent=`Paytm Gold SIP retention is not active yet. Configure the missing payable milestone event(s): ${missing}. Open Data & settings → Settings and save the exact event names.`;
    $('paytmRetentionKpis').innerHTML='';
    $('paytmRetentionSourceTable').innerHTML='<tr><td colspan="6" class="empty-cell">Complete the Day 1, Day 30 and Day 60 event mapping to calculate retention.</td></tr>';
    $('paytmRetentionMonthTable').innerHTML='<tr><td colspan="6" class="empty-cell">No retention cohorts are available until all three events are configured.</td></tr>';
    return;
  }
  if(status){status.textContent='AppsFlyer milestone retention';status.className='tag blue';}
  $('retentionNotice').hidden=false;
  $('retentionNotice').textContent='The date filter selects Day 1 cohort dates. Day 30 rates include only cohorts at least 30 full days old; Day 60 rates include only cohorts at least 60 full days old. Widen the cohort date range to include older users when the matured denominator is empty.';
  const hasCohorts=(data.bySource||[]).length>0;
  $('paytmRetentionKpis').innerHTML=[
    cardMetric('Day 1 cohort users',hasCohorts?fmt(summary.day1Users):'—',hasCohorts?'Unique users with the initial Gold SIP event':'No Paytm cohort data in this reporting window','','blue'),
    cardMetric('Day 30 retention',!hasCohorts?'—':summary.d30RetentionPct===null?'Not mature':pct(summary.d30RetentionPct),hasCohorts?`${fmt(summary.d30RetainedUsers)} retained of ${fmt(summary.d30MaturedUsers)} matured users · ${fmt(summary.d30EventOccurrences)} event rows`:'Waiting for matching Day 1 and Day 30 events','','green'),
    cardMetric('Day 60 retention',!hasCohorts?'—':summary.d60RetentionPct===null?'Not mature':pct(summary.d60RetentionPct),hasCohorts?`${fmt(summary.d60RetainedUsers)} retained of ${fmt(summary.d60MaturedUsers)} matured users · ${fmt(summary.d60EventOccurrences)} event rows`:'Waiting for matching Day 1 and Day 60 events','','blue')
  ].join('');
  const rowHtml=(r,label)=>`<tr><td><strong>${html(label)}</strong></td><td>${fmt(r.day1_users)}</td><td>${fmt(r.d30_retained_users)} / ${fmt(r.d30_matured_users)}</td><td>${r.d30_retention_pct===null?'—':pct(r.d30_retention_pct)}</td><td>${fmt(r.d60_retained_users)} / ${fmt(r.d60_matured_users)}</td><td>${r.d60_retention_pct===null?'—':pct(r.d60_retention_pct)}</td></tr>`;
  const bySource=data.bySource||[],byMonth=data.byMonth||[];
  $('paytmRetentionSourceTable').innerHTML=bySource.length?bySource.slice(0,500).map(r=>rowHtml(r,`${r.source||'Unknown source'} / ${r.publisher||'(not set)'}`)).join(''):'<tr><td colspan="6" class="empty-cell">No Day 1 cohort users were found in the selected date range. Check the event sync and date filter.</td></tr>';
  $('paytmRetentionMonthTable').innerHTML=byMonth.length?byMonth.slice().sort((a,b)=>String(b.cohort_month).localeCompare(String(a.cohort_month))).map(r=>rowHtml(r,r.cohort_month||'Unknown month')).join(''):'<tr><td colspan="6" class="empty-cell">No monthly cohorts in the selected period.</td></tr>';
  const meta=$('paytmRetentionMethod');
  if(meta)meta.textContent=`Day 1 event defines the cohort. Day 30 and Day 60 require the matching milestone event at least 30/60 full days after the Day 1 event for the same pseudonymous customer/AppsFlyer identity. Denominators include only Day 1 cohorts at least 30 or 60 full days old. Event rows (${fmt(summary.d30EventOccurrences)} / ${fmt(summary.d60EventOccurrences)}) are shown separately from unique retained users. No backend transaction validation is implied.`;
}
function renderRetention(){
  const paytmMode=/paytm/i.test(activeAppName);
  const paytmPanel=$('paytmMilestoneRetention'),transactionPanel=$('transactionRetentionView');
  if(paytmPanel)paytmPanel.hidden=!paytmMode;
  if(transactionPanel)transactionPanel.hidden=false;
  const heading=$('retentionHeading');if(heading)heading.textContent='Retention & longevity';
  if(paytmMode)renderPaytmRetention();
  const data=extendedData||{},sourcesQ=data.sourceQuality||[],backend=data.backendStatus||{},connected=backend.connected===true;
  const matured=sourcesQ.reduce((n,r)=>n+(Number(r.matured_users)||0),0);
  const retained=sourcesQ.reduce((n,r)=>n+(Number(r.retained_30d_users)||0),0);
  const validated=sourcesQ.reduce((n,r)=>n+(Number(r.validated_users)||0),0);
  const tx=sourcesQ.reduce((n,r)=>n+(Number(r.inr_tx_30d)||0),0);
  const tpv=sourcesQ.reduce((n,r)=>n+(Number(r.tpv_30d)||0),0);
  const sumCheckpoint=(baseKey,retainedKey)=>({base:sourcesQ.reduce((n,r)=>n+(Number(r[baseKey])||0),0),retained:sourcesQ.reduce((n,r)=>n+(Number(r[retainedKey])||0),0)});
  const d30=sumCheckpoint('d30_checkpoint_matured_users','d30_checkpoint_retained_users');
  const d90=sumCheckpoint('d90_checkpoint_matured_users','d90_checkpoint_retained_users');
  const d180=sumCheckpoint('d180_checkpoint_matured_users','d180_checkpoint_retained_users');
  const rate=matured?100*retained/matured:null,atv=tx?tpv/tx:null;
  const checkpointRate=x=>x.base?100*x.retained/x.base:null;
  const retentionNotice=$('retentionNotice');
  if(retentionNotice&&!paytmMode){
    retentionNotice.hidden=connected&&validated>0;
    retentionNotice.textContent=!connected
      ?`${activeAppName} transaction data has not been imported. Import an approved transaction export below to unlock retention.`
      :'Transaction rows are present, but no first-payment cohort is matched yet. Check the AppsFlyer event reference, user identity and first-ever flag.';
  }
  const status=$('retentionStatus');
  if(status&&!paytmMode){status.textContent=!connected?'Backend data required':validated>0?'Backend data matched':'Awaiting event matches';status.className=`tag ${validated>0?'green':'amber'}`;}
  $('retentionKpis').innerHTML=[
    cardMetric('Validated first payers',connected?fmt(validated):'—','Backend-matched first successful payments','','green'),
    cardMetric('30-day repeat rate',connected?(rate===null?'Not mature':pct(rate)):'—','Any additional payment in first 30 days','','blue'),
    cardMetric('D30 checkpoint',connected?(d30.base?pct(checkpointRate(d30)):'Not mature'):'—','Transaction during days 27–33','','purple'),
    cardMetric('D90 checkpoint',connected?(d90.base?pct(checkpointRate(d90)):'Not mature'):'—','Transaction during days 87–93','','purple'),
    cardMetric('D180 checkpoint',connected?(d180.base?pct(checkpointRate(d180)):'Not mature'):'—','Transaction during days 177–183','','amber')
  ].join('');
  const bySource=sourcesQ.slice().sort((a,b)=>Number(b.validated_users||0)-Number(a.validated_users||0));
  $('longevityTable').innerHTML=connected&&bySource.length?bySource.slice(0,100).map(r=>`<tr><td><strong>${html(r.source||'Unknown')}</strong><div class="muted-cell">${html(r.publisher||'—')}</div></td><td>${fmt(r.matured_users)}</td><td>${fmt(r.retained_30d_users)}</td><td>${r.d30_repeat_retention===null?'—':pct(r.d30_repeat_retention)}</td><td>${r.repeat_frequency_30d===null?'—':`${fixed(r.repeat_frequency_30d)}×`}</td></tr>`).join(''):'<tr><td colspan="5">'+(!connected?`Import ${activeAppName} transaction rows to calculate repeat behaviour.`:validated?'No mature cohorts in this date range.':'No payable events matched the imported transaction rows.')+'</td></tr>';
  $('survivalChart').innerHTML=connected&&bySource.length?`<div class="barlist">${bySource.slice(0,8).map(r=>bar(r.source||'Unknown',Number(r.d30_repeat_retention||0),100,r.d30_repeat_retention===null?'Not mature':pct(r.d30_repeat_retention),'green')).join('')}</div>`:'<div class="empty">'+(!connected?`Import the ${activeAppName} transaction export to start measuring retention.`:'No matched first-payment cohorts are available yet.')+'</div>';
  $('longevityInsight').textContent=connected&&validated>0?'30-day repeat rate measures any additional valid payment in the first 30 days. Checkpoint retention measures activity around D30, D90 and D180.':`Retention is calculated only from successful, matched, non-reversed and non-fraud-confirmed ${activeAppName} transactions.`;
  $('retentionDrivers').innerHTML=[
    ['Repeat transactions / user',connected&&matured?`${(sourcesQ.reduce((n,r)=>n+(Number(r.repeat_frequency_30d)||0)*(Number(r.matured_users)||0),0)/matured).toFixed(2)}×`:'—','Average in first 30 days.'],
    ['30-day transaction value',connected?money(tpv):'—','Eligible INR transaction value.'],
    ['Average transaction value',connected?(atv===null?'—':money(atv)):'—','INR TPV ÷ eligible transactions.']
  ].map(x=>`<div class="card"><div class="kpi-label">${x[0]}</div><div class="kpi-value" style="font-size:23px">${x[1]}</div><div class="kpi-meta">${x[2]}</div></div>`).join('');
  const checkpointRows=bySource.map(r=>{
    const metric=(base,retained,rate)=>Number(base)>0?`${fmt(retained)} / ${fmt(base)} <span class="muted-cell">(${pct(rate)})</span>`:'—';
    return `<tr><td><strong>${html(r.source||'Unknown')}</strong><div class="muted-cell">${html(r.publisher||'—')}</div></td><td>${metric(r.d30_checkpoint_matured_users,r.d30_checkpoint_retained_users,r.d30_checkpoint_retention)}</td><td>${metric(r.d90_checkpoint_matured_users,r.d90_checkpoint_retained_users,r.d90_checkpoint_retention)}</td><td>${metric(r.d180_checkpoint_matured_users,r.d180_checkpoint_retained_users,r.d180_checkpoint_retention)}</td></tr>`;
  });
  $('retentionHeat').innerHTML=connected&&checkpointRows.length?`<div class="table-wrap"><table><thead><tr><th>Source / publisher</th><th>D30 retained / mature</th><th>D90 retained / mature</th><th>D180 retained / mature</th></tr></thead><tbody>${checkpointRows.join('')}</tbody></table></div><div class="footnote">D30 = days 27–33 · D90 = days 87–93 · D180 = days 177–183. Only cohorts old enough to complete each window are included.</div>`:'<div class="empty">'+(!connected?`Import ${activeAppName} transaction data to calculate checkpoint retention.`:'Checkpoint retention will appear as cohorts complete each observation window.')+'</div>';
  const backendImportMessage=$('backendImportMessage');
  if(backendImportMessage&&connected)backendImportMessage.textContent=`${fmt(backend.transactionRows||0)} transaction rows imported · ${fmt(backend.distinctUsers||0)} distinct users${backend.latestTransactionAt?` · latest ${String(backend.latestTransactionAt).slice(0,10)}`:''}`;
}
function renderAll(){renderAcquisition();renderPayableEventAnalytics();renderLevelOne();renderGlobalCti();renderFraud();renderRetention();}
function localISODate(date=new Date()){const d=new Date(date.getTime()-date.getTimezoneOffset()*60000);return d.toISOString().slice(0,10);}
function shiftISODate(iso,days){const d=new Date(`${iso}T12:00:00`);d.setDate(d.getDate()+days);return localISODate(d);}
function applyDatePreset(){const preset=$('dateFilter')?.value||'last30',today=localISODate();if(preset==='custom')return;let from=shiftISODate(today,-89),to=today;if(preset==='last7')from=shiftISODate(today,-6);else if(preset==='last30')from=shiftISODate(today,-29);else if(preset==='last90')from=shiftISODate(today,-89);else if(preset==='monthToDate')from=`${today.slice(0,7)}-01`;$('fromDateFilter').value=from;$('toDateFilter').value=to;$('fromDateFilter').max=today;$('toDateFilter').max=today;$('toDateFilter').min=from;$('fromDateFilter').max=to;updateDateRangeLabel(from,to);}
function updateDateRangeLabel(from,to){const label=$('activeDateRange');if(label)label.textContent=from&&to?`${from} → ${to}`:'Choose both dates';}
function getFilterParams(){const from=$('fromDateFilter')?.value||'',to=$('toDateFilter')?.value||'',today=localISODate();if(!from||!to)throw new Error('Choose both a From date and a To date.');if(from>to)throw new Error('From date must be on or before To date.');if(to>today)throw new Error('To date cannot be in the future.');return {from,to,source:$('sourceFilter').value==='all'?'':$('sourceFilter').value,oem:$('oemFilter').value==='all'?'':$('oemFilter').value,state:$('stateFilter').value==='all'?'':$('stateFilter').value,platform:$('platformFilter').value==='all'?'':$('platformFilter').value,search:$('searchInput').value.trim(),searchField:$('searchField').value};}
function readFilters(){try{const f=getFilterParams();applied={...f,source:f.source||'all',oem:f.oem||'all',state:f.state||'all',platform:f.platform||'all',date:$('dateFilter').value};$('snapshotPeriod').textContent=`${f.from} – ${f.to}`;updateDateRangeLabel(f.from,f.to);renderAll();window.dispatchEvent(new CustomEvent('phonepe:filters-changed',{detail:f}));toast('Reporting window and filters applied.');}catch(e){toast(e.message);}}
function commitFiltersForSync(){const f=getFilterParams();applied={...f,source:f.source||'all',oem:f.oem||'all',state:f.state||'all',platform:f.platform||'all',date:$('dateFilter').value};$('snapshotPeriod').textContent=`${f.from} – ${f.to}`;updateDateRangeLabel(f.from,f.to);renderAll();return f;}
function resetFilters(){ $('dateFilter').value='last30';applyDatePreset();['sourceFilter','oemFilter','stateFilter','platformFilter'].forEach(id=>$(id).value='all');$('searchInput').value='';$('searchField').value='all';readFilters();}
function toast(msg){const t=$('toast');t.textContent=msg;t.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.style.display='none',2600)}
function csvEscape(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}
function exportCSV(){const rows=filtered();const cols=['month','source','campaign','publisher','deviceModel','oem','state','platform','appId','installs','payable','uniquePayable','validated','spend','fraudInstall','blockedInstall','fraudEvent','blockedEvent','postAttributionEvent','valueTx','ctit','d30','d90','d180','repeat','atv','tpv'];const csv=[cols.join(','),...rows.map(r=>cols.map(c=>csvEscape(r[c])).join(','))].join('\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='paytm_filtered_cohort_data.csv';a.click();URL.revokeObjectURL(url);toast('Filtered cohort data exported.');}
const schema=[
['appsflyer_id','AppsFlyer raw install / event','AppsFlyer ID','Install / event identity','Expected — verify report'],['event_name','AppsFlyer raw in-app event','Configured payable event names','Exact event-name filter','Configured per app'],['event_time','AppsFlyer raw in-app event','Event Time','Payable event timestamp','Expected — verify header'],['media_source','AppsFlyer attribution','Media Source','Acquisition channel','Expected — verify report'],['campaign','AppsFlyer attribution','Campaign (c)','Campaign grouping','Expected — verify report'],['af_siteid','AppsFlyer attribution','Publisher ID','Publisher attribution','Conditional — field availability'],['device_model','AppsFlyer raw install','Device Model','OEM / device segmentation','Expected — verify report'],['state / city','AppsFlyer raw install','State / City','Geo intelligence','Conditional — populated data'],['customer_user_id','AppsFlyer instrumentation','Customer User ID','Customer identity bridge','Requires app instrumentation'],['transaction_id','Backend / event payload','Client transaction reference','Deterministic transaction match','Backend dependency'],['user_key','Paytm backend','Pseudonymous customer key','Longitudinal user identity','Backend dependency'],['transaction_status','Paytm backend','Success / failed / reversed','Financial validation','Backend dependency'],['transaction_amount','Paytm backend','Amount + currency','TPV / transaction value','Backend dependency'],['first_ever_payment_flag','Paytm backend','Authoritative first-payment indicator','Lifecycle validation','Backend dependency'],['fraud_status','Protect360 + backend','Detection / decision status','Fraud and trust analysis','Multiple report dependencies'],['d30 / d90 / d180','Derived warehouse','Matured install / event cohorts','Retention calculations','Requires historical data']
];
function renderSchema(){ $('schemaRows').innerHTML=schema.map(r=>{const origin=r[1].includes('backend')||r[1].includes('Paytm')?'backend':r[1].includes('Derived')?'derived':'';return `<tr><td><strong>${r[0]}</strong></td><td>${r[1]}</td><td><span class="metric-code">${r[2]}</span></td><td>${r[3]}</td><td><span class="field-origin ${origin}">${r[4]}</span></td></tr>`}).join('')}
function downloadSchema(){const cols=['canonical_field','expected_source','example_mapping','purpose','availability'];const csv=[cols.join(','),...schema.map(r=>r.map(csvEscape).join(','))].join('\n');const b=new Blob([csv],{type:'text/csv'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='paytm_schema_event_mapping.csv';a.click();URL.revokeObjectURL(u);toast('Schema mapping exported.');}
const sidebar=$('dashboardSidebar'),sidebarToggle=$('sidebarToggleBtn'),sidebarBackdrop=$('sidebarBackdrop');
function syncSidebarTopOffset(){const topbar=document.querySelector('.topbar');if(topbar)document.documentElement.style.setProperty('--drawer-top-offset',`${Math.ceil(topbar.getBoundingClientRect().height)}px`);}
syncSidebarTopOffset();window.addEventListener('resize',syncSidebarTopOffset,{passive:true});
function setSidebarOpen(open,restoreFocus=false){
  document.body.classList.toggle('sidebar-open',open);
  if(sidebar){sidebar.inert=!open;sidebar.setAttribute('aria-hidden',String(!open));}
  if(sidebarToggle){sidebarToggle.setAttribute('aria-expanded',String(open));sidebarToggle.setAttribute('aria-label',open?'Hide navigation':'Show navigation');}
  if(sidebarBackdrop)sidebarBackdrop.hidden=!open;
  if(!open&&restoreFocus)sidebarToggle?.focus();
}
sidebarToggle?.addEventListener('click',()=>setSidebarOpen(!document.body.classList.contains('sidebar-open')));
sidebarBackdrop?.addEventListener('click',()=>setSidebarOpen(false));
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.body.classList.contains('sidebar-open'))setSidebarOpen(false,true);});
setSidebarOpen(false);
document.querySelectorAll('.nav-btn[data-page]').forEach(b=>b.addEventListener('click',()=>{currentPage=b.dataset.page;document.querySelectorAll('.nav-btn').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.page').forEach(x=>x.classList.toggle('active',x.id==='page-'+currentPage));setSidebarOpen(false);window.dispatchEvent(new CustomEvent('phonepe:page-change',{detail:{page:currentPage}}));window.scrollTo({top:0,behavior:'smooth'});}));
$('applyBtn').addEventListener('click',readFilters);$('resetBtn').addEventListener('click',resetFilters);$('dateFilter').addEventListener('change',()=>{applyDatePreset();if($('dateFilter').value!=='custom')readFilters();});$('fromDateFilter').addEventListener('change',()=>{$('dateFilter').value='custom';$('toDateFilter').min=$('fromDateFilter').value||'';updateDateRangeLabel($('fromDateFilter').value,$('toDateFilter').value);});$('toDateFilter').addEventListener('change',()=>{$('dateFilter').value='custom';$('fromDateFilter').max=$('toDateFilter').value||localISODate();updateDateRangeLabel($('fromDateFilter').value,$('toDateFilter').value);});$('exportBtn').addEventListener('click',exportCSV);$('schemaBtn').addEventListener('click',()=>{$('schemaModal').classList.add('open');renderSchema()});$('closeSchema').addEventListener('click',()=>$('schemaModal').classList.remove('open'));$('schemaModal').addEventListener('click',e=>{if(e.target===$('schemaModal'))$('schemaModal').classList.remove('open')});$('downloadSchema').addEventListener('click',downloadSchema);$('searchInput').addEventListener('keydown',e=>{if(e.key==='Enter')readFilters()});

function parseJsonInput(id,label){try{const v=JSON.parse($(id).value);if(!Array.isArray(v)||!v.length)throw new Error(`${label} must be a non-empty JSON array.`);return v;}catch(e){throw new Error(e.message||`${label} must be valid JSON.`);}}
$('saveAppPolicyBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:save-app-policy')));
$('saveEventConfigBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:save-event-config')));
$('loadPaytmGoldPresetBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:load-paytm-gold-preset')));
$('saveAiPolicyBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:save-ai-policy')));
$('importSpendBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:import-spend')));
$('buildAiSnapshotsBtn')?.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('phonepe:build-ai-snapshots')));
function fillSelect(id,values,replace=false){const el=$(id),prior=el.value,existing=replace?[]:[...el.options].map(o=>o.value).filter(v=>v&&v!=='all');const keep=el.querySelector('option[value=all]');el.innerHTML='';if(keep)el.appendChild(keep);[...new Set([...existing,...values.filter(Boolean)])].sort().forEach(v=>{const op=document.createElement('option');op.value=v;op.textContent=v;el.appendChild(op)});if([...el.options].some(o=>o.value===prior))el.value=prior;else el.value='all';}fillSelect('sourceFilter',[...sources]);fillSelect('oemFilter',[...oems]);fillSelect('stateFilter',[...states]);
const geoList=$('levelOneGeoTable');if(geoList)geoList.addEventListener('click',event=>{const button=event.target.closest('[data-state-select]');if(!button)return;const state=$('stateFilter');if(state){state.value=button.dataset.stateSelect;readFilters();}});
let indiaGeoJSON=null,indiaGeoJSONPromise=null,indiaMapRenderId=0;
const INDIA_GEOJSON_URLS=[
  'https://huggingface.co/datasets/ixrbhii/indian-shapefiles/raw/main/INDIA/INDIA_STATES.geojson',
  'https://huggingface.co/datasets/ixrbhii/indian-shapefiles/resolve/main/INDIA/INDIA_STATES.geojson?download=true'
];
const indiaStateUtils=window.PhonePeIndiaStateUtils;
if(!indiaStateUtils)console.error('India state-name helper did not load; map matching may be unavailable.');
const normalizeStateKey=value=>indiaStateUtils?.normalizeStateKey(value)||String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const stateNameFromFeature=feature=>indiaStateUtils?.stateNameFromFeature(feature)||'Unknown';
function getGeoRings(node,out=[]){
  if(!Array.isArray(node))return out;
  if(node.length&&Array.isArray(node[0])&&typeof node[0][0]==='number'){out.push(node);return out;}
  for(const child of node)getGeoRings(child,out);
  return out;
}
async function loadIndiaGeoJSON(){
  if(indiaGeoJSON)return indiaGeoJSON;
  if(indiaGeoJSONPromise)return indiaGeoJSONPromise;
  indiaGeoJSONPromise=(async()=>{
    let lastError=null;
    for(const url of INDIA_GEOJSON_URLS){
      try{
        const response=await fetch(url,{mode:'cors',credentials:'omit',cache:'force-cache'});
        if(!response.ok)throw new Error(`Map source returned ${response.status}`);
        const json=await response.json();
        if(json?.type!=='FeatureCollection'||!Array.isArray(json.features)||!json.features.length)throw new Error('Invalid India GeoJSON');
        indiaGeoJSON=json;return json;
      }catch(error){lastError=error;}
    }
    throw lastError||new Error('India map sources unavailable');
  })();
  try{return await indiaGeoJSONPromise;}finally{if(!indiaGeoJSON)indiaGeoJSONPromise=null;}
}
function renderIndiaEventMap(geoRows){
  const host=$('indiaStateMap');if(!host)return;
  const renderId=++indiaMapRenderId;
  const counts=new Map();
  const filterLabels=new Map();
  const filterLabelTotals=new Map();
  for(const row of geoRows||[]){
    const rawState=String(row.state||'').trim();
    const key=normalizeStateKey(rawState);
    if(!key||key==='unknown')continue;
    const events=Number(row.attributed_transactions)||0;
    counts.set(key,(counts.get(key)||0)+events);
    const labelKey=`${key}|${rawState}`;
    filterLabelTotals.set(labelKey,(filterLabelTotals.get(labelKey)||0)+events);
  }
  for(const [labelKey,events] of filterLabelTotals){
    const split=labelKey.indexOf('|'),key=labelKey.slice(0,split),label=labelKey.slice(split+1);
    if(!filterLabels.has(key)||events>filterLabels.get(key).events)filterLabels.set(key,{label,events});
  }
  const total=[...counts.values()].reduce((n,v)=>n+v,0);
  host.innerHTML='<div class="map-loading">Loading India state boundaries…</div>';
  loadIndiaGeoJSON().then(geo=>{
    if(renderId!==indiaMapRenderId)return;
    const matchResult=indiaStateUtils?.matchStateCountsToFeatures(geo.features,counts);
    const features=geo.features.map(feature=>({...feature,_stateName:stateNameFromFeature(feature)}));
    const featureCounts=matchResult?.featureCounts||new Map();
    const unmatched=matchResult?.unmatched||[...counts.keys()];
    const allPoints=[];
    for(const feature of features)for(const ring of getGeoRings(feature.geometry?.coordinates||[]))for(const point of ring){if(Number.isFinite(point[0])&&Number.isFinite(point[1]))allPoints.push(point);}
    if(!allPoints.length)throw new Error('India map contains no usable state geometry');
    const midLat=allPoints.reduce((n,p)=>n+p[1],0)/allPoints.length;
    const cos=Math.cos(midLat*Math.PI/180);
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for(const point of allPoints){const x=point[0]*cos,y=point[1];if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;}
    const width=620,height=660,pad=14;
    const scale=Math.min((width-pad*2)/Math.max(.001,maxX-minX),(height-pad*2)/Math.max(.001,maxY-minY));
    const offsetX=(width-(maxX-minX)*scale)/2,offsetY=(height-(maxY-minY)*scale)/2;
    const pointXY=p=>[offsetX+(p[0]*cos-minX)*scale,offsetY+(maxY-p[1])*scale];
    const geometryStateKeys=new Set(features.map(feature=>normalizeStateKey(feature._stateName)));
    const mappedKeys=[...featureCounts.keys()].filter(key=>geometryStateKeys.has(key));
    const maxEvents=Math.max(0,...mappedKeys.map(key=>featureCounts.get(key)||0));
    const palette=document.body.dataset.appTheme==='paytm'?['#effbfe','#d9f4fc','#b4eafa','#7ed9f3','#3bc3e9','#009dca']:['#f3eef9','#e6daf3','#d1bce8','#b18bd8','#8b5bc0','#6b36a6'];
    const fillFor=value=>{if(!value||!maxEvents)return document.body.dataset.appTheme==='paytm'?'#eff9fc':'#f0edf4';const ratio=Math.log1p(value)/Math.log1p(maxEvents);return palette[Math.min(palette.length-1,Math.floor(ratio*(palette.length-1))+1)];};
    const paths=features.map(feature=>{
      const state=feature._stateName,key=normalizeStateKey(state),events=featureCounts.get(key)||0;
      const filterState=filterLabels.get(key)?.label||state;
      const rings=getGeoRings(feature.geometry?.coordinates||[]);
      const d=rings.map(ring=>ring.map((point,index)=>{const [x,y]=pointXY(point);return `${index?'L':'M'}${x.toFixed(2)},${y.toFixed(2)}`;}).join(' ')+' Z').join(' ');
      if(!d)return '';
      // Put an event count directly on larger state polygons. Smaller/NE
      // polygons can crowd one another at this scale; their exact values are
      // always visible in the adjacent complete state table and on hover.
      const projectedRings=rings.map(ring=>ring.map(pointXY));
      const centroidCandidates=projectedRings.map(ring=>{
        let twiceArea=0,cx=0,cy=0;
        for(let i=0;i<ring.length;i++){
          const [x1,y1]=ring[i],[x2,y2]=ring[(i+1)%ring.length];
          const cross=x1*y2-x2*y1;twiceArea+=cross;cx+=(x1+x2)*cross;cy+=(y1+y2)*cross;
        }
        const area=Math.abs(twiceArea/2);
        if(Math.abs(twiceArea)<1e-7)return {area:0,point:null};
        return {area,point:[cx/(3*twiceArea),cy/(3*twiceArea)]};
      }).sort((a,b)=>b.area-a.area);
      const label=centroidCandidates.find(item=>item.point&&item.area>=190);
      const countLabel=label?`<text class="india-event-count-label" x="${label.point[0].toFixed(2)}" y="${label.point[1].toFixed(2)}">${fmt(events)}</text>`:'';
      return `<path d="${d}" fill="${fillFor(events)}" class="india-state-shape" data-state-select="${html(filterState)}" data-state-key="${html(key)}" tabindex="0" role="button" aria-label="${html(state)}: ${fmt(events)} payable events"><title>${html(state)} · ${fmt(events)} payable events</title></path>${countLabel}`;
    }).join('');
    const mappedEvents=mappedKeys.reduce((n,key)=>n+(featureCounts.get(key)||0),0);
    const unmatchedLabels=unmatched.map(key=>filterLabels.get(normalizeStateKey(key))?.label||key);
    const boundaryPreview=features.map(feature=>feature._stateName).filter(Boolean).slice(0,12).join(', ');
    const summary=mappedKeys.length?`${fmt(mappedEvents)} payable events mapped across ${mappedKeys.length} states. Counts appear on larger state shapes; the adjacent table lists every matched state.${unmatchedLabels.length?` · Unmatched data labels: ${unmatchedLabels.slice(0,12).join(', ')} · Boundary labels: ${boundaryPreview}`:''}`:(total?`No state labels matched. Data labels: ${unmatchedLabels.slice(0,12).join(', ')}. Boundary labels: ${boundaryPreview}`:'No payable event rows in this date range');
    host.innerHTML=`<svg class="india-event-svg" viewBox="0 0 ${width} ${height}" role="group" aria-label="India state map shaded by payable event volume">${paths}</svg><div class="india-map-legend"><span>0</span><span class="india-map-gradient"></span><span>${fmt(maxEvents)} events</span></div><div class="india-map-summary">${html(summary)}</div>`;
    const applyMapStateFilter=shape=>{
      const state=$('stateFilter');if(!state)return;
      const value=shape?.dataset?.stateSelect;if(!value)return;
      if(![...state.options].some(option=>option.value===value)){
        const option=document.createElement('option');option.value=value;option.textContent=value;state.appendChild(option);
      }
      state.value=value;readFilters();
    };
    host.querySelector('svg')?.addEventListener('click',event=>{const shape=event.target.closest('[data-state-select]');if(shape)applyMapStateFilter(shape);});
    host.querySelector('svg')?.addEventListener('keydown',event=>{if(!['Enter',' '].includes(event.key))return;const shape=event.target.closest('[data-state-select]');if(!shape)return;event.preventDefault();applyMapStateFilter(shape);});
  }).catch(error=>{
    if(renderId!==indiaMapRenderId)return;
    host.innerHTML=`<div class="map-unavailable">India boundary data couldn't be loaded. The state event table remains available.<div class="map-unavailable-detail">${html(error?.message||'Map source unavailable')}</div><button type="button" class="btn small" id="retryIndiaMap">Retry map</button></div>`;
    $('retryIndiaMap')?.addEventListener('click',()=>{indiaGeoJSONPromise=null;renderIndiaEventMap(geoRows);});
  });
} if(!$('fromDateFilter').value||!$('toDateFilter').value){$('dateFilter').value='last30';applyDatePreset();}try{const initial=getFilterParams();applied={...initial,source:initial.source||'all',oem:initial.oem||'all',state:initial.state||'all',platform:initial.platform||'all',date:$('dateFilter').value};$('snapshotPeriod').textContent=`${initial.from} – ${initial.to}`;updateDateRangeLabel(initial.from,initial.to);}catch{}renderAll();
const safeNumber=v=>Number.isFinite(Number(v))?Number(v):0;
const money0=v=>`₹${Math.round(safeNumber(v)).toLocaleString('en-IN')}`;
const fixed=v=>v===null||v===undefined||!Number.isFinite(Number(v))?'—':Number(v).toFixed(2);
function rowsOrEmpty(rows,columns){return rows?.length?rows.map(r=>`<tr>${r.map(x=>`<td>${x}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${columns}" class="empty">No records in the selected reporting window.</td></tr>`}
function renderExtended(){
  const data=extendedData||{};const matchShared=r=>(applied.source==='all'||(r.source||'')===applied.source)&&(applied.state==='all'||(r.state||'')===applied.state)&&(applied.oem==='all'||(r.oem||'')===applied.oem)&&(applied.platform==='all'||(r.platform||'')===applied.platform)&&matchesSearch({source:r.source,campaign:r.campaign,publisher:r.publisher,deviceModel:r.device_model||r.deviceModel,oem:r.oem,state:r.state,platform:r.platform,appId:r.app_id});const sourcesQ=(data.sourceQuality||[]).filter(matchShared),segments=(data.segmentQuality||[]).filter(matchShared),mix=(data.transactionMix||[]).filter(matchShared),dims=(data.dimensions||[]).filter(matchShared);
  const sumField=(arr,k)=>arr.reduce((n,r)=>n+safeNumber(r[k]),0);
  const backendConnected=data.backendStatus?.connected===true;
  const validated=sumField(sourcesQ,'validated_users'),matured=sumField(sourcesQ,'matured_users'),retained=sumField(sourcesQ,'retained_30d_users');
  const tpv=sumField(sourcesQ,'tpv_30d'),tx=sumField(sourcesQ,'inr_tx_30d'),spend=sumField(sourcesQ,'spend_inr');
  const repeatRate=matured?100*retained/matured:null,atv=tx?tpv/tx:null;
  const backendValue=value=>backendConnected?value:'—';
  const kpis=[
    cardMetric('Validated quality users',backendConnected?fmt(validated):'Not connected','Matched first-ever successful users; after configured validity and fraud rules',backendConnected?'Backend feed available':'Optional Level 2 backend feed','green'),
    cardMetric('30-day repeat retention',backendConnected?pct(repeatRate):'—','Matured first-payer users with ≥1 additional valid transaction in first 30 days','Not the Day-30 checkpoint metric','blue'),
    cardMetric('30-day transaction value',backendConnected?money0(tpv):'—','Eligible INR TPV in the first 30 days after first payment','Backend transaction feed required','purple'),
    cardMetric('30-day average transaction value',backendConnected?(atv===null?'—':money0(atv)):'—','INR TPV ÷ eligible INR transaction count','Backend transaction feed required','amber')
  ];
  const k=$('qualityKpis');if(k)k.innerHTML=kpis.join('');
  const src=$('sourceQualityTable');if(src)src.innerHTML=rowsOrEmpty(sourcesQ.slice(0,500).map(r=>[
    `<strong>${html(r.source||'Unknown')}</strong>`,html(r.publisher||'—'),fmt(r.payable_events),fmt(r.ctit_adjusted_payable_events),fmt(r.appsflyer_ftu),backendValue(fmt(r.validated_users)),backendConnected?`${fmt(r.new_users)} / ${fmt(r.reactivated_users)} / ${fmt(r.existing_users)}`:'—',
    backendValue(pct(r.d30_repeat_retention)),backendConnected?(r.repeat_frequency_30d===null?'—':`${fixed(r.repeat_frequency_30d)}×`):'—',backendConnected?money0(r.tpv_30d):'—',backendConnected?(r.atv_30d===null?'—':money0(r.atv_30d)):'—',backendConnected?(r.cost_per_qau===null?'—':money0(r.cost_per_qau)):'—'
  ]),12);
  const seg=$('segmentQualityTable');if(seg)seg.innerHTML=rowsOrEmpty(segments.slice(0,1000).map(r=>[
    html(r.source||'—'),html(r.state||'—'),html(r.city_tier||'—'),html(r.oem||'—'),html(r.device_model||'—'),`${html(r.platform||'—')} / ${html(r.os_version||'—')}`,
    backendConnected?fmt(r.quality_users):'—',backendConnected?fmt(r.matured_users):'—',backendConnected?fmt(r.retained_30d_users):'—',backendConnected?pct(r.d30_repeat_retention):'—',backendConnected?(r.repeat_frequency_30d===null?'—':`${fixed(r.repeat_frequency_30d)}×`):'—',backendConnected?fmt(r.cross_product_users):'—'
  ]),12);
  const geo=$('geoValidationTable');if(geo)geo.innerHTML=rowsOrEmpty(sourcesQ.slice(0,500).map(r=>[
    html(r.source||'—'),html(r.publisher||'—'),backendConnected?fmt(r.state_matches):'—',backendConnected?fmt(r.state_checkable):'—',backendConnected?pct(r.state_validation_rate):'—',
    backendConnected?fmt(r.district_matches):'—',backendConnected?fmt(r.district_checkable):'—',backendConnected?pct(r.district_validation_rate):'—',backendConnected?fmt(r.city_matches):'—',backendConnected?fmt(r.city_checkable):'—',backendConnected?pct(r.city_validation_rate):'—',backendConnected?pct(r.geo_validation_rate):'—'
  ]),12);
  const trx=$('transactionMixTable');if(trx)trx.innerHTML=rowsOrEmpty(mix.slice(0,500).map(r=>[
    html(r.source||'—'),html(r.publisher||'—'),html(r.category||'UNCLASSIFIED'),html(r.product_id||'Unspecified'),
    fmt(r.transactions),fmt(r.users),pct(r.transaction_share_pct),money0(r.tpv_inr)
  ]),8);
  const events=$('eventExplorerTable');if(events)events.innerHTML=rowsOrEmpty(eventRows.filter(r=>(applied.source==='all'||r.source===applied.source)&&matchesSearch({source:r.source,campaign:r.event_name,publisher:'',deviceModel:'',oem:'',state:'',platform:'',appId:''})).slice(0,1000).map(r=>[
    html(String(r.event_date||'').slice(0,10)),`<strong>${html(r.event_name||'—')}</strong>`,html(r.report_type||'—'),html(r.source||'—'),fmt(r.occurrences),fmt(r.unique_users),`${fmt(r.event_revenue)} ${html(r.currency||'')}`,html(r.currency||'—')
  ]),8);
  const raw=$('rawRecordTable');if(raw)raw.innerHTML=rowsOrEmpty(rawRecordRows.map(r=>[
    html(String(r.occurred_at||r.install_at||r.detection_at||'').replace('T',' ').slice(0,19)),html(r.report_type||'—'),html(r.event_name||'—'),html(r.source||'—'),html(r.campaign||'—'),html(r.publisher||'—'),html(r.user_ref||'—'),html(r.device_model||'—'),html(r.platform||'—'),html(r.state||'—'),fmt(r.ctit_seconds),html(r.rejected_reason||'—'),html(r.valid_contributor||'—')
  ]),13);
  const rawPage=$('rawRecordPageLabel');if(rawPage)rawPage.textContent=`Page ${rawRecordMeta.page||1} of ${rawRecordMeta.pages||1} · ${fmt(rawRecordMeta.total||0)} records`;
  if($('rawRecordPrevBtn'))$('rawRecordPrevBtn').disabled=(rawRecordMeta.page||1)<=1;
  if($('rawRecordNextBtn'))$('rawRecordNextBtn').disabled=(rawRecordMeta.page||1)>=(rawRecordMeta.pages||1);
  const installDims=$('installDimensionTable');if(installDims)installDims.innerHTML=rowsOrEmpty(dims.slice(0,800).map(r=>[
    html(r.source||'—'),html(r.state||'—'),html(r.district||'—'),html(r.city||'—'),html(r.city_tier||'—'),html(r.oem||'—'),html(r.device_model||'—'),html(r.device_price_band||'—'),
    fmt(r.installs),fmt(r.ctit_flagged),fmt(r.ctit_unavailable),fmt(r.p360_blocked_installs),fmt(r.p360_post_attribution_installs),fmt(r.p360_excluded_installs),fmt(r.billable_installs)
  ]),15);
  const bl=$('blacklistSummary');if(bl){const active=(data.blacklist||[]).filter(x=>x.status==='active'),cleared=(data.blacklist||[]).filter(x=>x.status==='cleared');bl.innerHTML=[...['device','vpa','user'].map(type=>({name:`Active ${type} identities`,value:sumField(active.filter(x=>x.identity_type===type),'records')})),{name:'Cleared records',value:sumField(cleared,'records')}].map(x=>`<div class="split-stat"><small>${html(x.name)}</small><b>${fmt(x.value)}</b></div>`).join('');}
  if($('aiModeBadge')){$('aiModeBadge').textContent=(aiPolicy.ai_mode||'disabled').replaceAll('_',' ');$('aiModeBadge').className=`tag ${aiPolicy.ai_mode==='tenant_training'?'green':aiPolicy.ai_mode==='private_retrieval'?'blue':'amber'}`;}
}
function renderAppConfig(){
  if($('captureAllEventsInput')){$('captureAllEventsInput').checked=false;$('captureAllEventsInput').disabled=true;}
  if($('ctitPolicyInput')&&document.activeElement!==$('ctitPolicyInput'))$('ctitPolicyInput').value=appEventConfig.ctitPolicy||'flag_only';
  if($('eventConfigInput')){
    const events=(appEventConfig.events||[]).map(e=>({eventName:e.event_name||e.eventName,eventRole:e.event_role||e.eventRole||'other',isPayable:Boolean(e.is_payable??e.isPayable),retentionDay:e.retention_day??e.retentionDay??null,includeRetargeting:Boolean(e.include_retargeting??e.includeRetargeting),isActive:Boolean(e.is_active??e.isActive)}));

    if(document.activeElement!==$('eventConfigInput'))$('eventConfigInput').value=JSON.stringify(events,null,2);
  }
  renderPayableEventList();
  if($('aiModeInput')&&document.activeElement!==$('aiModeInput'))$('aiModeInput').value=aiPolicy.ai_mode||'disabled';
  const snapshotButton=$('buildAiSnapshotsBtn');
  if(snapshotButton){snapshotButton.disabled=aiPolicy.ai_mode!=='tenant_training';}
  const snapshotMessage=$('aiSnapshotMessage');
  if(snapshotMessage&&aiPolicy.ai_mode!=='tenant_training'&&!snapshotMessage.textContent.startsWith('Stored ')){
    snapshotMessage.textContent='Enable and save Tenant-authorised training to build training snapshots. Private retrieval uses the curated context API and does not create training rows.';
  }
}
function renderPayableEventList(){
  const target=$('payableEventsList');if(!target)return;
  const items=(appEventConfig.events||[]).filter(e=>Boolean(e.is_active??e.isActive)&&Boolean(e.is_payable??e.isPayable));
  target.innerHTML=items.length?items.map(e=>{const day=e.retention_day??e.retentionDay;const label=day?`Day ${day}`:'Payable';return `<span class="event-milestone-chip"><b>${html(label)}</b><code>${html(e.event_name||e.eventName||'')}</code></span>`;}).join(''):'<span class="muted-cell">No active payable events configured.</span>';
  const summary=$('[data-payable-event-summary]');
  if(summary){const days=items.map(e=>e.retention_day??e.retentionDay).filter(v=>v!==null&&v!==undefined).sort((a,b)=>Number(a)-Number(b));summary.textContent=items.length?`${items.length} independent payable events${days.length?` · ${days.map(day=>`Day ${day}`).join(' / ')}`:''}`:'No active payable events configured';}
}
function setAppIdentity(app){if(app?.id&&activeDataAppId&&app.id!==activeDataAppId){milestoneRetentionData=null;payableEventAnalytics=null;renderPayableEventAnalytics();}activeAppName=String(app?.app_name||app?.name||'Application');renderRetention();}
function setRetentionData(data,appName,appId){if(appId&&activeDataAppId&&appId!==activeDataAppId)return;milestoneRetentionData=data&&typeof data==='object'?data:null;if(appName)activeAppName=String(appName);renderRetention();}
function setLevelOneData(data){levelOneData=data&&typeof data==='object'?data:null;renderLevelOne();renderAcquisition();}
function setPayableEventLoading(from,to){
  const range=`${String(from||'—')} → ${String(to||'—')}`;
  const cards=$('payableEventSummaryCards');
  if(cards)cards.innerHTML=`<div class="card empty">Loading Day 1, Day 30 and Day 60 event rows for ${html(range)}…</div>`;
  const label=$('payableEventRangeLabel');if(label)label.textContent=`Loading Event Time ${range} · Campaign: parivestra_gold`;
  // Never leave breakdown tables showing the previous date window while the
  // selected range is being fetched. This also avoids stale-looking values if
  // the new request fails or is rejected by the API.
  const placeholders=[
    ['payableEventDailyTable',3],['payableEventSourceTable',4],['payableEventGeoTable',4],
    ['payableEventDeviceTable',5],['payableEventRevenueTable',4],['payableEventFraudTable',4],
    ['payableEventReportTable',3]
  ];
  for(const [id,columns] of placeholders){const table=$(id);if(table)table.innerHTML=`<tr><td colspan="${columns}" class="empty-cell">Loading selected range ${html(range)}…</td></tr>`;}
  const note=$('payableEventAnalyticsNote');if(note)note.textContent=`Loading AppsFlyer Event Time rows for ${range} · Campaign: parivestra_gold`;
}
function setPayableEventAnalytics(data){payableEventAnalytics=data&&typeof data==='object'?data:null;renderPayableEventAnalytics();}
function setExtendedData(data,events,policy,config){
  if(data&&typeof data==='object')extendedData=data;if(Array.isArray(events))eventRows=events;if(policy)aiPolicy=policy;
  if(config)appEventConfig=config;renderPayableEventList();renderExtended();renderRetention();renderFraud();renderAppConfig();
}
function setFraudData(data){fraudData=data||{summary:{},bySource:[],byOem:[],riskCohorts:[]};fraudLoaded=true;renderFraud();}
function setRawRecords(data){rawRecordRows=Array.isArray(data?.items)?data.items:[];rawRecordMeta=data?.meta||{};renderExtended();}
window.PhonePeDashboard={
  setExtendedData,setLevelOneData,setPayableEventAnalytics,setPayableEventLoading,setFraudData,setRawRecords,setRetentionData,setAppIdentity,
  getFilterParams,commitFiltersForSync,
  setLiveData(rows,meta){
    liveMode=true;cohorts=Array.isArray(rows)?rows:[];liveAvailability=meta?.availability||{};
    sources=[...new Set(cohorts.map(x=>x.source).filter(Boolean))];oems=[...new Set(cohorts.map(x=>x.oem).filter(Boolean))];states=[...new Set(cohorts.map(x=>x.state).filter(Boolean))];
    const nextAppId=meta?.app?.id||null,replaceOptions=Boolean(nextAppId&&activeDataAppId&&nextAppId!==activeDataAppId);
    fillSelect('sourceFilter',sources,replaceOptions);fillSelect('oemFilter',oems,replaceOptions);fillSelect('stateFilter',states,replaceOptions);if(nextAppId)activeDataAppId=nextAppId;applied.source=$('sourceFilter').value||'all';applied.oem=$('oemFilter').value||'all';applied.state=$('stateFilter').value||'all';renderAll();
    if(meta?.from&&meta?.to){$('snapshotPeriod').textContent=`${meta.from} – ${meta.to}`;updateDateRangeLabel(meta.from,meta.to);}
    const banner=document.querySelector('.demo-banner');if(banner){banner.innerHTML=`<strong>Live AppsFlyer reports</strong><span>${html(activeAppName)} backend transactions are required for validated users and transaction-based retention.</span>`;banner.dataset.state='live';}
    const status=$('connectionStatus');if(status){status.innerHTML='<i class="dot"></i> Live warehouse';status.dataset.tone='green';}
  }
};
})();
