// timecard.js
import { db, logout, requireAuth, getCentersMeta } from './auth.js';
import { ref, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

// 🌐 Safe i18n boot (No top-level await, prevents old iOS parse deaths)
let t = (key, opts) => (typeof opts === 'string' ? opts : key);
const i18nBoot = (async () => {
  try {
    const mod = await Promise.race([
      import('./timecard-i18n.js'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('i18n timeout')), 2500))
    ]);
    t = mod.t;
    await Promise.race([
      Promise.resolve(mod.i18nReady).catch(() => {}),
      new Promise(res => setTimeout(res, 1500))
    ]);
    
    // 🛡️ Only re-render if the app has fully booted (prevents "Cannot access before initialization" errors)
    if (window.__TC_BOOTED) {
      if (typeof renderTimecardTable === 'function') renderTimecardTable();
      if (typeof updateTapButton === 'function') updateTapButton();
      if (typeof updateAdminStatusLine === 'function') updateAdminStatusLine();
    }
  } catch (err) {
    console.warn('⚠️ i18n unavailable, using fallback strings:', err);
  }
})();
const bootStart = Date.now();
if (!requireAuth()) throw new Error("Auth required");

const auth = getAuth();
const logoutBtn = document.getElementById('logoutBtn');
if (logoutBtn) logoutBtn.addEventListener('click', logout);

const CENTERS = [
  { name: "Kumon Taipa Mei Keng", lat: 22.15680419404832, lng: 113.55310261763758 },
  { name: "Kumon Taipa Pac Tat", lat: 22.15864298997591, lng: 113.54896029627456 },
  { name: "Kumon Champs", lat: 22.202188413699155, lng: 113.54954818278166 },
  { name: "Kumon Tap Siac", lat: 22.19974168219132, lng: 113.54570239996973 }
];
const MAX_DIST_KM = 0.07; // 70 meters

let employees = {};
let firebaseCenters = {};
let currentDayLogs = {};
let timecardUnsubscribe = null;
let html5QrCode = null;
let isScanning = false;
let lastScannedCode = '';
let lastScanTimestamp = 0;
const SCAN_COOLDOWN_MS = 3000;
let currentEmployeeId = null;
let currentEmployeeData = null;
let hasFullAccess = false;
let nfcAbortController = null;
let authInitialized = false;
let timecardEditModal = null;


// ==========================================
// 🚀 LOCAL CACHE FOR INSTANT STARTUP
// ==========================================
const CACHE_EMP_PREFIX = 'tc_emp_';
const CACHE_LOGS_PREFIX = 'tc_logs_';
let isDataReady = false;

let employeesLoaded = false;
let timecardLoading = true;
let timecardLoadError = null;
let activeTimecardKey = null;

// 🛡️ Safe storage wrappers (prevents QuotaExceeded crashes on old iOS Private mode)
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
function ssRemove(k) { try { sessionStorage.removeItem(k); } catch (e) {} }

