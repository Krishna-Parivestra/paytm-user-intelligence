(() => {
  'use strict';

  const byId = id => document.getElementById(id);

  function setFiltersOpen(open) {
    const panel = byId('globalFilters');
    const button = byId('toggleFiltersBtn');
    const state = byId('filterToggleState');
    if (!panel || !button) return;

    panel.classList.toggle('is-open', Boolean(open));
    button.setAttribute('aria-expanded', String(Boolean(open)));
    if (state) state.textContent = open ? 'Hide' : 'Show';
  }

  function setActionsOpen(open) {
    const panel = byId('topActions');
    const button = byId('mobileActionsToggle');
    if (!panel || !button) return;

    panel.classList.toggle('mobile-open', Boolean(open));
    button.setAttribute('aria-expanded', String(Boolean(open)));
    button.innerHTML = open
      ? 'Close <span aria-hidden="true">⌃</span>'
      : 'Actions <span aria-hidden="true">⌄</span>';
  }

  function closeMobilePanels() {
    setFiltersOpen(false);
    setActionsOpen(false);
  }

  // Delegated click handling is intentionally isolated from the dashboard's
  // analytics code so a dashboard rendering/API error cannot disable these controls.
  document.addEventListener('click', event => {
    const rawTarget = event.target;
    const target = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement;
    if (!target) return;

    const filtersButton = target.closest('#toggleFiltersBtn');
    if (filtersButton) {
      event.preventDefault();
      const panel = byId('globalFilters');
      setFiltersOpen(Boolean(panel && !panel.classList.contains('is-open')));
      return;
    }

    const actionsButton = target.closest('#mobileActionsToggle');
    if (actionsButton) {
      event.preventDefault();
      const panel = byId('topActions');
      setActionsOpen(Boolean(panel && !panel.classList.contains('mobile-open')));
    }
  }, true);

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMobilePanels();
  });

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const navButton = target?.closest('.nav-btn[data-page]');
    if (navButton) closeMobilePanels();
  });
})();
