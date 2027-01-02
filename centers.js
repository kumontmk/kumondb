// centers.js
import {
  db,
  logout,
  getCentersMeta,
  syncStoredUserDisplayName,
  DISABLED_TOOLS_DB_PATH,
  isToolEntryDisabled,
  readDisabledToolsCache,
  writeDisabledToolsCache
} from './auth.js';
import {
  ref,
  get,
  push,
  set,
  update,
  remove,
  onValue,
  query,
  orderByChild,
  equalTo
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
  getAuth,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t, currentLanguage, applyI18n } from './centers-i18n.js';

const auth = getAuth();
const centerGrid = document.getElementById('centerGrid');
const centersLoader = document.getElementById('centersLoader');
const userEmailEl = document.getElementById('userEmail');
const pageLoader = document.getElementById('page-loader');
const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';

const PERF = {
  MISSING_CLOCKOUT_LOOKBACK_DAYS: 30,
  CACHE_TTL_MS: 10 * 60 * 1000,
  BACKGROUND_DELAY_MS: 250
};

const REVEAL_TIMEOUT_MS = 12000;
const IDENTITY_TTL_MS = 24 * 60 * 60 * 1000;

const i18nSettled = i18nReady.catch((err) => {
  console.error('i18n failed, continuing anyway:', err);
});

let serverTimeOffsetMs = 0;
try {
  onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    const val = Number(snap.val());
    if (Number.isFinite(val)) serverTimeOffsetMs = val;
  });
} catch (e) { /* non-fatal */ }

/* =========================================
   SHARED READ CACHE
========================================= */
const onceCache = new Map();
const queryCache = new Map();

function getOnce(path) {
  if (!onceCache.has(path)) {
    onceCache.set(
      path,
      get(ref(db, path))
        .then((s) => (s.exists() ? s.val() : null))
        .catch((err) => {
          onceCache.delete(path);
          throw err;
        })
    );
  }
  return onceCache.get(path);
}

function getQueryOnce(key, q) {
  if (!queryCache.has(key)) {
    queryCache.set(
      key,
      get(q)
        .then((s) => (s.exists() ? s.val() : null))
        .catch((err) => {
          queryCache.delete(key);
          throw err;
        })
    );
  }
  return queryCache.get(key);
}

/* =========================================
   VERIFICATIONS — one reliable direct read.
   No indexed queries here: they were returning
   nothing silently, which hid approvals and
   made submitted clock-outs reappear.
========================================= */
let allVerifsCache = null;
let allVerifsPromise = null;
const localSubmittedKeys = new Set();

function invalidateVerifsCache() {
  allVerifsCache = null;
  allVerifsPromise = null;
}

async function loadAllVerifications() {
  if (allVerifsCache) return allVerifsCache;
  if (!allVerifsPromise) {
    allVerifsPromise = get(ref(db, 'timecardVerifications'))
      .then((s) => {
        allVerifsCache = s.exists() ? s.val() : {};
        return allVerifsCache;
      })
      .catch((err) => {
        console.warn('Could not read timecardVerifications:', err);
        allVerifsCache = {};
        return allVerifsCache;
      });
  }
  return allVerifsPromise;
}

function normTime(value) {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{1,2}:\d{2})/);
  return m ? m[1].padStart(5, '0') : s;
}

function verificationKey(date, inTime) {
  return `${date}_${normTime(inTime)}`;
}

/* =========================================
   SESSION CACHE
========================================= */
function readCache(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.ts || Date.now() - parsed.ts > PERF.CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...data, ts: Date.now() }));
  } catch { /* non-fatal */ }
}