function getAuthUid() {
  if (auth.currentUser?.uid) return auth.currentUser.uid;
  try {
    const stored = ssGet('kumonUser');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.uid) return parsed.uid;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function cacheEmployee(dbKey, data) {
    const uid = getAuthUid();
    if (uid) lsSet(CACHE_EMP_PREFIX + uid, JSON.stringify({ dbKey, data }));
}

function getCachedEmployee() {
    const uid = getAuthUid();
    if (!uid) return null;
    const raw = lsGet(CACHE_EMP_PREFIX + uid);
    return raw ? JSON.parse(raw) : null;
}

function cacheUserLogs(empId, date, logs) {
    const uid = getAuthUid();
    if (uid) lsSet(CACHE_LOGS_PREFIX + uid + '_' + date, JSON.stringify(logs));
}

function getCachedUserLogs(date) {
    const uid = getAuthUid();
    if (!uid) return null;
    const raw = lsGet(CACHE_LOGS_PREFIX + uid + '_' + date);
    return raw ? JSON.parse(raw) : null;
}

// 📅 TODAY-ONLY RULE
function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isTodaySelected() {
  return !!datePicker && datePicker.value === getTodayStr();
}

const datePicker = document.getElementById('datePicker');
const searchInput = document.getElementById('searchInput');
const posFilter = document.getElementById('positionFilter');
const startScanBtn = document.getElementById('startScanBtn');
const startNfcBtn = document.getElementById('startNfcBtn');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const tapLogBtn = document.getElementById('tapLogBtn');
const tapLogLabel = document.getElementById('tapLogLabel');
const scanModal = document.getElementById('scanModal');
const closeScanBtn = document.getElementById('closeScan');
const stopScanBtn = document.getElementById('stopScanBtn');
const tapHint = document.querySelector('.tap-button-hint');

// ==========================================
// 🛠️ MASTER ADMIN MODE (kumonchamps ONLY)
// ==========================================
let isMasterAdmin = false;
const adminClockPanel = document.getElementById('adminClockPanel');
const adminEmpSelect = document.getElementById('adminEmpSelect');
const adminCenterSelect = document.getElementById('adminCenterSelect');
const adminStatusLine = document.getElementById('adminStatusLine');
const adminClockInBtn = document.getElementById('adminClockInBtn');
const adminClockOutBtn = document.getElementById('adminClockOutBtn');

const adminEmpSearch = document.getElementById('adminEmpSearch');
const adminEmpResults = document.getElementById('adminEmpResults');
const adminEmpId = document.getElementById('adminEmpId');

let adminSelectedEmployeeId = '';
let adminEmployeeList = [];

function applyAdminMode() {
  const tapWrapper = tapLogBtn ? tapLogBtn.closest('.tap-button-wrapper') : null;
  if (isMasterAdmin) {
    if (tapWrapper) tapWrapper.style.display = 'none';   // hide Tap to Log In/Out
    if (startNfcBtn) startNfcBtn.style.display = 'none'; // hide Tap NFC
    if (adminClockPanel) adminClockPanel.classList.remove('hidden');
    populateAdminSelects();
    updateAdminStatusLine();
  } else {
    if (tapWrapper) tapWrapper.style.display = '';
    if (startNfcBtn) startNfcBtn.style.display = '';
    if (adminClockPanel) adminClockPanel.classList.add('hidden');
  }
}

function isEmployeeActive(emp) {
  if (!emp) return false;

  // Your employees.js inactive flag:
  // employees/${uid}/isDisabled = true
  if (emp.isDisabled === true) return false;

  // Safety in case the value is stored as a string.
  if (String(emp.isDisabled).trim().toLowerCase() === 'true') return false;

  // Optional compatibility if you later use other inactive flags.
  // Based on your current employees.js code, isDisabled is the main one.
  if (emp.active === false) return false;
  if (emp.isActive === false) return false;

  const status = String(emp.status || '').trim().toLowerCase();
  if ([
    'inactive',
    'disabled',
    'terminated',
    'resigned',
    'left',
    'archived'
  ].includes(status)) {
    return false;
  }

  // If no inactive flag exists, treat employee as active.
  return true;
}

function empDisplayName(emp, fallback = '') {
  return String(emp?.displayName || '').trim() || emp?.englishName || emp?.chineseName || fallback;
}

function formatAdminEmployeeLabel(emp) {
  const positions = Array.isArray(emp.positions)
    ? emp.positions.join(', ')
    : (emp.position || '');

  return `${empDisplayName(emp, '-')}${emp.chineseName ? ' (' + emp.chineseName + ')' : ''} — ${positions || getI18nText('timecard.employee', 'Employee')}`;
}

function getAdminEmployeeSearchText(emp) {
  const positions = Array.isArray(emp.positions)
    ? emp.positions.join(' ')
    : (emp.position || '');

  return [
    emp.displayName,
    emp.englishName,
    emp.chineseName,
    emp.email,
    positions,
    emp.center,
    emp.branch,
    emp.location,
    emp.centerName
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function getAdminSelectedEmployeeId() {
  return adminSelectedEmployeeId || (adminEmpId ? adminEmpId.value : '');
}

function setAdminSelectedEmployeeId(empId) {
  adminSelectedEmployeeId = empId || '';

  if (adminEmpId) {
    adminEmpId.value = adminSelectedEmployeeId;
  }

  if (adminEmpSearch) {
    if (adminSelectedEmployeeId && employees[adminSelectedEmployeeId]) {
      adminEmpSearch.value = formatAdminEmployeeLabel(employees[adminSelectedEmployeeId]);
    } else {
      adminEmpSearch.value = '';
    }
  }

  hideAdminEmployeeResults();
  updateAdminStatusLine();
}

function hideAdminEmployeeResults() {
  if (adminEmpResults) {
    adminEmpResults.classList.add('hidden');
  }
}

function renderAdminEmployeeResults(filterText = '') {
  if (!adminEmpResults) return;

  const q = String(filterText || '').trim().toLowerCase();

  const matches = adminEmployeeList.filter(([id, emp]) => {
    if (!q) return true;
    return getAdminEmployeeSearchText(emp).includes(q);
  });

  adminEmpResults.innerHTML = '';

  if (!matches.length) {
    const empty = document.createElement('div');
    empty.className = 'admin-search-option disabled';
    empty.textContent = getI18nText('timecard.noActiveEmployees', 'No active employees found');
    adminEmpResults.appendChild(empty);
  } else {
    matches.slice(0, 50).forEach(([id, emp]) => {
      const option = document.createElement('div');
      option.className = 'admin-search-option';
      option.textContent = formatAdminEmployeeLabel(emp);

      option.addEventListener('mousedown', (e) => {
        e.preventDefault();
        setAdminSelectedEmployeeId(id);
      });

      adminEmpResults.appendChild(option);
    });
  }

  adminEmpResults.classList.remove('hidden');
}

function populateAdminSelects() {
  adminEmployeeList = Object.entries(employees || {})
    .filter(([id, emp]) => isEmployeeActive(emp))
    .sort((a, b) => {
      return empDisplayName(a[1]).localeCompare(empDisplayName(b[1]));
    });

  const currentlySelected = getAdminSelectedEmployeeId();

  if (
    currentlySelected &&
    (!employees[currentlySelected] || !isEmployeeActive(employees[currentlySelected]))
  ) {
    setAdminSelectedEmployeeId('');
  } else if (currentlySelected) {
    setAdminSelectedEmployeeId(currentlySelected);
  }

  if (adminCenterSelect && adminCenterSelect.options.length === 0) {
    CENTERS.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      adminCenterSelect.appendChild(opt);
    });
  }
}

function updateAdminStatusLine() {
    if (!isMasterAdmin) return;

    const empId = getAdminSelectedEmployeeId() || null;
    const date = datePicker ? datePicker.value : '';

    const loading = !employeesLoaded || timecardLoading;
    const blocked = loading || !!timecardLoadError;

    const loadingMsg = getI18nText(
        'timecard.loadingRecords',
        'Loading attendance records...'
    );

    const errorMsg = getI18nText(
        'timecard.failedToLoadRecords',
        'Failed to load attendance records.'
    );

    let lastType = null;

    if (empId) {
        const logs = (currentDayLogs[empId] && currentDayLogs[empId].logs) || [];

        if (logs.length > 0) {
            const sorted = [...logs].sort((a, b) => a.time.localeCompare(b.time));
            const last = sorted[sorted.length - 1];
            lastType = last.type;

            if (adminStatusLine) {
                const stLbl = last.type === 'in'
                    ? getI18nText('timecard.in', 'IN')
                    : getI18nText('timecard.out', 'OUT');
                adminStatusLine.textContent = t('timecard.adminStatusLast', {
                    date,
                    status: stLbl,
                    time: last.time,
                    location: last.location || '-'
                });
            }

        } else if (loading) {
            if (adminStatusLine) {
                adminStatusLine.textContent = `📅 ${date} — ${loadingMsg}`;
            }

        } else if (timecardLoadError) {
            if (adminStatusLine) {
                adminStatusLine.textContent = `📅 ${date} — ${errorMsg}`;
            }

        } else {
            if (adminStatusLine) {
                adminStatusLine.textContent = t('timecard.adminStatusNoLogs', { date });
            }
        }

    } else {
        if (loading) {
            if (adminStatusLine) {
                adminStatusLine.textContent = loadingMsg;
            }

        } else if (timecardLoadError) {
            if (adminStatusLine) {
                adminStatusLine.textContent = errorMsg;
            }

        } else {
            if (adminStatusLine) {
                adminStatusLine.textContent = '—';
            }
        }
    }

    const isIn = lastType === 'in';

    if (adminClockInBtn) {
        adminClockInBtn.disabled = blocked || !empId || isIn;
    }

    if (adminClockOutBtn) {
        adminClockOutBtn.disabled = blocked || !empId || !isIn;
    }
}

async function adminSaveAttendance(empId, locationName, type) {
  try {
    const date = datePicker.value;
    const tcRef = ref(db, `timecards/${date}/${empId}`);
    const snap = await get(tcRef);
    const current = snap.val() || { logs: [] };
    const now = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    // 📍 CONTINUITY: clocking IN at a center while an OFF-SITE IN is still open
    // → auto-close the off-site shift 1 minute earlier (same rule as tap flow).
    const lastLog = current.logs.length ? current.logs[current.logs.length - 1] : null;
    let autoOutLog = null;
    if (type === 'in' && lastLog && lastLog.type === 'in' && String(lastLog.location || '').toLowerCase() === 'off-site') {
      const nowMins = timeToMinutes(now);
      autoOutLog = { type: 'out', time: minutesToTime(Math.max(0, nowMins - 1)), location: lastLog.location, autoGenerated: true };
    }
    const newLogs = [...current.logs];
    if (autoOutLog) newLogs.push(autoOutLog);
    newLogs.push({ type, time: now, location: locationName, byAdmin: true });
    currentDayLogs[empId] = { logs: newLogs };
    renderTimecardTable();
    updateAdminStatusLine();
    await update(tcRef, { logs: newLogs });
    const empName = employees[empId] ? empDisplayName(employees[empId], empId) : empId;
    const statusText = type === 'in' ? getI18nText('timecard.in', 'IN') : getI18nText('timecard.out', 'OUT');
    let msg = t('timecard.adminClockSuccess', { name: empName, status: statusText, location: locationName, time: now });
    if (autoOutLog) msg += t('timecard.adminAutoOutOffsite', { time: autoOutLog.time });
    showResultModal(true, msg);
  } catch (err) {
    console.error('💥 Admin attendance update failed:', err);
    showResultModal(false, `${t('timecard.failedToSave')}${err.message}`);
  }
}

if (adminEmpSearch) {
  adminEmpSearch.addEventListener('input', () => {
    // Clear selection while typing so admin must choose a valid result.
    adminSelectedEmployeeId = '';

    if (adminEmpId) {
      adminEmpId.value = '';
    }

    renderAdminEmployeeResults(adminEmpSearch.value);
    updateAdminStatusLine();
  });

  adminEmpSearch.addEventListener('focus', () => {
    adminEmpSearch.select();
    renderAdminEmployeeResults('');
  });

  adminEmpSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();

      const firstResult = adminEmpResults
        ? adminEmpResults.querySelector('.admin-search-option:not(.disabled)')
        : null;

      if (firstResult) {
        firstResult.dispatchEvent(new MouseEvent('mousedown'));
      }
    }
  });
}

