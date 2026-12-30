// UI behaviour that is purely presentational. Data loading and rendering stay in
// dashboard.js and runtime.js; this file only touches layout state.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const phone = window.matchMedia('(max-width: 860px)');
  const PAGES = ['acquisition', 'fraud', 'retention', 'workspace'];

  // Filters: open on desktop, collapsed on phones so results stay visible.
  const filters = $('filtersPanel');
  if (filters) {
    const sync = () => { filters.open = !phone.matches; };
    sync();
    phone.addEventListener('change', sync);
    // 'filters-changed' only fires after a valid Apply, so a bad date keeps the panel open.
    window.addEventListener('phonepe:filters-changed', () => { if (phone.matches) filters.open = false; });
  }

  // Top-right menu: close after choosing an item, on outside click and on Escape.
  const menu = $('topMenu');
  if (menu) {
    menu.addEventListener('click', event => { if (event.target.closest('.menu-item')) menu.open = false; });
    document.addEventListener('click', event => { if (menu.open && !menu.contains(event.target)) menu.open = false; });
  }
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (menu?.open) { menu.open = false; menu.querySelector('summary')?.focus(); return; }
    document.querySelectorAll('.schema-modal.open').forEach(modal => modal.classList.remove('open'));
  });

  // Data & settings sub-tabs.
  const tabs = [...document.querySelectorAll('.subnav [data-sub]')];
  function showSub(name) {
    tabs.forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.sub === name)));
    document.querySelectorAll('.sub-panel').forEach(panel => { panel.hidden = panel.id !== `sub-${name}`; });
  }
  tabs.forEach(tab => tab.addEventListener('click', () => showSub(tab.dataset.sub)));

  // Keep the URL hash in step with the page so a tab can be bookmarked or shared.
  window.addEventListener('phonepe:page-change', event => {
    const page = event.detail?.page;
    if (PAGES.includes(page)) history.replaceState(null, '', `#${page}`);
  });
  function openFromHash() {
    const page = location.hash.slice(1);
    if (!PAGES.includes(page)) return;
    document.querySelector(`.nav-btn[data-page="${page}"]`)?.click();
  }
  window.addEventListener('hashchange', openFromHash);
  openFromHash();

  // Wide tables scroll sideways: make them keyboard reachable and named.
  document.querySelectorAll('.table-wrap').forEach(wrap => {
    const label = wrap.closest('.card')?.querySelector('h3')?.textContent
      || wrap.closest('.card')?.previousElementSibling?.querySelector?.('h2')?.textContent
      || 'Data table';
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', label.trim());
  });
})();