/* =========================================
   PERSISTENT IDENTITY CACHE
========================================= */
function readIdentityCache(uid) {
  try {
    const raw = localStorage.getItem(`kumonIdentity:${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.ts || Date.now() - parsed.ts > IDENTITY_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeIdentityCache(uid, data) {
  try {
    localStorage.setItem(`kumonIdentity:${uid}`, JSON.stringify({ ...data, ts: Date.now() }));
  } catch { /* non-fatal */ }
}

/* =========================================
   HELPERS
========================================= */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStoredUserName() {
  try {
    const storedUser = sessionStorage.getItem('kumonUser');
    if (storedUser) return JSON.parse(storedUser)?.name || '';
  } catch (err) {
    console.error('Error parsing kumonUser from sessionStorage:', err);
  }
  return '';
}

function getEmpPositions(obj) {
  if (!obj) return [];
  if (Array.isArray(obj.positions)) return obj.positions.filter(Boolean);
  if (obj.position) return [obj.position];
  return [];
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasManagementPosition(positions) {
  return positions.includes('manager') || positions.includes('master admin');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (s) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[s]));
}

function formatRequestedTimestamp(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '-';
  return date.toLocaleString();
}

function timestampMs(value) {
  const date = new Date(value);
  return isNaN(date.getTime()) ? 0 : date.getTime();
}

function recentDateKeys(days) {
  const keys = [];
  const d = new Date();
  d.setDate(d.getDate() - 1);
  for (let i = 0; i < days; i++) {
    keys.push(d.toISOString().split('T')[0]);
    d.setDate(d.getDate() - 1);
  }
  return keys;
}

/* =========================================
   GLOBAL STATE
========================================= */
let currentEmployeeId = null;
let isCurrentUserManager = false;
let currentUserIsAdmin = false;
let currentDisplayName = '';
let activeUid = null;
let pageRevealed = false;
let startedForUid = null;

/* =========================================
   IDENTITY
========================================= */
async function findEmployeeByEmail(rawEmail) {
  const normalized = normalizeText(rawEmail);
  const variants = [...new Set([String(rawEmail || ''), normalized])].filter(Boolean);

  for (const v of variants) {
    try {
      const res = await getQueryOnce(
        `employees:email:${v}`,
        query(ref(db, 'employees'), orderByChild('email'), equalTo(v))
      );
      if (res) {
        const entry = Object.entries(res)[0];
        if (entry) return { id: entry[0], record: entry[1] };
      }
    } catch (err) {
      console.warn('Employee email lookup failed, trying fallback:', err);
    }
  }

  try {
    const all = await getOnce('employees');
    if (all) {
      const found = Object.entries(all).find(
        ([, e]) => normalizeText(e?.email) === normalized
      );
      if (found) return { id: found[0], record: found[1] };
    }
  } catch (err) {
    console.warn('Employee fallback read failed:', err);
  }
  return null;
}

async function resolveIdentity(user, userData, empPromise, preferredEmpId) {
  const email = String(user.email || '').toLowerCase();
  const userEmailNorm = normalizeText(user.email);

  let employeeId = preferredEmpId || user.uid;
  let empRecord = await empPromise;

  if (empRecord && empRecord.email && normalizeText(empRecord.email) !== userEmailNorm) {
    empRecord = null;
  }

  if (!empRecord && email) {
    const found = await findEmployeeByEmail(user.email);
    if (found) {
      employeeId = found.id;
      empRecord = found.record;
    }
  }

  let isAdmin = email === MASTER_ADMIN_EMAIL;
  let isManager = isAdmin;
  if (userData?.isDisabled !== true) {
    const userPositions = getEmpPositions(userData).map((p) =>
      String(p).trim().toLowerCase()
    );
    if (userPositions.includes('master admin')) isAdmin = true;
    if (hasManagementPosition(userPositions)) isManager = true;
  }
  if (empRecord && empRecord.isDisabled !== true) {
    const empPositions = getEmpPositions(empRecord).map((p) =>
      String(p).trim().toLowerCase()
    );
    if (empPositions.includes('master admin')) isAdmin = true;
    if (hasManagementPosition(empPositions)) isManager = true;
  }
  if (isAdmin) isManager = true;

  return { isAdmin, isManager, employeeId, empRecord };
}

/* =========================================
   CENTERS GRID
========================================= */
let centersSubscribed = false;
let centersResolved = false;
let centersFirstResolve;
const centersReady = new Promise((resolve) => { centersFirstResolve = resolve; });

let centersSnapshotSettled = false;
let centersSnapshotResolve;
const centersSnapshotReady = new Promise((resolve) => { centersSnapshotResolve = resolve; });
let centersLoadError = false;

const centersState = {
  snapshot: null,
  permissions: null,
  isAdmin: false
};

let accessibleCenters = [];

function settleCentersSnapshot() {
  if (centersSnapshotSettled) return;
  centersSnapshotSettled = true;
  centersSnapshotResolve();
}

function openCenterDashboard(id, name) {
  sessionStorage.setItem('selectedCenter', id);
  sessionStorage.setItem('selectedCenterName', name);
  window.location.href = 'dashboard.html';
}

function renderQuickCenterPills(list) {
  const wrap = document.getElementById('heroQuickCentersWrap');
  const pillsEl = document.getElementById('heroCenterPills');
  const countEl = document.getElementById('heroCentersCount');
  if (countEl) countEl.textContent = String(list.length);
  if (!wrap || !pillsEl) return;

  pillsEl.innerHTML = '';
  if (!list.length) {
    wrap.classList.add('hidden');
    return;
  }
  list.forEach(({ id, name }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hero-center-pill';
    btn.innerHTML = `<img src="icons/ui-center-pill.svg" alt="" class="ui-icon" aria-hidden="true"> <span>${escapeHtml(name)}</span> →`;
    btn.addEventListener('click', () => openCenterDashboard(id, name));
    pillsEl.appendChild(btn);
  });
  wrap.classList.remove('hidden');
}

function renderCenterCards(list) {
  centerGrid.innerHTML = '';
  list.forEach(({ id, name }) => {
    const card = document.createElement('div');
    card.className = 'center-card';
    card.style.cursor = 'pointer';
    card.innerHTML = `<div class="card-icon"><img src="icons/center.svg" alt="" class="card-icon-img" decoding="async"></div> <h3>${escapeHtml(name)}</h3> <p>${escapeHtml(t('centers.cardDescription'))}</p> <span class="center-card-cta">${escapeHtml(t('hub.openDashboardCta'))}</span>`;
    card.addEventListener('click', () => openCenterDashboard(id, name));
    centerGrid.appendChild(card);
  });
  renderQuickCenterPills(list);
}

function saveCentersCache() {
  if (!activeUid || !centersResolved) return;
  writeCache(`kumonCentersCache:${activeUid}`, {
    name: currentDisplayName,
    isAdmin: currentUserIsAdmin,
    isManager: isCurrentUserManager,
    centers: accessibleCenters
  });
}

function renderCentersGrid() {
  if (!centersState.snapshot || !centersState.permissions) return;
  const list = [];
  Object.entries(centersState.snapshot).forEach(([centerId, centerData]) => {
    if (centerData?.isDisabled === true) return;
    if (centersState.isAdmin || centersState.permissions[centerId] === true) {
      list.push({ id: centerId, name: centerData?.name || centerId });
    }
  });
  accessibleCenters = list;

  if (list.length) {
    renderCenterCards(list);
  } else {
    renderQuickCenterPills([]);
    centerGrid.innerHTML = `<div class="center-card" style="cursor: default; border-left: 4px solid #dc3545; grid-column: 1 / -1;"> <div class="card-icon"><img src="icons/no-access.svg" alt="" class="card-icon-img" decoding="async"></div> <h3>${escapeHtml(t('centers.noAccessTitle'))}</h3> <p>${escapeHtml(t('centers.noAccessBody'))}</p> </div>`;
  }

  centersLoader?.classList.add('hidden');
  saveCentersCache();

  if (!centersResolved) {
    centersResolved = true;
    centersFirstResolve(list);
  }
}

function renderCentersError() {
  centersLoader?.classList.add('hidden');
  centerGrid.innerHTML = `<p style="text-align:center; color:#dc3545; grid-column: 1/-1;"> ${escapeHtml(t('centers.errorLoading'))} </p>`;
  if (!centersResolved) {
    centersResolved = true;
    centersFirstResolve([]);
  }
}

function subscribeCenters() {
  if (centersSubscribed) return;
  centersSubscribed = true;
  getCentersMeta()
    .then((meta) => {
      centersState.snapshot = meta || {};
      settleCentersSnapshot();
      if (pageRevealed) renderCentersGrid();
    })
    .catch((error) => {
      console.error('Error loading centers:', error);
      centersLoadError = true;
      settleCentersSnapshot();
      if (pageRevealed) renderCentersError();
    });
}

/* =========================================
   REVEAL
========================================= */
function revealPage() {
  if (pageRevealed) return;
  pageRevealed = true;
  centersLoader?.classList.add('hidden');
  pageLoader?.classList.add('hidden');
  window.__kumonHomeReady = true;
  try { window.dispatchEvent(new CustomEvent('kumon-home-ready')); } catch {}
}

setTimeout(() => {
  if (pageRevealed) return;
  console.warn('Centers reveal timeout — showing fallback.');
  if (!centersResolved) {
    if (centersState.snapshot && centersState.permissions && !centersLoadError) {
      renderCentersGrid();
    } else {
      renderCentersError();
    }
  }
  revealPage();
}, REVEAL_TIMEOUT_MS);

function paintHeaderFromCache(user) {
  const idc = readIdentityCache(user.uid);
  const c = readCache(`kumonCentersCache:${user.uid}`);

  const name = idc?.name || c?.name || getStoredUserName() || user.email;
  if (userEmailEl) {
    userEmailEl.textContent = name;
    userEmailEl.title = user.email || '';
  }

  const mgr = idc ? !!idc.isManager : !!c?.isManager;
  const adm = idc ? !!idc.isAdmin : !!c?.isAdmin;
  currentUserIsAdmin = adm;
  document.body.classList.toggle('is-manager-or-admin', mgr);
  document.body.classList.toggle('is-master-admin', adm);
  updateWelcomeHero(name, mgr, adm);
  applyToolsFilter();

  const b = readCache('kumonBulletinCache');
  if (b?.items?.length) renderBulletinItems(b.items);
}

/* =========================================
   📢 BULLETIN + ANNOUNCEMENTS
========================================= */
let announcementsSubscribed = false;
let bulletinAnnouncements = {};

function getLang() {
  const l = typeof currentLanguage === 'function' ? currentLanguage() : currentLanguage;
  return l === 'zh-TW' ? 'zh-TW' : 'en';
}

function bulletinHtmlToPlainText(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = String(html || '').replace(/<[^>]*>/g, ' ');
  return (tmp.textContent || '').replace(/\s+/g, ' ').trim();
}

function makeBulletinExcerpt(text, maxLen = 110) {
  if (!text) return '';
  return text.length <= maxLen ? text : text.slice(0, maxLen).trimEnd() + '…';
}

function formatBulletinDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (isNaN(date.getTime())) return String(value);
  const locale = getLang() === 'zh-TW' ? 'zh-TW' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

function normalizeTag(raw) {
  return String(raw || '').replace(/#/g, '').trim();
}

function hashTag(tag) {
  const s = String(tag || '').toLowerCase().trim();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function tagColorClass(tag) {
  return 'tag-color-' + (hashTag(tag) % 10);
}

function renderBulletinTagPills(tags) {
  if (!Array.isArray(tags)) return '';
  return tags
    .map(normalizeTag)
    .filter(Boolean)
    .map((tag) => `<span class="tag-pill ${tagColorClass(tag)}">#${escapeHtml(tag)}</span>`)
    .join('');
}

function bulletinCardTemplate(id, a) {
  const excerpt = a.excerpt ?? makeBulletinExcerpt(bulletinHtmlToPlainText(a.html));
  const tagsHtml = renderBulletinTagPills(a.hashtags);
  return `<a class="bulletin-card" href="announcements.html#announcement/${encodeURIComponent(id)}"> <div class="bulletin-card-top"> <span class="bulletin-card-title">${escapeHtml(a.title || '')}</span> <span class="bulletin-card-date">${escapeHtml(formatBulletinDate(a.createdAt))}</span> </div> ${tagsHtml ? `<div class="bulletin-card-tags">${tagsHtml}</div>` : ''} <p class="bulletin-card-excerpt">${escapeHtml(excerpt)}</p> <div class="bulletin-card-footer"> <span class="bulletin-card-author"><img src="icons/ui-user.svg" alt="" class="ui-icon ui-icon-sm" aria-hidden="true"> ${escapeHtml(a.createdByName || t('common.unknown'))}</span> <span class="bulletin-card-cta">${escapeHtml(t('bulletin.readMore'))}</span> </div> </a>`;
}

function renderBulletinItems(items) {
  const grid = document.getElementById('bulletinPreviewGrid');
  if (!grid) return;
  if (!items.length) {
    grid.innerHTML = `<div class="bulletin-empty">${escapeHtml(t('bulletin.empty'))}</div>`;
    return;
  }
  grid.innerHTML = items.map((i) => bulletinCardTemplate(i.id, i)).join('');
}

function renderBulletinSkeleton() {
  const grid = document.getElementById('bulletinPreviewGrid');
  if (!grid || grid.innerHTML.trim()) return;
  grid.innerHTML = Array(3).fill(`<div class="bulletin-card bulletin-skeleton"> <div class="sk-line sk-title"></div> <div class="sk-line"></div> <div class="sk-line sk-short"></div> </div>`).join('');
}

function renderBulletinPreview() {
  const grid = document.getElementById('bulletinPreviewGrid');
  if (!grid) return;
  const latest = Object.entries(bulletinAnnouncements || {})
    .sort((a, b) => timestampMs(b[1]?.createdAt) - timestampMs(a[1]?.createdAt))
    .slice(0, 3);
  const items = latest.map(([id, a]) => ({
    id,
    title: a?.title || '',
    createdAt: a?.createdAt,
    createdByName: a?.createdByName,
    hashtags: a?.hashtags,
    excerpt: makeBulletinExcerpt(bulletinHtmlToPlainText(a?.html))
  }));
  renderBulletinItems(items);
  writeCache('kumonBulletinCache', { items });
}

function subscribeAnnouncements() {
  if (announcementsSubscribed) return;
  announcementsSubscribed = true;
  onValue(
    ref(db, 'announcements'),
    (snapshot) => {
      const data = snapshot.val() || {};
      bulletinAnnouncements = data;
      unifiedAnnouncementsCache = data;
      renderBulletinPreview();
      if (unifiedCurrentUserUid) processUnifiedNotifications();
    },
    (error) => {
      console.error('Error loading announcements:', error);
      const grid = document.getElementById('bulletinPreviewGrid');
      if (grid) {
        grid.innerHTML = `<div class="bulletin-empty">${escapeHtml(t('bulletin.loadFailed'))}</div>`;
      }
    }
  );
}

/* =========================================
   EMPLOYEE MISSING CLOCK-OUT CHECK
   Excludes anything already pending/confirmed
   for EITHER the login id or the employee id.
========================================= */
async function checkMissingClockOuts() {
  const user = auth.currentUser;
  if (!user) return { hasMissing: false };
  try {
    const dates = recentDateKeys(PERF.MISSING_CLOCKOUT_LOOKBACK_DAYS);
    const [dayValues, allVerifs] = await Promise.all([
      Promise.all(
        dates.map((date) =>
          getOnce(`timecards/${date}/${user.uid}`).catch(() => null)
        )
      ),
      loadAllVerifications()
    ]);

    const myIds = new Set([user.uid, currentEmployeeId].filter(Boolean).map(String));
    const excludedVerificationKeys = new Set(localSubmittedKeys);

    Object.values(allVerifs || {}).forEach((v) => {
      if (!v) return;
      const status = String(v.status || '').toLowerCase();
      if (status !== 'pending' && status !== 'confirmed') return;
      if (!myIds.has(String(v.empId || ''))) return;
      excludedVerificationKeys.add(verificationKey(v.date, v.inTime));
    });

    const missingRecords = [];
    dates.forEach((date, i) => {
      const empData = dayValues[i];
      if (!empData || !empData.logs) return;
      const rawLogs = Array.isArray(empData.logs) ? empData.logs : Object.values(empData.logs);
      const sortedLogs = [...rawLogs].sort((a, b) => String(a.time).localeCompare(String(b.time)));
      let currentIn = null;
      for (const log of sortedLogs) {
        if (log.type === 'in') {
          if (currentIn) {
            const recordKey = verificationKey(date, currentIn.time);
            if (!excludedVerificationKeys.has(recordKey)) {
              missingRecords.push({
                date,
                center: currentIn.location,
                inTime: currentIn.time,
                missingType: 'out'
              });
            }
          }
          currentIn = log;
        } else if (log.type === 'out') {
          if (currentIn) currentIn = null;
        }
      }
      if (currentIn) {
        const recordKey = verificationKey(date, currentIn.time);
        if (!excludedVerificationKeys.has(recordKey)) {
          missingRecords.push({
            date,
            center: currentIn.location,
            inTime: currentIn.time,
            missingType: 'out'
          });
        }
      }
    });

    if (missingRecords.length > 0) {
      return { hasMissing: true, onClose: showMissingClockOutModal(missingRecords) };
    }
    return { hasMissing: false };
  } catch (err) {
    console.error('Error checking missing clock-outs:', err);
    return { hasMissing: false };
  }
}

/* =========================================
   MISSING CLOCK-OUT MODAL
========================================= */
function showMissingClockOutModal(records) {
  return new Promise((resolve) => {
    let modal = document.getElementById('missingClockOutModal');
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (modal) modal.style.display = 'none';
      resolve();
    };

    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'missingClockOutModal';
      modal.className = 'modal';
      modal.style.zIndex = '10000';
      modal.innerHTML = `
        <div class="modal-content" style="max-width: 600px; text-align: left;">
          <button class="close-btn" id="closeMissingModalBtn" type="button">&times;</button>
          <h3 style="text-align: center; color: #dc3545; margin-bottom: 1rem;">
            ${escapeHtml(t('missing.title'))}
          </h3>
          <p style="color: #666; margin-bottom: 1.5rem; text-align: center;">
            ${escapeHtml(t('missing.intro'))}
          </p>
          <div id="missingRecordsList" style="max-height: 400px; overflow-y: auto; margin-bottom: 1rem;"></div>
          <div style="display:flex; gap:1rem; justify-content:flex-end;">
            <button class="secondary" id="remindLaterBtn" type="button">
              ${escapeHtml(t('missing.remindLater'))}
            </button>
            <button class="primary" id="submitMissingClockOutsBtn" type="button">
              ${escapeHtml(t('missing.submitForReview'))}
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const closeBtn = document.getElementById('closeMissingModalBtn');
    const remindBtn = document.getElementById('remindLaterBtn');
    if (closeBtn) closeBtn.onclick = finish;
    if (remindBtn) remindBtn.onclick = finish;

    const list = document.getElementById('missingRecordsList');
    list.innerHTML = '';
    records.forEach((rec) => {
      const item = document.createElement('div');
      item.style.cssText = `
        padding: 0.75rem;
        background: #f8f9fa;
        border-radius: 6px;
        margin-bottom: 0.5rem;
        border: 1px solid #e2e8f0;
      `;
      item.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
          <span style="font-weight:600; color:#4682B4;">📅 ${escapeHtml(rec.date)}</span>
          <span style="font-size:0.85rem; color:#666;">📍 ${escapeHtml(rec.center || t('common.unknown'))}</span>
        </div>
        <div style="font-size:0.9rem; margin-bottom:0.5rem;">
          ${escapeHtml(t('missing.clockIn'))}: <strong>${escapeHtml(rec.inTime)}</strong> |
          ${escapeHtml(t('missing.missing'))}: <strong style="color:#dc3545;">${escapeHtml(t('missing.clockOut'))}</strong>
        </div>
        <label style="font-size:0.85rem; font-weight:500; display:block; margin-bottom:0.25rem;">
          ${escapeHtml(t('missing.proposedClockOut'))}
        </label>
        <input
          type="time"
          class="missing-time-input"
          data-emp-id="${escapeHtml(auth.currentUser.uid)}"
          data-date="${escapeHtml(rec.date)}"
          data-center="${escapeHtml(rec.center || '')}"
          data-in-time="${escapeHtml(rec.inTime)}"
          data-missing-type="${escapeHtml(rec.missingType)}"
          style="width:100%; padding:0.5rem; border:1px solid #cbd5e1; border-radius:4px;"
        >
      `;
      list.appendChild(item);
    });

    modal.style.display = 'flex';

    const submitBtn = document.getElementById('submitMissingClockOutsBtn');
    if (submitBtn) {
      const newSubmitBtn = submitBtn.cloneNode(true);
      submitBtn.parentNode.replaceChild(newSubmitBtn, submitBtn);
      newSubmitBtn.disabled = false;
      newSubmitBtn.textContent = t('missing.submitForReview');
      newSubmitBtn.addEventListener('click', async () => {
        const inputs = document.querySelectorAll('.missing-time-input');
        const recordsToSubmit = [];
        let hasError = false;
        let timeError = false;
        inputs.forEach((input) => {
          const time = input.value;
          const inTime = input.dataset.inTime;
          if (!time) {
            hasError = true;
            input.style.borderColor = '#dc3545';
          } else if (normTime(time) <= normTime(inTime)) {
            timeError = true;
            input.style.borderColor = '#dc3545';
          } else {
            input.style.borderColor = '#cbd5e1';
            recordsToSubmit.push({
              empId: input.dataset.empId,
              date: input.dataset.date,
              center: input.dataset.center,
              inTime,
              missingType: input.dataset.missingType,
              proposedTime: time
            });
          }
        });
        if (hasError) { alert(t('missing.fillAllMissing')); return; }
        if (timeError) { alert(t('missing.outAfterIn')); return; }

        newSubmitBtn.disabled = true;
        newSubmitBtn.textContent = t('missing.submitting');
        try {
          const userName = currentDisplayName || getStoredUserName();
          const allVerifs = await loadAllVerifications();
          const myIds = new Set([auth.currentUser.uid, currentEmployeeId].filter(Boolean).map(String));

          const existingByKey = new Map();
          Object.entries(allVerifs || {}).forEach(([id, v]) => {
            if (v?.date && v?.inTime && myIds.has(String(v.empId || ''))) {
              existingByKey.set(verificationKey(v.date, v.inTime), id);
            }
          });

          for (const rec of recordsToSubmit) {
            const key = verificationKey(rec.date, rec.inTime);
            const existingId = existingByKey.get(key) || null;
            const verificationData = {
              empId: rec.empId,
              empName: userName,
              date: rec.date,
              center: rec.center,
              inTime: rec.inTime,
              missingType: rec.missingType,
              proposedOutTime: rec.missingType === 'out' ? rec.proposedTime : '',
              status: 'pending',
              requestedAt: new Date().toISOString(),
              resubmittedAt: existingId ? new Date().toISOString() : null
            };
            if (existingId) {
              await update(ref(db, `timecardVerifications/${existingId}`), verificationData);
            } else {
              await set(push(ref(db, 'timecardVerifications')), verificationData);
            }
            localSubmittedKeys.add(key);
          }

          invalidateVerifsCache();
          alert(t('missing.submittedSuccess'));
          finish();
        } catch (err) {
          console.error(err);
          alert(t('missing.submitFailed'));
        } finally {
          newSubmitBtn.disabled = false;
          newSubmitBtn.textContent = t('missing.submitForReview');
        }
      });
    }
  });
}