document.addEventListener('click', (e) => {
  if (adminEmpResults && !e.target.closest('.admin-search-wrapper')) {
    hideAdminEmployeeResults();
  }
});

if (adminClockInBtn) adminClockInBtn.addEventListener('click', async () => {
  if (!isMasterAdmin) return;
  adminClockInBtn.disabled = true;
  adminClockOutBtn.disabled = true;
  try { await adminSaveAttendance(getAdminSelectedEmployeeId(), adminCenterSelect.value, 'in'); }
  finally { updateAdminStatusLine(); } // restores the CORRECT enabled/disabled state
});
if (adminClockOutBtn) adminClockOutBtn.addEventListener('click', async () => {
  if (!isMasterAdmin) return;
  adminClockInBtn.disabled = true;
  adminClockOutBtn.disabled = true;
  try { await adminSaveAttendance(getAdminSelectedEmployeeId(), adminCenterSelect.value, 'out'); }
  finally { updateAdminStatusLine(); }
});

function hydrateFromCache() {
  const cached = getCachedEmployee();
  if (cached && cached.dbKey && cached.data) {
    currentEmployeeId = cached.dbKey;
    currentEmployeeData = cached.data;

    if (!employees[currentEmployeeId]) employees[currentEmployeeId] = cached.data;

    const getPositions = (emp) => Array.isArray(emp.positions) ? emp.positions : (emp.position ? [emp.position] : []);
    const userPositions = getPositions(currentEmployeeData).map(p => p.trim().toLowerCase());
    const isManagerOrAdmin = userPositions.includes('manager') || userPositions.includes('master admin');
    const centerStr = (currentEmployeeData.center || currentEmployeeData.branch || currentEmployeeData.location || currentEmployeeData.centerName || '').toLowerCase();
    hasFullAccess = isManagerOrAdmin || centerStr.includes('champs');

    applyControlVisibility();
    applyViewMode();
  }

  // 🚨 FIX: Use local time instead of UTC to prevent timezone bugs
  const date = (datePicker && datePicker.value) ? datePicker.value : getTodayStr();
  if (currentEmployeeId) {
    const cachedLogs = getCachedUserLogs(date);
    if (cachedLogs) currentDayLogs[currentEmployeeId] = { logs: cachedLogs };
    renderTimecardTable();
    updateTapButton();
    setDataReady(); 
  }
}

function setDataReady() {
    if (isDataReady) return;
    isDataReady = true;
    if (tapLogBtn) tapLogBtn.classList.remove('is-loading');
}

// 🐕 Watchdog: never leave the tap button spinning forever on old iOS
function startBootWatchdog() {
  setTimeout(() => {
    if (!isDataReady) {
      console.warn('⚠️ Boot watchdog: forcing UI ready state');
      setDataReady();
    }
    if (!employeesLoaded) {
      loadEmployees(); // one retry
      setTimeout(() => {
        if (!employeesLoaded) {
          showResultModal(false, getI18nText('timecard.couldNotLoadEmployees', '⚠️ Could not load employee data. Check connection and refresh.'));
        }
      }, 8000);
    }
  }, 6000);
}

// 🩺 On-device diagnostics: shows boot errors ON SCREEN
function reportBootError(msg) {
  if (Date.now() - bootStart < 15000) {
    console.error('💥 Boot error:', msg);
    if (typeof showResultModal === 'function') showResultModal(false, '⚠️ ' + msg);
  }
}
window.addEventListener('error', (e) => reportBootError(e.message || 'Unknown error'));
window.addEventListener('unhandledrejection', (e) =>
  reportBootError((e.reason && e.reason.message) || 'Unhandled promise rejection')
);

function getI18nText(key, fallback) {
    try {
        const value = t(key);
        if (!value || value === key) return fallback;
        return value;
    } catch (err) {
        return fallback;
    }
}

function getTimecardListenerKey(date) {
    return `${date}|${hasFullAccess ? 'all' : (currentEmployeeId || 'anonymous')}`;
}

function renderTimecardLoading(tbody, cardContainer, colspan = 6) {
    const msg = getI18nText('timecard.loadingRecords', 'Loading attendance records...');
    const spinner = '<span class="timecard-spinner" aria-hidden="true"></span>';

    tbody.innerHTML = `
        <tr>
            <td colspan="${colspan}" class="empty-state">
                <span class="timecard-loading-inline" role="status" aria-live="polite">
                    ${spinner}
                    <span>${msg}</span>
                </span>
            </td>
        </tr>
    `;

    cardContainer.innerHTML = `
        <div class="tc-empty-msg">
            <span class="timecard-loading-inline" role="status" aria-live="polite">
                ${spinner}
                <span>${msg}</span>
            </span>
        </div>
    `;
}

onAuthStateChanged(auth, () => {
  authInitialized = true;
  if (Object.keys(employees).length > 0) {
    identifyCurrentUser();
    applyViewMode();
    renderTimecardTable();
  }
});

function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [hours, minutes] = timeStr.split(':').map(Number);
  return (hours * 60) + minutes;
}
function minutesToTime(mins) {
  if (mins < 0) mins = 0;
  if (mins > 1439) mins = 1439;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// 🚨 FIX: Use local time instead of UTC
if (datePicker && !datePicker.value) datePicker.value = getTodayStr();
hydrateFromCache();

let timecardInitStarted = false;
function initTimecard() {
  if (timecardInitStarted) return;
  timecardInitStarted = true;
  window.__TC_BOOTED = true; // Signal to HTML watchdog that we survived

  if (datePicker && !datePicker.value) datePicker.value = getTodayStr();
  hydrateFromCache();
  loadEmployees();
  loadFirebaseCenters();
  if (datePicker) setupTimecardListener(datePicker.value);
  checkNfcUrlClockIn();
  startBootWatchdog();
}

function onDomReady(fn) {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', fn, { once: true });
  } else {
    fn(); // DCL already fired (happens on older Safari)
  }
}
onDomReady(initTimecard);

function loadFirebaseCenters() {
  getCentersMeta({ extended: true })
    .then((meta) => {
      firebaseCenters = meta || {};
    })
    .catch((err) => console.warn('Failed to load centers metadata:', err));
}

function loadEmployees() {
    onValue(ref(db, 'employees'), snapshot => {
        employees = snapshot.val() || {};
        employeesLoaded = true;

        identifyCurrentUser();
        applyViewMode();
        renderTimecardTable();
        setDataReady();
    }, (error) => {
        console.error('❌ Failed to load employees:', error);

        // Prevent the UI from staying in a permanent loading state
        employeesLoaded = true;

        renderTimecardTable();
        setDataReady();
    });
}

// 🔒 PERMISSION CONTROL
function identifyCurrentUser() {
  const user = auth.currentUser;
  if (!user) return;
  currentEmployeeId = null;
  currentEmployeeData = null;
  hasFullAccess = false;

  if (employees[user.uid]) {
    currentEmployeeId = user.uid;
    currentEmployeeData = employees[user.uid];
  } else {
    for (const [id, emp] of Object.entries(employees)) {
      if (emp.uid === user.uid || (user.email && emp.email === user.email)) {
        currentEmployeeId = id;
        currentEmployeeData = emp;
        break;
      }
    }
  }

  if (currentEmployeeData) {
    const getPositions = (emp) => {
      if (Array.isArray(emp.positions)) return emp.positions;
      if (emp.position) return [emp.position];
      return [];
    };
    const userPositions = getPositions(currentEmployeeData).map(p => p.trim().toLowerCase());
    const isManagerOrAdmin = userPositions.includes('manager') || userPositions.includes('master admin');
    const centerStr = (currentEmployeeData.center || currentEmployeeData.branch || currentEmployeeData.location || currentEmployeeData.centerName || '').toLowerCase();
    const isChamps = centerStr.includes('champs');
    hasFullAccess = isChamps || isManagerOrAdmin;
    
    cacheEmployee(currentEmployeeId, currentEmployeeData);
  }

  if (!hasFullAccess && user.email) {
    const emailLower = user.email.toLowerCase();
    if (emailLower.includes('champs') || emailLower === 'kumonchamps@gmail.com') {
      hasFullAccess = true;
    }
  }

  isMasterAdmin = (user.email || '').toLowerCase() === 'kumonchamps@gmail.com';
  
  console.log("🔒 [Auth Debug] User:", user.email, "| Found in DB:", !!currentEmployeeData, "| Full Access:", hasFullAccess);

  applyControlVisibility();
  applyAdminMode();
  updateTapButton();
  setDataReady(); 

  if (datePicker) {
      const date = datePicker.value || getTodayStr();
      const desiredKey = getTimecardListenerKey(date);

      if (desiredKey !== activeTimecardKey) {
          setupTimecardListener(date);
      }
  }

}

