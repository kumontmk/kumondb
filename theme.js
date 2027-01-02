/* =========================================================
   KUMON DB — ZERO-FLASH THEME ENGINE (Light / Dark Mode)
   Loaded synchronously in <head> before CSS paints so there
   is zero flash of unstyled content on page load or reload.
========================================================= */
(function () {
  'use strict';

  var STORAGE_KEY = 'kumon_theme';
  var DARK_THEME_COLOR = '#0d1a2e';
  var root = document.documentElement;

  var SUN_SVG =
    '<svg class="theme-icon theme-icon-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4.5"></circle>' +
    '<line x1="12" y1="2.5" x2="12" y2="5"></line>' +
    '<line x1="12" y1="19" x2="12" y2="21.5"></line>' +
    '<line x1="4.93" y1="4.93" x2="6.7" y2="6.7"></line>' +
    '<line x1="17.3" y1="17.3" x2="19.07" y2="19.07"></line>' +
    '<line x1="2.5" y1="12" x2="5" y2="12"></line>' +
    '<line x1="19" y1="12" x2="21.5" y2="12"></line>' +
    '<line x1="4.93" y1="19.07" x2="6.7" y2="17.3"></line>' +
    '<line x1="17.3" y1="6.7" x2="19.07" y2="4.93"></line>' +
    '</svg>';

  var MOON_SVG =
    '<svg class="theme-icon theme-icon-moon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>' +
    '</svg>';

  function readStoredTheme() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      if (val === 'dark' || val === 'light') return val;
    } catch (_) {}
    return null;
  }

  function getSystemTheme() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch (_) {}
    return 'light';
  }

  function resolveInitialTheme() {
    return readStoredTheme() || getSystemTheme();
  }

  function updateThemeColorMeta(theme) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    if (!meta.dataset.lightThemeColor) {
      meta.dataset.lightThemeColor = meta.getAttribute('content') || '#62bee8';
    }
    meta.setAttribute('content', theme === 'dark' ? DARK_THEME_COLOR : meta.dataset.lightThemeColor);
  }

  function getLabel(theme) {
    var lang = (root.getAttribute('lang') || '').toLowerCase();
    var isZh = lang.indexOf('zh') === 0;
    if (theme === 'dark') {
      return isZh ? '切換至淺色模式' : 'Switch to light mode';
    }
    return isZh ? '切換至深色模式' : 'Switch to dark mode';
  }

  function syncToggleButtons(theme) {
    var btns = document.querySelectorAll('.theme-toggle-btn');
    var label = getLabel(theme);
    var isDark = theme === 'dark';
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      btn.innerHTML = isDark ? SUN_SVG : MOON_SVG;
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }

  function applyTheme(theme, persist, emit) {
    var normalized = theme === 'dark' ? 'dark' : 'light';
    root.setAttribute('data-theme', normalized);
    root.style.colorScheme = normalized;

    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, normalized);
      } catch (_) {}
    }

    updateThemeColorMeta(normalized);
    syncToggleButtons(normalized);

    if (emit) {
      try {
        window.dispatchEvent(new CustomEvent('kumon-theme-change', { detail: { theme: normalized, isDark: normalized === 'dark' } }));
      } catch (_) {}
    }
  }

  // Apply synchronously BEFORE first paint
  var currentTheme = resolveInitialTheme();
  root.setAttribute('data-theme', currentTheme);
  root.style.colorScheme = currentTheme;

  function createToggleButton(extraClass) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle-btn' + (extraClass ? ' ' + extraClass : '');
    var theme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    var label = getLabel(theme);
    btn.innerHTML = theme === 'dark' ? SUN_SVG : MOON_SVG;
    btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next, true, true);
    });
    return btn;
  }

  function mountToggles() {
    updateThemeColorMeta(root.getAttribute('data-theme') || 'light');

    // Don't double-mount if already mounted
    if (document.querySelector('.theme-toggle-btn')) {
      syncToggleButtons(root.getAttribute('data-theme') || 'light');
      return;
    }

    // 1. Login page (index.html)
    var loginLangBar = document.querySelector('.login-lang-bar');
    if (loginLangBar) {
      var loginBtn = createToggleButton('login-theme-btn');
      loginLangBar.insertBefore(loginBtn, loginLangBar.firstChild);
      return;
    }

    // 2. Student portal (student.html) — mount in both login topbar and app header
    var studentLoginBar = document.querySelector('#loginView .login-topbar');
    var studentAppRight = document.querySelector('header.app-header .app-header-right');
    if (studentLoginBar || studentAppRight) {
      if (studentLoginBar) {
        studentLoginBar.appendChild(createToggleButton('student-login-theme-btn'));
      }
      if (studentAppRight) {
        var logoutBtn = studentAppRight.querySelector('#logoutBtn');
        var stuBtn = createToggleButton('hdr-chip student-hdr-theme-btn');
        if (logoutBtn) studentAppRight.insertBefore(stuBtn, logoutBtn);
        else studentAppRight.appendChild(stuBtn);
      }
      return;
    }

    // 3. Public standalone headers (ashr-invite, parent-request, inquiry-form, booth-register)
    var publicHeader = document.querySelector('header.invite-header, header.pr-header, header.topbar, header.pub-header');
    if (publicHeader) {
      var langCtrl = publicHeader.querySelector('#langToggle, .lang-toggle, .lang-btn');
      var pubBtn = createToggleButton('public-theme-btn');
      if (langCtrl && langCtrl.parentNode === publicHeader) {
        var wrap = document.createElement('div');
        wrap.className = 'pub-header-controls';
        publicHeader.insertBefore(wrap, langCtrl);
        wrap.appendChild(pubBtn);
        wrap.appendChild(langCtrl);
      } else {
        publicHeader.appendChild(pubBtn);
      }
      return;
    }

    // 4. Admin headers (all 35 admin pages)
    var adminHeader = document.querySelector(
      'body > header:not(.invite-header):not(.pub-header):not(.pr-header):not(.topbar):not(.app-header),' +
      '#mainContent > header,' +
      '#appShell > header'
    );
    if (!adminHeader) return;

    // 4a. Centers main header (has > nav > .notif-and-lang)
    var centersNotifLang = adminHeader.querySelector(':scope > nav > .notif-and-lang');
    if (centersNotifLang) {
      var langSwitch = centersNotifLang.querySelector('#languageSwitch');
      var cBtn = createToggleButton('hdr-theme-btn');
      if (langSwitch) centersNotifLang.insertBefore(cBtn, langSwitch);
      else centersNotifLang.appendChild(cBtn);
      return;
    }

    // 4b. Todo header (has .header-right.notif-and-lang with single bell)
    var todoRight = adminHeader.querySelector(':scope > .header-right.notif-and-lang');
    if (todoRight) {
      todoRight.insertBefore(createToggleButton('hdr-theme-btn'), todoRight.firstChild);
      return;
    }

    // 4c. ASHR / ASHR Presenter (has > nav > label) — place toggle on Row 1 (mobile) / far right (desktop)
    var ashrNav = adminHeader.querySelector(':scope > nav');
    if (ashrNav && ashrNav.querySelector(':scope > label')) {
      adminHeader.insertBefore(createToggleButton('hdr-theme-btn hdr-theme-row1'), ashrNav);
      return;
    }

    // 4d. Multi-control right groups (audio-manager, qr-generator, center-stats) or status-chip (follow-up-reports)
    var rightGroup = adminHeader.querySelector(':scope > .header-right, :scope > .header-actions, :scope > .status-chip');
    if (rightGroup) {
      adminHeader.insertBefore(createToggleButton('hdr-theme-btn hdr-theme-row1'), rightGroup);
      return;
    }

    // 4e. Standard 2-item admin pages (back + title)
    adminHeader.appendChild(createToggleButton('hdr-theme-btn hdr-theme-end'));
  }

  // Re-sync accessible tooltips if <html lang="..."> changes via i18n
  function watchLangAttribute() {
    if (typeof MutationObserver === 'undefined') return;
    try {
      var obs = new MutationObserver(function () {
        syncToggleButtons(root.getAttribute('data-theme') || 'light');
      });
      obs.observe(root, { attributes: true, attributeFilter: ['lang'] });
    } catch (_) {}
  }

  // Cross-tab live synchronization
  window.addEventListener('storage', function (e) {
    if (e.key !== STORAGE_KEY) return;
    var next = e.newValue === 'dark' || e.newValue === 'light' ? e.newValue : getSystemTheme();
    applyTheme(next, false, true);
  });

  // Follow OS theme changes live if user hasn't manually pinned a theme
  try {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onMediaChange = function (e) {
      if (!readStoredTheme()) {
        applyTheme(e.matches ? 'dark' : 'light', false, true);
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', onMediaChange);
    else if (mq.addListener) mq.addListener(onMediaChange);
  } catch (_) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      mountToggles();
      watchLangAttribute();
    });
  } else {
    mountToggles();
    watchLangAttribute();
  }

  window.KumonTheme = {
    get: function () { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; },
    isDark: function () { return root.getAttribute('data-theme') === 'dark'; },
    set: function (theme) { applyTheme(theme, true, true); },
    toggle: function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next, true, true);
      return next;
    }
  };
})();