/* =========================================
   MANAGER PENDING APPROVAL CHECK
   Reads the records directly and accepts the
   field variants used across the system.
========================================= */
async function checkPendingApprovals({ isAdmin = false, accessibleCenters = [], currentUser = null }) {
  try {
    const allVerifs = await loadAllVerifications();
    const pendingEntries = Object.entries(allVerifs || {}).filter(
      ([, v]) => String(v?.status || '').toLowerCase() === 'pending'
    );
    if (!pendingEntries.length) return;

    const uniqueEmpIds = [...new Set(pendingEntries.map(([, v]) => v?.empId).filter(Boolean))];
    const employees = {};
    await Promise.all(
      uniqueEmpIds.map(async (id) => {
        try {
          const e = await getOnce(`employees/${id}`);
          if (e) employees[id] = e;
        } catch { /* fall back to empName saved on the verification */ }
      })
    );

    const accessibleCenterNames = new Set(accessibleCenters.map((c) => normalizeText(c.name)));
    const accessibleCenterIds = new Set(accessibleCenters.map((c) => c.id));

    const pending = pendingEntries
      .map(([id, v]) => {
        const emp = employees[v.empId] || {};
        const displayName = emp.displayName || emp.englishName || v.empName || emp.name || v.empId || t('common.unknown');
        const proposedOutTime = v.proposedOutTime || v.proposedTime || v.proposedClockOut || '';
        const missingType = String(v.missingType || 'out').toLowerCase().replace(/[\s_-]/g, '');
        return { id, ...v, displayName, proposedOutTime, missingType };
      })
      .filter((v) => ['out', 'clockout', 'timeout'].includes(v.missingType) && v.proposedOutTime)
      .filter((v) => {
        if (isAdmin) return true;
        if (currentUser && v.empId === currentUser.uid) return true;
        const rawCenterId = String(v.centerId || '');
        if (rawCenterId && accessibleCenterIds.has(rawCenterId)) return true;
        const rawCenter = String(v.center || '');
        if (rawCenter && accessibleCenterIds.has(rawCenter)) return true;
        const centerName = normalizeText(rawCenter);
        if (!centerName) return false;
        if (accessibleCenterNames.has(centerName)) return true;
        for (const n of accessibleCenterNames) {
          if (n && (centerName.includes(n) || n.includes(centerName))) return true;
        }
        return false;
      })
      .sort((a, b) => {
        const dateA = String(a.date || '');
        const dateB = String(b.date || '');
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        const requestedA = String(a.requestedAt || a.resubmittedAt || '');
        const requestedB = String(b.requestedAt || b.resubmittedAt || '');
        if (requestedA !== requestedB) return requestedB.localeCompare(requestedA);
        return String(a.displayName || '').localeCompare(String(b.displayName || ''));
      });

    if (pending.length > 0) showPendingApprovalsModal(pending);
  } catch (err) {
    console.error('Error checking pending approvals:', err);
  }
}

/* =========================================
   MANAGER PENDING APPROVAL MODAL
========================================= */
function showPendingApprovalsModal(records) {
  const existing = document.getElementById('pendingApprovalsModal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'pendingApprovalsModal';
  modal.className = 'modal';
  modal.style.zIndex = '10001';
  modal.innerHTML = `<div class="modal-content pending-approvals-modal"> <button class="close-btn pending-close-btn" type="button">×</button> <h3 style="text-align:center; color:#4682B4; margin-bottom:1rem;"> ${escapeHtml(t('pending.title'))} </h3> <p style="color:#666; margin-bottom:1rem; text-align:center;"> ${escapeHtml(t('pending.intro'))} </p> <div class="pending-summary"> <span id="pendingApprovalCount" class="pending-count"></span> <span class="pending-hint">${escapeHtml(t('pending.hint'))}</span> </div> <div class="pending-table-wrapper"> <table class="pending-approvals-table"> <thead> <tr> <th> <input type="checkbox" id="selectAllPending" class="pending-checkbox"> </th> <th>${escapeHtml(t('pending.employee'))}</th> <th>${escapeHtml(t('pending.date'))}</th> <th>${escapeHtml(t('pending.center'))}</th> <th>${escapeHtml(t('pending.clockIn'))}</th> <th>${escapeHtml(t('pending.proposedOut'))}</th> <th>${escapeHtml(t('pending.requested'))}</th> <th>${escapeHtml(t('pending.actions'))}</th> </tr> </thead> <tbody id="pendingApprovalsTableBody"></tbody> </table> </div> <div class="pending-modal-actions"> <button class="secondary pending-close-btn" type="button"> ${escapeHtml(t('pending.close'))} </button> <button class="danger" id="denySelectedPendingBtn" type="button" disabled> ${escapeHtml(t('pending.denySelected'))} </button> <button class="primary" id="approveSelectedPendingBtn" type="button" disabled> ${escapeHtml(t('pending.approveSelected'))} </button> </div> </div>`;
  document.body.appendChild(modal);

  const tbody = modal.querySelector('#pendingApprovalsTableBody');
  const countEl = modal.querySelector('#pendingApprovalCount');
  const selectAll = modal.querySelector('#selectAllPending');
  const approveSelectedBtn = modal.querySelector('#approveSelectedPendingBtn');
  const denySelectedBtn = modal.querySelector('#denySelectedPendingBtn');

  function updateCount() {
    const remaining = tbody.querySelectorAll('tr.pending-row').length;
    countEl.textContent = `${remaining} ${t('pending.approvalLabel')}`;
    if (remaining === 0) {
      tbody.innerHTML = `<tr class="pending-empty-row"> <td colspan="8">${escapeHtml(t('pending.noPending'))}</td> </tr>`;
      selectAll.checked = false;
      selectAll.indeterminate = false;
      selectAll.disabled = true;
      approveSelectedBtn.disabled = true;
      denySelectedBtn.disabled = true;
    } else {
      selectAll.disabled = false;
    }
  }

  function getSelectedIds() {
    return Array.from(modal.querySelectorAll('.pending-select:checked')).map((cb) => cb.value);
  }

  function updateBulkButtons() {
    const selected = getSelectedIds();
    approveSelectedBtn.disabled = selected.length === 0;
    denySelectedBtn.disabled = selected.length === 0;
    const boxes = Array.from(tbody.querySelectorAll('.pending-select:not(:disabled)'));
    selectAll.checked = boxes.length > 0 && boxes.every((cb) => cb.checked);
    selectAll.indeterminate = boxes.some((cb) => cb.checked) && !boxes.every((cb) => cb.checked);
  }

  records.forEach((rec) => {
    const tr = document.createElement('tr');
    tr.className = 'pending-row';
    tr.dataset.id = rec.id;
    const requested = formatRequestedTimestamp(rec.requestedAt || rec.resubmittedAt);
    tr.innerHTML = `<td><input type="checkbox" class="pending-select pending-checkbox" value="${escapeHtml(rec.id)}"></td> <td>${escapeHtml(rec.displayName || t('common.unknown'))}</td> <td>${escapeHtml(rec.date || '-')}</td> <td>${escapeHtml(rec.center || '-')}</td> <td>${escapeHtml(rec.inTime || '-')}</td> <td><strong>${escapeHtml(rec.proposedOutTime || '-')}</strong></td> <td>${escapeHtml(requested)}</td> <td> <div class="pending-row-actions"> <button class="primary btn-small pending-approve-btn" type="button">${escapeHtml(t('pending.approve'))}</button> <button class="danger btn-small pending-deny-btn" type="button">${escapeHtml(t('pending.deny'))}</button> </div> </td>`;
    tbody.appendChild(tr);
  });

  updateCount();
  updateBulkButtons();

  modal.querySelectorAll('.pending-close-btn').forEach((btn) => {
    btn.addEventListener('click', () => modal.remove());
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });

  selectAll.addEventListener('change', () => {
    modal.querySelectorAll('.pending-select:not(:disabled)').forEach((cb) => {
      cb.checked = selectAll.checked;
    });
    updateBulkButtons();
  });

  tbody.addEventListener('change', (e) => {
    if (e.target.classList.contains('pending-select')) updateBulkButtons();
  });

  approveSelectedBtn.addEventListener('click', async () => {
    const ids = getSelectedIds();
    if (ids.length === 0) return;
    if (!confirm(t('pending.confirmApproveSelected', { count: ids.length }))) return;
    approveSelectedBtn.disabled = true;
    denySelectedBtn.disabled = true;
    selectAll.disabled = true;
    for (const id of ids) {
      await processPendingVerification(id, true, { tbody, updateCount });
    }
    selectAll.disabled = tbody.querySelectorAll('tr.pending-row').length === 0;
    updateBulkButtons();
  });

  denySelectedBtn.addEventListener('click', async () => {
    const ids = getSelectedIds();
    if (ids.length === 0) return;
    if (!confirm(t('pending.confirmDenySelected', { count: ids.length }))) return;
    approveSelectedBtn.disabled = true;
    denySelectedBtn.disabled = true;
    selectAll.disabled = true;
    for (const id of ids) {
      await processPendingVerification(id, false, { tbody, updateCount });
    }
    selectAll.disabled = tbody.querySelectorAll('tr.pending-row').length === 0;
    updateBulkButtons();
  });

  tbody.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const row = btn.closest('tr.pending-row');
    if (!row) return;
    const id = row.dataset.id;
    if (btn.classList.contains('pending-approve-btn')) {
      if (!confirm(t('pending.confirmApproveSingle'))) return;
      await processPendingVerification(id, true, { tbody, updateCount });
      updateBulkButtons();
    }
    if (btn.classList.contains('pending-deny-btn')) {
      if (!confirm(t('pending.confirmDenySingle'))) return;
      await processPendingVerification(id, false, { tbody, updateCount });
      updateBulkButtons();
    }
  });
}