function applyControlVisibility() {
    const searchGroup = searchInput ? searchInput.closest('.search-group') : null;
    const posGroup = posFilter ? posFilter.closest('.control-group') : null;
    if (searchGroup) searchGroup.style.display = hasFullAccess ? '' : 'none';
    if (posGroup) posGroup.style.display = hasFullAccess ? '' : 'none';
}

function applyViewMode() {
  document.body.classList.toggle('employee-view', !hasFullAccess);
  document.body.classList.toggle('manager-view', hasFullAccess);
}

function setupTimecardListener(date) {
    date = date || getTodayStr();

    if (timecardUnsubscribe) {
        timecardUnsubscribe();
        timecardUnsubscribe = null;
    }

    currentDayLogs = {};

    timecardLoading = true;
    timecardLoadError = null;
    activeTimecardKey = getTimecardListenerKey(date);

    // If we have cached logs for this user/date, show them immediately.
    // This prevents unnecessary blank/loading flicker when cache exists.
    if (currentEmployeeId) {
        const cachedLogs = getCachedUserLogs(date);
        if (cachedLogs) {
            currentDayLogs[currentEmployeeId] = { logs: cachedLogs };
        }
    }

    renderTimecardTable();

    const handleSuccess = () => {
        timecardLoading = false;
        timecardLoadError = null;
        renderTimecardTable();
        updateAdminStatusLine();
    };

    const handleError = (error) => {
        console.error('❌ Timecard listener error:', error);
        timecardLoading = false;
        timecardLoadError = error;
        renderTimecardTable();
        updateAdminStatusLine();
    };

    if (hasFullAccess) {
        timecardUnsubscribe = onValue(ref(db, `timecards/${date}`), snapshot => {
            currentDayLogs = snapshot.val() || {};

            if (currentEmployeeId && currentDayLogs[currentEmployeeId]) {
                cacheUserLogs(
                    currentEmployeeId,
                    date,
                    currentDayLogs[currentEmployeeId].logs || []
                );
            }

            handleSuccess();
        }, handleError);

    } else if (currentEmployeeId) {
        timecardUnsubscribe = onValue(ref(db, `timecards/${date}/${currentEmployeeId}`), snapshot => {
            const logs = snapshot.val()?.logs || [];

            currentDayLogs = {};
            currentDayLogs[currentEmployeeId] = { logs };

            cacheUserLogs(currentEmployeeId, date, logs);

            handleSuccess();
        }, handleError);

    } else {
        timecardUnsubscribe = onValue(ref(db, `timecards/${date}`), snapshot => {
            currentDayLogs = snapshot.val() || {};
            handleSuccess();
        }, handleError);
    }
}

function ensureTimecardActionColumn() {
    const tbody = document.getElementById('timecardBody');
    const table = tbody ? tbody.closest('table') : null;
    if (!table) return;

    const headRow = table.querySelector('thead tr');
    if (!headRow) return;

    let actionTh = document.getElementById('timecardActionTh');

    if (isMasterAdmin) {
        if (!actionTh) {
            actionTh = document.createElement('th');
            actionTh.id = 'timecardActionTh';
            actionTh.textContent = getI18nText('timecard.action', 'Action');
            headRow.appendChild(actionTh);
        }
        actionTh.classList.remove('hidden');
    } else if (actionTh) {
        actionTh.classList.add('hidden');
    }
}

function renderTimecardTable() {
    const tbody = document.getElementById('timecardBody');
    const cardContainer = document.getElementById('mobileTimecardCards');
    if (!tbody || !cardContainer) return;

    ensureTimecardActionColumn();
    updateTapButton();

    const actionColumnVisible =
        isMasterAdmin &&
        !!document.getElementById('timecardActionTh') &&
        !document.getElementById('timecardActionTh').classList.contains('hidden');

    const tableColspan = actionColumnVisible ? 7 : 6;

    const filterTxt = searchInput ? searchInput.value.toLowerCase() : '';
    const filterPos = posFilter ? posFilter.value : '';
    const employeeData = {};
    const allLogs = [];

    Object.entries(employees).forEach(([id, e]) => {
        if (!hasFullAccess && id !== currentEmployeeId) return;

        const dispName = empDisplayName(e, id);
        if (
            filterTxt &&
            !dispName.toLowerCase().includes(filterTxt) &&
            !(e.englishName || '').toLowerCase().includes(filterTxt) &&
            !(e.chineseName || '').toLowerCase().includes(filterTxt)
        ) {
            return;
        }

        if (filterPos) {
            const empPositions = (
                Array.isArray(e.positions)
                    ? e.positions
                    : (e.position ? [e.position] : [])
            ).map(p => p.toLowerCase());

            if (!empPositions.includes(filterPos.toLowerCase())) return;
        }

        const rawLogs = currentDayLogs[id]?.logs || [];
        if (rawLogs.length === 0) return;

        const sortedLogs = [...rawLogs]
            .filter(Boolean)
            .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

        employeeData[id] = {
            employee: {
                chineseName: e.chineseName || '-',
                englishName: dispName,
                position: e.position
            },
            logs: sortedLogs
        };

        rawLogs.forEach((log, logIndex) => {
            if (!log) return;

            allLogs.push({
                empId: id,
                logIndex,
                chineseName: e.chineseName || '-',
                englishName: dispName,
                position: e.position,
                time: log.time,
                location: log.location || '-',
                type: log.type
            });
        });
    });

    allLogs.sort((a, b) => {
        return (
            String(b.time || '').localeCompare(String(a.time || '')) ||
            (b.logIndex - a.logIndex)
        );
    });

    tbody.innerHTML = '';
    cardContainer.innerHTML = '';

    if (allLogs.length === 0) {
        if (!employeesLoaded || timecardLoading) {
            renderTimecardLoading(tbody, cardContainer, tableColspan);
            updateAdminStatusLine();
            return;
        }

        if (timecardLoadError) {
            const errorMsg = getI18nText(
                'timecard.failedToLoadRecords',
                'Failed to load attendance records.'
            );

            tbody.innerHTML = `<tr><td colspan="${tableColspan}" class="empty-state">${errorMsg}</td></tr>`;
            cardContainer.innerHTML = `<div class="tc-empty-msg">${errorMsg}</div>`;
            return;
        }

        const msg = !hasFullAccess
            ? t('timecard.noRecordsPersonal')
            : t('timecard.noRecords');

        tbody.innerHTML = `<tr><td colspan="${tableColspan}" class="empty-state">${msg}</td></tr>`;
        cardContainer.innerHTML = `<div class="tc-empty-msg">${msg}</div>`;
        return;
    }

    const editLabel = getI18nText('timecard.edit', 'Edit');

    allLogs.forEach(log => {
        const statusClass =
            log.type === 'in'
                ? 'status-in'
                : log.type === 'out'
                    ? 'status-out'
                    : 'status-none';

        const tr = document.createElement('tr');
        tr.className = 'student-row';

        const editCell = actionColumnVisible
            ? `
                <td>
                    <button
                        type="button"
                        class="tc-edit-log-btn"
                        data-emp-id="${encodeURIComponent(log.empId)}"
                        data-log-index="${log.logIndex}"
                    >
                        ✏️ ${editLabel}
                    </button>
                </td>
            `
            : '';

        tr.innerHTML = `
            <td>${log.chineseName}</td>
            <td>${log.englishName}</td>
            <td>${log.position || ''}</td>
            <td>${log.time}</td>
            <td>${log.location}</td>
            <td>
                <span class="status-pill ${statusClass}">
                    ${log.type === 'in' ? getI18nText('timecard.in', 'IN') : log.type === 'out' ? getI18nText('timecard.out', 'OUT') : (log.type || '').toUpperCase()}
                </span>
            </td>
            ${editCell}
        `;

        tbody.appendChild(tr);
    });

    Object.values(employeeData).forEach(({ employee, logs }) => {
        let currentIn = null;

        logs.forEach(log => {
            if (log.type === 'in') {
                currentIn = log;
            } else if (log.type === 'out' && currentIn) {
                addCard(cardContainer, employee, currentIn, log);
                currentIn = null;
            }
        });

        if (currentIn) addCard(cardContainer, employee, currentIn, null);
    });

    updateAdminStatusLine();
}

