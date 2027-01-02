/* =========================================================
   KUMON DB — ZERO-FLASH THEME ENGINE (Light / Dark Mode)
   - Automatically follows device/OS dark mode settings
     (prefers-color-scheme) live and across page loads.
   - Renders the manual toggle button ONLY on centers.html.
   - Manual toggle overrides the current OS mode across all
     pages until toggled back or until the device's own
     OS appearance setting changes.
========================================================= */
(function () {
  'use strict';

  var STORAGE_KEY = 'kumon_theme';
  var STORAGE_OS_KEY = 'kumon_theme_os';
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

  function getSystemTheme() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch (_) {}
    return 'light';
  }

  function clearStoredOverride() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_OS_KEY);
    } catch (_) {}
  }

  function readActiveOverride(systemTheme) {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      var savedOs = window.localStorage.getItem(STORAGE_OS_KEY);
      if ((val === 'dark' || val === 'light') && savedOs === systemTheme) {
        return val;
      }
      // Device setting changed since last override (or legacy key): clear stale override so OS setting wins automatically
      if (val !== null || savedOs !== null) {
        clearStoredOverride();
      }
    } catch (_) {}
    return null;
  }

  function resolveTheme() {
    var sys = getSystemTheme();
    return readActiveOverride(sys) || sys;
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

  function applyTheme(theme, persistMode, emit) {
    var normalized = theme === 'dark' ? 'dark' : 'light';
    root.setAttribute('data-theme', normalized);
    root.style.colorScheme = normalized;

    if (persistMode === 'user') {
      var sys = getSystemTheme();
      if (normalized === sys) {
        // Matches device setting again -> return cleanly to automatic device-following mode
        clearStoredOverride();
      } else {
        try {
          window.localStorage.setItem(STORAGE_KEY, normalized);
          window.localStorage.setItem(STORAGE_OS_KEY, sys);
        } catch (_) {}
      }
    } else if (persistMode === 'system') {
      clearStoredOverride();
    }

    updateThemeColorMeta(normalized);
    syncToggleButtons(normalized);

    if (emit) {
      try {
        window.dispatchEvent(new CustomEvent('kumon-theme-change', {
          detail: { theme: normalized, isDark: normalized === 'dark' }
        }));
      } catch (_) {}
    }
  }

  // Apply synchronously BEFORE first paint
  var initialTheme = resolveTheme();
  root.setAttribute('data-theme', initialTheme);
  root.style.colorScheme = initialTheme;

  // Prevent pre-module flash on guarded Center Tool pages (e.g. timecard.html) before auth.js verifies
  var GUARDED_FILES = {
    'employees.html': 1, 'teacher-profiles.html': 1, 'todo.html': 1, 'calendar.html': 1,
    'center-management.html': 1, 'all-center-students.html': 1, 'employee-activity-log.html': 1, 'qr-generator.html': 1,
    'timecard.html': 1, 'employee-schedule.html': 1, 'leave.html': 1, 'announcements.html': 1,
    'payslip.html': 1, 'ashr.html': 1, 'ashr-present.html': 1, 'eventschedule.html': 1,
    'booth-games.html': 1
  };
  try {
    var curFile = (window.location.pathname.split('/').pop() || '').toLowerCase();
    if (GUARDED_FILES[curFile] && window.location.protocol !== 'file:') {
      root.classList.add('kumon-tool-verifying');
      var preStyle = document.createElement('style');
      preStyle.id = 'kumonPreVerifyStyle';
      preStyle.textContent =
        'html.kumon-tool-verifying,html.kumon-tool-verifying *{transition:none!important}' +
        'html.kumon-tool-verifying body>*:not(#kumonToolDisabledOverlay):not(#kumonToolVerifyOverlay):not(#page-loader):not(.page-loader):not(.payslip-loader){visibility:hidden!important;opacity:0!important;pointer-events:none!important}';
      (document.head || root).appendChild(preStyle);
      setTimeout(function () {
        if (!root.classList.contains('kumon-tool-locked')) {
          root.classList.remove('kumon-tool-verifying');
          var s = document.getElementById('kumonPreVerifyStyle');
          if (s) s.remove();
          var ov = document.getElementById('kumonToolVerifyOverlay');
          if (ov) ov.remove();
        }
      }, 4500);
    }
  } catch (_) {}

  function createToggleButton() {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'themeToggleBtn';
    btn.className = 'theme-toggle-btn hdr-theme-btn';
    var theme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    var label = getLabel(theme);
    btn.innerHTML = theme === 'dark' ? SUN_SVG : MOON_SVG;
    btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next, 'user', true);
    });
    return btn;
  }

  // Mount the manual toggle button ONLY on centers.html
  function mountCentersToggleOnly() {
    updateThemeColorMeta(root.getAttribute('data-theme') || 'light');

    if (document.getElementById('themeToggleBtn')) {
      syncToggleButtons(root.getAttribute('data-theme') || 'light');
      return;
    }

    var centersHeader = document.querySelector('body > header');
    if (!centersHeader) return;
    var notifAndLang = centersHeader.querySelector(':scope > nav > .notif-and-lang');
    var leaveNotifBtn = notifAndLang && notifAndLang.querySelector('#leaveNotifBtn');
    var langSwitch = notifAndLang && notifAndLang.querySelector('#languageSwitch');
    if (!notifAndLang || !leaveNotifBtn || !langSwitch) return;

    notifAndLang.insertBefore(createToggleButton(), langSwitch);
  }

  function watchLangAttribute() {
    if (typeof MutationObserver === 'undefined') return;
    try {
      var obs = new MutationObserver(function () {
        syncToggleButtons(root.getAttribute('data-theme') || 'light');
      });
      obs.observe(root, { attributes: true, attributeFilter: ['lang'] });
    } catch (_) {}
  }

  // Cross-tab live synchronization when toggled on centers.html
  window.addEventListener('storage', function (e) {
    if (e.key !== STORAGE_KEY && e.key !== STORAGE_OS_KEY) return;
    applyTheme(resolveTheme(), false, true);
  });

  // Always follow device/OS dark-mode setting changes automatically in real time
  try {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onMediaChange = function (e) {
      applyTheme(e.matches ? 'dark' : 'light', 'system', true);
    };
    if (mq.addEventListener) mq.addEventListener('change', onMediaChange);
    else if (mq.addListener) mq.addListener(onMediaChange);
  } catch (_) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      mountCentersToggleOnly();
      watchLangAttribute();
    });
  } else {
    mountCentersToggleOnly();
    watchLangAttribute();
  }

  window.KumonTheme = {
    get: function () { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; },
    isDark: function () { return root.getAttribute('data-theme') === 'dark'; },
    set: function (theme) { applyTheme(theme, 'user', true); },
    followSystem: function () { applyTheme(getSystemTheme(), 'system', true); },
    toggle: function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next, 'user', true);
      return next;
    }
  };
})();