/* =========================================
   APPROVE / DENY PENDING VERIFICATION
========================================= */
async function processPendingVerification(id, approve, ui) {
  const row = ui?.tbody
    ? Array.from(ui.tbody.querySelectorAll('tr.pending-row')).find((r) => r.dataset.id === id)
    : null;
  const buttons = row ? Array.from(row.querySelectorAll('button')) : [];
  const checkbox = row ? row.querySelector('.pending-select') : null;

  try {
    buttons.forEach((b) => (b.disabled = true));
    if (checkbox) checkbox.disabled = true;

    const vSnap = await get(ref(db, `timecardVerifications/${id}`));
    if (!vSnap.exists()) {
      if (row) row.remove();
      if (ui?.updateCount) ui.updateCount();
      return;
    }
    const v = vSnap.val();
    if (String(v.status || '').toLowerCase() !== 'pending') {
      if (row) row.remove();
      if (ui?.updateCount) ui.updateCount();
      return;
    }

    if (approve) {
      const proposedOutTime = v.proposedOutTime || v.proposedTime || v.proposedClockOut;
      if (!v.date || !v.empId || !proposedOutTime) {
        throw new Error('Missing required verification data.');
      }
      const location = v.center || 'Manual Fix';
      await update(ref(db, `timecardVerifications/${id}`), {
        status: 'confirmed',
        resolvedBy: auth.currentUser?.uid || '',
        resolvedAt: new Date().toISOString(),
        actualOutTime: proposedOutTime
      });

      const daySnap = await get(ref(db, `timecards/${v.date}/${v.empId}`));
      let logs = daySnap.val()?.logs || [];
      if (!Array.isArray(logs)) logs = Object.values(logs);
      const alreadyExists = logs.some(
        (log) =>
          log?.type === 'out' &&
          normTime(log?.time) === normTime(proposedOutTime) &&
          normalizeText(log?.location) === normalizeText(location)
      );
      if (!alreadyExists) {
        logs.push({ type: 'out', time: proposedOutTime, location });
        logs.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
        await update(ref(db, `timecards/${v.date}/${v.empId}`), { logs });
      }
    } else {
      await update(ref(db, `timecardVerifications/${id}`), {
        status: 'denied',
        resolvedBy: auth.currentUser?.uid || '',
        resolvedAt: new Date().toISOString()
      });
    }

    invalidateVerifsCache();
    if (row) row.remove();
    if (ui?.updateCount) ui.updateCount();
  } catch (err) {
    console.error('Error processing pending verification:', err);
    alert(t(approve ? 'pending.approveFailed' : 'pending.denyFailed'));
    buttons.forEach((b) => (b.disabled = false));
    if (checkbox) checkbox.disabled = false;
  }
}

/* =========================================
   🔔 UNIFIED NOTIFICATIONS
========================================= */
let unifiedNotifications = [];
let unifiedLeavesCache = {};
let unifiedAnnouncementsCache = {};
let unifiedProfileEditsCache = {};
let unifiedNotificationState = {};
let unifiedCurrentUserUid = null;
let unifiedNotifSubscribed = false;
let unifiedNotifUiBound = false;
let notifDbWriteDenied = false;

function notifStateStorageKey(uid) {
  return `kumonNotifState:${uid || unifiedCurrentUserUid || 'default'}`;
}

function normalizeNotifState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const read = {};
  if (src.read && typeof src.read === 'object') {
    Object.entries(src.read).forEach(([k, v]) => {
      if (v === true) read[k] = true;
    });
  }
  const clearedAt = Number(src.clearedAt) || 0;
  return {
    clearedAt,
    readAllAt_leave: Math.max(Number(src.readAllAt_leave) || 0, clearedAt),
    readAllAt_announcement: Math.max(Number(src.readAllAt_announcement) || 0, clearedAt),
    readAllAt_profileEdit: Math.max(Number(src.readAllAt_profileEdit) || 0, clearedAt),
    read
  };
}