// ==========================================
// ✏️ MASTER ADMIN: EDIT TIMECARD ROW
// ==========================================

function normalizeTimecardLogs(logs) {
    return [...(logs || [])]
        .filter(Boolean)
        .map((log, index) => ({ log, index }))
        .sort((a, b) => {
            const aTime = String(a.log.time || '');
            const bTime = String(b.log.time || '');
            return aTime.localeCompare(bTime) || a.index - b.index;
        })
        .map(item => item.log);
}

function getTimecardCenterOptions(selectedLocation) {
    const names = new Set();

    CENTERS.forEach(c => {
        if (c?.name) names.add(c.name);
    });

    Object.values(firebaseCenters || {}).forEach(center => {
        if (center?.name) names.add(center.name);
    });

    if (selectedLocation && selectedLocation !== '-') {
        names.add(selectedLocation);
    }

    return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function ensureTimecardEditModal() {
    if (timecardEditModal) return timecardEditModal;

    timecardEditModal = document.createElement('div');
    timecardEditModal.id = 'timecardEditModal';
    timecardEditModal.className = 'result-modal hidden';

    timecardEditModal.innerHTML = `
        <div class="result-content" style="width:92%; max-width:400px; padding:1.75rem 1.5rem; text-align:center; border-radius:12px;">
            <div class="result-icon" style="color:#4682B4;">✏️</div>

            <div class="result-text" style="margin-bottom:0.9rem;">
                ${getI18nText('timecard.editTimeRecord', 'Edit Time Record')}
            </div>

            <div style="display:flex; flex-direction:column; gap:0.8rem; text-align:left;">

                <div id="timecardEditSummary" style="
                    font-size:0.9rem; color:#475569; background:#f1f5f9;
                    border:1px solid #e2e8f0; border-radius:8px;
                    padding:0.6rem 0.75rem; text-align:center; font-weight:600;
                "></div>

                <div>
                    <label for="timecardEditTime" style="
                        display:block; font-size:0.85rem; font-weight:600;
                        color:#666; margin-bottom:0.3rem;
                    ">${getI18nText('timecard.time', 'Time')}</label>
                    <input type="time" id="timecardEditTime" class="day-select" style="width:100%;">
                </div>

                <div>
                    <label for="timecardEditCenter" style="
                        display:block; font-size:0.85rem; font-weight:600;
                        color:#666; margin-bottom:0.3rem;
                    ">${getI18nText('timecard.center', 'Center')}</label>
                    <select id="timecardEditCenter" class="day-select" style="width:100%; background:#fff;"></select>
                </div>

                <input type="hidden" id="timecardEditEmpId">
                <input type="hidden" id="timecardEditLogIndex">

                <div style="display:flex; gap:0.75rem; margin-top:0.25rem;">
                    <button type="button" id="timecardEditCancelBtn" style="
                        flex:1; min-height:46px; padding:0.7rem 1rem;
                        border:none; border-radius:8px;
                        background:#64748b; color:#fff;
                        font-weight:700; font-size:0.95rem; cursor:pointer;
                    ">${getI18nText('timecard.cancel', 'Cancel')}</button>

                    <button type="button" id="timecardEditSaveBtn" style="
                        flex:1; min-height:46px; padding:0.7rem 1rem;
                        border:none; border-radius:8px;
                        background:#059669; color:#fff;
                        font-weight:700; font-size:0.95rem; cursor:pointer;
                    ">${getI18nText('timecard.save', 'Save')}</button>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(timecardEditModal);

    timecardEditModal
        .querySelector('#timecardEditCancelBtn')
        .addEventListener('click', closeTimecardEditModal);

    timecardEditModal
        .querySelector('#timecardEditSaveBtn')
        .addEventListener('click', saveTimecardEdit);

    timecardEditModal.addEventListener('click', (e) => {
        if (e.target === timecardEditModal) {
            closeTimecardEditModal();
        }
    });

    return timecardEditModal;
}

function openTimecardEditModal(empId, logIndex) {
    if (!isMasterAdmin) return;

    const logs = currentDayLogs[empId]?.logs || [];
    const log = logs[logIndex];

    if (!log) {
        showResultModal(false, getI18nText('timecard.recordNotFound', '❌ Record not found. Please refresh and try again.'));
        return;
    }

    const modal = ensureTimecardEditModal();

    const emp = employees[empId] || {};
    const date = datePicker?.value || '';

    const summary = modal.querySelector('#timecardEditSummary');
    const timeInput = modal.querySelector('#timecardEditTime');
    const centerSelect = modal.querySelector('#timecardEditCenter');
    const empIdInput = modal.querySelector('#timecardEditEmpId');
    const logIndexInput = modal.querySelector('#timecardEditLogIndex');

    if (summary) {
        summary.textContent =
            `${empDisplayName(emp, empId)} — ${date} — ${(log.type || '').toUpperCase()}`;
    }

    if (timeInput) {
        timeInput.value = String(log.time || '').slice(0, 5);
    }

    if (centerSelect) {
        centerSelect.innerHTML = '';

        const options = getTimecardCenterOptions(log.location);

        options.forEach(name => {
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = name;

            if (name === (log.location || '')) {
                opt.selected = true;
            }

            centerSelect.appendChild(opt);
        });

        if (!centerSelect.value && log.location) {
            const opt = document.createElement('option');
            opt.value = log.location;
            opt.textContent = log.location;
            opt.selected = true;
            centerSelect.appendChild(opt);
        }
    }

    if (empIdInput) empIdInput.value = empId;
    if (logIndexInput) logIndexInput.value = String(logIndex);

    modal.classList.remove('hidden');
}

function closeTimecardEditModal() {
    if (timecardEditModal) {
        timecardEditModal.classList.add('hidden');
    }
}

async function saveTimecardEdit() {
    if (!isMasterAdmin) return;

    const saveBtn = timecardEditModal?.querySelector('#timecardEditSaveBtn');

    const empId =
        timecardEditModal?.querySelector('#timecardEditEmpId')?.value || '';

    const logIndex = Number(
        timecardEditModal?.querySelector('#timecardEditLogIndex')?.value || '-1'
    );

    const newTime =
        timecardEditModal?.querySelector('#timecardEditTime')?.value || '';

    const newCenter =
        timecardEditModal?.querySelector('#timecardEditCenter')?.value || '';

    const date = datePicker?.value || '';

    if (
        !empId ||
        Number.isNaN(logIndex) ||
        logIndex < 0 ||
        !date ||
        !newTime ||
        !newCenter
    ) {
        showResultModal(false, getI18nText('timecard.invalidTimeOrCenter', '❌ Please provide a valid time and center.'));
        return;
    }

    const currentLogs = currentDayLogs[empId]?.logs || [];

    if (!currentLogs[logIndex]) {
        showResultModal(false, getI18nText('timecard.recordNotFound', '❌ Record not found. Please refresh and try again.'));
        return;
    }

    const previousLogs = [...currentLogs];

    if (saveBtn) saveBtn.disabled = true;

    try {
        const updatedLogs = [...currentLogs];

        updatedLogs[logIndex] = {
            ...updatedLogs[logIndex],
            time: newTime,
            location: newCenter,
            editedByAdmin: true,
            editedAt: new Date().toISOString()
        };

        const normalizedLogs = normalizeTimecardLogs(updatedLogs);

        currentDayLogs[empId] = { logs: normalizedLogs };

        renderTimecardTable();
        updateAdminStatusLine();
        closeTimecardEditModal();

        await update(
            ref(db, `timecards/${date}/${empId}`),
            { logs: normalizedLogs }
        );

        const empName = empDisplayName(employees[empId], empId);

        showResultModal(
            true,
            t('timecard.recordUpdated', { name: empName, time: newTime, center: newCenter })
        );
    } catch (err) {
        console.error('💥 Failed to edit timecard record:', err);

        currentDayLogs[empId] = { logs: previousLogs };
        renderTimecardTable();
        updateAdminStatusLine();

        showResultModal(
            false,
            `${t('timecard.failedToSave')}${err.message}`
        );
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
}

function addCard(container, employee, inLog, outLog) {
  const card = document.createElement('div');
  card.className = 'tc-card';
  const initial = (employee.englishName || employee.chineseName || '?').charAt(0).toUpperCase();
  const outTime = outLog ? outLog.time : t('timecard.na');
  const outClass = outLog ? '' : 'na';
  const location = (inLog && inLog.location && inLog.location !== '-')
    ? inLog.location
    : (outLog && outLog.location && outLog.location !== '-' ? outLog.location : '-');

  card.innerHTML = `
    <div class="tc-header">
      <div class="tc-avatar">${initial}</div>
      <div class="tc-info">
        <div class="tc-name-cn">${employee.chineseName}</div>
        <div class="tc-name-en">${employee.englishName}</div>
        <div class="tc-position">${employee.position || t('timecard.employee')}</div>
      </div>
    </div>
    <div class="tc-times">
      <div class="tc-time-box in">
        <span class="label">${t('timecard.in')}</span>
        <span class="time">${inLog ? inLog.time : '-'}</span>
      </div>
      <div class="tc-time-box out">
        <span class="label">${t('timecard.out')}</span>
        <span class="time ${outClass}">${outTime}</span>
      </div>
    </div>
    <div class="tc-location">📍 ${location}</div>
  `;
  container.appendChild(card);
}

if (datePicker) {
  datePicker.addEventListener('change', (e) => {
    setupTimecardListener(e.target.value);
    updateAdminStatusLine();
  });
}

if (searchInput) searchInput.addEventListener('input', renderTimecardTable);
if (posFilter) posFilter.addEventListener('change', renderTimecardTable);

if (startNfcBtn) {
  startNfcBtn.addEventListener('click', async () => {
    let nfcHost = window;
    try {
      if (window.self !== window.top && 'NDEFReader' in window.top) nfcHost = window.top;
    } catch (_) {}
    if (!('NDEFReader' in nfcHost)) {
      showResultModal(false, t('timecard.nfcNotSupported'));
      return;
    }
    if (!currentEmployeeId) {
      showResultModal(false, t('timecard.nfcLoginRequired'));
      return;
    }
    if (nfcAbortController) nfcAbortController.abort();
    nfcAbortController = new AbortController();
    try {
      const reader = new nfcHost.NDEFReader();
      reader.onreading = async (event) => {
        if (nfcAbortController) nfcAbortController.abort();
        resetNfcButton();
        const uid = Array.from(event.serialNumber)
          .map(b => b.toString(16).padStart(2, '0'))
          .join(':')
          .toUpperCase();
        let matchedCenterName = null;
        for (const [id, data] of Object.entries(firebaseCenters)) {
          if (data.nfcUid && data.nfcUid.toUpperCase() === uid) {
            matchedCenterName = data.name || id;
            break;
          }
        }
        if (!matchedCenterName) {
          showResultModal(false, t('timecard.unregisteredNfc'));
          return;
        }
        await saveAttendance(currentEmployeeId, matchedCenterName);
      };
      reader.onreadingerror = () => {
        resetNfcButton();
        showResultModal(false, t('timecard.couldNotReadNfc'));
      };
      await reader.scan({ signal: nfcAbortController.signal });
      startNfcBtn.textContent = t('timecard.waitingForTap');
      startNfcBtn.disabled = true;
      setTimeout(resetNfcButton, 15000);
    } catch (err) {
      resetNfcButton();
      if (err.name === 'AbortError') return;
      // Web NFC requires top-level browsing context on some Android Chrome builds: break out cleanly if embedded
      if ((err.name === 'NotAllowedError' || err.name === 'InvalidStateError') && window.self !== window.top) {
        try { window.top.location.href = 'timecard.html'; return; } catch (_) {}
      }
      if (err.name === 'NotAllowedError') {
        showResultModal(false, t('timecard.nfcPermissionDenied'));
      } else {
        showResultModal(false, `${t('timecard.nfcError')}${err.message}`);
      }
    }
  });
}

function resetNfcButton() {
  if (startNfcBtn) {
    startNfcBtn.textContent = t('timecard.tapNfcClockIn');
    startNfcBtn.disabled = false;
  }
}

function checkNfcUrlClockIn() {
  const params = new URLSearchParams(window.location.search);
  let centerId = params.get('center');
  let isNfcTrigger = params.get('nfc_clock') === '1';
  if (isNfcTrigger && centerId) ssSet('pendingNfcCenter', centerId);
  if (!centerId) centerId = ssGet('pendingNfcCenter');

  if (centerId) {
    showResultModal(true, getI18nText('timecard.nfcDetectedVerifying', '📡 NFC Tag Detected!<br>Loading data & verifying...'));
    const checkInterval = setInterval(() => {
      const employeesLoaded = Object.keys(employees).length > 0;
      const centersLoaded = Object.keys(firebaseCenters).length > 0;
      if (employeesLoaded && centersLoaded && authInitialized) {
        clearInterval(checkInterval);
        window.history.replaceState({}, document.title, window.location.pathname);
        ssRemove('pendingNfcCenter');
        if (!currentEmployeeId) {
          showResultModal(false, getI18nText('timecard.nfcUrlLoginRequired', '🚫 You must be logged in.<br>Please log in to the web app, then tap the NFC tag again.'));
          return;
        }
        const centerData = firebaseCenters[centerId];
        if (centerData) saveAttendance(currentEmployeeId, centerData.name);
        else showResultModal(false, getI18nText('timecard.centerNotFound', '❌ Center ID not found in database.'));
      }
    }, 200);
    setTimeout(() => clearInterval(checkInterval), 8000);
  }
}

async function closeScanner() {
  if (html5QrCode) {
    try {
      if (isScanning) await html5QrCode.stop();
      html5QrCode.clear();
    } catch (e) { console.warn("Scanner clear warning:", e); }
    html5QrCode = null;
  }
  isScanning = false;
  if (scanModal) scanModal.classList.add('hidden');
  if (startScanBtn) {
    startScanBtn.textContent = t('timecard.startQrScan');
    startScanBtn.disabled = false;
  }
}

function ensureChoiceModal() {
  let modal = document.getElementById('scanChoiceModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'scanChoiceModal';
  modal.className = 'result-modal hidden';
  modal.innerHTML = `
    <div class="result-content" style="min-width:300px;">
      <div class="result-icon" style="color:#4682B4;">📷</div>
      <div class="result-text" style="margin-bottom:1.2rem;">${t('timecard.chooseScanMethod')}</div>
      <div style="display:flex; flex-direction:column; gap:0.6rem;">
        <button id="choiceCameraBtn" class="scan-btn" style="justify-content:center; width:100%;">${t('timecard.scanWithCamera')}</button>
        <button id="choiceUploadBtn" class="scan-btn" style="justify-content:center; width:100%; background:#6c757d;">${t('timecard.uploadQrImage')}</button>
        <button id="choiceCancelBtn" style="padding:0.5rem; background:transparent; color:#666; border:none; cursor:pointer;">${t('timecard.cancel')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  let fileInput = document.getElementById('qrFileInput');
  if (!fileInput) {
    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id = 'qrFileInput';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);
  }

  document.getElementById('choiceCameraBtn').addEventListener('click', async () => {
    modal.classList.add('hidden');
    await startCameraScan();
  });
  document.getElementById('choiceUploadBtn').addEventListener('click', () => {
    modal.classList.add('hidden');
    document.getElementById('qrFileInput').click();
  });
  document.getElementById('choiceCancelBtn').addEventListener('click', () => {
    modal.classList.add('hidden');
  });
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    fileInput.value = '';
    if (!file) return;
    await handleUploadedQr(file);
  });
  return modal;
}

