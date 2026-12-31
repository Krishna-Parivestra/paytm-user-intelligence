(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let activeTenant = null;
  let activeApp = null;
  let userContext = null;
  let currentApp = null;
  let rawRecordPage = 1;
  let rawRecordPages = 1;
  let currentPage = 'acquisition';
  let deepRequestKey = '';
  let deepRequestSequence = 0;
  let fraudRequestKey = '';
  let dashboardRefreshSequence = 0;

  function cookie(name) {
    return document.cookie.split('; ').find(x => x.startsWith(`${name}=`))?.split('=').slice(1).join('=') || '';
  }
  function csrfToken() { return decodeURIComponent(cookie('pp_csrf')); }
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (activeTenant) headers.set('x-tenant-id', activeTenant);
    if (activeApp) headers.set('x-app-id', activeApp);
    if (!['GET','HEAD'].includes((options.method || 'GET').toUpperCase())) headers.set('x-csrf-token', csrfToken());
    const response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) { location.replace('/login'); throw new Error('Your session has expired.'); }
    if (!response.ok) throw new Error(body.message || body.error || `Request failed (${response.status}).`);
    return body;
  }
  function toast(message) {
    const el = $('toast'); if (!el) return;
    el.textContent = message; el.style.display = 'block';
    clearTimeout(toast.timer); toast.timer = setTimeout(() => { el.style.display = 'none'; }, 3000);
  }
  function setStatus(text, tone = 'amber') {
    const el = $('connectionStatus'); if (!el) return;
    const dot = document.createElement('i'); dot.className = 'dot';
    el.replaceChildren(dot, document.createTextNode(` ${String(text)}`));
    el.dataset.tone = tone;
  }
  function showModal() { $('integrationModal').classList.add('open'); }
  function hideModal() { $('integrationModal').classList.remove('open'); }
  function applyAppTheme(app) {
    const isPaytm = /paytm/i.test(String(app?.app_name || ''));
    document.body.dataset.appTheme = 'paytm';
    const appName = app?.app_name || 'Application';
    const brand = document.querySelector('.brand-text strong');
    if (brand) brand.textContent = `${appName} Intelligence`;
    document.title = `${appName} | User Intelligence`;
    let themeMeta = document.querySelector('meta[name="theme-color"]');
    if (!themeMeta) { themeMeta = document.createElement('meta'); themeMeta.name = 'theme-color'; document.head.appendChild(themeMeta); }
    themeMeta.content = '#E8F8FE';
    window.PhonePeDashboard?.setAppIdentity?.(app);
  }
  function dashboardParams() {
    const filters = window.PhonePeDashboard?.getFilterParams?.();
    if (!filters) throw new Error('Dashboard date filters are not ready.');
    const params = new URLSearchParams({ from:filters.from, to:filters.to });
    for (const key of ['source','oem','state','platform','search']) if (filters[key]) params.set(key, filters[key]);
    return { filters, params };
  }
  async function refreshFraudData(force = false) {
    if (!activeApp) return;
    const {filters, params} = dashboardParams();
    const key = `${activeTenant}|${activeApp}|${params.toString()}`;
    if (!force && key === fraudRequestKey && currentPage !== 'fraud') return;
    fraudRequestKey = key;
    const result = await api(`/api/dashboard/fraud?${params.toString()}`);
    window.PhonePeDashboard?.setFraudData?.(result.data || {});
  }
  async function refreshDeepData({includeEvents = false, includeRetention = false, force = false} = {}) {
    if (!activeApp) return;
    const requestedApp = activeApp, requestedTenant = activeTenant;
    const requestedAppName = currentApp?.app_name || 'Application';
    const {params} = dashboardParams();
    const key = `${activeTenant}|${activeApp}|${params.toString()}|${includeEvents}|${includeRetention}`;
    if (!force && key === deepRequestKey) return;
    deepRequestKey = key;
    const requestSequence = ++deepRequestSequence;
    const tasks = [api(`/api/dashboard/intelligence?${params.toString()}`)];
    if (includeEvents) tasks.push(api(`/api/dashboard/events?${new URLSearchParams({from:params.get('from'),to:params.get('to')}).toString()}`));
    if (includeRetention) tasks.push(api(`/api/dashboard/retention?${new URLSearchParams({from:params.get('from'),to:params.get('to')}).toString()}`));
    const results = await Promise.all(tasks);
    if (requestSequence !== deepRequestSequence || requestedApp !== activeApp || requestedTenant !== activeTenant) return;
    const intelligence = results[0];
    const events = includeEvents ? results[1] : null;
    const retention = includeRetention ? results[includeEvents ? 2 : 1] : null;
    window.PhonePeDashboard?.setExtendedData?.(intelligence.data || {}, events?.rows, undefined, undefined);
    if (includeRetention) window.PhonePeDashboard?.setRetentionData?.(retention?.data || {}, retention?.meta?.app?.name || requestedAppName, retention?.meta?.app?.id || requestedApp);
  }

  async function loadContext() {
    userContext = await api('/api/auth/me');
    const tenantSelect = $('tenantSelect');
    tenantSelect.innerHTML = '';
    for (const tenant of userContext.tenants || []) {
      const option = document.createElement('option'); option.value = tenant.tenant_id; option.textContent = tenant.tenant_name;
      tenantSelect.appendChild(option);
    }
    activeTenant = tenantSelect.value || userContext.tenants?.[0]?.tenant_id || null;
    tenantSelect.addEventListener('change', async () => { activeTenant = tenantSelect.value; activeApp = null; deepRequestKey=''; fraudRequestKey=''; await loadApps(); });
    if (!activeTenant) throw new Error('Your account has no active client workspace. Ask a platform administrator to assign a tenant.');
    await loadApps();
  }

  async function loadApps() {
    const [appsResult, integrationsResult] = await Promise.all([api('/api/apps'), api('/api/integrations')]);
    const appSelect = $('appSelect');
    const priorApp = activeApp;
    appSelect.innerHTML = '';
    if (!appsResult.apps.length) {
      const opt = document.createElement('option'); opt.value = ''; opt.textContent = 'No app connected'; appSelect.appendChild(opt);
      activeApp = null;
      setStatus('Paytm · connect AppsFlyer', 'amber');
      document.querySelector('.demo-banner').innerHTML = '<strong>No data imported</strong><span>Connect Paytm AppsFlyer to load live reports.</span>'; 
      return;
    }
    for (const item of appsResult.apps) {
      const option = document.createElement('option'); option.value = item.id; option.textContent = `${item.app_name} · ${item.appsflyer_app_id}`;
      appSelect.appendChild(option);
    }
    activeApp = appsResult.apps.some(a => a.id === priorApp) ? priorApp : appsResult.apps[0].id;
    currentApp = appsResult.apps.find(a => a.id === activeApp) || null;
    appSelect.value = activeApp;
    applyAppTheme(currentApp);
    appSelect.onchange = async () => { activeApp = appSelect.value; currentApp = appsResult.apps.find(a => a.id === activeApp) || null; applyAppTheme(currentApp); rawRecordPage=1; deepRequestKey=''; fraudRequestKey=''; await refreshData({deep:true,force:true}); };
    await refreshData();
    const integration = integrationsResult.integrations.find(x => x.app_id === activeApp);
    if (integration?.status === 'connected') setStatus('AppsFlyer connected', 'green');
  }

  async function loadRawRecords(page = rawRecordPage) {
    if (!activeApp) return;
    rawRecordPage = Math.max(1, page);
    const selected = dashboardParams().filters;
    const params = new URLSearchParams({page:String(rawRecordPage),pageSize:'100',from:selected.from,to:selected.to});
    const reportType = $('rawRecordTypeInput')?.value || '';
    const search = $('rawRecordSearchInput')?.value.trim() || '';
    if (reportType) params.set('reportType', reportType);
    if (search) params.set('search', search);
    const result = await api(`/api/data/raw-records?${params.toString()}`);
    rawRecordPages = result.meta?.pages || 1;
    window.PhonePeDashboard?.setRawRecords?.(result);
  }

  async function refreshData({ deep = ['retention','workspace'].includes(currentPage), force = false } = {}) {
    if (!activeApp) return;
    const requestSequence = ++dashboardRefreshSequence;
    const requestedApp = activeApp;
    const requestedTenant = activeTenant;
    setStatus('Refreshing reports…', 'amber');
    const {params} = dashboardParams();
    window.PhonePeDashboard?.setPayableEventLoading?.(params.get('from'),params.get('to'));
    // Keep the heavier analytics requests sequential. Running cohorts, Level 1
    // and payable-event snapshot aggregation together can exhaust the small local
    // PostgreSQL pool and amplify CPU/disk pressure on a desktop installation.
    const [result, aiResult, appEvents] = await Promise.all([
      api(`/api/dashboard/cohorts?${params.toString()}`), api('/api/ai/policy'), api('/api/apps/events'),
    ]);
    const levelOneResult = await api(`/api/dashboard/level-one?${params.toString()}`);
    const payableEventResult = await api(`/api/dashboard/payable-events?${params.toString()}`);
    const payableMeta = payableEventResult.data?.meta;
    if (payableMeta && (payableMeta.from !== params.get('from') || payableMeta.to !== params.get('to'))) {
      throw new Error(`Payable-event response range mismatch. Requested ${params.get('from')} to ${params.get('to')}, received ${payableMeta.from} to ${payableMeta.to}.`);
    }
    // A slower response for an older date selection must never overwrite the
    // newer selection. This was the source of stale day-level KPI/chart values.
    if (requestSequence !== dashboardRefreshSequence || requestedApp !== activeApp || requestedTenant !== activeTenant) return;
    window.PhonePeDashboard?.setLiveData?.(result.rows, result.meta);
    window.PhonePeDashboard?.setLevelOneData?.(levelOneResult.data || {});
    window.PhonePeDashboard?.setPayableEventAnalytics?.(payableEventResult.data || {});
    // Update app policy and mapping without clearing already-loaded deep analytics.
    window.PhonePeDashboard?.setExtendedData?.(null, undefined, aiResult?.policy || {ai_mode:'disabled'}, appEvents ? {...appEvents, captureAllEvents:false, ctitPolicy:appEvents.ctitPolicy || currentApp?.ctit_policy || 'flag_only'} : null);
    if (currentPage === 'fraud') await refreshFraudData(true);
    if (deep) await refreshDeepData({includeEvents:currentPage==='workspace',includeRetention:currentPage==='retention',force});
    if (result.rows?.length) setStatus('Live AppsFlyer reports', 'green');
    else setStatus('Connected · no records in range', 'amber');
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function requestSync({ endpoint='/api/sync/lightweight', buttonId='syncBtn', idleLabel='Lightweight sync · selected dates' } = {}) {
    if (!activeApp) { toast('Connect an AppsFlyer app first.'); return; }
    const button = $(buttonId);
    if (!button) return;
    button.disabled = true;
    button.textContent = 'Syncing…';
    const selectedApp = activeApp;
    try {
      const syncFilters = window.PhonePeDashboard?.commitFiltersForSync?.() || dashboardParams().filters;
      if (!syncFilters.from || !syncFilters.to) throw new Error('Choose both a From date and a To date before syncing.');
      const result = await api(endpoint, { method:'POST', body:JSON.stringify({from:syncFilters.from,to:syncFilters.to}) });
      const jobId = result.job.id;
      toast(result.alreadyActive ? `A sync is already running for ${result.job.date_from} to ${result.job.date_to}.` : `Manual sync started for ${syncFilters.from} to ${syncFilters.to}.`);
      setStatus('Sync in progress…', 'amber');
      const deadline = Date.now() + 21 * 60 * 1000;
      let finalJob = null;
      while (Date.now() < deadline && activeApp === selectedApp) {
        await pause(5000);
        const statusResult = await api(`/api/sync/jobs?appId=${encodeURIComponent(selectedApp)}`);
        finalJob = (statusResult.jobs || []).find(job => job.id === jobId) || null;
        if (!finalJob) continue;
        if (['succeeded','partial','failed'].includes(finalJob.status)) break;
        const rows = Number(finalJob.rows_fetched || 0).toLocaleString('en-IN');
        setStatus(`Syncing · ${rows} rows`, 'amber');
      }
      if (activeApp !== selectedApp) return;
      if (!finalJob || !['succeeded','partial','failed'].includes(finalJob.status)) {
        setStatus('Sync still running', 'amber');
        toast('The server allows up to 20 minutes per sync. Check Sync history if this still shows as running.');
        return;
      }
      await refreshData();
      if (finalJob.status === 'succeeded') {
        toast(`Sync complete · ${Number(finalJob.rows_fetched||0).toLocaleString('en-IN')} rows fetched.`);
        setStatus('Live AppsFlyer reports', 'green');
      } else if (finalJob.status === 'partial') {
        toast('Some reports were synced partially. Check sync history for any optional feed that did not complete.');
        setStatus('Reports partially synced', 'amber');
      } else {
        const failureDetail = finalJob.error_message || finalJob.error_code || 'Check the server sync logs.';
        toast(`Sync failed: ${failureDetail}`);
        setStatus(['APPSFLYER_DAILY_QUOTA_EXCEEDED','APPSFLYER_DAILY_QUOTA_COOLDOWN'].includes(finalJob.error_code) ? 'AppsFlyer daily report quota reached · retry later' : 'Sync failed', 'red');
      }
    } catch (error) {
      toast(error.message);
      setStatus('Sync request failed', 'red');
    } finally {
      button.disabled = false;
      button.textContent = idleLabel;
    }
  }

  $('connectBtn').addEventListener('click', showModal);
  $('closeIntegration').addEventListener('click', hideModal);
  $('integrationModal').addEventListener('click', event => { if (event.target === $('integrationModal')) hideModal(); });
  $('integrationForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter; button.disabled = true; button.textContent = 'Saving…';
    $('integrationMessage').textContent = 'Encrypting and saving credentials…';
    try {
      const result = await api('/api/integrations/appsflyer', { method:'POST', body:JSON.stringify({
        appName:$('appNameInput').value.trim(), appId:$('appIdInput').value.trim(), apiToken:$('apiTokenInput').value,
        timezone:$('timezoneInput').value.trim(), includeRetargeting:$('retargetingInput').checked,
      }) });
      $('apiTokenInput').value = '';
      $('integrationMessage').textContent = 'Credential stored encrypted. Test the connection before running the first sync.';
      toast('AppsFlyer integration saved securely.');
      await loadApps();
      activeApp = result.app.id;
      currentApp = result.app;
      $('appSelect').value = activeApp;
      applyAppTheme(currentApp);
      rawRecordPage=1;
      deepRequestKey='';
      fraudRequestKey='';
      await refreshData({deep:true,force:true});
    } catch (error) { $('integrationMessage').textContent = error.message; }
    finally { button.disabled = false; button.textContent = 'Save securely'; }
  });
  $('testIntegrationBtn').addEventListener('click', async () => {
    if (!activeApp) { $('integrationMessage').textContent = 'Save the integration first, then test it.'; return; }
    $('testIntegrationBtn').disabled = true;
    try {
      const result = await api('/api/integrations/appsflyer/test',{method:'POST',body:JSON.stringify({appId:activeApp})});
      $('integrationMessage').textContent = result.message; toast(result.message); await loadApps();
    } catch(error) { $('integrationMessage').textContent = error.message; }
    finally { $('testIntegrationBtn').disabled = false; }
  });
  $('backfillBtn').addEventListener('click', async () => {
    if (!activeApp) { toast('Connect an AppsFlyer app first.'); return; }
    $('backfillBtn').disabled = true;
    try { const selected=window.PhonePeDashboard?.commitFiltersForSync?.() || dashboardParams().filters; const result=await api('/api/sync/backfill',{method:'POST',body:JSON.stringify({from:selected.from,to:selected.to})}); toast(`${result.queuedJobs} manual backfill jobs queued (${result.from} to ${result.to}).`); }
    catch(error){ toast(error.message); } finally { $('backfillBtn').disabled=false; }
  });
  $('importBackendBtn')?.addEventListener('click', async () => {
    if (!activeApp) { toast('Connect an AppsFlyer app before importing matched transaction rows.'); return; }
    let rows;
    try {
      rows = JSON.parse($('backendRowsInput').value);
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > 5000) throw new Error('Provide 1–5,000 transaction rows.');
    } catch(error) { toast(error.message || 'Backend import must be a valid JSON array.'); return; }
    const button=$('importBackendBtn'),message=$('backendImportMessage');
    button.disabled = true; button.textContent='Importing…';
    if(message)message.textContent=`Uploading ${rows.length.toLocaleString()} transaction rows…`;
    try {
      const result=await api('/api/backend/transactions/bulk',{method:'POST',body:JSON.stringify({appId:activeApp,rows})});
      $('backendRowsInput').value='';
      if(message)message.textContent=`Imported ${Number(result.upserted||0).toLocaleString()} rows. Refreshing retention metrics…`;
      toast(`Paytm transactions imported: ${result.upserted}.`);
      // The deep-data cache key is unchanged after an import. Force a fresh
      // intelligence request so Retention doesn't remain stuck on stale status.
      await refreshData({deep:true,force:true});
    } catch(error) {
      if(message)message.textContent=error.message;
      toast(error.message);
    } finally { button.disabled=false; button.textContent='Import transactions'; }
  });
  $('syncBtn').addEventListener('click', () => requestSync({idleLabel:'Lightweight sync · selected dates'}));
  $('fullSyncBtn')?.addEventListener('click', () => requestSync({endpoint:'/api/sync/run',buttonId:'fullSyncBtn',idleLabel:'Full raw sync · disabled by default'}));
  $('rawRecordSearchBtn')?.addEventListener('click',()=>loadRawRecords(1).catch(err=>toast(err.message)));
  $('rawRecordExportBtn')?.addEventListener('click',async()=>{
    if(!activeApp){toast('Connect an AppsFlyer app first.');return;}
    const selected=dashboardParams().filters;
    const params=new URLSearchParams({appId:activeApp,limit:'50000',from:selected.from,to:selected.to});
    const reportType=$('rawRecordTypeInput')?.value||'';
    const search=$('rawRecordSearchInput')?.value.trim()||'';
    if(reportType)params.set('reportType',reportType);
    if(search)params.set('search',search);
    const button=$('rawRecordExportBtn');button.disabled=true;button.textContent='Preparing CSV…';
    try{
      const response=await fetch(`/api/data/raw-records/export.csv?${params.toString()}`,{credentials:'same-origin',headers:{Accept:'text/csv'}});
      if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||body.error||`Export failed (${response.status}).`);}
      const blob=await response.blob();
      const disposition=response.headers.get('Content-Disposition')||'';
      const filename=disposition.match(/filename="?([^";]+)"?/i)?.[1]||'paytm-raw-records.csv';
      const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      const count=response.headers.get('X-Export-Row-Count')||'0';
      toast(`CSV export prepared: ${count} rows${response.headers.get('X-Export-Truncated')==='true'?' (capped at 50,000; narrow the date/filter to export the rest)':''}.`);
    }catch(error){toast(error.message);}
    finally{button.disabled=false;button.textContent='Export CSV (up to 50,000)';}
  });
  $('rawRecordSearchInput')?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();loadRawRecords(1).catch(err=>toast(err.message));}});
  $('rawRecordPrevBtn')?.addEventListener('click',()=>loadRawRecords(Math.max(1,rawRecordPage-1)).catch(err=>toast(err.message)));
  $('rawRecordNextBtn')?.addEventListener('click',()=>loadRawRecords(Math.min(rawRecordPages,rawRecordPage+1)).catch(err=>toast(err.message)));


  window.addEventListener('phonepe:save-app-policy', async () => {
    if (!activeApp) return;
    const button=$('saveAppPolicyBtn'); button.disabled=true;
    try {
      const result=await api('/api/apps/policy',{method:'PUT',body:JSON.stringify({appId:activeApp,captureAllEvents:false,ctitPolicy:$('ctitPolicyInput').value})});
      if($('appPolicyMessage'))$('appPolicyMessage').textContent='Policy saved. New sync jobs will use the updated capture and CTIT settings.';
      toast('App data policy saved.');
      currentApp={...currentApp,...result.app};
      await refreshData();
    } catch(error) { if($('appPolicyMessage'))$('appPolicyMessage').textContent=error.message; }
    finally { button.disabled=false; }
  });

  window.addEventListener('phonepe:load-paytm-gold-preset', () => {
    const events = [
      {eventName:"GOLD_first_time_SIP_(Appsflyer)_26MAY'26",eventRole:'payable',isPayable:true,retentionDay:1,includeRetargeting:false,isActive:true},
      {eventName:'GOLD First time GOLD SIP_(Appsflyer)_30ins',eventRole:'payable',isPayable:true,retentionDay:30,includeRetargeting:false,isActive:true},
      {eventName:'GOLD First time GOLD SIP_(Appsflyer)_60ins',eventRole:'payable',isPayable:true,retentionDay:60,includeRetargeting:false,isActive:true}
    ];
    $('eventConfigInput').value = JSON.stringify(events,null,2);
    $('eventConfigMessage').textContent = 'Paytm Gold SIP preset loaded. All three milestones are payable equally; no primary event is designated.';
    toast('Paytm Gold SIP event preset loaded into the editor.');
  });

  window.addEventListener('phonepe:save-event-config', async () => {
    if (!activeApp) return;
    const button=$('saveEventConfigBtn'); button.disabled=true;
    try {
      const events=JSON.parse($('eventConfigInput').value);
      if(!Array.isArray(events)||!events.length) throw new Error('Provide a non-empty JSON array of event definitions.');
      const result=await api('/api/apps/events',{method:'PUT',body:JSON.stringify({appId:activeApp,captureAllEvents:false,events})});
      $('eventConfigMessage').textContent=`Saved ${events.length} event definitions. All active payable events have equal status; no primary payable event is designated.`;
      toast('Event catalogue saved.');
      deepRequestKey='';
      await refreshData({deep:true,force:true});
    } catch(error) { $('eventConfigMessage').textContent=error.message; }
    finally { button.disabled=false; }
  });

  window.addEventListener('phonepe:save-ai-policy', async () => {
    const button=$('saveAiPolicyBtn'); button.disabled=true;
    try {
      const result=await api('/api/ai/policy',{method:'PUT',body:JSON.stringify({aiMode:$('aiModeInput').value,sharedBenchmarkingOptIn:false})});
      $('aiPolicyMessage').textContent=`Saved: ${result.policy.ai_mode}. Shared benchmarking remains disabled.`;
      toast('Tenant AI policy saved.'); await refreshData();
    } catch(error) { $('aiPolicyMessage').textContent=error.message; }
    finally { button.disabled=false; }
  });

  window.addEventListener('phonepe:import-spend', async () => {
    if(!activeApp) return;
    const button=$('importSpendBtn');button.disabled=true;
    try {
      const rows=JSON.parse($('spendRowsInput').value);
      if(!Array.isArray(rows)||!rows.length)throw new Error('Provide a non-empty JSON array of spend rows.');
      const result=await api('/api/backend/spend/bulk',{method:'POST',body:JSON.stringify({appId:activeApp,rows})});
      $('spendImportMessage').textContent=`Received ${result.received} rows; inserted or updated ${result.upserted}.`;
      $('spendRowsInput').value='';toast('Marketing spend imported.');await refreshData();
    } catch(error) {$('spendImportMessage').textContent=error.message;}
    finally {button.disabled=false;}
  });

  window.addEventListener('phonepe:build-ai-snapshots',async()=>{
    if(!activeApp)return;const button=$('buildAiSnapshotsBtn');button.disabled=true;
    try{const result=await api('/api/ai/snapshots/build',{method:'POST',body:JSON.stringify({})});
      $('aiSnapshotMessage').textContent=`Stored ${result.stored} aggregate snapshots. Eligible for tenant-authorised training: ${result.eligibleForTenantTraining?'Yes':'No'} (mode: ${result.aiMode}).`;
      toast('Aggregate learning snapshots built.');
    }catch(error){$('aiSnapshotMessage').textContent=error.message;}
    finally{button.disabled=false;}
  });
  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout',{method:'POST',body:JSON.stringify({})}); }
    finally { location.replace('/login'); }
  });

  loadContext().catch(error => {
    console.error(error); setStatus('Workspace error','red'); toast(error.message);
  });
  window.addEventListener('phonepe:filters-changed', () => {
    fraudRequestKey = ''; deepRequestKey = '';
    refreshData({deep:['retention','workspace'].includes(currentPage),force:true}).catch(error=>{console.error(error);toast(error.message);setStatus('Filter refresh failed','red');});
  });
  window.addEventListener('phonepe:page-change', event => {
    currentPage = event.detail?.page || 'acquisition';
    if (currentPage === 'fraud') refreshFraudData(true).catch(error=>{console.error(error);toast(error.message);});
    if (currentPage === 'retention') refreshDeepData({includeEvents:false,includeRetention:true,force:true}).catch(error=>{console.error(error);toast(error.message);});
    if (currentPage === 'workspace') refreshDeepData({includeEvents:true,force:true}).catch(error=>{console.error(error);toast(error.message);});
  });
})();