function readLocalNotifState(uid) {
  try {
    const raw = localStorage.getItem(notifStateStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? normalizeNotifState(parsed) : null;
  } catch {
    return null;
  }
}

function writeLocalNotifState(uid, state) {
  if (!uid) return;
  try {
    localStorage.setItem(notifStateStorageKey(uid), JSON.stringify(normalizeNotifState(state)));
  } catch { /* non-fatal */ }
}

function mergeNotifStates(a, b) {
  const sA = normalizeNotifState(a);
  const sB = normalizeNotifState(b);
  const clearedAt = Math.max(sA.clearedAt, sB.clearedAt);
  return {
    clearedAt,
    readAllAt_leave: Math.max(sA.readAllAt_leave, sB.readAllAt_leave, clearedAt),
    readAllAt_announcement: Math.max(sA.readAllAt_announcement, sB.readAllAt_announcement, clearedAt),
    readAllAt_profileEdit: Math.max(sA.readAllAt_profileEdit, sB.readAllAt_profileEdit, clearedAt),
    read: { ...sA.read, ...sB.read }
  };
}

function getNotifActionTimestamp() {
  const maxItemTime = unifiedNotifications.reduce(
    (max, item) => Math.max(max, Number(item?.time) || 0),
    0
  );
  return Math.max(Date.now() + serverTimeOffsetMs, maxItemTime);
}

function isPermissionDeniedError(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toUpperCase();
  return code.includes('PERMISSION_DENIED') || msg.includes('PERMISSION_DENIED') || msg.includes('PERMISSION DENIED');
}

function notifText(key, fallback) {
  try {
    const translated = t(key);
    return translated && translated !== key ? translated : fallback;
  } catch {
    return fallback;
  }
}

function escapeNotificationHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeNotificationKey(key) {
  return String(key || '').replace(/[.#$/[\]]/g, '_');
}

function getTimeAgo(timestamp) {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return t('notifications.justNow');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('notifications.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('notifications.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  return t('notifications.daysAgo', { count: days });
}

function getNotificationReadAllAt(category) {
  return Number(unifiedNotificationState?.[`readAllAt_${category}`] || 0);
}

function getNotificationClearedAt() {
  return Number(unifiedNotificationState?.clearedAt || 0);
}

function isNotificationRead(id, time, category) {
  if (time <= getNotificationReadAllAt(category)) return true;
  const reads = unifiedNotificationState?.read || {};
  return reads[safeNotificationKey(id)] === true;
}

function isNotificationCleared(time) {
  return time <= getNotificationClearedAt();
}

function buildLeaveNotificationItems() {
  const items = [];
  Object.entries(unifiedLeavesCache || {}).forEach(([leaveId, leave]) => {
    if (!leave || !leave.status || !leave.empId) return;
    const status = normalizeText(leave.status);
    if (!['pending', 'approved', 'rejected'].includes(status)) return;

    if (!isCurrentUserManager) {
      if (leave.empId !== currentEmployeeId) return;
      if (status !== 'approved' && status !== 'rejected') return;
    }

    const appliedAt = timestampMs(leave.appliedAt);
    const reviewedAt = timestampMs(leave.reviewedAt);
    const eventTime = status === 'pending' ? (appliedAt || reviewedAt) : (reviewedAt || appliedAt);
    if (!eventTime) return;
    if (isNotificationCleared(eventTime)) return;

    const notificationId = `leave:${leaveId}:${status}`;
    let icon = '<img src="icons/ui-notif-leave.svg" alt="" class="ui-icon" aria-hidden="true">';
    let statusLabel = notifText('notifications.newApplication', 'New Application');
    if (status === 'approved') {
      icon = '<img src="icons/ui-notif-approved.svg" alt="" class="ui-icon" aria-hidden="true">';
      statusLabel = notifText('notifications.approved', 'Approved');
    }
    if (status === 'rejected') {
      icon = '<img src="icons/ui-notif-rejected.svg" alt="" class="ui-icon" aria-hidden="true">';
      statusLabel = notifText('notifications.rejected', 'Rejected');
    }

    const leaveTypeLabel = leave.typeLabel || leave.type || notifText('notifications.leave', 'Leave');
    const title = isCurrentUserManager
      ? (leave.empName || notifText('common.unknown', 'Unknown'))
      : notifText('notifications.yourLeave', 'Your leave');

    let desc;
    if (!isCurrentUserManager) {
      desc = status === 'approved'
        ? notifText('notifications.yourLeaveApproved', 'Your leave was approved')
        : notifText('notifications.yourLeaveRejected', 'Your leave was rejected');
    } else {
      desc = `${statusLabel} · ${leaveTypeLabel}`;
    }

    items.push({
      id: notificationId,
      category: 'leave',
      time: eventTime,
      isUnread: !isNotificationRead(notificationId, eventTime, 'leave'),
      icon,
      title,
      desc,
      meta: `${leave.dateFrom || '?'} → ${leave.dateTo || '?'} · ${getTimeAgo(eventTime)}`,
      route: 'leave.html'
    });
  });
  return items;
}

function buildAnnouncementNotificationItems() {
  const items = [];
  Object.entries(unifiedAnnouncementsCache || {}).forEach(([announcementId, announcement]) => {
    if (!announcement) return;
    const time = timestampMs(announcement.createdAt);
    if (!time) return;
    if (isNotificationCleared(time)) return;

    const notificationId = `announcement:${announcementId}`;
    const excerpt = makeBulletinExcerpt(bulletinHtmlToPlainText(announcement.html), 120);
    const author = announcement.createdByName ? `${announcement.createdByName} · ` : '';

    items.push({
      id: notificationId,
      category: 'announcement',
      time,
      isUnread: !isNotificationRead(notificationId, time, 'announcement'),
      icon: '<img src="icons/ui-notif-announcement.svg" alt="" class="ui-icon" aria-hidden="true">',
      title: announcement.title || notifText('notifications.announcement', 'Announcement'),
      desc: excerpt || notifText('notifications.newAnnouncement', 'New announcement'),
      meta: `${author}${getTimeAgo(time)}`,
      route: `announcements.html#announcement/${encodeURIComponent(announcementId)}`
    });
  });
  return items;
}

function flattenProfileEdits(raw) {
  const list = [];
  if (!raw || typeof raw !== 'object') return list;
  Object.entries(raw).forEach(([empId, empEdits]) => {
    if (!empEdits || typeof empEdits !== 'object') return;
    Object.entries(empEdits).forEach(([editId, edit]) => {
      if (!edit || typeof edit !== 'object') return;
      list.push({ empId, editId, ...edit });
    });
  });
  return list;
}

function updateTeacherProfileCardBadge() {
  const badge = document.getElementById('teacherProfilePendingBadge');
  const heroPendingEl = document.getElementById('heroPendingEditsCount');
  const heroPendingLink = document.getElementById('heroStatPendingLink');
  if (!badge) return;
  if (!isCurrentUserManager) {
    badge.style.display = 'none';
    badge.dataset.count = '';
    if (heroPendingEl) heroPendingEl.textContent = '0';
    heroPendingLink?.classList.remove('has-alert');
    try { sessionStorage.setItem('kumonPendingProfileEditsCount', '0'); } catch {}
    window.dispatchEvent(new CustomEvent('kumon-pending-edits-change', { detail: { count: 0 } }));
    return;
  }
  const pendingCount = flattenProfileEdits(unifiedProfileEditsCache)
    .filter((e) => normalizeText(e.status) === 'pending')
    .length;
  if (heroPendingEl) heroPendingEl.textContent = String(pendingCount);
  heroPendingLink?.classList.toggle('has-alert', pendingCount > 0);
  try { sessionStorage.setItem('kumonPendingProfileEditsCount', String(pendingCount)); } catch {}
  window.dispatchEvent(new CustomEvent('kumon-pending-edits-change', { detail: { count: pendingCount } }));
  if (pendingCount > 0) {
    const label = t('admin.pendingBadge', { count: pendingCount });
    badge.textContent = label && label !== 'admin.pendingBadge' ? label : `${pendingCount} pending`;
    badge.dataset.count = pendingCount > 99 ? '99+' : String(pendingCount);
    badge.style.display = 'inline-block';
  } else {
    badge.dataset.count = '';
    badge.style.display = 'none';
  }
}

function buildProfileEditNotificationItems() {
  const items = [];
  const edits = flattenProfileEdits(unifiedProfileEditsCache);
  edits.forEach((edit) => {
    const status = normalizeText(edit.status);
    if (!['pending', 'approved', 'rejected'].includes(status)) return;

    if (isCurrentUserManager) {
      if (status !== 'pending') return;
    } else {
      const myIds = new Set([currentEmployeeId, unifiedCurrentUserUid].filter(Boolean).map(String));
      if (!myIds.has(String(edit.empId || '')) && !myIds.has(String(edit.submittedByUid || ''))) return;
      if (status !== 'approved' && status !== 'rejected') return;
    }

    const submittedAt = timestampMs(edit.submittedAt);
    const reviewedAt = timestampMs(edit.reviewedAt);
    const eventTime = status === 'pending' ? (submittedAt || reviewedAt) : (reviewedAt || submittedAt);
    if (!eventTime) return;
    if (isNotificationCleared(eventTime)) return;

    const notificationId = `profileEdit:${edit.empId}:${edit.editId}:${status}`;
    const changeCount = edit.changes && typeof edit.changes === 'object' ? Object.keys(edit.changes).length : 0;

    let icon = '<img src="icons/ui-notif-profile.svg" alt="" class="ui-icon" aria-hidden="true">';
    let title = isCurrentUserManager
      ? (edit.empName || notifText('common.unknown', 'Unknown'))
      : notifText('notifications.myProfileTitle', 'My Profile');
    let desc;
    if (isCurrentUserManager) {
      desc = notifText('notifications.profileEditPending', 'Profile edit awaiting approval');
    } else if (status === 'approved') {
      icon = '<img src="icons/ui-notif-approved.svg" alt="" class="ui-icon" aria-hidden="true">';
      desc = notifText('notifications.profileEditApproved', 'Your profile edits were approved & posted');
    } else {
      icon = '<img src="icons/ui-notif-rejected.svg" alt="" class="ui-icon" aria-hidden="true">';
      desc = notifText('notifications.profileEditRejected', 'Your profile edit request was not approved');
    }

    const metaParts = [];
    if (changeCount > 0) {
      metaParts.push(
        t(changeCount === 1 ? 'notifications.fieldOne' : 'notifications.fieldMany', { count: changeCount })
      );
    }
    if (status === 'rejected' && edit.reviewComment) metaParts.push(edit.reviewComment.slice(0, 60));
    metaParts.push(getTimeAgo(eventTime));

    items.push({
      id: notificationId,
      category: 'profileEdit',
      time: eventTime,
      isUnread: !isNotificationRead(notificationId, eventTime, 'profileEdit'),
      icon,
      title,
      desc,
      meta: metaParts.join(' · '),
      route: isCurrentUserManager
        ? `teacher-profiles.html?tab=approvals&emp=${encodeURIComponent(edit.empId)}`
        : 'teacher-profiles.html'
    });
  });
  return items;
}

function processUnifiedNotifications() {
  updateTeacherProfileCardBadge();
  const items = [
    ...buildLeaveNotificationItems(),
    ...buildAnnouncementNotificationItems(),
    ...buildProfileEditNotificationItems()
  ].sort((a, b) => b.time - a.time);
  unifiedNotifications = items;

  const unreadCount = items.filter((item) => item.isUnread).length;
  const badge = document.getElementById('leaveNotifBadge');
  if (badge) {
    if (unreadCount > 0) {
      badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
      badge.style.display = 'block';
    } else {
      badge.style.display = 'none';
    }
  }
  const heroUnreadEl = document.getElementById('heroUnreadCount');
  const heroUnreadBtn = document.getElementById('heroStatUnreadBtn');
  if (heroUnreadEl) heroUnreadEl.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
  heroUnreadBtn?.classList.toggle('has-alert', unreadCount > 0);
  renderUnifiedNotifications();
}

function renderUnifiedNotifications() {
  const list = document.getElementById('leaveNotifList');
  if (!list) return;
  list.innerHTML = '';
  if (!unifiedNotifications.length) {
    list.innerHTML = `<div class="notif-empty">${escapeNotificationHtml(notifText('notifications.empty', 'No notifications'))}</div>`;
    return;
  }
  unifiedNotifications.forEach((notification) => {
    const item = document.createElement('div');
    item.className = `notif-item ${notification.isUnread ? 'unread' : ''} ${notification.category}`;
    item.innerHTML = `<div class="notif-icon">${notification.icon}</div> <div class="notif-content"> <div class="notif-title">${escapeNotificationHtml(notification.title)}</div> <div class="notif-desc">${escapeNotificationHtml(notification.desc)}</div> <div class="notif-meta">${escapeNotificationHtml(notification.meta)}</div> </div>`;
    item.addEventListener('click', () => handleNotificationClick(notification));
    list.appendChild(item);
  });
}

async function handleNotificationClick(notification) {
  if (notification.isUnread) {
    await markSingleNotificationRead(notification.id, notification.time, notification.category);
  }
  if (notification.route) window.location.href = notification.route;
}

async function markSingleNotificationRead(notificationId, notificationTime, category) {
  const key = safeNotificationKey(notificationId);
  if (notificationTime <= getNotificationReadAllAt(category)) return;
  unifiedNotificationState = mergeNotifStates(unifiedNotificationState, {
    read: { [key]: true }
  });
  writeLocalNotifState(unifiedCurrentUserUid, unifiedNotificationState);
  processUnifiedNotifications();
  if (!unifiedCurrentUserUid || notifDbWriteDenied) return;
  try {
    await update(ref(db, `users/${unifiedCurrentUserUid}/notificationState`), {
      [`read/${key}`]: true
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      notifDbWriteDenied = true;
      console.warn('Notification state saved locally; RTDB write to users/<uid>/notificationState was denied by security rules.');
    } else {
      console.error('Error marking notification as read:', err);
    }
  }
}

async function markAllNotificationsRead() {
  const now = getNotifActionTimestamp();
  const updates = { readAllAt_leave: now, readAllAt_announcement: now, readAllAt_profileEdit: now };
  unifiedNotificationState = mergeNotifStates(unifiedNotificationState, updates);
  writeLocalNotifState(unifiedCurrentUserUid, unifiedNotificationState);
  processUnifiedNotifications();
  if (!unifiedCurrentUserUid || notifDbWriteDenied) return;
  try {
    await update(ref(db, `users/${unifiedCurrentUserUid}/notificationState`), updates);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      notifDbWriteDenied = true;
      console.warn('Notification state saved locally; RTDB write to users/<uid>/notificationState was denied by security rules.');
    } else {
      console.error('Error marking all notifications as read:', err);
    }
  }
}

async function clearAllNotifications() {
  const now = getNotifActionTimestamp();
  const updates = {
    clearedAt: now,
    readAllAt_leave: now,
    readAllAt_announcement: now,
    readAllAt_profileEdit: now,
    read: null
  };
  unifiedNotificationState = {
    clearedAt: now,
    readAllAt_leave: now,
    readAllAt_announcement: now,
    readAllAt_profileEdit: now,
    read: {}
  };
  writeLocalNotifState(unifiedCurrentUserUid, unifiedNotificationState);
  processUnifiedNotifications();
  if (!unifiedCurrentUserUid || notifDbWriteDenied) return;
  try {
    await update(ref(db, `users/${unifiedCurrentUserUid}/notificationState`), updates);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      notifDbWriteDenied = true;
      console.warn('Notification state saved locally; RTDB write to users/<uid>/notificationState was denied by security rules.');
    } else {
      console.error('Error clearing notifications:', err);
    }
  }
}

function setupUnifiedNotifUI() {
  if (unifiedNotifUiBound) return;
  const btn = document.getElementById('leaveNotifBtn');
  const dropdown = document.getElementById('leaveNotifDropdown');
  if (!btn || !dropdown) return;

  const titleEl = document.getElementById('unifiedNotifTitle') || dropdown.querySelector('.notif-header h4');
  if (titleEl) titleEl.textContent = notifText('notifications.title', 'Notifications');

  const markAllBtn = document.getElementById('markAllReadBtn');
  let clearAllBtn = document.getElementById('clearAllNotifsBtn');

  if (markAllBtn) {
    let actionsWrap = markAllBtn.closest('.notif-header-actions');
    if (!actionsWrap) {
      actionsWrap = document.createElement('div');
      actionsWrap.className = 'notif-header-actions';
      markAllBtn.insertAdjacentElement('beforebegin', actionsWrap);
      actionsWrap.appendChild(markAllBtn);
    }
    if (!clearAllBtn) {
      clearAllBtn = document.createElement('button');
      clearAllBtn.id = 'clearAllNotifsBtn';
      clearAllBtn.type = 'button';
      clearAllBtn.className = 'mark-read-btn';
      clearAllBtn.setAttribute('data-i18n', 'notifications.clearAll');
      actionsWrap.appendChild(clearAllBtn);
    }
    markAllBtn.textContent = notifText('notifications.markAllRead', 'Mark all read');
    markAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      markAllNotificationsRead();
    });
  }

  if (clearAllBtn) {
    clearAllBtn.textContent = notifText('notifications.clearAll', 'Clear all');
    clearAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      clearAllNotifications();
    });
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && !btn.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });

  unifiedNotifUiBound = true;
}

function initUnifiedNotifications(user) {
  if (!user) return;
  unifiedCurrentUserUid = user.uid;
  notifDbWriteDenied = false;
  const cachedLocal = readLocalNotifState(user.uid);
  if (cachedLocal) {
    unifiedNotificationState = mergeNotifStates(unifiedNotificationState, cachedLocal);
  }
  setupUnifiedNotifUI();
  processUnifiedNotifications();

  if (unifiedNotifSubscribed) return;
  unifiedNotifSubscribed = true;

  const leavesSource = isCurrentUserManager
    ? ref(db, 'leaves')
    : query(ref(db, 'leaves'), orderByChild('empId'), equalTo(currentEmployeeId || user.uid));

  onValue(
    leavesSource,
    (snapshot) => {
      unifiedLeavesCache = snapshot.val() || {};
      processUnifiedNotifications();
    },
    (error) => console.error('Error loading leaves for notifications:', error)
  );

  const profileEditsSource = isCurrentUserManager
    ? ref(db, 'teacherProfileEdits')
    : ref(db, `teacherProfileEdits/${currentEmployeeId || user.uid}`);

  onValue(
    profileEditsSource,
    (snapshot) => {
      const val = snapshot.val() || {};
      if (isCurrentUserManager) {
        unifiedProfileEditsCache = val;
      } else {
        const key = currentEmployeeId || user.uid;
        unifiedProfileEditsCache = val && Object.keys(val).length ? { [key]: val } : {};
      }
      processUnifiedNotifications();
    },
    (error) => console.error('Error loading profile edits for notifications:', error)
  );

  onValue(
    ref(db, `users/${user.uid}/notificationState`),
    (snapshot) => {
      const existing = snapshot.val() || {};
      const localSaved = readLocalNotifState(user.uid);
      const now = Date.now() + serverTimeOffsetMs;
      const updates = {};

      if (!snapshot.exists() && !localSaved) {
        const oldLeaveLastSeen = parseInt(localStorage.getItem('leaveNotifLastSeen') || '0', 10);
        updates.readAllAt_leave = oldLeaveLastSeen || now;
        updates.readAllAt_announcement = now;
        updates.readAllAt_profileEdit = 0;
      } else if (!localSaved) {
        if (typeof existing.readAllAt_leave !== 'number') {
          const oldLeaveLastSeen = parseInt(localStorage.getItem('leaveNotifLastSeen') || '0', 10);
          updates.readAllAt_leave = oldLeaveLastSeen || now;
        }
        if (typeof existing.readAllAt_announcement !== 'number') {
          updates.readAllAt_announcement = now;
        }
        if (typeof existing.readAllAt_profileEdit !== 'number') {
          updates.readAllAt_profileEdit = 0;
        }
      }

      // Always merge monotonically with local state so failed/delayed RTDB writes
      // never roll back cleared or read notifications for employees.
      const serverPlusBootstrap = { ...existing, ...updates };
      const merged = mergeNotifStates(
        mergeNotifStates(unifiedNotificationState, localSaved),
        serverPlusBootstrap
      );
      unifiedNotificationState = merged;
      writeLocalNotifState(user.uid, merged);
      processUnifiedNotifications();

      if (Object.keys(updates).length > 0 && !notifDbWriteDenied) {
        update(ref(db, `users/${user.uid}/notificationState`), updates)
          .then(() => localStorage.removeItem('leaveNotifLastSeen'))
          .catch((err) => {
            if (isPermissionDeniedError(err)) {
              notifDbWriteDenied = true;
            } else {
              console.error('Error bootstrapping notification state:', err);
            }
          });
      }
    },
    (error) => console.error('Error loading notification state:', error)
  );
}