async function handleUploadedQr(file) {
  if (typeof Html5Qrcode === 'undefined') { showResultModal(false, t('timecard.scannerLibraryNotLoaded')); return; }
  if (Object.keys(employees).length === 0) { showResultModal(false, t('timecard.employeeDatabaseLoading')); return; }

  let uploadReaderEl = document.getElementById('qrUploadReader');
  if (!uploadReaderEl) {
    uploadReaderEl = document.createElement('div');
    uploadReaderEl.id = 'qrUploadReader';
    uploadReaderEl.style.display = 'none';
    document.body.appendChild(uploadReaderEl);
  }
  showResultModal(true, t('timecard.readingUploadedImage'));
  try {
    const scanner = new Html5Qrcode('qrUploadReader', { verbose: false });
    const decodedText = await scanner.scanFile(file, false);
    try { scanner.clear(); } catch (e) { console.warn("Scanner clear warning:", e); }
    if (!decodedText) throw new Error(t('timecard.noQrInImage'));
    await handleScanSuccess(decodedText);
  } catch (err) {
    console.error('Upload QR decode failed:', err);
    showResultModal(false, `${t('timecard.couldNotReadQrImage')}${err.message || err}`);
  }
}

async function startCameraScan() {
  if (scanModal) scanModal.classList.remove('hidden');
  if (isScanning) return;
  if (!window.isSecureContext) { showResultModal(false, t('timecard.cameraRequiresHttps')); return; }
  if (typeof Html5Qrcode === 'undefined') { showResultModal(false, t('timecard.scannerLibraryNotLoaded')); return; }
  try {
    html5QrCode = new Html5Qrcode("reader");
    const config = { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0, disableFlip: false };
    let started = false;
    try {
      const devices = await Html5Qrcode.getCameras();
      if (devices && devices.length > 0) {
        const rearCam = devices.find(d => d.label.toLowerCase().includes('back') || d.label.toLowerCase().includes('environment') || d.label.toLowerCase().includes('rear'));
        const camId = rearCam ? rearCam.id : devices[0].id;
        await html5QrCode.start(camId, config, handleScanSuccess, handleScanFailure);
        started = true;
      }
    } catch (e) { console.warn("Camera enumeration failed, falling back", e); }
    if (!started) await html5QrCode.start({ facingMode: "environment" }, config, handleScanSuccess, handleScanFailure);
    if (!started) await html5QrCode.start({ facingMode: "user" }, config, handleScanSuccess, handleScanFailure);
    if (started) {
      isScanning = true;
      startScanBtn.textContent = t('timecard.scanningActive');
      startScanBtn.disabled = true;
    }
  } catch (err) {
    console.error('Scanner init failed:', err);
    await closeScanner();
    showResultModal(false, `${t('timecard.cameraError')}${err.message}`);
  }
}

