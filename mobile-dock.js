/* =====================================================================
   KUMON DB — INSTANT KEEP-ALIVE MOBILE TAB SHELL + LIQUID GLASS DOCK
   Shared across Home (centers) · Timecard · Schedule · Leave · Profile
   - Host Mode (centers.html): keeps visited/pre-warmed tabs alive in
     memory so switching between any of the 5 tabs is 0ms instant,
     preserving scroll position, form state, and live Firebase feeds.
   - Staggered background pre-warming on mobile idle (respects Save-Data
     and Master Admin disabled tools).
   - Embedded Child Mode: suppresses duplicate dock, routes ← Centers
     back in 0ms, syncs theme/language/pending-badges/modals/activity.
   - Direct-entry Handoff: tapping another dock tab from a standalone
     page hands off into centers.html#tab=<id> for instant switching.
===================================================================== */
(function () {
  'use strict';

  var DISABLED_CACHE_KEY = 'kumonDisabledToolsCache';
  var PENDING_EDITS_KEY = 'kumonPendingProfileEditsCount';
  var MOBILE_MQ = '(max-width: 900px)';

  var TABS = [
    {
      id: 'home',
      toolId: null,
      href: 'centers.html',
      match: 'centers.html',
      en: 'Home',
      zh: '首頁',
      svgOutline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V9.5"/><path d="M9.5 20.5V14h5v6.5"/></svg>',
      svgSolid: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.36 2.74a1 1 0 0 1 1.28 0l8.5 7.1a1 1 0 0 1-.64 1.76H19v7.4a2 2 0 0 1-2 2h-3.25v-5.5a.75.75 0 0 0-.75-.75h-2a.75.75 0 0 0-.75.75V21H7a2 2 0 0 1-2-2v-7.4H3.5a1 1 0 0 1-.64-1.76l8.5-7.1Z"/></svg>'
    },
    {
      id: 'timecard',
      toolId: 'timecard',
      href: 'timecard.html',
      match: 'timecard.html',
      en: 'Timecard',
      zh: '考勤',
      svgOutline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15.2 13.8"/></svg>',
      svgSolid: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm.75 4.75a.75.75 0 0 0-1.5 0V12c0 .27.14.52.38.65l3.2 1.8a.75.75 0 1 0 .74-1.3l-2.82-1.59V7.25Z" clip-rule="evenodd"/></svg>'
    },
    {
      id: 'schedule',
      toolId: 'schedule',
      href: 'employee-schedule.html',
      match: 'employee-schedule.html',
      en: 'Schedule',
      zh: '班表',
      svgOutline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="16" y1="2.5" x2="16" y2="6.5"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/><path d="M8 14h2.5M13.5 14H16M8 17.2h2.5"/></svg>',
      svgSolid: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.25 2.5a.75.75 0 0 1 .75.75V4.5h8V3.25a.75.75 0 0 1 1.5 0V4.5h.75A2.75 2.75 0 0 1 21 7.25V9H3V7.25A2.75 2.75 0 0 1 5.75 4.5h.75V3.25a.75.75 0 0 1 .75-.75ZM3 10.5h18v7.75A2.75 2.75 0 0 1 18.25 21H5.75A2.75 2.75 0 0 1 3 18.25V10.5Zm4.5 3a.75.75 0 0 0 0 1.5h3a.75.75 0 0 0 0-1.5h-3Zm6 0a.75.75 0 0 0 0 1.5h3a.75.75 0 0 0 0-1.5h-3Z"/></svg>'
    },
    {
      id: 'leave',
      toolId: 'leave',
      href: 'leave.html',
      match: 'leave.html',
      en: 'Leave',
      zh: '請假',
      svgOutline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5c2-1.2 4-1.2 6 0s4 1.2 6 0 4-1.2 4 0"/><path d="M12 18.5V10"/><path d="M12 10c-2.5-3.2-6-3.8-8.5-2 2.2-.2 4.5.8 5.5 2.5"/><path d="M12 10c2.5-3.2 6-3.8 8.5-2-2.2-.2-4.5.8-5.5 2.5"/><path d="M12 10c-.6-3.3 1-5.8 3.5-6.8-1.8 1.5-2.2 3.8-1.5 5.8"/></svg>',
      svgSolid: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.25 9.8V18a.75.75 0 0 0 1.5 0V9.8c1.18-1.45 3.24-2.16 5.42-1.82a.75.75 0 0 0 .56-1.35c-2.42-1.6-5.2-1.34-6.98.37-.24-1.58.37-3.26 1.72-4.38a.75.75 0 0 0-.75-1.27c-2.3.94-3.7 3.1-3.38 5.65-1.78-1.71-4.56-1.97-6.98-.37a.75.75 0 0 0 .56 1.35c2.18-.34 4.24.37 5.33 1.82ZM3.6 19.2a.75.75 0 0 0 .8 1.27c1.66-1.02 3.14-1.02 4.8 0a5.5 5.5 0 0 0 5.6 0c1.66-1.02 3.14-1.02 4.8 0a.75.75 0 1 0 .8-1.27 5.5 5.5 0 0 0-5.6 0 4 4 0 0 1-4 0 5.5 5.5 0 0 0-5.6 0c-.56.34-1.12.34-1.6 0Z"/></svg>'
    },
    {
      id: 'profile',
      toolId: 'teacher-profiles',
      href: 'teacher-profiles.html',
      match: 'teacher-profiles.html',
      en: 'Profile',
      zh: '檔案',
      svgOutline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.75"/><path d="M5 19.5c.8-3.4 3.6-5.25 7-5.25s6.2 1.85 7 5.25"/></svg>',
      svgSolid: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 4a4.25 4.25 0 1 0 0 8.5A4.25 4.25 0 0 0 12 4Zm0 10c-3.9 0-7.05 2.18-7.82 5.56a1 1 0 0 0 .97 1.22h13.7a1 1 0 0 0 .97-1.22C19.05 16.18 15.9 14 12 14Z"/></svg>'
    }
  ];

  var TAB_BY_ID = {};
  var TAB_BY_FILE = {};
  for (var idx = 0; idx < TABS.length; idx++) {
    TAB_BY_ID[TABS[idx].id] = TABS[idx];
    TAB_BY_FILE[TABS[idx].match] = TABS[idx];
  }

  function currentFile() {
    var p = (window.location.pathname || '').split('/').pop() || '';
    return p.toLowerCase();
  }

  function isMobileViewport() {
    return !!(window.matchMedia && window.matchMedia(MOBILE_MQ).matches);
  }

  function isEmbeddedInSameOriginShell() {
    try {
      if (window.self === window.top) return false;
      // Accessing parent.location.origin verifies same-origin host
      return window.parent.location.origin === window.location.origin &&
        (window.location.search.indexOf('dock=1') !== -1 ||
         ((window.parent.location.pathname || '').split('/').pop() || '').toLowerCase() === 'centers.html');
    } catch (_) {
      return false;
    }
  }

  var langSyncedFromDom = false;

  function readStoredLang() {
    try { return (localStorage.getItem('kumonLanguage') || '').toLowerCase(); } catch (_) { return ''; }
  }

  function isZh() {
    var domLang = (document.documentElement.getAttribute('lang') || '').toLowerCase();
    // Before i18n updates <html lang> from its hardcoded "en" default, respect saved preference to prevent flash
    if (!langSyncedFromDom) {
      var stored = readStoredLang();
      if (stored) return stored.indexOf('zh') === 0;
    }
    return domLang.indexOf('zh') === 0;
  }

  function readDisabledTools() {
    try {
      var raw = localStorage.getItem(DISABLED_CACHE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function isTabDisabled(tabId) {
    var tab = TAB_BY_ID[tabId];
    if (!tab || !tab.toolId) return false;
    return !!readDisabledTools()[tab.toolId];
  }

  function safePostToParent(payload) {
    try {
      var targetOrigin = window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '*';
      window.parent.postMessage(payload, targetOrigin);
    } catch (_) {}
  }

  function safePostToFrame(frame, payload) {
    if (!frame || !frame.contentWindow) return;
    try {
      var targetOrigin = window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '*';
      frame.contentWindow.postMessage(payload, targetOrigin);
    } catch (_) {}
  }

  function parseHashTab() {
    var h = (window.location.hash || '').replace(/^#/, '');
    if (!h) return null;
    var m = h.match(/(?:^|&)tab=([a-z0-9_-]+)/i);
    if (m && TAB_BY_ID[m[1].toLowerCase()]) return m[1].toLowerCase();
    return null;
  }

  function parseHashSubTab() {
    var h = (window.location.hash || '').replace(/^#/, '');
    if (!h) return null;
    var m = h.match(/(?:^|&)sub=([a-z0-9_-]+)/i);
    return m ? m[1].toLowerCase() : null;
  }

  /* ===================================================================
     EMBEDDED CHILD MODE (inside centers.html keep-alive tab stage)
  =================================================================== */
  function initEmbeddedChild(myTabId) {
    document.body.classList.add('has-mobile-dock', 'kmd-embedded');

    // 1. Signal host as soon as page is visually ready (past loader & tool verification)
    var readySent = false;
    function sendReady() {
      if (readySent) return;
      readySent = true;
      safePostToParent({ type: 'kumon-tab-ready', tab: myTabId });
    }
    function checkReady() {
      if (readySent) return;
      var root = document.documentElement;
      if (root.classList.contains('kumon-tool-verifying')) return;
      var loader = document.getElementById('page-loader') || document.querySelector('.page-loader');
      if (loader && !loader.classList.contains('hidden')) return;
      // Leave page reveals #mainContent or #accessDenied after resolving user session
      var mainContent = document.getElementById('mainContent');
      var accessDenied = document.getElementById('accessDenied');
      if (mainContent && mainContent.classList.contains('hidden') && (!accessDenied || accessDenied.classList.contains('hidden'))) {
        return;
      }
      sendReady();
    }

    if (typeof MutationObserver !== 'undefined') {
      try {
        new MutationObserver(checkReady).observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class']
        });
        [
          document.getElementById('page-loader') || document.querySelector('.page-loader'),
          document.getElementById('mainContent'),
          document.getElementById('accessDenied')
        ].forEach(function (el) {
          if (!el) return;
          new MutationObserver(checkReady).observe(el, {
            attributes: true,
            attributeFilter: ['class', 'style']
          });
        });
      } catch (_) {}
    }
    window.addEventListener('load', function () { setTimeout(checkReady, 60); });
    setTimeout(checkReady, 250);
    // Safety net so pane loader can never stay stuck
    setTimeout(sendReady, 4200);

    // 2. Intercept navigation clicks inside embedded tab
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var hrefAttr = (a.getAttribute('href') || '').trim();
      if (!hrefAttr || hrefAttr.charAt(0) === '#' || hrefAttr.indexOf('javascript:') === 0) return;
      if (a.target === '_blank' || a.hasAttribute('download')) return;

      var resolved;
      try { resolved = new URL(a.href, window.location.href); } catch (_) { return; }
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      if (resolved.origin !== window.location.origin) return;

      var targetFile = (resolved.pathname.split('/').pop() || '').toLowerCase();
      var targetTab = TAB_BY_FILE[targetFile];
      if (targetTab) {
        e.preventDefault();
        safePostToParent({
          type: 'kumon-switch-tab',
          tab: targetTab.id,
          sub: resolved.searchParams.get('tab') || ''
        });
      } else {
        // Non-dock page (e.g. dashboard.html, announcements.html, index.html): open at top level
        e.preventDefault();
        window.top.location.href = resolved.href;
      }
    }, true);

    // 3. Forward live pending profile edits updates to outer dock
    window.addEventListener('kumon-pending-edits-change', function (e) {
      var c = e && e.detail && typeof e.detail.count === 'number' ? e.detail.count : 0;
      safePostToParent({ type: 'kumon-pending-edits-change', count: c });
    });

    // 4. Observe fullscreen modals/lightboxes so outer dock glides cleanly out of the way
    var MODAL_SEL = '.modal:not(.hidden), .tp-modal:not(.hidden), .tp-lightbox:not(.hidden), .modal-overlay:not(.hidden), .os-modal:not(.hidden), .result-modal:not(.hidden)';
    var lastModalOpen = false;
    function checkModalState() {
      var nodes = document.querySelectorAll(MODAL_SEL);
      var open = false;
      for (var i = 0; i < nodes.length; i++) {
        var cs = window.getComputedStyle(nodes[i]);
        if (cs.display !== 'none' && cs.visibility !== 'hidden') {
          open = true;
          break;
        }
      }
      if (open !== lastModalOpen) {
        lastModalOpen = open;
        safePostToParent({ type: 'kumon-modal-state', tab: myTabId, open: open });
      }
    }
    if (typeof MutationObserver !== 'undefined') {
      try {
        var modalTimer = null;
        new MutationObserver(function () {
          if (modalTimer) return;
          modalTimer = setTimeout(function () {
            modalTimer = null;
            checkModalState();
          }, 40);
        }).observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['class', 'style']
        });
      } catch (_) {}
    }

    // 5. Throttled user-activity ping to keep master auto-logout timer alive
    var lastPing = 0;
    function pingActivity() {
      var now = Date.now();
      if (now - lastPing < 15000) return;
      lastPing = now;
      safePostToParent({ type: 'kumon-user-activity' });
    }
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, pingActivity, { passive: true, capture: true });
    });

    // 6. Listen for commands from parent host (instant theme sync, scroll-to-top, subtab jump)
    window.addEventListener('message', function (e) {
      if (window.location.origin !== 'null' && e.origin !== window.location.origin) return;
      var msg = e.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'kumon-sync-theme' && (msg.theme === 'dark' || msg.theme === 'light')) {
        document.documentElement.setAttribute('data-theme', msg.theme);
        document.documentElement.style.colorScheme = msg.theme;
        try {
          window.dispatchEvent(new CustomEvent('kumon-theme-change', {
            detail: { theme: msg.theme, isDark: msg.theme === 'dark' }
          }));
        } catch (_) {}
      } else if (msg.type === 'kumon-scroll-top') {
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
      } else if (msg.type === 'kumon-tab-shown') {
        if (!window.__kumonTabShown) {
          window.__kumonTabShown = true;
          try { window.dispatchEvent(new CustomEvent('kumon-tab-shown')); } catch (_) {}
        }
      } else if (msg.type === 'kumon-open-subtab' && msg.sub === 'approvals') {
        var btn = document.getElementById('tabBtnApprovals');
        if (btn) btn.click();
      }
    });
  }

  /* ===================================================================
     DOCK RENDER & SHARED STATE HELPERS
  =================================================================== */
  function setActiveDockItem(nav, activeTabId) {
    if (!nav) return;
    var items = nav.querySelectorAll('.kmd-item');
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      var tid = el.getAttribute('data-tab-id');
      var tab = TAB_BY_ID[tid];
      var isActive = tid === activeTabId;
      el.classList.toggle('active', isActive);
      if (isActive) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
      if (tab) {
        var wrap = el.querySelector('.kmd-icon-wrap');
        if (wrap) {
          var badge = wrap.querySelector('#kmdProfileBadge');
          wrap.innerHTML = isActive ? tab.svgSolid : tab.svgOutline;
          if (badge) wrap.appendChild(badge);
        }
      }
    }
  }

  function syncPendingBadge(nav, explicitCount) {
    var badge = nav && nav.querySelector('#kmdProfileBadge');
    if (!badge) return;
    var count = 0;
    if (typeof explicitCount === 'number' && !isNaN(explicitCount)) {
      count = Math.max(0, explicitCount);
      try { sessionStorage.setItem(PENDING_EDITS_KEY, String(count)); } catch (_) {}
    } else {
      var live = document.getElementById('heroPendingEditsCount');
      if (live && live.offsetParent !== null && live.textContent) {
        var n = parseInt(live.textContent.trim(), 10);
        if (!isNaN(n) && n > 0) {
          count = n;
          try { sessionStorage.setItem(PENDING_EDITS_KEY, String(n)); } catch (_) {}
        } else {
          try { sessionStorage.setItem(PENDING_EDITS_KEY, '0'); } catch (_) {}
        }
      } else {
        try {
          var cached = parseInt(sessionStorage.getItem(PENDING_EDITS_KEY) || '0', 10);
          if (!isNaN(cached) && cached > 0) count = cached;
        } catch (_) {}
      }
    }

    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.classList.add('visible');
    } else {
      badge.textContent = '';
      badge.classList.remove('visible');
    }
  }

  function syncDockLabelsAndVisibility(nav) {
    if (!nav) return;
    var zh = isZh();
    var disabled = readDisabledTools();
    nav.setAttribute('aria-label', zh ? '主要導覽' : 'Primary navigation');
    var items = nav.querySelectorAll('.kmd-item');
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      var toolId = el.getAttribute('data-tool-id');
      var lbl = el.querySelector('.kmd-label');
      if (lbl) lbl.textContent = zh ? el.getAttribute('data-zh') : el.getAttribute('data-en');
      if (toolId) {
        el.classList.toggle('hidden-tab', !!disabled[toolId]);
      }
    }
    syncPendingBadge(nav);
  }

  /* ===================================================================
     HOST MODE (centers.html — Persistent Keep-Alive Tab Controller)
  =================================================================== */
  function initHostTabShell(nav) {
    var stage = document.createElement('div');
    stage.id = 'kumonTabStage';
    stage.className = 'kumon-tab-stage';
    stage.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(stage, nav);

    var panes = {}; // tabId -> { el, iframe, ready, modalOpen }
    var activeTab = 'home';
    var savedHomeScrollY = 0;
    var prewarmStarted = false;
    var currentLang = isZh() ? 'zh-TW' : 'en';

    function updateDockModalVisibility() {
      var hide = activeTab !== 'home' && panes[activeTab] && panes[activeTab].modalOpen;
      nav.classList.toggle('dock-modal-hidden', !!hide);
    }

    function buildPaneUrl(tabId, subTab) {
      var tab = TAB_BY_ID[tabId];
      if (!tab) return '';
      var qs = 'dock=1';
      if (subTab) qs += '&tab=' + encodeURIComponent(subTab);
      return tab.href + '?' + qs;
    }

    function destroyPane(tabId) {
      var p = panes[tabId];
      if (!p) return;
      if (p.el && p.el.parentNode) p.el.parentNode.removeChild(p.el);
      delete panes[tabId];
      if (activeTab === tabId) switchTab('home', { historyMode: 'replace' });
    }

    function destroyAllPanes() {
      var keys = Object.keys(panes);
      for (var i = 0; i < keys.length; i++) {
        var p = panes[keys[i]];
        if (p && p.el && p.el.parentNode) p.el.parentNode.removeChild(p.el);
        delete panes[keys[i]];
      }
      stage.classList.remove('stage-open');
      document.body.classList.remove('kmd-tab-active');
    }

    function ensurePane(tabId, subTab) {
      if (tabId === 'home' || !TAB_BY_ID[tabId] || isTabDisabled(tabId)) return null;
      if (panes[tabId]) {
        if (subTab) {
          safePostToFrame(panes[tabId].iframe, { type: 'kumon-open-subtab', sub: subTab });
        }
        return panes[tabId];
      }

      var tab = TAB_BY_ID[tabId];
      var paneEl = document.createElement('div');
      paneEl.className = 'kmd-pane';
      paneEl.id = 'kmdPane-' + tabId;
      paneEl.setAttribute('data-pane-tab', tabId);

      var loader = document.createElement('div');
      loader.className = 'kmd-pane-loader';
      loader.innerHTML = '<div class="kmd-pane-spinner"></div><span>' + (isZh() ? tab.zh : tab.en) + '</span>';

      var iframe = document.createElement('iframe');
      iframe.className = 'kmd-pane-frame';
      iframe.title = isZh() ? tab.zh : tab.en;
      iframe.setAttribute('allow', 'geolocation; camera; microphone; clipboard-read; clipboard-write; web-share');
      iframe.setAttribute('loading', 'eager');
      iframe.src = buildPaneUrl(tabId, subTab);

      var rec = { el: paneEl, iframe: iframe, ready: false, modalOpen: false, lang: isZh() ? 'zh-TW' : 'en' };

      iframe.addEventListener('load', function () {
        // Guard against auth redirects or accidental navigation inside the iframe
        try {
          var frameFile = (iframe.contentWindow.location.pathname.split('/').pop() || '').toLowerCase();
          if (frameFile === 'index.html' || frameFile === '') {
            window.location.href = iframe.contentWindow.location.href;
            return;
          }
          if (frameFile === 'centers.html') {
            destroyPane(tabId);
            switchTab('home', { historyMode: 'replace' });
            return;
          }
        } catch (_) {}

        // Sync current theme immediately on load
        var curTheme = document.documentElement.getAttribute('data-theme') || 'light';
        safePostToFrame(iframe, { type: 'kumon-sync-theme', theme: curTheme });
        if (activeTab === tabId) {
          safePostToFrame(iframe, { type: 'kumon-tab-shown', tab: tabId });
        }

        // Fallback ready reveal if child message didn't fire yet
        setTimeout(function () {
          if (!rec.ready) {
            rec.ready = true;
            paneEl.classList.add('ready');
          }
        }, 1200);
      });

      paneEl.appendChild(iframe);
      paneEl.appendChild(loader);
      stage.appendChild(paneEl);
      panes[tabId] = rec;
      return rec;
    }

    function updateUrlHash(tabId, historyMode) {
      if (historyMode === 'none') return;
      var targetHash = tabId === 'home' ? '' : '#tab=' + tabId;
      var newUrl = window.location.pathname + window.location.search + targetHash;
      try {
        if (historyMode === 'push' && window.location.hash !== targetHash) {
          window.history.pushState({ kmdTab: tabId }, '', newUrl);
        } else {
          window.history.replaceState({ kmdTab: tabId }, '', newUrl);
        }
      } catch (_) {}
    }

    function switchTab(tabId, opts) {
      opts = opts || {};
      var subTab = opts.sub || '';
      var historyMode = opts.historyMode || (activeTab === 'home' && tabId !== 'home' ? 'push' : 'replace');

      if (!TAB_BY_ID[tabId] || isTabDisabled(tabId)) {
        tabId = 'home';
      }

      // On desktop (> 900px), navigate normally to standalone page
      if (!isMobileViewport() && tabId !== 'home') {
        var dest = TAB_BY_ID[tabId].href + (subTab ? '?tab=' + encodeURIComponent(subTab) : '');
        window.location.href = dest;
        return;
      }

      // Tapping the already-active tab scrolls smoothly to top (native iOS feel)
      if (tabId === activeTab && !subTab) {
        if (tabId === 'home') {
          try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
        } else if (panes[tabId]) {
          safePostToFrame(panes[tabId].iframe, { type: 'kumon-scroll-top' });
        }
        return;
      }

      // Close Home overlays when switching away
      if (tabId !== 'home') {
        if (activeTab === 'home') {
          savedHomeScrollY = window.scrollY || window.pageYOffset || 0;
        }
        document.body.classList.remove('sidebar-open');
        var notifDd = document.getElementById('leaveNotifDropdown');
        if (notifDd) notifDd.classList.add('hidden');
      }

      var prevTab = activeTab;
      activeTab = tabId;
      setActiveDockItem(nav, activeTab);

      // Update pane visibility
      var keys = Object.keys(panes);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var isTarget = k === activeTab;
        panes[k].el.classList.toggle('active', isTarget);
        if (isTarget) panes[k].el.removeAttribute('inert');
        else panes[k].el.setAttribute('inert', '');
      }

      if (activeTab === 'home') {
        stage.classList.remove('stage-open');
        stage.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('kmd-tab-active');
        if (prevTab !== 'home') {
          window.scrollTo(0, savedHomeScrollY);
        }
      } else {
        var rec = ensurePane(activeTab, subTab);
        if (rec) {
          rec.el.classList.add('active');
          rec.el.removeAttribute('inert');
          safePostToFrame(rec.iframe, { type: 'kumon-tab-shown', tab: activeTab });
        }
        stage.classList.add('stage-open');
        stage.setAttribute('aria-hidden', 'false');
        document.body.classList.add('kmd-tab-active');
      }

      updateDockModalVisibility();
      updateUrlHash(activeTab, historyMode);
    }

    // Intercept dock taps + pointerdown pre-warm
    nav.addEventListener('pointerdown', function (e) {
      if (!isMobileViewport()) return;
      var item = e.target && e.target.closest ? e.target.closest('.kmd-item[data-tab-id]') : null;
      if (!item) return;
      var tid = item.getAttribute('data-tab-id');
      if (tid && tid !== 'home' && !panes[tid]) {
        ensurePane(tid);
      }
    }, { passive: true });

    nav.addEventListener('click', function (e) {
      if (!isMobileViewport()) return;
      var item = e.target && e.target.closest ? e.target.closest('.kmd-item[data-tab-id]') : null;
      if (!item) return;
      e.preventDefault();
      switchTab(item.getAttribute('data-tab-id'));
    });

    // Also intercept clicks on sidebar cards & hero pending link for those 4 docked tabs on mobile!
    document.addEventListener('click', function (e) {
      if (!isMobileViewport()) return;
      if (e.target && e.target.closest && e.target.closest('.tool-card-actions')) return;

      var card = e.target && e.target.closest ? e.target.closest('[data-dock-tab]') : null;
      if (card) {
        var dTab = card.getAttribute('data-dock-tab');
        if (dTab && !isTabDisabled(dTab)) {
          e.preventDefault();
          switchTab(dTab);
          return;
        }
      }

      var pendingLink = e.target && e.target.closest ? e.target.closest('#heroStatPendingLink') : null;
      if (pendingLink && !isTabDisabled('profile')) {
        e.preventDefault();
        switchTab('profile', { sub: 'approvals' });
      }
    });

    // Browser Back / Forward support for #tab=...
    window.addEventListener('popstate', function () {
      if (!isMobileViewport()) return;
      var hashTab = parseHashTab() || 'home';
      switchTab(hashTab, { historyMode: 'none' });
    });

    // Messages from embedded child tabs
    window.addEventListener('message', function (e) {
      if (window.location.origin !== 'null' && e.origin !== window.location.origin) return;
      var msg = e.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'kumon-tab-ready' && msg.tab && panes[msg.tab]) {
        panes[msg.tab].ready = true;
        panes[msg.tab].el.classList.add('ready');
      } else if (msg.type === 'kumon-switch-tab' && msg.tab) {
        switchTab(msg.tab, { sub: msg.sub || '' });
      } else if (msg.type === 'kumon-modal-state' && msg.tab && panes[msg.tab]) {
        panes[msg.tab].modalOpen = !!msg.open;
        updateDockModalVisibility();
      } else if (msg.type === 'kumon-pending-edits-change' && typeof msg.count === 'number') {
        syncPendingBadge(nav, msg.count);
      } else if (msg.type === 'kumon-user-activity') {
        // Keep master idle auto-logout timer alive while user interacts inside a tab
        try { document.dispatchEvent(new Event('mousedown', { bubbles: true })); } catch (_) {}
      }
    });

    // Live Dark Mode propagation to all warm panes in 0ms
    window.addEventListener('kumon-theme-change', function (e) {
      var theme = (e && e.detail && e.detail.theme) || document.documentElement.getAttribute('data-theme') || 'light';
      var keys = Object.keys(panes);
      for (var i = 0; i < keys.length; i++) {
        safePostToFrame(panes[keys[i]].iframe, { type: 'kumon-sync-theme', theme: theme });
      }
    });

    // Live Language change: refresh ONLY warm panes loaded in a different language
    function handleLanguageChange() {
      langSyncedFromDom = true;
      var nextLang = isZh() ? 'zh-TW' : 'en';
      if (nextLang === currentLang) return;
      currentLang = nextLang;
      var keys = Object.keys(panes);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var rec = panes[k];
        if (!rec || rec.lang === nextLang) continue;
        rec.lang = nextLang;
        var lbl = rec.el.querySelector('.kmd-pane-loader span');
        if (lbl && TAB_BY_ID[k]) lbl.textContent = isZh() ? TAB_BY_ID[k].zh : TAB_BY_ID[k].en;
        rec.ready = false;
        rec.el.classList.remove('ready');
        try { rec.iframe.contentWindow.location.reload(); } catch (_) {
          rec.iframe.src = buildPaneUrl(k);
        }
      }
    }

    if (typeof MutationObserver !== 'undefined') {
      try {
        new MutationObserver(handleLanguageChange).observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['lang']
        });
      } catch (_) {}
    }

    // Tear down all warm iframes BEFORE sign-out so child auth listeners never fire logout alerts
    window.addEventListener('kumon-before-logout', destroyAllPanes);
    var logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', destroyAllPanes, true);

    // Master Admin disables a tool -> immediately tear down its warm iframe!
    function teardownDisabledPanes() {
      var disabled = readDisabledTools();
      var keys = Object.keys(panes);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var tab = TAB_BY_ID[k];
        if (tab && tab.toolId && disabled[tab.toolId]) {
          destroyPane(k);
        }
      }
    }
    window.addEventListener('kumon-disabled-tools-change', teardownDisabledPanes);
    window.addEventListener('storage', function (e) {
      if (e.key === DISABLED_CACHE_KEY) teardownDisabledPanes();
    });

    // Viewport resize safety: if resized from mobile (> 900px) while a tab is open, navigate cleanly
    if (window.matchMedia) {
      var mq = window.matchMedia(MOBILE_MQ);
      var onMqChange = function (ev) {
        if (!ev.matches && activeTab !== 'home' && TAB_BY_ID[activeTab]) {
          window.location.href = TAB_BY_ID[activeTab].href;
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', onMqChange);
      else if (mq.addListener) mq.addListener(onMqChange);
    }

    // Staggered background pre-warming of enabled mobile tabs AFTER Home finishes revealing
    function schedulePrewarm() {
      if (prewarmStarted || !isMobileViewport()) return;
      // Respect user data-saver or ultra-slow cellular links
      var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g')) return;
      prewarmStarted = true;

      var order = ['timecard', 'schedule', 'leave', 'profile'];
      var idle = window.requestIdleCallback
        ? function (cb) { return window.requestIdleCallback(cb, { timeout: 900 }); }
        : function (cb) { return setTimeout(cb, 200); };

      order.forEach(function (tabId, i) {
        setTimeout(function () {
          if (!isMobileViewport() || document.hidden) return;
          if (panes[tabId] || isTabDisabled(tabId)) return;
          idle(function () {
            if (!isMobileViewport() || panes[tabId] || isTabDisabled(tabId)) return;
            ensurePane(tabId);
          });
        }, 450 + i * 750);
      });
    }

    function waitForHomeRevealAndPrewarm() {
      if (window.__kumonHomeReady) {
        schedulePrewarm();
        return;
      }
      window.addEventListener('kumon-home-ready', function onReady() {
        window.removeEventListener('kumon-home-ready', onReady);
        schedulePrewarm();
      });
      // Fallback only when centersLoader has already hidden (e.g. cached/offline or static preview)
      var cLoader = document.getElementById('centersLoader');
      if (cLoader && cLoader.classList.contains('hidden')) {
        schedulePrewarm();
        return;
      }
      if (cLoader && typeof MutationObserver !== 'undefined') {
        var obs = new MutationObserver(function () {
          if (cLoader.classList.contains('hidden')) {
            obs.disconnect();
            schedulePrewarm();
          }
        });
        obs.observe(cLoader, { attributes: true, attributeFilter: ['class'] });
      }
    }

    // Honor deep-link hash on arrival (e.g. centers.html#tab=schedule)
    var initialTab = parseHashTab();
    var initialSub = parseHashSubTab();
    if (initialTab && initialTab !== 'home' && isMobileViewport() && !isTabDisabled(initialTab)) {
      switchTab(initialTab, { sub: initialSub || '', historyMode: 'replace' });
    }

    waitForHomeRevealAndPrewarm();

    // Expose tiny debug/control hook on window
    window.KumonMobileShell = {
      switchTab: switchTab,
      getActiveTab: function () { return activeTab; },
      getWarmTabs: function () { return Object.keys(panes); }
    };
  }

  /* ===================================================================
     DIRECT-ENTRY PAGE MODE (standalone timecard / schedule / leave / profile)
     Handoff into centers.html#tab=<target> when switching tabs on mobile!
  =================================================================== */
  function wireStandaloneHandoff(nav, myTabId) {
    nav.addEventListener('click', function (e) {
      if (!isMobileViewport()) return;
      var item = e.target && e.target.closest ? e.target.closest('.kmd-item[data-tab-id]') : null;
      if (!item) return;
      var tid = item.getAttribute('data-tab-id');
      if (!tid) return;
      e.preventDefault();
      if (tid === myTabId) {
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
        return;
      }
      if (tid === 'home') {
        window.location.href = 'centers.html';
      } else {
        window.location.href = 'centers.html#tab=' + encodeURIComponent(tid);
      }
    });
  }

  /* ===================================================================
     BOOTSTRAP
  =================================================================== */
  function mountDock() {
    var file = currentFile();
    var matchedTab = TAB_BY_FILE[file];
    if (!matchedTab) return;

    // Embedded inside centers.html keep-alive tab stage: run child bridge, NO duplicate dock!
    if (matchedTab.id !== 'home' && isEmbeddedInSameOriginShell()) {
      initEmbeddedChild(matchedTab.id);
      return;
    }

    if (document.getElementById('kumonMobileDock')) return;
    document.body.classList.add('has-mobile-dock');

    var nav = document.createElement('nav');
    nav.id = 'kumonMobileDock';
    nav.className = 'kumon-mobile-dock';
    nav.setAttribute('aria-label', isZh() ? '主要導覽' : 'Primary navigation');

    var html = '';
    for (var j = 0; j < TABS.length; j++) {
      var tab = TABS[j];
      var active = tab.id === matchedTab.id;
      var iconSvg = active ? tab.svgSolid : tab.svgOutline;
      var badgeHtml = tab.id === 'profile' ? '<span id="kmdProfileBadge" class="kmd-badge"></span>' : '';
      html +=
        '<a class="kmd-item' + (active ? ' active' : '') + '"' +
        ' href="' + tab.href + '"' +
        ' data-tab-id="' + tab.id + '"' +
        (tab.toolId ? ' data-tool-id="' + tab.toolId + '"' : '') +
        ' data-en="' + tab.en + '"' +
        ' data-zh="' + tab.zh + '"' +
        (active ? ' aria-current="page"' : '') + '>' +
          '<span class="kmd-icon-wrap">' + iconSvg + badgeHtml + '</span>' +
          '<span class="kmd-label">' + (isZh() ? tab.zh : tab.en) + '</span>' +
        '</a>';
    }
    nav.innerHTML = html;
    document.body.appendChild(nav);
    syncDockLabelsAndVisibility(nav);

    // Watch <html lang> changes (i18n switch) & #heroPendingEditsCount
    if (typeof MutationObserver !== 'undefined') {
      try {
        new MutationObserver(function () {
          langSyncedFromDom = true;
          syncDockLabelsAndVisibility(nav);
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

        var pendingEl = document.getElementById('heroPendingEditsCount');
        if (pendingEl) {
          new MutationObserver(function () {
            syncPendingBadge(nav);
          }).observe(pendingEl, { childList: true, characterData: true, subtree: true });
        }
      } catch (_) {}
    }

    window.addEventListener('kumon-disabled-tools-change', function () { syncDockLabelsAndVisibility(nav); });
    window.addEventListener('kumon-pending-edits-change', function (e) {
      var c = e && e.detail && typeof e.detail.count === 'number' ? e.detail.count : undefined;
      syncPendingBadge(nav, c);
    });
    window.addEventListener('storage', function (e) {
      if (e.key === DISABLED_CACHE_KEY || e.key === 'kumonLanguage') syncDockLabelsAndVisibility(nav);
    });

    if (matchedTab.id === 'home') {
      initHostTabShell(nav);
    } else {
      wireStandaloneHandoff(nav, matchedTab.id);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountDock);
  } else {
    mountDock();
  }
})();