/* =========================================
   BACKGROUND WORK — original order restored:
   own missing clock-outs first, then approvals.
========================================= */
function scheduleBackground(fn) {
  const run = () => setTimeout(fn, PERF.BACKGROUND_DELAY_MS);
  if ('requestIdleCallback' in window) {
    requestIdleCallback(run, { timeout: 2000 });
  } else {
    setTimeout(run, 300);
  }
}

async function syncPreferredDisplayNamesOnce() {
  try {
    if (sessionStorage.getItem('kumonDisplayNamesSynced') === '1') return;
    sessionStorage.setItem('kumonDisplayNamesSynced', '1');
    const [profilesSnap, empsSnap, usersSnap] = await Promise.all([
      get(ref(db, 'teacherProfiles')).catch(() => null),
      get(ref(db, 'employees')).catch(() => null),
      get(ref(db, 'users')).catch(() => null)
    ]);
    const profiles = profilesSnap?.exists() ? (profilesSnap.val() || {}) : {};
    const emps = empsSnap?.exists() ? (empsSnap.val() || {}) : {};
    const users = usersSnap?.exists() ? (usersSnap.val() || {}) : {};
    if (!Object.keys(profiles).length) return;

    const uidByEmail = {};
    Object.entries(users).forEach(([uid, u]) => {
      const em = normalizeText(u?.email);
      if (em) uidByEmail[em] = uid;
    });

    const patch = {};
    Object.entries(emps).forEach(([empId, emp]) => {
      if (!emp || typeof emp !== 'object') return;
      const desired = String(profiles?.[empId]?.nickname || '').trim();
      const curEmp = String(emp.displayName || '').trim();
      if (desired !== curEmp) {
        patch[`employees/${empId}/displayName`] = desired || null;
      }
      const targetUid = users[empId] ? empId : uidByEmail[normalizeText(emp.email)];
      if (targetUid) {
        const curUser = String(users[targetUid]?.displayName || '').trim();
        if (desired !== curUser) {
          patch[`users/${targetUid}/displayName`] = desired || null;
        }
      }
    });

    if (Object.keys(patch).length > 0) {
      await update(ref(db), patch);
    }
  } catch (err) {
    console.warn('Preferred display name background sync skipped:', err);
  }
}

async function runBackgroundChecks(user, identity) {
  if (identity.isManager) {
    syncPreferredDisplayNamesOnce();
  }
  const missing = await checkMissingClockOuts();
  if (identity.isManager) {
    await Promise.race([centersReady, sleep(5000)]);
    const openPendingApprovals = () =>
      checkPendingApprovals({
        isAdmin: identity.isAdmin,
        accessibleCenters: accessibleCenters,
        currentUser: user
      });
    if (missing?.hasMissing && missing.onClose) {
      missing.onClose.then(openPendingApprovals).catch(() => {});
    } else {
      openPendingApprovals();
    }
  }
}

/* =========================================
   PAGE INIT
========================================= */
async function handleUser(user) {
  activeUid = user.uid;

  const idc = readIdentityCache(user.uid);
  const empPathId = idc?.employeeId || user.uid;

  const userP = getOnce(`users/${user.uid}`);
  const empP = getOnce(`employees/${empPathId}`).catch(() => null);
  const nickP = getOnce(`teacherProfiles/${empPathId}/nickname`).catch(() => null);
  subscribeCenters();
  subscribeAnnouncements();
  subscribeDisabledTools();

  paintHeaderFromCache(user);

  try {
    const userData = await userP;
    if (userData === null) {
      console.error('User profile not found');
      window.location.href = 'index.html';
      return;
    }

    currentDisplayName =
      String(userData?.displayName || '').trim() ||
      userData?.name ||
      userData?.englishName ||
      getStoredUserName() ||
      user.email;
    if (userEmailEl) {
      userEmailEl.textContent = currentDisplayName;
      userEmailEl.title = user.email || '';
    }

    currentUserIsAdmin = String(user.email || '').toLowerCase() === MASTER_ADMIN_EMAIL;
    centersState.isAdmin = currentUserIsAdmin;
    centersState.permissions = userData.permissions?.centers || {};

    const identity = await resolveIdentity(user, userData, empP, idc?.employeeId);
    currentEmployeeId = identity.employeeId;
    isCurrentUserManager = identity.isManager;
    currentUserIsAdmin = identity.isAdmin;

    let preferredNick = '';
    try {
      const rawNick =
        identity.employeeId === empPathId
          ? await nickP
          : await getOnce(`teacherProfiles/${identity.employeeId}/nickname`).catch(() => null);
      preferredNick = String(rawNick || '').trim();
    } catch (_) {}

    const resolvedName =
      preferredNick ||
      String(identity.empRecord?.displayName || '').trim() ||
      String(userData?.displayName || '').trim() ||
      String(userData?.name || '').trim() ||
      String(userData?.englishName || '').trim() ||
      String(identity.empRecord?.englishName || '').trim() ||
      getStoredUserName() ||
      user.email;

    if (resolvedName && resolvedName !== currentDisplayName) {
      currentDisplayName = resolvedName;
      if (userEmailEl) {
        userEmailEl.textContent = currentDisplayName;
        userEmailEl.title = user.email || '';
      }
    }

    if (preferredNick) {
      if (String(userData?.displayName || '').trim() !== preferredNick) {
        update(ref(db, `users/${user.uid}`), { displayName: preferredNick }).catch(() => {});
      }
      if (identity.empRecord && String(identity.empRecord.displayName || '').trim() !== preferredNick) {
        update(ref(db, `employees/${identity.employeeId}`), { displayName: preferredNick }).catch(() => {});
      }
    }
    syncStoredUserDisplayName(user.uid, currentDisplayName);

    document.body.classList.toggle('is-manager-or-admin', identity.isManager);
    document.body.classList.toggle('is-master-admin', identity.isAdmin);
    loadPinnedTools(user.uid);
    updateWelcomeHero(currentDisplayName, identity.isManager, identity.isAdmin);
    syncDisabledToolCards();
    applyToolsFilter();

    writeIdentityCache(user.uid, {
      name: currentDisplayName,
      isManager: identity.isManager,
      isAdmin: identity.isAdmin,
      employeeId: identity.employeeId
    });

    initUnifiedNotifications(user);
    scheduleBackground(() => runBackgroundChecks(user, identity));

    await Promise.all([centersSnapshotReady, i18nSettled]);
    if (centersLoadError && !centersState.snapshot) {
      renderCentersError();
    } else {
      renderCentersGrid();
    }
    revealPage();
  } catch (error) {
    console.error('Error loading centers page:', error);
    renderCentersError();
    revealPage();
  }
}

/* =========================================
   ✨ MODERN HUB UX (Welcome Hero, Search,
   Categories, Pinning & Compact Density)
   Strictly additive — never modifies links,
   permissions, or cross-page state.
========================================= */
let activeToolCategory = 'all';
let activeToolSearch = '';
let pinnedToolIds = new Set();
let toolsUiInitialized = false;
let disabledToolsMap = readDisabledToolsCache();
let disabledToolsSubscribed = false;

function isToolDisabledById(toolId) {
  return !!(toolId && isToolEntryDisabled(disabledToolsMap?.[toolId]));
}

let centersToastTimer = null;
let pendingConfirmResolve = null;

function dismissCentersToast(confirmResult = false) {
  clearTimeout(centersToastTimer);
  centersToastTimer = null;
  const toast = document.getElementById('centersActionToast');
  if (toast) {
    toast.classList.remove('visible');
  }
  if (pendingConfirmResolve) {
    const resolve = pendingConfirmResolve;
    pendingConfirmResolve = null;
    resolve(confirmResult);
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pendingConfirmResolve) {
    dismissCentersToast(false);
  }
});