if (startScanBtn) {
  startScanBtn.addEventListener('click', async () => {
    const choiceModal = ensureChoiceModal();
    choiceModal.classList.remove('hidden');
  });
}

async function handleScanSuccess(decodedText) {
  const scanned = decodedText.trim();
  const now = Date.now();
  if (scanned === lastScannedCode && (now - lastScanTimestamp) < SCAN_COOLDOWN_MS) return;
  lastScannedCode = scanned;
  lastScanTimestamp = now;

  if (Object.keys(employees).length === 0) {
    await closeScanner();
    showResultModal(false, t('timecard.employeeDatabaseLoading'));
    return;
  }
  let matchedKey = null;
  let matchedEmp = null;
  for (const [firebaseKey, emp] of Object.entries(employees)) {
    if ((emp.qrCode || '').trim() === scanned) {
      matchedKey = firebaseKey;
      matchedEmp = emp;
      break;
    }
  }
  if (!matchedEmp) {
    await closeScanner();
    showResultModal(false, `${t('timecard.unknownQrCode')}${scanned}`);
    return;
  }
  if (!hasFullAccess && matchedKey !== currentEmployeeId) {
    await closeScanner();
    showResultModal(false, t('timecard.clockInYourself'));
    return;
  }
  await closeScanner();
  await processAttendance(matchedKey, matchedEmp);
}

function handleScanFailure(errorMessage) {}

if (closeScanBtn) closeScanBtn.onclick = async () => { await closeScanner(); };
if (stopScanBtn) stopScanBtn.onclick = async () => { await closeScanner(); };

const manualQrInput = document.getElementById('manualQrInput');
const submitManualQrBtn = document.getElementById('manualQrBtn');

if (submitManualQrBtn && manualQrInput) {
  submitManualQrBtn.addEventListener('click', async () => {
    const scanned = manualQrInput.value.trim();
    if (!scanned) { showResultModal(false, t('timecard.pleaseEnterQr')); return; }
    if (Object.keys(employees).length === 0) { showResultModal(false, t('timecard.employeeDatabaseLoading')); return; }
    let matchedKey = null, matchedEmp = null;
    for (const [firebaseKey, emp] of Object.entries(employees)) {
      if ((emp.qrCode || '').trim() === scanned) { matchedKey = firebaseKey; matchedEmp = emp; break; }
    }
    if (!matchedEmp) { showResultModal(false, `${t('timecard.unknownQrCode')}${scanned}`); return; }
    if (!hasFullAccess && matchedKey !== currentEmployeeId) {
      showResultModal(false, t('timecard.clockInYourself'));
      return;
    }
    manualQrInput.value = '';
    await closeScanner();
    await processAttendance(matchedKey, matchedEmp);
  });
  manualQrInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') submitManualQrBtn.click(); });
}

function getNextTapType() {
  if (!currentEmployeeId) return 'in';
  const logs = currentDayLogs[currentEmployeeId]?.logs || [];
  if (logs.length === 0) return 'in';
  const sorted = [...logs].sort((a, b) => a.time.localeCompare(b.time));
  return sorted[sorted.length - 1].type === 'in' ? 'out' : 'in';
}