function getCentersToastEl() {
  let toast = document.getElementById('centersActionToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'centersActionToast';
    toast.className = 'centers-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  return toast;
}

function showCentersToast(input, options = {}) {
  const opts = typeof input === 'string' ? { message: input, ...options } : (input || {});
  const {
    type = 'info',
    title = '',
    message = '',
    icon = '',
    actionLabel = '',
    onAction = null,
    duration = 4200
  } = opts;
  if (!title && !message) return;

  if (pendingConfirmResolve) {
    dismissCentersToast(false);
  }

  const toast = getCentersToastEl();
  clearTimeout(centersToastTimer);
  toast.className = `centers-toast centers-toast--${type}`;
  toast.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');

  const iconSrc = icon || (
    type === 'success' ? 'icons/ui-tool-enable.svg' :
    type === 'error' || type === 'danger' ? 'icons/ui-tool-disable.svg' :
    'icons/ui-cancel.svg'
  );

  toast.innerHTML = `
    <div class="centers-toast-icon"><img src="${escapeHtml(iconSrc)}" alt="" aria-hidden="true"></div>
    <div class="centers-toast-body">
      ${title ? `<div class="centers-toast-title">${escapeHtml(title)}</div>` : ''}
      ${message ? `<div class="centers-toast-msg">${escapeHtml(message)}</div>` : ''}
    </div>
    <div class="centers-toast-actions">
      ${actionLabel ? `<button type="button" class="centers-toast-btn centers-toast-btn--action" id="centersToastActionBtn">${escapeHtml(actionLabel)}</button>` : ''}
      <button type="button" class="centers-toast-close" id="centersToastCloseBtn" aria-label="${escapeHtml(t('common.close'))}">&times;</button>
    </div>
  `;

  toast.querySelector('#centersToastCloseBtn')?.addEventListener('click', () => dismissCentersToast(false));
  if (actionLabel && typeof onAction === 'function') {
    toast.querySelector('#centersToastActionBtn')?.addEventListener('click', () => {
      dismissCentersToast(false);
      onAction();
    });
  }

  requestAnimationFrame(() => toast.classList.add('visible'));
  if (duration > 0) {
    centersToastTimer = setTimeout(() => dismissCentersToast(false), duration);
  }
}

function showDisableConfirmToast(cardTitle) {
  if (pendingConfirmResolve) {
    dismissCentersToast(false);
  }
  return new Promise((resolve) => {
    pendingConfirmResolve = resolve;
    const toast = getCentersToastEl();
    clearTimeout(centersToastTimer);
    toast.className = 'centers-toast centers-toast--confirm';
    toast.setAttribute('role', 'alertdialog');

    const titleText = t('hub.confirmDisableTitle', { name: cardTitle });
    const bodyText = t('hub.confirmDisableBody');
    const cancelText = t('common.cancel');
    const confirmText = t('hub.disableShort');

    toast.innerHTML = `
      <div class="centers-toast-icon"><img src="icons/ui-tool-disable.svg" alt="" aria-hidden="true"></div>
      <div class="centers-toast-body">
        <div class="centers-toast-title">${escapeHtml(titleText)}</div>
        <div class="centers-toast-msg">${escapeHtml(bodyText)}</div>
      </div>
      <div class="centers-toast-actions">
        <button type="button" class="centers-toast-btn centers-toast-btn--cancel" id="centersToastCancelBtn">${escapeHtml(cancelText)}</button>
        <button type="button" class="centers-toast-btn centers-toast-btn--danger" id="centersToastConfirmBtn">${escapeHtml(confirmText)}</button>
      </div>
    `;

    toast.querySelector('#centersToastCancelBtn')?.addEventListener('click', () => dismissCentersToast(false));
    toast.querySelector('#centersToastConfirmBtn')?.addEventListener('click', () => dismissCentersToast(true));

    requestAnimationFrame(() => toast.classList.add('visible'));
  });
}

function subscribeDisabledTools() {
  if (disabledToolsSubscribed) return;
  disabledToolsSubscribed = true;
  onValue(
    ref(db, DISABLED_TOOLS_DB_PATH),
    (snapshot) => {
      const raw = snapshot.exists() ? (snapshot.val() || {}) : {};
      const next = {};
      Object.entries(raw).forEach(([id, entry]) => {
        if (isToolEntryDisabled(entry)) next[id] = true;
      });
      disabledToolsMap = next;
      writeDisabledToolsCache(next);
      syncDisabledToolCards();
      applyToolsFilter();
    },
    (error) => {
      console.warn('Error listening to disabled tools:', error);
    }
  );
}

async function toggleToolDisabled(toolId, cardTitle, { skipConfirm = false } = {}) {
  if (!currentUserIsAdmin || !toolId) return;
  const currentlyDisabled = isToolDisabledById(toolId);
  if (!currentlyDisabled && !skipConfirm) {
    const ok = await showDisableConfirmToast(cardTitle || toolId);
    if (!ok) return;
  }

  const targetRef = ref(db, `${DISABLED_TOOLS_DB_PATH}/${toolId}`);
  const prevState = { ...disabledToolsMap };
  if (currentlyDisabled) {
    delete disabledToolsMap[toolId];
  } else {
    disabledToolsMap[toolId] = true;
  }
  writeDisabledToolsCache(disabledToolsMap);
  syncDisabledToolCards();
  applyToolsFilter();

  try {
    if (currentlyDisabled) {
      await remove(targetRef);
      showCentersToast({
        type: 'success',
        message: t('hub.toolEnabledToast', { name: cardTitle || toolId })
      });
    } else {
      await set(targetRef, {
        disabled: true,
        disabledAt: new Date().toISOString(),
        disabledBy: auth.currentUser?.email || MASTER_ADMIN_EMAIL
      });
      showCentersToast({
        type: 'danger',
        message: t('hub.toolDisabledToast', { name: cardTitle || toolId }),
        actionLabel: t('hub.undoAction'),
        onAction: () => toggleToolDisabled(toolId, cardTitle, { skipConfirm: true }),
        duration: 5500
      });
    }
  } catch (err) {
    console.error('Failed to toggle tool disabled state:', err);
    disabledToolsMap = prevState;
    writeDisabledToolsCache(prevState);
    syncDisabledToolCards();
    applyToolsFilter();
    showCentersToast({
      type: 'error',
      message: isPermissionDeniedError(err)
        ? t('hub.disablePermissionDenied')
        : t('hub.disableToggleFailed'),
      duration: 6500
    });
  }
}

function getToolCardTitle(card) {
  const h3 = card.querySelector('h3');
  if (!h3) return card.dataset.toolId || '';
  const visibleSpan = Array.from(h3.querySelectorAll('span')).find(
    (s) => window.getComputedStyle(s).display !== 'none'
  );
  return (visibleSpan ? visibleSpan.textContent : h3.textContent || '').trim();
}

function pinnedStorageKey(uid) {
  return `kumonPinnedTools:${uid || activeUid || 'default'}`;
}

function loadPinnedTools(uid) {
  try {
    const raw = localStorage.getItem(pinnedStorageKey(uid));
    const arr = raw ? JSON.parse(raw) : [];
    pinnedToolIds = new Set(Array.isArray(arr) ? arr.filter(Boolean) : []);
  } catch {
    pinnedToolIds = new Set();
  }
  syncPinnedToolCards();
}

function savePinnedTools() {
  try {
    localStorage.setItem(pinnedStorageKey(), JSON.stringify([...pinnedToolIds]));
  } catch { /* non-fatal */ }
}

function updateWelcomeHero(name, isManager, isAdmin) {
  const greetEl = document.getElementById('heroGreeting');
  const dateEl = document.getElementById('heroDateText');
  const roleEl = document.getElementById('heroRoleBadge');
  const displayName = name || currentDisplayName || '';

  if (greetEl) {
    if (displayName) {
      const hr = new Date().getHours();
      const key = hr < 12 ? 'hub.greetingMorning' : hr < 18 ? 'hub.greetingAfternoon' : 'hub.greetingEvening';
      const formatted = t(key, { name: displayName });
      greetEl.textContent = formatted && formatted !== key ? formatted : displayName;
    } else {
      greetEl.textContent = t('centers.headerTitle');
    }
  }

  if (dateEl) {
    const locale = getLang() === 'zh-TW' ? 'zh-TW' : 'en-US';
    try {
      dateEl.textContent = new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      }).format(new Date());
    } catch {
      dateEl.textContent = new Date().toDateString();
    }
  }

  if (roleEl) {
    roleEl.classList.remove('role-admin', 'role-manager');
    if (isAdmin) {
      roleEl.classList.add('role-admin');
      roleEl.textContent = t('hub.roleAdmin');
    } else if (isManager) {
      roleEl.classList.add('role-manager');
      roleEl.textContent = t('hub.roleManager');
    } else {
      roleEl.textContent = t('hub.roleStaff');
    }
  }
}

function decorateToolCards() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  const cards = Array.from(grid.querySelectorAll(':scope > .center-card'));
  cards.forEach((card) => {
    const toolId = card.dataset.toolId || card.getAttribute('href') || '';
    let actionsWrap = card.querySelector('.tool-card-actions');
    if (toolId && !actionsWrap) {
      actionsWrap = document.createElement('div');
      actionsWrap.className = 'tool-card-actions';

      const disableBtn = document.createElement('button');
      disableBtn.type = 'button';
      disableBtn.className = 'tool-disable-btn';
      disableBtn.dataset.disableTool = toolId;
      disableBtn.setAttribute('aria-label', t('hub.disableTool'));
      disableBtn.title = t('hub.disableTool');
      disableBtn.innerHTML = '<img src="icons/ui-tool-disable.svg" alt="" class="ui-icon" aria-hidden="true">';
      disableBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleToolDisabled(toolId, getToolCardTitle(card));
      });
      actionsWrap.appendChild(disableBtn);

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'tool-pin-btn';
      pinBtn.dataset.pinTool = toolId;
      pinBtn.setAttribute('aria-label', t('hub.pinTool'));
      pinBtn.title = t('hub.pinTool');
      pinBtn.innerHTML = '<img src="icons/ui-star.svg" alt="" class="ui-icon" aria-hidden="true">';
      pinBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (pinnedToolIds.has(toolId)) pinnedToolIds.delete(toolId);
        else pinnedToolIds.add(toolId);
        savePinnedTools();
        syncPinnedToolCards();
        applyToolsFilter();
      });
      actionsWrap.appendChild(pinBtn);

      card.appendChild(actionsWrap);
    }

    if (!card.dataset.disableGuardBound) {
      card.dataset.disableGuardBound = '1';
      card.addEventListener('click', (e) => {
        if (e.target.closest('.tool-card-actions')) return;
        if (isToolDisabledById(toolId)) {
          e.preventDefault();
          e.stopPropagation();
          showCentersToast(t('hub.toolDisabledClickHint'));
        }
      });
    }

    if (!card.querySelector('.card-disabled-badge')) {
      const disabledBadge = document.createElement('span');
      disabledBadge.className = 'card-disabled-badge';
      disabledBadge.innerHTML = `<img src="icons/ui-cancel.svg" alt="" class="ui-icon ui-icon-xs" aria-hidden="true"> <span data-i18n="hub.disabledBadge">${escapeHtml(t('hub.disabledBadge'))}</span>`;
      card.appendChild(disabledBadge);
    }

    if (card.classList.contains('admin-only-card') && !card.querySelector('.card-manager-tag')) {
      const tag = document.createElement('span');
      tag.className = 'card-manager-tag';
      tag.innerHTML = `<img src="icons/ui-lock.svg" alt="" class="ui-icon ui-icon-xs" aria-hidden="true"> <span data-i18n="admin.managerOnlyTag">${escapeHtml(t('admin.managerOnlyTag'))}</span>`;
      card.appendChild(tag);
    }
  });
  syncDisabledToolCards();
  syncPinnedToolCards();
}

function getToolCardDesc(card) {
  const p = card.querySelector('p');
  if (!p) return '';
  const visibleSpan = Array.from(p.querySelectorAll('span')).find(
    (s) => window.getComputedStyle(s).display !== 'none'
  );
  return (visibleSpan ? visibleSpan.textContent : p.textContent || '').trim();
}

function getToolCardIconSrc(card) {
  return card.querySelector('.card-icon img')?.getAttribute('src') || 'icons/center.svg';
}

function openDisabledToolsModal() {
  closeMobileSidebar();
  const modal = document.getElementById('disabledToolsModal');
  if (!modal) return;
  renderDisabledToolsModalList();
  modal.classList.remove('hidden');
}

function closeDisabledToolsModal() {
  document.getElementById('disabledToolsModal')?.classList.add('hidden');
}

function renderDisabledToolsModalList() {
  const listEl = document.getElementById('disabledToolsList');
  const enableAllBtn = document.getElementById('enableAllToolsBtn');
  const grid = document.getElementById('toolsGrid');
  if (!listEl || !grid) return;

  const disabledCards = Array.from(grid.querySelectorAll(':scope > .center-card')).filter((card) =>
    isToolDisabledById(card.dataset.toolId || '')
  );

  if (enableAllBtn) {
    enableAllBtn.classList.toggle('hidden', disabledCards.length < 2);
  }

  if (!disabledCards.length) {
    listEl.innerHTML = `<div class="dtm-empty">${escapeHtml(t('hub.disabledModalEmpty'))}</div>`;
    return;
  }

  listEl.innerHTML = '';
  disabledCards.forEach((card) => {
    const toolId = card.dataset.toolId || '';
    const title = getToolCardTitle(card);
    const desc = getToolCardDesc(card);
    const iconSrc = getToolCardIconSrc(card);

    const row = document.createElement('div');
    row.className = 'dtm-item';
    row.innerHTML = `
      <div class="dtm-item-ico"><img src="${escapeHtml(iconSrc)}" alt="" aria-hidden="true"></div>
      <div class="dtm-item-info">
        <div class="dtm-item-title">${escapeHtml(title)}</div>
        ${desc ? `<div class="dtm-item-desc">${escapeHtml(desc)}</div>` : ''}
      </div>
      <button type="button" class="dtm-enable-btn">
        <img src="icons/ui-tool-enable.svg" alt="" class="ui-icon" aria-hidden="true">
        <span>${escapeHtml(t('hub.enableShort'))}</span>
      </button>
    `;
    row.querySelector('.dtm-enable-btn')?.addEventListener('click', () => {
      toggleToolDisabled(toolId, title, { skipConfirm: true });
    });
    listEl.appendChild(row);
  });
}

async function enableAllDisabledTools() {
  if (!currentUserIsAdmin) return;
  const ids = Object.keys(disabledToolsMap || {}).filter((id) => isToolDisabledById(id));
  if (!ids.length) return;
  const prevState = { ...disabledToolsMap };
  disabledToolsMap = {};
  writeDisabledToolsCache({});
  syncDisabledToolCards();
  applyToolsFilter();
  closeDisabledToolsModal();

  try {
    await remove(ref(db, DISABLED_TOOLS_DB_PATH));
    showCentersToast({
      type: 'success',
      message: t('hub.allToolsEnabledToast')
    });
  } catch (err) {
    console.error('Failed to enable all tools:', err);
    disabledToolsMap = prevState;
    writeDisabledToolsCache(prevState);
    syncDisabledToolCards();
    applyToolsFilter();
    showCentersToast({
      type: 'error',
      message: isPermissionDeniedError(err)
        ? t('hub.disablePermissionDenied')
        : t('hub.disableToggleFailed'),
      duration: 6500
    });
  }
}