function updateTapButton() {
  if (!tapLogBtn) return;
  const isLogin = getNextTapType() === 'in';
  tapLogBtn.classList.toggle('tap-in', isLogin);
  tapLogBtn.classList.toggle('tap-out', !isLogin);

  // 📅 TODAY-ONLY RULE: Visual Lock
  const locked = !isTodaySelected();
  tapLogBtn.classList.toggle('tap-locked', locked);

  if (tapLogLabel) {
    tapLogLabel.textContent = isLogin ? t('timecard.tapLogIn') : t('timecard.tapLogOut');
    tapLogBtn.setAttribute('aria-label', tapLogLabel.textContent);
  }
  if (tapHint) {
    tapHint.textContent = locked
      ? getI18nText('timecard.viewingOnlyHint', '📅 Viewing only — return to today to clock in/out')
      : t('timecard.tapToLog');
  }
}

if (tapLogBtn) {
  tapLogBtn.addEventListener('click', async () => {
    if (tapLogBtn.disabled || tapLogBtn.classList.contains('is-loading') || tapLogBtn.classList.contains('tap-locked')) return;
    
    // 📅 TODAY-ONLY RULE: Hard Guard
    if (!isTodaySelected()) {
      showResultModal(false, getI18nText('timecard.todayOnlyError', '📅 Attendance can only be recorded for the current day.'));
      return;
    }

    if (!employeesLoaded) {
      showResultModal(false, getI18nText('timecard.stillLoadingEmployees', '⏳ Still loading employee data, please wait a second...'));
      return;
    }
    if (!currentEmployeeId || !currentEmployeeData) {
      showResultModal(false, t('timecard.tapLoginRequired'));
      return;
    }
    tapLogBtn.disabled = true; 
    try {
      await processAttendance(currentEmployeeId, currentEmployeeData);
    } finally {
      tapLogBtn.disabled = false;
      updateTapButton();
    }
  });
}

new MutationObserver(() => updateTapButton())
  .observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

async function getLocationWithRetry(maxAttempts = 2) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const options = attempt === 1
        ? { enableHighAccuracy: true, timeout: 4000, maximumAge: 60000 }
        : { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 };
      const pos = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
      return pos;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      await new Promise(res => setTimeout(res, 500));
    }
  }
}

async function processAttendance(empId, emp) {
  if (!navigator.geolocation) { showResultModal(false, t('timecard.geolocationNotSupported')); return; }
  try {
    const pos = await getLocationWithRetry();
    const { latitude, longitude } = pos.coords;
    const matchedCenter = CENTERS.find(c => getDistance(c.lat, c.lng, latitude, longitude) <= MAX_DIST_KM);
    if (!matchedCenter) {
      const distances = CENTERS.map(c => ({ name: c.name, dist: getDistance(c.lat, c.lng, latitude, longitude) }));
      showResultModal(false, `${t('timecard.outsideRange')}${distances.sort((a, b) => a.dist - b.dist)[0].name} (${distances[0].dist.toFixed(3)}${t('timecard.km')})`);
      return;
    }
    await saveAttendance(empId, matchedCenter.name);
  } catch (err) {
    const messages = {
      1: t('timecard.locationPermissionDenied'),
      2: t('timecard.locationUnavailable'),
      3: t('timecard.locationTimeout')
    };
    showResultModal(false, messages[err.code] || `${t('timecard.locationError')}${err.message}`);
  }
}

async function saveAttendance(empId, locationName) {
  try {
    const date = datePicker.value;
    
    // 📅 TODAY-ONLY RULE: Hard Guard for QR/NFC/URL paths
    if (date !== getTodayStr()) {
      showResultModal(false, getI18nText('timecard.todayOnlyError', '📅 Attendance can only be recorded for the current day.'));
      return;
    }

    const tcRef = ref(db, `timecards/${date}/${empId}`);
    const snap = await get(tcRef);
    const current = snap.val() || { logs: [] };

    const now = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const lastLog = current.logs.length > 0 ? current.logs[current.logs.length - 1] : null;
    let nextType;
    let autoOutLog = null;

    if (!lastLog || lastLog.type === 'out') {
      nextType = 'in';
    } else if (lastLog.type === 'in' && lastLog.location !== locationName) {
      nextType = 'in';
      const empTerms = employees[empId]?.terms || 'Full-time';
      if (empTerms === 'Full-time') {
        const nowMins = timeToMinutes(now);
        const autoOutMins = Math.max(0, nowMins - 1);
        autoOutLog = { type: 'out', time: minutesToTime(autoOutMins), location: lastLog.location, autoGenerated: true };
      }
    } else {
      nextType = 'out';
    }

    const newLogs = [...current.logs];
    if (autoOutLog) newLogs.push(autoOutLog);
    newLogs.push({ type: nextType, time: now, location: locationName });
    
    currentDayLogs[empId] = { logs: newLogs };
    cacheUserLogs(empId, date, newLogs);
    renderTimecardTable();
    updateTapButton();

    await update(tcRef, { logs: newLogs });

    let msg = nextType === 'in' ? `${t('timecard.inAt')}${locationName}` : `${t('timecard.outAt')}${locationName}`;
    if (autoOutLog) msg += `${t('timecard.autoClockedOut')}${autoOutLog.location} (${autoOutLog.time})`;
    showResultModal(true, msg);
  } catch (err) {
    console.error('💥 Firebase update failed:', err);
    showResultModal(false, `${t('timecard.failedToSave')}${err.message}`);
  }
}

function showResultModal(success, message) {
  let modal = document.getElementById('scanResultModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'scanResultModal';
    modal.className = 'result-modal hidden';
    modal.innerHTML = `<div class="result-content"> <div id="resultIcon" class="result-icon"></div> <div id="resultMessage" class="result-text"></div> </div>`;
    document.body.appendChild(modal);
  }
  const icon = document.getElementById('resultIcon');
  const text = document.getElementById('resultMessage');
  if (icon && text) {
    icon.textContent = success ? '✅' : '❌';
    icon.className = success ? 'result-icon success' : 'result-icon error';
    text.innerHTML = message.replace(/\n/g, '<br>');
  }
  modal.classList.remove('hidden');
  setTimeout(() => modal.classList.add('hidden'), 4000);
}

if (exportCsvBtn) {
  exportCsvBtn.addEventListener('click', () => {
    const date = datePicker.value;
    const filterPos = posFilter ? posFilter.value : '';
    if (Object.keys(currentDayLogs).length === 0) {
      alert(t('timecard.noAttendanceData'));
      return;
    }
    let csv = "Date,Employee ID,English Name,Chinese Name,Position,Type,Time,Location\n";
    Object.entries(currentDayLogs).forEach(([empId, data]) => {
      if (!hasFullAccess && empId !== currentEmployeeId) return;
      if (!employees[empId] || (filterPos && employees[empId].position !== filterPos)) return;
      const emp = employees[empId];
      data.logs?.forEach(log => {
        csv += `${date},${empId},${empDisplayName(emp, empId)},${emp.chineseName || ''},${emp.position},${log.type.toUpperCase()},${log.time},${log.location}\n`;
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `timecard_${date}.csv`;
    link.click();
  });
}

function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const timecardBodyForEdit = document.getElementById('timecardBody');

if (timecardBodyForEdit) {
    timecardBodyForEdit.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.tc-edit-log-btn');
        if (!editBtn) return;

        if (!isMasterAdmin) return;

        const empId = decodeURIComponent(editBtn.dataset.empId || '');
        const logIndex = Number(editBtn.dataset.logIndex || '-1');

        openTimecardEditModal(empId, logIndex);
    });
}