function syncDisabledToolCards() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  const isMaster = currentUserIsAdmin || document.body.classList.contains('is-master-admin');
  let disabledCount = 0;

  grid.querySelectorAll(':scope > .center-card').forEach((card) => {
    const toolId = card.dataset.toolId || '';
    const disabled = isToolDisabledById(toolId);
    if (disabled) disabledCount++;

    // Hide disabled cards from the main grid for everyone (Master Admin manages them in the Disabled Tools modal)
    card.classList.toggle('is-tool-disabled', disabled);
    card.classList.toggle('tool-disabled-hidden', disabled);
    card.setAttribute('aria-disabled', disabled ? 'true' : 'false');

    const disableBtn = card.querySelector('.tool-disable-btn');
    if (disableBtn) {
      const lbl = t('hub.disableTool');
      disableBtn.title = lbl;
      disableBtn.setAttribute('aria-label', lbl);
    }
  });

  const mgrBtn = document.getElementById('disabledToolsBtn');
  const countBadge = document.getElementById('disabledToolsCountBadge');
  if (countBadge) countBadge.textContent = String(disabledCount);
  if (mgrBtn) {
    mgrBtn.classList.toggle('hidden', !isMaster || disabledCount === 0);
  }

  const modal = document.getElementById('disabledToolsModal');
  if (modal && !modal.classList.contains('hidden')) {
    if (disabledCount === 0 || !isMaster) {
      closeDisabledToolsModal();
    } else {
      renderDisabledToolsModalList();
    }
  }
}

function syncPinnedToolCards() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  const isMgr = document.body.classList.contains('is-manager-or-admin');
  let visiblePinned = 0;

  grid.querySelectorAll(':scope > .center-card').forEach((card) => {
    const toolId = card.dataset.toolId || card.getAttribute('href') || '';
    const isPinned = pinnedToolIds.has(toolId);
    card.classList.toggle('is-pinned', isPinned);
    const btn = card.querySelector('.tool-pin-btn');
    if (btn) {
      btn.classList.toggle('pinned', isPinned);
      const starSrc = isPinned ? 'icons/ui-star-filled.svg' : 'icons/ui-star.svg';
      const starImg = btn.querySelector('img');
      if (starImg) {
        if (starImg.getAttribute('src') !== starSrc) starImg.setAttribute('src', starSrc);
      } else {
        btn.innerHTML = `<img src="${starSrc}" alt="" class="ui-icon" aria-hidden="true">`;
      }
      const lbl = t(isPinned ? 'hub.unpinTool' : 'hub.pinTool');
      btn.title = lbl;
      btn.setAttribute('aria-label', lbl);
    }
    const disabled = isToolDisabledById(toolId);
    const allowed = (isMgr || !card.classList.contains('admin-only-card')) && !disabled;
    if (isPinned && allowed) visiblePinned++;
  });

  const pinBadge = document.getElementById('pinnedCountBadge');
  if (pinBadge) pinBadge.textContent = String(visiblePinned);
}

function applyToolsFilter() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  const isMgr = document.body.classList.contains('is-manager-or-admin');
  const q = normalizeText(activeToolSearch);
  let totalAvailable = 0;
  let totalShown = 0;

  syncDisabledToolCards();
  syncPinnedToolCards();

  grid.querySelectorAll(':scope > .center-card').forEach((card) => {
    const toolId = card.dataset.toolId || card.getAttribute('href') || '';
    const disabled = isToolDisabledById(toolId);
    const allowed = (isMgr || !card.classList.contains('admin-only-card')) && !disabled;
    if (!allowed) {
      card.classList.remove('tool-filtered-out');
      return;
    }
    totalAvailable++;

    const cat = card.dataset.toolCat || 'other';
    let match = true;

    if (activeToolCategory === 'pinned') {
      match = pinnedToolIds.has(toolId);
    } else if (activeToolCategory !== 'all') {
      match = cat === activeToolCategory;
    }

    if (match && q) {
      const text = normalizeText(card.textContent || '');
      match = text.includes(q);
    }

    card.classList.toggle('tool-filtered-out', !match);
    if (match) totalShown++;
  });

  const badge = document.getElementById('visibleToolsBadge');
  if (badge) {
    badge.textContent = totalShown === totalAvailable ? String(totalAvailable) : `${totalShown} / ${totalAvailable}`;
  }

  const emptyEl = document.getElementById('toolsEmptyState');
  if (emptyEl) emptyEl.classList.toggle('hidden', totalShown > 0);
  syncSidebarCardTooltips();
}

const SIDEBAR_COLLAPSED_KEY = 'kumonSidebarCollapsed';
let sidebarInitialized = false;

function isMobileSidebarViewport() {
  return window.matchMedia('(max-width: 900px)').matches;
}

function syncSidebarAriaState() {
  const toggleBtn = document.getElementById('sidebarToggleBtn');
  const scrim = document.getElementById('sidebarScrim');
  if (!toggleBtn) return;
  const mobile = isMobileSidebarViewport();
  const expanded = mobile
    ? document.body.classList.contains('sidebar-open')
    : !document.body.classList.contains('sidebar-collapsed');
  toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  if (scrim) {
    scrim.setAttribute('aria-hidden', mobile && expanded ? 'false' : 'true');
  }
}

function openMobileSidebar() {
  if (!isMobileSidebarViewport()) return;
  document.getElementById('leaveNotifDropdown')?.classList.add('hidden');
  document.body.classList.add('sidebar-open');
  syncSidebarAriaState();
}

function closeMobileSidebar() {
  if (!document.body.classList.contains('sidebar-open')) return;
  document.body.classList.remove('sidebar-open');
  syncSidebarAriaState();
}

function syncSidebarCardTooltips() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  grid.querySelectorAll(':scope > .center-card').forEach((card) => {
    const title = getToolCardTitle(card);
    if (title) card.setAttribute('title', title);
  });
}

function initAppSidebar() {
  if (sidebarInitialized) return;
  sidebarInitialized = true;

  try {
    if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
      document.body.classList.add('sidebar-collapsed');
    }
  } catch { /* non-fatal */ }

  syncSidebarAriaState();

  document.getElementById('sidebarToggleBtn')?.addEventListener('click', () => {
    if (isMobileSidebarViewport()) {
      const opening = !document.body.classList.contains('sidebar-open');
      if (opening) document.getElementById('leaveNotifDropdown')?.classList.add('hidden');
      document.body.classList.toggle('sidebar-open', opening);
    } else {
      const nextCollapsed = document.body.classList.toggle('sidebar-collapsed');
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, nextCollapsed ? '1' : '0'); } catch {}
    }
    syncSidebarAriaState();
  });

  document.getElementById('sidebarCloseBtn')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('sidebarScrim')?.addEventListener('click', closeMobileSidebar);

  window.addEventListener('resize', () => {
    if (!isMobileSidebarViewport() && document.body.classList.contains('sidebar-open')) {
      document.body.classList.remove('sidebar-open');
    }
    syncSidebarAriaState();
  });
}

function applyToolsDensity(compact) {
  const grid = document.getElementById('toolsGrid');
  const btn = document.getElementById('toolDensityBtn');
  const lbl = document.getElementById('toolDensityLabel');
  // Sidebar navigation rows already use a compact single-column layout; ignore legacy grid density mode
  const useCompact = compact && !grid?.classList.contains('sidebar-tools-list');
  grid?.classList.toggle('compact-tools', useCompact);
  btn?.classList.toggle('active', useCompact);
  if (lbl) lbl.textContent = t(useCompact ? 'hub.densityComfortable' : 'hub.densityCompact');
}

function initToolsEnhancements() {
  if (toolsUiInitialized) return;
  toolsUiInitialized = true;

  initAppSidebar();
  decorateToolCards();

  const savedCompact = localStorage.getItem('kumonToolsDensity') === 'compact';
  applyToolsDensity(savedCompact);

  const searchInput = document.getElementById('toolSearchInput');
  searchInput?.addEventListener('input', (e) => {
    activeToolSearch = e.target.value;
    applyToolsFilter();
  });

  document.getElementById('toolCategoryBar')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.tool-cat-pill[data-cat]');
    if (!pill) return;
    activeToolCategory = pill.dataset.cat || 'all';
    document.querySelectorAll('#toolCategoryBar .tool-cat-pill').forEach((b) =>
      b.classList.toggle('active', b === pill)
    );
    applyToolsFilter();
  });

  document.getElementById('resetToolFiltersBtn')?.addEventListener('click', () => {
    activeToolCategory = 'all';
    activeToolSearch = '';
    if (searchInput) searchInput.value = '';
    document.querySelectorAll('#toolCategoryBar .tool-cat-pill').forEach((b) =>
      b.classList.toggle('active', b.dataset.cat === 'all')
    );
    applyToolsFilter();
  });

  document.getElementById('toolDensityBtn')?.addEventListener('click', () => {
    const grid = document.getElementById('toolsGrid');
    const nextCompact = !grid?.classList.contains('compact-tools');
    try { localStorage.setItem('kumonToolsDensity', nextCompact ? 'compact' : 'comfortable'); } catch {}
    applyToolsDensity(nextCompact);
  });

  document.getElementById('heroStatCentersBtn')?.addEventListener('click', () => {
    document.getElementById('centerSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('heroStatUnreadBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('leaveNotifDropdown')?.classList.toggle('hidden');
  });

  document.getElementById('disabledToolsBtn')?.addEventListener('click', openDisabledToolsModal);
  document.getElementById('closeDisabledToolsModalBtn')?.addEventListener('click', closeDisabledToolsModal);
  document.getElementById('doneDisabledToolsBtn')?.addEventListener('click', closeDisabledToolsModal);
  document.getElementById('enableAllToolsBtn')?.addEventListener('click', enableAllDisabledTools);
  document.getElementById('disabledToolsModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeDisabledToolsModal();
  });

  // Press '/' to jump directly to tool search
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const dtm = document.getElementById('disabledToolsModal');
      if (dtm && !dtm.classList.contains('hidden')) {
        closeDisabledToolsModal();
        return;
      }
      if (document.body.classList.contains('sidebar-open')) {
        closeMobileSidebar();
        return;
      }
    }
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      if (searchInput) {
        e.preventDefault();
        if (isMobileSidebarViewport()) {
          openMobileSidebar();
        } else if (document.body.classList.contains('sidebar-collapsed')) {
          document.body.classList.remove('sidebar-collapsed');
          try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '0'); } catch {}
          syncSidebarAriaState();
        }
        requestAnimationFrame(() => searchInput.focus());
      }
    } else if (e.key === 'Escape' && document.activeElement === searchInput && searchInput.value) {
      searchInput.value = '';
      activeToolSearch = '';
      applyToolsFilter();
    }
  });

  applyToolsFilter();
}

function startCentersPage() {
  initToolsEnhancements();

  document.querySelector('.language-switch')?.addEventListener('change', () => {
    setTimeout(() => {
      renderBulletinPreview();
      renderUnifiedNotifications();
      updateWelcomeHero(currentDisplayName, isCurrentUserManager, currentUserIsAdmin);
      applyToolsFilter();
      if (pageRevealed) renderCentersGrid();
    }, 0);
  });

  renderBulletinSkeleton();

  i18nSettled.then(() => {
    applyI18n();
    renderBulletinPreview();
    updateTeacherProfileCardBadge();
    renderUnifiedNotifications();
    updateWelcomeHero(currentDisplayName, isCurrentUserManager, currentUserIsAdmin);
    applyToolsDensity(localStorage.getItem('kumonToolsDensity') === 'compact');
    applyToolsFilter();
  });

  document.getElementById('logoutBtn')?.addEventListener('click', logout);

  onAuthStateChanged(auth, (user) => {
    if (!user) {
      window.location.href = 'index.html';
      return;
    }
    if (startedForUid === user.uid) return;
    startedForUid = user.uid;
    handleUser(user);
  });
}

startCentersPage();