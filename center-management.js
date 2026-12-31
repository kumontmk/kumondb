// center-management.js
// Modern Center Management: Operational Kumon Centers (GPS + NFC), Full Directory,
// Credentials Vault, Shared IT & Devices, and 1-click Excel (.xlsx) Importer.

import { db, requireAuth, getCentersMeta } from './auth.js';
import { ref, set, get, update, remove } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t, applyI18n } from './center-management-i18n.js';
import {
  ACCOUNT_SERVICES,
  countEntryCredentials,
  parseCentersWorkbook,
  buildCentersWorkbook
} from './center-management-xlsx.js';

if (!requireAuth()) throw new Error('Auth required');
const auth = getAuth();

// ==========================================
// CONSTANTS & STATE
// ==========================================
const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';

const KNOWN_COORDS = {
  'Kumon Taipa Mei Keng': { lat: 22.15680419404832, lng: 113.55310261763758 },
  'Kumon Taipa Pac Tat': { lat: 22.15864298997591, lng: 113.54896029627456 },
  'Kumon Champs': { lat: 22.202188413699155, lng: 113.54954818278166 },
  'Kumon Tap Siac': { lat: 22.19974168219132, lng: 113.54570239996973 }
};

const RECOMMENDED_DB_RULES = `"centerDirectory": {
  ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous' && (auth.token.email == 'kumonchamps@gmail.com' || (root.child('users').child(auth.uid).child('isVerified').val() == true && root.child('users').child(auth.uid).child('isDisabled').val() != true && (root.child('users').child(auth.uid).child('position').val() == 'Manager' || root.child('users').child(auth.uid).child('position').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/0').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/0').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/1').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/1').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/2').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/2').val() == 'Master Admin')))",
  ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous' && (auth.token.email == 'kumonchamps@gmail.com' || (root.child('users').child(auth.uid).child('isVerified').val() == true && root.child('users').child(auth.uid).child('isDisabled').val() != true && (root.child('users').child(auth.uid).child('position').val() == 'Manager' || root.child('users').child(auth.uid).child('position').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/0').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/0').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/1').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/1').val() == 'Master Admin' || root.child('users').child(auth.uid).child('positions/2').val() == 'Manager' || root.child('users').child(auth.uid).child('positions/2').val() == 'Master Admin')))"
}`;

const state = {
  user: null,
  centers: {},        // Live Firebase RTDB `centers/{id}` operational metadata
  dirEntries: {},     // Live Firebase RTDB `centerDirectory/entries/{id}`
  sharedResources: {  // Live Firebase RTDB `centerDirectory/sharedResources`
    portals: [],
    icloud: { email: '', password: '', screenTimePw: '', devices: [], notes: '' },
    synology: { webUrl: '', serverName: '', pcPath: '', macPath: '', driveUrl: '', notes: '' },
    deviceNotes: []
  },
  mergedEntries: [],  // Unified display list combining `centers` + `dirEntries`
  activeTab: 'kumon', // 'kumon' | 'directory' | 'vault' | 'shared'
  viewMode: 'cards',  // 'cards' | 'table'
  filters: {
    search: '',
    brand: 'all',
    status: 'all'
  },
  vault: {
    search: '',
    service: 'all',
    center: 'all',
    revealAll: false
  },
  detailEntryId: null,
  detailTab: 'overview',
  detailRevealAll: false,
  editingEntryId: null,
  currentNfcUid: '',
  nfcAbortController: null,
  pendingImport: null,
  sharedEditKind: null
};

// ==========================================
// DOM & HELPERS
// ==========================================
const $ = (id) => document.getElementById(id);

function escapeHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);
}

function safeHref(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function showToast(msg, type = 'info') {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `cm-toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 0.2s, transform 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function copySecret(text, label = '') {
  const val = String(text ?? '');
  if (!val) return;
  try {
    await navigator.clipboard.writeText(val);
    showToast(label ? t('cm.toastCopiedLabel', { label }) : t('cm.toastCopied'), 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label ? t('cm.toastCopiedLabel', { label }) : t('cm.toastCopied'), 'success');
  }
}

function maskText(val) {
  const len = Math.min(Math.max(String(val || '').length, 6), 12);
  return '•'.repeat(len);
}

function slugifyId(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/→/g, '-to-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `center-${Date.now()}`;
}

function getBrandLabel(brand) {
  const map = {
    kumon: t('cm.brandKumon'),
    eyelevel: t('cm.brandEyeLevel'),
    art: t('cm.brandArt'),
    other: t('cm.brandOther')
  };
  return map[brand] || t('cm.brandOther');
}

function getStatusLabel(status) {
  const map = {
    active: t('cm.statusActive'),
    planned_close: t('cm.statusPlannedClose'),
    archived: t('cm.statusArchived'),
    disabled: t('cm.statusDisabled')
  };
  return map[status] || t('cm.statusActive');
}

function getMapsHref(entry) {
  const direct = safeHref(entry?.contact?.mapsUrl);
  if (direct) return direct;
  const lat = entry?.contact?.lat;
  const lng = entry?.contact?.lng;
  if (lat && lng) return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
  const addr = entry?.contact?.addressZh || entry?.contact?.addressEn;
  if (addr) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
  return '';
}

function renderSecretRow({ label, value, isSecret = false, isUrl = false, reveal = false, copyLabel = '' }) {
  const val = String(value || '').trim();
  if (!val) return '';
  const rowId = `sec-${Math.random().toString(36).slice(2, 10)}`;
  const href = isUrl ? safeHref(val) : '';

  let displayHtml;
  if (href) {
    const shortUrl = val.replace(/^https?:\/\//i, '').slice(0, 42) + (val.length > 50 ? '…' : '');
    displayHtml = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortUrl)} ↗</a>`;
  } else if (isSecret) {
    displayHtml = `<span id="${rowId}" class="cm-secret-val mono ${reveal ? '' : 'masked'}" data-secret="${escapeHtml(val)}" data-revealed="${reveal ? '1' : '0'}">${escapeHtml(reveal ? val : maskText(val))}</span>`;
  } else {
    displayHtml = `<span class="cm-secret-val">${escapeHtml(val)}</span>`;
  }

  return `
    <div class="cm-secret-row">
      <span class="cm-secret-label">${escapeHtml(label)}</span>
      ${href ? `<span class="cm-secret-val">${displayHtml}</span>` : displayHtml}
      <div class="cm-secret-actions">
        ${isSecret ? `<button type="button" class="btn ghost icon-only js-toggle-secret" data-target="${rowId}" title="${escapeHtml(t('cm.toggleReveal'))}">${reveal ? '🙈' : '👁️'}</button>` : ''}
        <button type="button" class="btn ghost icon-only js-copy-val" data-copy="${escapeHtml(val)}" data-copy-label="${escapeHtml(copyLabel || label)}" title="${escapeHtml(t('cm.copyBtn'))}">📋</button>
      </div>
    </div>
  `;
}

// ==========================================
// 1. AUTHORIZATION CHECK
// ==========================================
function getEmpPositions(emp) {
  if (!emp) return [];
  if (Array.isArray(emp.positions)) return emp.positions.filter(Boolean);
  if (emp.position) return [emp.position];
  return [];
}

async function checkAuthorization(user) {
  if (!user) {
    showAccessDenied(t('cm.pleaseLoginTitle'), `<p>${escapeHtml(t('cm.noUserSession'))}</p>`);
    return false;
  }

  const emailLower = (user.email || '').toLowerCase();
  if (emailLower === MASTER_ADMIN_EMAIL) {
    grantAccess(user);
    return true;
  }

  try {
    const userSnap = await get(ref(db, `users/${user.uid}`));
    const userData = userSnap.val();
    if (userData) {
      const positions = getEmpPositions(userData).map((p) => p.trim().toLowerCase());
      if (positions.includes('manager') || positions.includes('master admin')) {
        grantAccess(user);
        return true;
      }
    }

    const empSnap = await get(ref(db, 'employees'));
    const empData = empSnap.val();
    if (empData) {
      const match = Object.values(empData).find((e) => (e.email || '').toLowerCase() === emailLower);
      if (match) {
        const positions = getEmpPositions(match).map((p) => p.trim().toLowerCase());
        if (positions.includes('manager') || positions.includes('master admin')) {
          grantAccess(user);
          return true;
        }
      }
    }
  } catch (err) {
    console.error('Error checking authorization:', err);
  }

  showAccessDenied(
    t('cm.accessRestrictedTitle'),
    `<p><strong>${escapeHtml(t('cm.notAuthorizedEmail', { email: user.email }))}</strong></p><p>${escapeHtml(t('cm.accessRestrictedBodyDetail'))}</p>`
  );
  return false;
}

function grantAccess(user) {
  state.user = user;
  const emailEl = $('userEmail');
  if (emailEl && user?.email) {
    emailEl.textContent = user.email;
    emailEl.title = user.email;
  }
  $('accessDenied')?.classList.add('hidden');
  $('mainContent')?.classList.remove('hidden');
  $('page-loader')?.classList.add('hidden');
}

function showAccessDenied(title, messageHtml) {
  $('mainContent')?.classList.add('hidden');
  const denied = $('accessDenied');
  if (denied) {
    denied.classList.remove('hidden');
    const content = denied.querySelector('.access-denied-content');
    if (content) {
      content.innerHTML = `
        <div class="denied-icon">🔐</div>
        <h2>${escapeHtml(title)}</h2>
        ${messageHtml}
        <a href="centers.html" class="btn primary" style="margin-top:0.75rem">${escapeHtml(t('cm.backToCentersBtn'))}</a>
      `;
    }
  }
  $('page-loader')?.classList.add('hidden');
}

// ==========================================
// 2. DATA LOADING & MERGING
// ==========================================
onAuthStateChanged(auth, async (user) => {
  await i18nReady.catch(() => {});
  applyI18n();
  const ok = await checkAuthorization(user);
  if (ok) {
    initApp();
  }
});

let appInitialized = false;
function initApp() {
  if (appInitialized) return;
  appInitialized = true;

  bindEvents();
  checkNfcSupport();
  $('rulesCodePre').textContent = RECOMMENDED_DB_RULES;
  loadAllData();
}

async function loadAllData() {
  try {
    const [centersMeta, dirSnap] = await Promise.all([
      getCentersMeta({ extended: true }),
      get(ref(db, 'centerDirectory')).catch((err) => {
        console.warn('centerDirectory read warning:', err);
        return null;
      })
    ]);

    state.centers = centersMeta || {};
    migrateCenterCoordinates();

    const dirVal = dirSnap && dirSnap.exists() ? dirSnap.val() : {};
    state.dirEntries = dirVal.entries && typeof dirVal.entries === 'object' ? dirVal.entries : {};

    const sr = dirVal.sharedResources || {};
    state.sharedResources = {
      portals: Array.isArray(sr.portals) ? sr.portals : Object.values(sr.portals || {}),
      icloud: {
        email: sr.icloud?.email || '',
        password: sr.icloud?.password || '',
        screenTimePw: sr.icloud?.screenTimePw || '',
        devices: Array.isArray(sr.icloud?.devices) ? sr.icloud.devices : Object.values(sr.icloud?.devices || {}),
        notes: sr.icloud?.notes || ''
      },
      synology: {
        webUrl: sr.synology?.webUrl || '',
        serverName: sr.synology?.serverName || '',
        pcPath: sr.synology?.pcPath || '',
        macPath: sr.synology?.macPath || '',
        driveUrl: sr.synology?.driveUrl || '',
        notes: sr.synology?.notes || ''
      },
      deviceNotes: Array.isArray(sr.deviceNotes) ? sr.deviceNotes : Object.values(sr.deviceNotes || {})
    };

    rebuildMergedEntries();
    renderAll();
  } catch (err) {
    console.error('Failed to load centers data:', err);
    showToast(t('cm.alertLoadFailed', { message: err.message }), 'error');
  }
}

function migrateCenterCoordinates() {
  Object.entries(state.centers).forEach(([id, data]) => {
    if ((!data.lat || !data.lng) && KNOWN_COORDS[data.name]) {
      data.lat = KNOWN_COORDS[data.name].lat;
      data.lng = KNOWN_COORDS[data.name].lng;
      update(ref(db, `centers/${id}`), {
        lat: KNOWN_COORDS[data.name].lat,
        lng: KNOWN_COORDS[data.name].lng
      }).catch(() => {});
    }
  });
}

function rebuildMergedEntries() {
  const list = [];
  const coveredCenterIds = new Set();

  // 1. Add all directory entries (enriching with live operational data from `centers/{id}` when linked)
  Object.entries(state.dirEntries).forEach(([entryId, raw]) => {
    if (!raw || typeof raw !== 'object') return;
    const linkedId = raw.linkedCenterId || (state.centers[entryId] ? entryId : '');
    const live = linkedId ? state.centers[linkedId] : null;
    if (linkedId && live) coveredCenterIds.add(linkedId);

    const isDisabled = live ? live.isDisabled === true : raw.status === 'disabled';
    const effectiveStatus = isDisabled ? 'disabled' : (raw.status || 'active');

    list.push({
      id: entryId,
      linkedCenterId: live ? linkedId : (raw.linkedCenterId || ''),
      isOperational: Boolean(live),
      isDisabled,
      brand: raw.brand || (live ? 'kumon' : 'other'),
      code: raw.code || live?.code || '',
      status: effectiveStatus,
      name: raw.name || live?.name || entryId,
      legalName: raw.legalName || '',
      nameZh: raw.nameZh || live?.nameZh || '',
      registration: {
        smeProfile: raw.registration?.smeProfile || '',
        smeNote: raw.registration?.smeNote || '',
        bizRegNo: raw.registration?.bizRegNo || '',
        licensee: raw.registration?.licensee || '',
        taxNo: raw.registration?.taxNo || '',
        entityNo: raw.registration?.entityNo || '',
        ssNo: raw.registration?.ssNo || ''
      },
      contact: {
        addressZh: raw.contact?.addressZh || live?.addressZh || '',
        addressEn: raw.contact?.addressEn || live?.address || '',
        mapsUrl: raw.contact?.mapsUrl || live?.mapsUrl || '',
        telPhone: raw.contact?.telPhone || live?.phone || '',
        mobilePhone: raw.contact?.mobilePhone || live?.mobilePhone || '',
        hours: live?.hours ?? raw.contact?.hours ?? '',
        lat: live?.lat ?? raw.contact?.lat ?? null,
        lng: live?.lng ?? raw.contact?.lng ?? null
      },
      access: {
        doorPw: raw.access?.doorPw || '',
        doorPwAlt: raw.access?.doorPwAlt || ''
      },
      accounts: raw.accounts || {},
      nfcUid: live?.nfcUid || raw.nfcUid || '',
      notes: raw.notes || '',
      sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 500,
      updatedAt: raw.updatedAt || live?.updatedAt || ''
    });
  });

  // 2. Include any operational Kumon DB `centers/{id}` not yet present in `centerDirectory/entries`
  Object.entries(state.centers).forEach(([centerId, c]) => {
    if (coveredCenterIds.has(centerId)) return;
    const isDisabled = c.isDisabled === true;
    list.push({
      id: centerId,
      linkedCenterId: centerId,
      isOperational: true,
      isDisabled,
      brand: 'kumon',
      code: c.code || '',
      status: isDisabled ? 'disabled' : 'active',
      name: c.name || centerId,
      legalName: '',
      nameZh: c.nameZh || '',
      registration: { smeProfile: '', smeNote: '', bizRegNo: '', licensee: '', taxNo: '', entityNo: '', ssNo: '' },
      contact: {
        addressZh: c.addressZh || '',
        addressEn: c.address || '',
        mapsUrl: c.mapsUrl || '',
        telPhone: c.phone || '',
        mobilePhone: c.mobilePhone || '',
        hours: c.hours || '',
        lat: c.lat ?? null,
        lng: c.lng ?? null
      },
      access: { doorPw: '', doorPwAlt: '' },
      accounts: {},
      nfcUid: c.nfcUid || '',
      notes: '',
      sortOrder: 50,
      updatedAt: c.updatedAt || ''
    });
  });

  const statusRank = { active: 0, planned_close: 1, disabled: 2, archived: 3 };
  list.sort((a, b) => {
    if (a.isOperational !== b.isOperational) return a.isOperational ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const sr = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (sr !== 0) return sr;
    return (a.name || '').localeCompare(b.name || '');
  });

  state.mergedEntries = list;
}

function findEntryById(id) {
  return state.mergedEntries.find((e) => e.id === id) || null;
}

// ==========================================
// 3. RENDERING: KPIs, TABS, DIRECTORY, VAULT, SHARED
// ==========================================
function renderAll() {
  renderKpis();
  renderImportBanner();
  updateTabState();
  renderActiveView();
}

function renderKpis() {
  const operational = state.mergedEntries.filter((e) => e.isOperational);
  const activeOps = operational.filter((e) => !e.isDisabled).length;
  const nfcCount = operational.filter((e) => Boolean(e.nfcUid)).length;

  const totalEntities = state.mergedEntries.length;
  const eyeCount = state.mergedEntries.filter((e) => e.brand === 'eyelevel').length;
  const archivedCount = state.mergedEntries.filter((e) => e.status === 'archived' || e.status === 'planned_close').length;

  let totalCreds = 0;
  state.mergedEntries.forEach((e) => { totalCreds += countEntryCredentials(e); });
  totalCreds += (state.sharedResources.portals || []).filter((p) => p.username || p.password).length;

  const sharedItemsCount =
    (state.sharedResources.portals?.length || 0) +
    (state.sharedResources.icloud?.devices?.length || 0) +
    (state.sharedResources.icloud?.email ? 1 : 0) +
    (state.sharedResources.synology?.pcPath || state.sharedResources.synology?.macPath || state.sharedResources.synology?.webUrl ? 1 : 0) +
    (state.sharedResources.deviceNotes?.length || 0);

  $('kpiKumonCount').textContent = String(operational.length);
  $('kpiKumonSub').textContent = t('cm.kpiKumonSub', { active: activeOps, nfc: nfcCount });

  $('kpiDirectoryCount').textContent = String(totalEntities);
  $('kpiDirectorySub').textContent = t('cm.kpiDirectorySub', { eyelevel: eyeCount, archived: archivedCount });

  $('kpiCredentialsCount').textContent = String(totalCreds);
  $('kpiCredentialsSub').textContent = t('cm.kpiCredentialsSub', { portals: state.sharedResources.portals?.length || 0 });

  $('kpiSharedCount').textContent = String(sharedItemsCount);
  $('kpiSharedSub').textContent = t('cm.kpiSharedSub', {
    ipads: state.sharedResources.icloud?.devices?.length || 0,
    notes: state.sharedResources.deviceNotes?.length || 0
  });

  $('tabCountKumon').textContent = String(operational.length);
  $('tabCountDirectory').textContent = String(totalEntities);
}

function renderImportBanner() {
  const banner = $('importBanner');
  if (!banner) return;
  const hasDirData = Object.keys(state.dirEntries).length > 0;
  banner.classList.toggle('hidden', hasDirData);
}

function updateTabState() {
  document.querySelectorAll('.cm-tab').forEach((btn) => {
    const active = btn.dataset.tab === state.activeTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const isCentersTab = state.activeTab === 'kumon' || state.activeTab === 'directory';
  $('centersSection').classList.toggle('hidden', !isCentersTab);
  $('vaultSection').classList.toggle('hidden', state.activeTab !== 'vault');
  $('sharedSection').classList.toggle('hidden', state.activeTab !== 'shared');

  // Hide Brand filter when specifically on operational Kumon tab
  $('brandFilter').classList.toggle('hidden', state.activeTab === 'kumon');
}

function renderActiveView() {
  if (state.activeTab === 'kumon' || state.activeTab === 'directory') {
    renderCentersView();
  } else if (state.activeTab === 'vault') {
    renderVaultView();
  } else if (state.activeTab === 'shared') {
    renderSharedView();
  }
}

function getFilteredEntries() {
  const q = state.filters.search.trim().toLowerCase();
  return state.mergedEntries.filter((e) => {
    if (state.activeTab === 'kumon' && !e.isOperational) return false;
    if (state.activeTab === 'directory' && state.filters.brand !== 'all' && e.brand !== state.filters.brand) return false;
    if (state.filters.status !== 'all' && e.status !== state.filters.status) return false;
    if (!q) return true;
    const hay = [
      e.code, e.name, e.nameZh, e.brand, e.status,
      e.contact?.addressZh, e.contact?.addressEn, e.contact?.telPhone, e.contact?.mobilePhone, e.contact?.hours,
      e.registration?.smeProfile, e.registration?.smeNote, e.registration?.bizRegNo, e.registration?.licensee,
      e.registration?.taxNo, e.registration?.entityNo, e.registration?.ssNo,
      e.nfcUid, e.notes,
      ...Object.values(e.accounts || {}).flatMap((a) =>
        Array.isArray(a)
          ? a.flatMap((x) => [x.label, x.username, x.url])
          : [a?.username, a?.email, a?.url, a?.routerUrl, a?.notes]
      )
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

function renderCentersView() {
  const container = $('centersContainer');
  const list = getFilteredEntries();

  if (!list.length) {
    container.innerHTML = `
      <div class="cm-empty">
        <div class="cm-empty-icon">🏢</div>
        <strong>${escapeHtml(t('cm.emptyTitle'))}</strong>
        <p>${escapeHtml(t('cm.emptyCenters'))}</p>
        <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="btn primary small js-empty-import">📥 ${escapeHtml(t('cm.importExcelBtn'))}</button>
          <button type="button" class="btn ghost small js-empty-add">＋ ${escapeHtml(t('cm.addCenterBtn'))}</button>
        </div>
      </div>
    `;
    container.querySelector('.js-empty-import')?.addEventListener('click', openImportModal);
    container.querySelector('.js-empty-add')?.addEventListener('click', () => openEditModal(null));
    return;
  }

  if (state.viewMode === 'table') {
    renderCentersTable(container, list);
  } else {
    renderCentersCards(container, list);
  }
}

function renderCentersCards(container, list) {
  container.innerHTML = `<div class="cm-cards-grid">${list.map(buildCenterCardHtml).join('')}</div>`;
}

function buildCenterCardHtml(e) {
  const credCount = countEntryCredentials(e);
  const mapsHref = getMapsHref(e);
  const regBits = [
    e.registration?.licensee ? `${t('cm.shortLicensee')}: ${e.registration.licensee}` : '',
    e.registration?.bizRegNo ? `${t('cm.shortBizReg')}: ${e.registration.bizRegNo}` : ''
  ].filter(Boolean).join(' · ');

  const phones = [e.contact?.telPhone, e.contact?.mobilePhone].filter(Boolean).join(' / ');
  const doorPw = e.access?.doorPw || e.access?.doorPwAlt;

  const nfcChip = e.isOperational
    ? (e.nfcUid
        ? `<button type="button" class="cm-qchip nfc-ok js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="nfc" title="${escapeHtml(e.nfcUid)}">📡 ${escapeHtml(t('cm.nfcRegisteredShort'))}</button>`
        : `<button type="button" class="cm-qchip nfc-none js-open-edit" data-id="${escapeHtml(e.id)}" data-ftab="nfc">📡 ${escapeHtml(t('cm.nfcNoTagShort'))}</button>`)
    : '';

  return `
    <article class="cm-card brand-${escapeHtml(e.brand)} status-${escapeHtml(e.status)}">
      <div class="cm-card-head">
        <div class="cm-card-title-wrap">
          <div class="cm-card-badges">
            ${e.code ? `<span class="cm-code-badge">${escapeHtml(e.code)}</span>` : ''}
            <span class="cm-pill brand-${escapeHtml(e.brand)}">${escapeHtml(getBrandLabel(e.brand))}</span>
            <span class="cm-pill status-${escapeHtml(e.status)}">${escapeHtml(getStatusLabel(e.status))}</span>
            ${e.isOperational && state.activeTab === 'directory' ? `<span class="cm-pill linked-db">🔗 ${escapeHtml(t('cm.linkedDbBadge'))}</span>` : ''}
          </div>
          <h3 class="cm-card-name">${escapeHtml(e.name)}</h3>
          ${e.nameZh && e.nameZh !== e.name ? `<div class="cm-card-name-zh">${escapeHtml(e.nameZh)}</div>` : ''}
          ${e.legalName && e.legalName !== e.name ? `<div class="cm-info-sub" style="margin-top:0.15rem;">${escapeHtml(e.legalName)}</div>` : ''}
        </div>
      </div>

      <div class="cm-card-info">
        ${(e.contact?.addressZh || e.contact?.addressEn) ? `
          <div class="cm-info-row">
            <span class="ico">📍</span>
            <div class="cm-info-val">
              ${e.contact.addressZh ? `<span>${escapeHtml(e.contact.addressZh)}</span>` : ''}
              ${e.contact.addressEn ? `<span class="cm-info-sub">${escapeHtml(e.contact.addressEn)}</span>` : ''}
            </div>
          </div>
        ` : ''}

        ${phones ? `
          <div class="cm-info-row">
            <span class="ico">📞</span>
            <div class="cm-info-val">${escapeHtml(phones)}</div>
          </div>
        ` : ''}

        ${regBits ? `
          <div class="cm-info-row">
            <span class="ico">📜</span>
            <div class="cm-info-val">${escapeHtml(regBits)}</div>
          </div>
        ` : ''}

        ${e.contact?.hours ? `
          <div class="cm-info-row">
            <span class="ico">🕒</span>
            <div class="cm-info-val">${escapeHtml(e.contact.hours)}</div>
          </div>
        ` : ''}
      </div>

      <div class="cm-quick-strip" data-no-activity>
        ${mapsHref ? `<a class="cm-qchip" href="${escapeHtml(mapsHref)}" target="_blank" rel="noopener noreferrer">🗺️ ${escapeHtml(t('cm.mapsBtn'))}</a>` : ''}
        ${doorPw ? `<button type="button" class="cm-qchip js-copy-val" data-copy="${escapeHtml(doorPw)}" data-copy-label="${escapeHtml(t('cm.labelDoorPw'))}">🚪 ${escapeHtml(t('cm.doorPwShort'))}</button>` : ''}
        <button type="button" class="cm-qchip vault-chip js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="credentials">🔐 ${escapeHtml(t('cm.accountsCount', { count: credCount }))}</button>
        ${e.registration?.smeNote ? `<button type="button" class="cm-qchip sme-chip js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="overview" title="${escapeHtml(e.registration.smeNote)}">💰 ${escapeHtml(t('cm.smeNoteBadge'))}</button>` : ''}
        ${nfcChip}
      </div>

      <div class="cm-card-foot">
        <div class="cm-card-foot-left">
          <button type="button" class="btn primary small js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="overview">👁️ ${escapeHtml(t('cm.detailsBtn'))}</button>
          <button type="button" class="btn ghost small js-open-edit" data-id="${escapeHtml(e.id)}" data-ftab="basic">✏️ ${escapeHtml(t('cm.editBtn'))}</button>
        </div>
        ${e.isOperational ? `
          <button type="button" class="btn ${e.isDisabled ? 'success' : 'ghost-danger'} small js-toggle-status" data-id="${escapeHtml(e.linkedCenterId)}" data-disable="${!e.isDisabled}">
            ${e.isDisabled ? escapeHtml(t('cm.enableBtn')) : escapeHtml(t('cm.disableBtn'))}
          </button>
        ` : ''}
      </div>
    </article>
  `;
}

function renderCentersTable(container, list) {
  const rowsHtml = list.map((e) => {
    const credCount = countEntryCredentials(e);
    const doorPw = e.access?.doorPw || e.access?.doorPwAlt;
    return `
      <tr>
        <td>${e.code ? `<span class="cm-code-badge">${escapeHtml(e.code)}</span>` : '—'}</td>
        <td>
          <div class="cell-name">${escapeHtml(e.name)}</div>
          ${e.nameZh && e.nameZh !== e.name ? `<div class="cell-sub">${escapeHtml(e.nameZh)}</div>` : ''}
        </td>
        <td>
          <span class="cm-pill brand-${escapeHtml(e.brand)}">${escapeHtml(getBrandLabel(e.brand))}</span>
          <span class="cm-pill status-${escapeHtml(e.status)}">${escapeHtml(getStatusLabel(e.status))}</span>
        </td>
        <td>
          <div>${escapeHtml(e.contact?.telPhone || '—')}</div>
          ${e.contact?.mobilePhone ? `<div class="cell-sub">${escapeHtml(e.contact.mobilePhone)}</div>` : ''}
        </td>
        <td>
          <div>${escapeHtml(e.registration?.licensee || '—')}</div>
          ${e.registration?.bizRegNo ? `<div class="cell-sub">#${escapeHtml(e.registration.bizRegNo)}</div>` : ''}
        </td>
        <td data-no-activity>
          ${doorPw ? `<button type="button" class="btn ghost xs js-copy-val" data-copy="${escapeHtml(doorPw)}" data-copy-label="${escapeHtml(t('cm.labelDoorPw'))}">🚪 ${escapeHtml(t('cm.copyBtn'))}</button>` : '—'}
        </td>
        <td>
          <button type="button" class="btn ghost xs js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="credentials">🔐 ${credCount}</button>
        </td>
        <td>
          <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
            <button type="button" class="btn primary xs js-open-detail" data-id="${escapeHtml(e.id)}" data-dtab="overview">${escapeHtml(t('cm.detailsBtn'))}</button>
            <button type="button" class="btn ghost xs js-open-edit" data-id="${escapeHtml(e.id)}" data-ftab="basic">${escapeHtml(t('cm.editBtn'))}</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="cm-table-wrap">
      <table class="cm-table">
        <thead>
          <tr>
            <th>${escapeHtml(t('cm.colCode'))}</th>
            <th>${escapeHtml(t('cm.colCenter'))}</th>
            <th>${escapeHtml(t('cm.colBrandStatus'))}</th>
            <th>${escapeHtml(t('cm.colPhones'))}</th>
            <th>${escapeHtml(t('cm.colLicenseeReg'))}</th>
            <th>${escapeHtml(t('cm.colDoorPw'))}</th>
            <th>${escapeHtml(t('cm.colAccounts'))}</th>
            <th>${escapeHtml(t('cm.colActions'))}</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

// ==========================================
// 4. CREDENTIALS VAULT VIEW (CROSS-CENTER)
// ==========================================
function populateVaultFilterOptions() {
  const svcSelect = $('vaultServiceFilter');
  const ctrSelect = $('vaultCenterFilter');
  if (!svcSelect || !ctrSelect) return;

  const prevSvc = state.vault.service;
  svcSelect.innerHTML = `
    <option value="all">${escapeHtml(t('cm.serviceAll'))}</option>
    <option value="doorPw">🚪 ${escapeHtml(t('cm.labelDoorPw'))}</option>
    ${ACCOUNT_SERVICES.map((s) => `<option value="${s.key}">${s.icon} ${escapeHtml(s.label)}</option>`).join('')}
    <option value="custom">🧩 ${escapeHtml(t('cm.customAccounts'))}</option>
  `;
  svcSelect.value = prevSvc;

  const prevCtr = state.vault.center;
  ctrSelect.innerHTML = `
    <option value="all">${escapeHtml(t('cm.centerAll'))}</option>
    ${state.mergedEntries.map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml((e.code ? `[${e.code}] ` : '') + e.name)}</option>`).join('')}
  `;
  ctrSelect.value = state.mergedEntries.some((e) => e.id === prevCtr) ? prevCtr : 'all';
}

function renderVaultView() {
  populateVaultFilterOptions();
  const container = $('vaultContainer');
  const q = state.vault.search.trim().toLowerCase();
  const cards = [];

  state.mergedEntries.forEach((entry) => {
    if (state.vault.center !== 'all' && entry.id !== state.vault.center) return;
    const centerLabel = (entry.code ? `[${entry.code}] ` : '') + (entry.nameZh || entry.name);

    // Door PW
    if ((state.vault.service === 'all' || state.vault.service === 'doorPw') && (entry.access?.doorPw || entry.access?.doorPwAlt)) {
      const hay = `${centerLabel} ${entry.name} door pw passcode`.toLowerCase();
      if (!q || hay.includes(q)) {
        cards.push(buildVaultCardHtml({
          icon: '🚪',
          service: t('cm.labelDoorPw'),
          centerLabel,
          entryId: entry.id,
          rows: [
            entry.access.doorPw ? { label: t('cm.primary'), value: entry.access.doorPw, isSecret: true } : null,
            entry.access.doorPwAlt ? { label: t('cm.secondary'), value: entry.access.doorPwAlt, isSecret: true } : null
          ].filter(Boolean)
        }));
      }
    }

    // Standard services
    ACCOUNT_SERVICES.forEach((svc) => {
      if (state.vault.service !== 'all' && state.vault.service !== svc.key) return;
      const acc = entry.accounts?.[svc.key];
      if (!acc) return;
      const rows = buildAccountRows(svc, acc);
      if (!rows.length) return;
      const hay = [centerLabel, entry.name, svc.label, ...rows.map((r) => r.isSecret ? '' : r.value)].join(' ').toLowerCase();
      if (q && !hay.includes(q)) return;
      cards.push(buildVaultCardHtml({
        icon: svc.icon,
        service: svc.label,
        centerLabel,
        entryId: entry.id,
        rows
      }));
    });

    // Custom accounts
    if ((state.vault.service === 'all' || state.vault.service === 'custom') && Array.isArray(entry.accounts?.custom)) {
      entry.accounts.custom.forEach((cAcc) => {
        const rows = [
          cAcc.url ? { label: 'URL', value: cAcc.url, isUrl: true } : null,
          cAcc.username ? { label: t('cm.username'), value: cAcc.username } : null,
          cAcc.password ? { label: t('cm.password'), value: cAcc.password, isSecret: true } : null,
          cAcc.notes ? { label: t('cm.notes'), value: cAcc.notes } : null
        ].filter(Boolean);
        if (!rows.length) return;
        const hay = `${centerLabel} ${entry.name} ${cAcc.label || ''} ${cAcc.username || ''} ${cAcc.url || ''}`.toLowerCase();
        if (q && !hay.includes(q)) return;
        cards.push(buildVaultCardHtml({
          icon: '🧩',
          service: cAcc.label || t('cm.customAccount'),
          centerLabel,
          entryId: entry.id,
          rows
        }));
      });
    }
  });

  if (!cards.length) {
    container.innerHTML = `
      <div class="cm-empty">
        <div class="cm-empty-icon">🔐</div>
        <strong>${escapeHtml(t('cm.vaultEmptyTitle'))}</strong>
        <p>${escapeHtml(t('cm.vaultEmptyDesc'))}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = `<div class="cm-vault-grid">${cards.join('')}</div>`;
}

function buildAccountRows(svc, acc) {
  const rows = [];
  if (svc.isWifi) {
    if (acc.password) rows.push({ label: 'Wi-Fi PW', value: acc.password, isSecret: true });
    if (acc.routerUrl) rows.push({ label: 'Router', value: acc.routerUrl, isUrl: true });
    if (acc.routerUsername) rows.push({ label: 'Router ID', value: acc.routerUsername });
    if (acc.routerPassword) rows.push({ label: 'Router PW', value: acc.routerPassword, isSecret: true });
  } else if (svc.isAdmin) {
    if (acc.username) rows.push({ label: t('cm.username'), value: acc.username });
    if (acc.password) rows.push({ label: t('cm.password'), value: acc.password, isSecret: true });
    if (acc.email) rows.push({ label: 'Email', value: acc.email });
    if (acc.notes) rows.push({ label: t('cm.notes'), value: acc.notes });
  } else {
    if (acc.url) rows.push({ label: 'URL', value: acc.url, isUrl: true });
    if (acc.username) rows.push({ label: svc.userLabel || t('cm.username'), value: acc.username });
    if (acc.password) rows.push({ label: t('cm.password'), value: acc.password, isSecret: true });
  }
  return rows;
}

function buildVaultCardHtml({ icon, service, centerLabel, entryId, rows }) {
  return `
    <div class="cm-cred-card">
      <div class="cm-cred-head">
        <div class="cm-cred-service">${icon} <span>${escapeHtml(service)}</span></div>
        <button type="button" class="cm-cred-center-tag js-open-detail" style="border:none;cursor:pointer;" data-id="${escapeHtml(entryId)}" data-dtab="credentials">${escapeHtml(centerLabel)}</button>
      </div>
      ${rows.map((r) => renderSecretRow({ ...r, reveal: state.vault.revealAll, copyLabel: `${service} ${r.label}` })).join('')}
    </div>
  `;
}

// ==========================================
// 5. SHARED IT & DEVICES VIEW
// ==========================================
function renderSharedView() {
  const container = $('sharedContainer');
  const sr = state.sharedResources;

  // 1. Master Portals Card
  const portalsHtml = (sr.portals || []).length
    ? `<div class="cm-portals-grid">${sr.portals.map((p) => `
        <div class="cm-portal-item">
          <div class="cm-portal-top">
            <span class="cm-portal-name">${escapeHtml(p.name || 'Portal')}</span>
            ${safeHref(p.url) ? `<a class="btn ghost xs" href="${escapeHtml(safeHref(p.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('cm.openBtn'))} ↗</a>` : ''}
          </div>
          ${p.username ? renderSecretRow({ label: t('cm.username'), value: p.username, copyLabel: `${p.name} User` }) : ''}
          ${p.password ? renderSecretRow({ label: t('cm.password'), value: p.password, isSecret: true, copyLabel: `${p.name} PW` }) : ''}
          ${p.notes ? `<div class="cm-field-hint">${escapeHtml(p.notes)}</div>` : ''}
        </div>
      `).join('')}</div>`
    : `<p class="cm-field-hint">${escapeHtml(t('cm.noSharedPortals'))}</p>`;

  // 2. iCloud & Kids iPads Card
  const ic = sr.icloud || {};
  const hasIcloud = Boolean(ic.email || ic.password || ic.screenTimePw || (ic.devices && ic.devices.length));
  const icloudHtml = hasIcloud
    ? `
      <div style="display:flex;flex-direction:column;gap:0.45rem;">
        ${ic.email ? renderSecretRow({ label: 'Apple ID', value: ic.email, copyLabel: 'iCloud Email' }) : ''}
        ${ic.password ? renderSecretRow({ label: t('cm.password'), value: ic.password, isSecret: true, copyLabel: 'iCloud Password' }) : ''}
        ${ic.screenTimePw ? renderSecretRow({ label: t('cm.screenTimePw'), value: ic.screenTimePw, isSecret: true, copyLabel: 'Screen Time PIN' }) : ''}
        ${ic.notes ? `<div class="cm-field-hint">${escapeHtml(ic.notes)}</div>` : ''}
      </div>
      ${(ic.devices || []).length ? `
        <h4 style="font-size:0.86rem;color:var(--primary-deep);margin-top:0.3rem;">📱 ${escapeHtml(t('cm.managedIpads'))} (${ic.devices.length})</h4>
        <div class="cm-ipads-grid">
          ${ic.devices.map((d) => `
            <div class="cm-ipad-card">
              <div class="cm-ipad-title">📱 ${escapeHtml(d.name || 'iPad')}</div>
              ${d.email ? renderSecretRow({ label: 'Email', value: d.email, copyLabel: `${d.name} Email` }) : ''}
              ${d.phone ? renderSecretRow({ label: 'Phone', value: d.phone, copyLabel: `${d.name} Phone` }) : ''}
              ${d.birthday ? renderSecretRow({ label: 'Bday', value: d.birthday, copyLabel: `${d.name} Birthday` }) : ''}
              ${d.password ? renderSecretRow({ label: 'PW', value: d.password, isSecret: true, copyLabel: `${d.name} Password` }) : ''}
              ${d.notes ? `<div class="cm-field-hint">${escapeHtml(d.notes)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}
    `
    : `<p class="cm-field-hint">${escapeHtml(t('cm.noIcloudData'))}</p>`;

  // 3. Synology NAS Setup Card
  const syn = sr.synology || {};
  const hasSyn = Boolean(syn.webUrl || syn.serverName || syn.pcPath || syn.macPath || syn.driveUrl || syn.notes);
  const synHtml = hasSyn
    ? `
      <div style="display:flex;flex-direction:column;gap:0.45rem;">
        ${syn.webUrl ? renderSecretRow({ label: 'Web', value: syn.webUrl, isUrl: true, copyLabel: 'Synology Web URL' }) : ''}
        ${syn.serverName ? renderSecretRow({ label: 'Server', value: syn.serverName, copyLabel: 'Synology Server' }) : ''}
        ${syn.pcPath ? renderSecretRow({ label: 'PC', value: syn.pcPath, copyLabel: 'Synology PC Path' }) : ''}
        ${syn.macPath ? renderSecretRow({ label: 'Mac', value: syn.macPath, copyLabel: 'Synology Mac SMB' }) : ''}
        ${syn.driveUrl ? renderSecretRow({ label: 'Drive', value: syn.driveUrl, isUrl: true, copyLabel: 'Setup Drive Folder' }) : ''}
        ${syn.notes ? `<div class="cm-field-hint">${escapeHtml(syn.notes)}</div>` : ''}
      </div>
    `
    : `<p class="cm-field-hint">${escapeHtml(t('cm.noSynologyData'))}</p>`;

  // 4. Device & Misc Notes Card
  const notesHtml = (sr.deviceNotes || []).length
    ? `<div style="display:flex;flex-direction:column;gap:0.5rem;">${sr.deviceNotes.map((n) => `
        <div class="cm-portal-item">
          <div class="cm-portal-top">
            <span class="cm-portal-name">💻 ${escapeHtml(n.title || 'Note')}</span>
          </div>
          ${n.value ? renderSecretRow({ label: t('cm.valueOrCode'), value: n.value, isSecret: /laptop|pw|pass/i.test(n.title || ''), copyLabel: n.title }) : ''}
          ${n.notes && n.notes !== n.value ? `<div class="cm-field-hint">${escapeHtml(n.notes)}</div>` : ''}
        </div>
      `).join('')}</div>`
    : `<p class="cm-field-hint">${escapeHtml(t('cm.noDeviceNotes'))}</p>`;

  container.innerHTML = `
    <div class="cm-shared-card full-span">
      <div class="cm-shared-card-head">
        <h3>🌐 ${escapeHtml(t('cm.sharedPortalsTitle'))}</h3>
        <button type="button" class="btn ghost small js-edit-shared" data-kind="portals">✏️ ${escapeHtml(t('cm.editBtn'))}</button>
      </div>
      ${portalsHtml}
    </div>

    <div class="cm-shared-card full-span">
      <div class="cm-shared-card-head">
        <h3>☁️ ${escapeHtml(t('cm.sharedIcloudTitle'))}</h3>
        <button type="button" class="btn ghost small js-edit-shared" data-kind="icloud">✏️ ${escapeHtml(t('cm.editBtn'))}</button>
      </div>
      ${icloudHtml}
    </div>

    <div class="cm-shared-card">
      <div class="cm-shared-card-head">
        <h3>🗄️ ${escapeHtml(t('cm.sharedSynologyTitle'))}</h3>
        <button type="button" class="btn ghost small js-edit-shared" data-kind="synology">✏️ ${escapeHtml(t('cm.editBtn'))}</button>
      </div>
      ${synHtml}
    </div>

    <div class="cm-shared-card">
      <div class="cm-shared-card-head">
        <h3>💻 ${escapeHtml(t('cm.sharedNotesTitle'))}</h3>
        <button type="button" class="btn ghost small js-edit-shared" data-kind="deviceNotes">✏️ ${escapeHtml(t('cm.editBtn'))}</button>
      </div>
      ${notesHtml}
    </div>
  `;
}

// ==========================================
// 6. CENTER DETAIL INSPECTOR MODAL
// ==========================================
function openDetailModal(entryId, tab = 'overview') {
  const entry = findEntryById(entryId);
  if (!entry) return;
  state.detailEntryId = entryId;
  state.detailTab = tab;
  state.detailRevealAll = false;

  renderDetailModal();
  $('detailModal').classList.remove('hidden');
}

function closeDetailModal() {
  $('detailModal').classList.add('hidden');
  state.detailEntryId = null;
  state.detailRevealAll = false;
}

function renderDetailModal() {
  const e = findEntryById(state.detailEntryId);
  if (!e) return;

  const mapsHref = getMapsHref(e);
  $('detailHero').innerHTML = `
    <div>
      <div class="cm-card-badges" style="margin-bottom:0.45rem;">
        ${e.code ? `<span class="cm-code-badge" style="background:rgba(255,255,255,0.22);">${escapeHtml(e.code)}</span>` : ''}
        <span class="cm-pill brand-${escapeHtml(e.brand)}">${escapeHtml(getBrandLabel(e.brand))}</span>
        <span class="cm-pill status-${escapeHtml(e.status)}">${escapeHtml(getStatusLabel(e.status))}</span>
      </div>
      <h2 id="detailModalTitle">${escapeHtml(e.name)}</h2>
      ${e.nameZh && e.nameZh !== e.name ? `<div class="cm-detail-hero-zh">${escapeHtml(e.nameZh)}</div>` : ''}
      ${e.legalName && e.legalName !== e.name ? `<div style="font-size:0.82rem;opacity:0.85;margin-top:0.12rem;">${escapeHtml(e.legalName)}</div>` : ''}
    </div>
    <button type="button" class="cm-modal-close" id="closeDetailHeroBtn" aria-label="${escapeHtml(t('common.close'))}">&times;</button>
  `;
  $('closeDetailHeroBtn')?.addEventListener('click', closeDetailModal);

  document.querySelectorAll('.cm-detail-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dtab === state.detailTab);
  });

  const body = $('detailBody');
  if (state.detailTab === 'overview') {
    const reg = e.registration || {};
    const ct = e.contact || {};
    const ac = e.access || {};
    body.innerHTML = `
      <div class="cm-detail-grid">
        <div class="cm-detail-card">
          <h4>
            <span>📍 ${escapeHtml(t('cm.secContactLocation'))}</span>
            ${mapsHref ? `<a href="${escapeHtml(mapsHref)}" target="_blank" rel="noopener noreferrer" class="btn ghost xs">🗺️ ${escapeHtml(t('cm.openMaps'))} ↗</a>` : ''}
          </h4>
          <div class="cm-kv-grid">
            <div class="cm-kv-item full">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelAddressZh'))}</span>
              <div class="cm-kv-value">${escapeHtml(ct.addressZh || '—')}</div>
            </div>
            <div class="cm-kv-item full">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelAddress'))}</span>
              <div class="cm-kv-value">${escapeHtml(ct.addressEn || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelTelPhone'))}</span>
              <div class="cm-kv-value">${escapeHtml(ct.telPhone || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelMobilePhone'))}</span>
              <div class="cm-kv-value">${escapeHtml(ct.mobilePhone || '—')}</div>
            </div>
            <div class="cm-kv-item full">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelHours'))}</span>
              <div class="cm-kv-value">${escapeHtml(ct.hours || '—')}</div>
            </div>
          </div>
        </div>

        <div class="cm-detail-card">
          <h4>📜 ${escapeHtml(t('cm.secRegistration'))}</h4>
          <div class="cm-kv-grid">
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelLicensee'))}</span>
              <div class="cm-kv-value">${escapeHtml(reg.licensee || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelBizRegNo'))}</span>
              <div class="cm-kv-value mono">${escapeHtml(reg.bizRegNo || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelTaxNo'))}</span>
              <div class="cm-kv-value mono">${escapeHtml(reg.taxNo || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelEntityNo'))}</span>
              <div class="cm-kv-value mono">${escapeHtml(reg.entityNo || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelSsNo'))}</span>
              <div class="cm-kv-value mono">${escapeHtml(reg.ssNo || '—')}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelSmeProfile'))}</span>
              <div class="cm-kv-value mono">${escapeHtml(reg.smeProfile || '—')}</div>
            </div>
          </div>
          ${reg.smeNote ? `
            <div class="cm-sme-callout">
              <strong>💰 ${escapeHtml(t('cm.labelSmeNote'))}:</strong> ${escapeHtml(reg.smeNote)}
            </div>
          ` : ''}
        </div>

        <div class="cm-detail-card">
          <h4>🚪 ${escapeHtml(t('cm.secDoorAccess'))}</h4>
          ${(ac.doorPw || ac.doorPwAlt) ? `
            ${renderSecretRow({ label: t('cm.primary'), value: ac.doorPw, isSecret: true, reveal: state.detailRevealAll, copyLabel: 'Door PW' })}
            ${renderSecretRow({ label: t('cm.secondary'), value: ac.doorPwAlt, isSecret: true, reveal: state.detailRevealAll, copyLabel: 'Door PW Alt' })}
          ` : `<p class="cm-field-hint">${escapeHtml(t('cm.notSet'))}</p>`}
        </div>

        <div class="cm-detail-card">
          <h4>📝 ${escapeHtml(t('cm.labelNotes'))}</h4>
          <p style="font-size:0.88rem;color:var(--text);white-space:pre-wrap;">${escapeHtml(e.notes || t('cm.noNotes'))}</p>
        </div>
      </div>
    `;
  } else if (state.detailTab === 'credentials') {
    const cards = [];
    ACCOUNT_SERVICES.forEach((svc) => {
      const acc = e.accounts?.[svc.key];
      if (!acc) return;
      const rows = buildAccountRows(svc, acc);
      if (!rows.length) return;
      cards.push(`
        <div class="cm-cred-card">
          <div class="cm-cred-head">
            <div class="cm-cred-service">${svc.icon} <span>${escapeHtml(svc.label)}</span></div>
            ${svc.defaultUrl && !acc.url ? `<a class="btn ghost xs" href="${escapeHtml(svc.defaultUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('cm.openBtn'))} ↗</a>` : ''}
          </div>
          ${rows.map((r) => renderSecretRow({ ...r, reveal: state.detailRevealAll, copyLabel: `${svc.label} ${r.label}` })).join('')}
        </div>
      `);
    });
    (e.accounts?.custom || []).forEach((cAcc) => {
      const rows = [
        cAcc.url ? { label: 'URL', value: cAcc.url, isUrl: true } : null,
        cAcc.username ? { label: t('cm.username'), value: cAcc.username } : null,
        cAcc.password ? { label: t('cm.password'), value: cAcc.password, isSecret: true } : null,
        cAcc.notes ? { label: t('cm.notes'), value: cAcc.notes } : null
      ].filter(Boolean);
      if (rows.length) {
        cards.push(`
          <div class="cm-cred-card">
            <div class="cm-cred-head"><div class="cm-cred-service">🧩 <span>${escapeHtml(cAcc.label || t('cm.customAccount'))}</span></div></div>
            ${rows.map((r) => renderSecretRow({ ...r, reveal: state.detailRevealAll, copyLabel: `${cAcc.label || 'Custom'} ${r.label}` })).join('')}
          </div>
        `);
      }
    });

    body.innerHTML = `
      <div class="cm-detail-cred-toolbar">
        <span class="cm-field-hint">${escapeHtml(t('cm.detailCredCount', { count: cards.length }))}</span>
        <button type="button" id="detailToggleRevealBtn" class="btn ghost small">
          ${state.detailRevealAll ? '🙈 ' + escapeHtml(t('cm.maskAll')) : '👁️ ' + escapeHtml(t('cm.revealAll'))}
        </button>
      </div>
      ${cards.length
        ? `<div class="cm-detail-cred-grid">${cards.join('')}</div>`
        : `<div class="cm-empty"><div class="cm-empty-icon">🔐</div><strong>${escapeHtml(t('cm.noCenterCreds'))}</strong><p>${escapeHtml(t('cm.noCenterCredsHint'))}</p></div>`
      }
    `;
    $('detailToggleRevealBtn')?.addEventListener('click', () => {
      state.detailRevealAll = !state.detailRevealAll;
      renderDetailModal();
    });
  } else {
    // GPS & NFC tab
    const ct = e.contact || {};
    body.innerHTML = `
      <div class="cm-detail-grid">
        <div class="cm-detail-card">
          <h4>📍 ${escapeHtml(t('cm.secGps'))}</h4>
          <div class="cm-kv-grid">
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelLat'))}</span>
              <div class="cm-kv-value mono">${ct.lat != null ? escapeHtml(ct.lat) : escapeHtml(t('cm.notSet'))}</div>
            </div>
            <div class="cm-kv-item">
              <span class="cm-kv-label">${escapeHtml(t('cm.labelLng'))}</span>
              <div class="cm-kv-value mono">${ct.lng != null ? escapeHtml(ct.lng) : escapeHtml(t('cm.notSet'))}</div>
            </div>
            <div class="cm-kv-item full">
              <span class="cm-kv-label">${escapeHtml(t('cm.operationalSyncLabel'))}</span>
              <div class="cm-kv-value">${e.isOperational ? `✅ ${escapeHtml(e.linkedCenterId)}` : `— ${escapeHtml(t('cm.directoryOnly'))}`}</div>
            </div>
          </div>
          ${mapsHref ? `<div style="margin-top:0.5rem;"><a href="${escapeHtml(mapsHref)}" target="_blank" rel="noopener noreferrer" class="btn ghost small">🗺️ ${escapeHtml(t('cm.openMaps'))} ↗</a></div>` : ''}
        </div>

        <div class="cm-detail-card">
          <h4>📡 ${escapeHtml(t('cm.nfcTitle'))}</h4>
          <div class="cm-nfc-status ${e.nfcUid ? 'registered' : ''}">
            ${e.nfcUid
              ? `<span>${escapeHtml(t('cm.nfcRegisteredUid'))} <code>${escapeHtml(e.nfcUid)}</code></span>`
              : `<span>${escapeHtml(t('cm.nfcNoTag'))}</span>`
            }
          </div>
          <div style="margin-top:0.65rem;">
            <button type="button" class="btn primary small js-open-edit" data-id="${escapeHtml(e.id)}" data-ftab="nfc">📡 ${escapeHtml(t('cm.manageNfcBtn'))}</button>
          </div>
        </div>
      </div>
    `;
  }

  $('detailFootLeft').innerHTML = e.isOperational
    ? `<button type="button" class="btn ${e.isDisabled ? 'success' : 'ghost-danger'} small js-toggle-status" data-id="${escapeHtml(e.linkedCenterId)}" data-disable="${!e.isDisabled}">${e.isDisabled ? escapeHtml(t('cm.enableBtn')) : escapeHtml(t('cm.disableBtn'))}</button>`
    : '';
}

// ==========================================
// 7. ADD / EDIT CENTER MODAL & CRUD
// ==========================================
function renderAccountsFormInputs(accounts = {}) {
  const container = $('accountsFormContainer');
  container.innerHTML = ACCOUNT_SERVICES.map((svc) => {
    const acc = accounts[svc.key] || {};
    if (svc.isWifi) {
      return `
        <div class="cm-acc-edit-card span-2" data-svc="wifi">
          <div class="cm-acc-edit-title">${svc.icon} ${escapeHtml(svc.label)}</div>
          <div class="cm-acc-edit-fields">
            <input type="text" data-field="password" placeholder="Wi-Fi Password" value="${escapeHtml(acc.password || '')}">
            <input type="url" data-field="routerUrl" placeholder="Router Admin URL (https://...)" value="${escapeHtml(acc.routerUrl || '')}">
            <input type="text" data-field="routerUsername" placeholder="Router Username" value="${escapeHtml(acc.routerUsername || '')}">
            <input type="text" data-field="routerPassword" placeholder="Router Password" value="${escapeHtml(acc.routerPassword || '')}">
          </div>
        </div>
      `;
    }
    if (svc.isAdmin) {
      return `
        <div class="cm-acc-edit-card span-2" data-svc="admin">
          <div class="cm-acc-edit-title">${svc.icon} ${escapeHtml(svc.label)}</div>
          <div class="cm-acc-edit-fields">
            <input type="text" data-field="username" placeholder="Admin Username" value="${escapeHtml(acc.username || '')}">
            <input type="text" data-field="password" placeholder="Admin Password" value="${escapeHtml(acc.password || '')}">
            <input type="text" data-field="email" placeholder="Admin Email" value="${escapeHtml(acc.email || '')}">
            <input type="text" data-field="notes" placeholder="Admin Notes / ID" value="${escapeHtml(acc.notes || '')}">
          </div>
        </div>
      `;
    }
    return `
      <div class="cm-acc-edit-card" data-svc="${svc.key}">
        <div class="cm-acc-edit-title">${svc.icon} ${escapeHtml(svc.label)}</div>
        <div class="cm-acc-edit-fields">
          ${svc.hasUrl ? `<input type="url" class="full" data-field="url" placeholder="Portal / Page URL" value="${escapeHtml(acc.url || '')}">` : ''}
          <input type="text" data-field="username" placeholder="${escapeHtml(svc.userLabel || 'Username')}" value="${escapeHtml(acc.username || '')}">
          <input type="text" data-field="password" placeholder="Password" value="${escapeHtml(acc.password || '')}">
        </div>
      </div>
    `;
  }).join('');

  const customWrap = $('customAccountsContainer');
  customWrap.innerHTML = '';
  (accounts.custom || []).forEach((item) => appendCustomAccountRow(item));
}

function appendCustomAccountRow(item = {}) {
  const wrap = $('customAccountsContainer');
  const row = document.createElement('div');
  row.className = 'cm-custom-row';
  row.innerHTML = `
    <input type="text" class="js-ca-label" placeholder="${escapeHtml(t('cm.customLabelPh'))}" value="${escapeHtml(item.label || '')}">
    <input type="text" class="js-ca-user" placeholder="${escapeHtml(t('cm.username'))}" value="${escapeHtml(item.username || '')}">
    <input type="text" class="js-ca-pass" placeholder="${escapeHtml(t('cm.password'))}" value="${escapeHtml(item.password || '')}">
    <button type="button" class="btn ghost-danger xs js-ca-remove" title="${escapeHtml(t('cm.removeBtn'))}">✕</button>
    <input type="url" class="js-ca-url" style="grid-column:1 / -2;" placeholder="URL (optional)" value="${escapeHtml(item.url || '')}">
    <input type="text" class="js-ca-notes" style="grid-column:1 / -1;" placeholder="${escapeHtml(t('cm.notes'))} (optional)" value="${escapeHtml(item.notes || '')}">
  `;
  row.querySelector('.js-ca-remove')?.addEventListener('click', () => row.remove());
  wrap.appendChild(row);
}

function setFormTab(tabName) {
  document.querySelectorAll('.cm-form-tab').forEach((b) => b.classList.toggle('active', b.dataset.ftab === tabName));
  document.querySelectorAll('.cm-form-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.fpane !== tabName));
}

function openEditModal(entryId, startTab = 'basic') {
  closeDetailModal();
  $('centerForm').reset();
  state.editingEntryId = entryId;
  state.currentNfcUid = '';

  const entry = entryId ? findEntryById(entryId) : null;
  if (entry) {
    $('modalTitle').textContent = t('cm.modalEditTitle');
    $('entryId').value = entry.id;
    $('linkedCenterId').value = entry.linkedCenterId || '';
    $('fName').value = entry.name || '';
    $('fNameZh').value = entry.nameZh || '';
    $('fCode').value = entry.code || '';
    $('fBrand').value = entry.brand || 'kumon';
    $('fStatus').value = entry.status || 'active';
    $('fLinkKumonDb').checked = Boolean(entry.isOperational);
    $('fLinkKumonDb').disabled = Boolean(entry.isOperational); // Don't accidentally unlink live student center

    $('fAddressZh').value = entry.contact?.addressZh || '';
    $('fAddressEn').value = entry.contact?.addressEn || '';
    $('fMapsUrl').value = entry.contact?.mapsUrl || '';
    $('fTelPhone').value = entry.contact?.telPhone || '';
    $('fMobilePhone').value = entry.contact?.mobilePhone || '';
    $('fHours').value = entry.contact?.hours || '';
    $('fDoorPw').value = entry.access?.doorPw || '';
    $('fDoorPwAlt').value = entry.access?.doorPwAlt || '';
    $('fNotes').value = entry.notes || '';

    $('fSmeProfile').value = entry.registration?.smeProfile || '';
    $('fSmeNote').value = entry.registration?.smeNote || '';
    $('fBizRegNo').value = entry.registration?.bizRegNo || '';
    $('fLicensee').value = entry.registration?.licensee || '';
    $('fTaxNo').value = entry.registration?.taxNo || '';
    $('fEntityNo').value = entry.registration?.entityNo || '';
    $('fSsNo').value = entry.registration?.ssNo || '';

    $('fLat').value = entry.contact?.lat ?? '';
    $('fLng').value = entry.contact?.lng ?? '';
    state.currentNfcUid = entry.nfcUid || '';

    renderAccountsFormInputs(entry.accounts || {});
    $('deleteEntryBtn').classList.toggle('hidden', entry.isOperational);
  } else {
    $('modalTitle').textContent = t('cm.modalAddTitle');
    $('entryId').value = '';
    $('linkedCenterId').value = '';
    $('fBrand').value = state.activeTab === 'kumon' ? 'kumon' : 'kumon';
    $('fStatus').value = 'active';
    $('fLinkKumonDb').checked = state.activeTab === 'kumon';
    $('fLinkKumonDb').disabled = false;
    renderAccountsFormInputs({});
    $('deleteEntryBtn').classList.add('hidden');
  }

  updateNfcUi();
  setFormTab(startTab);
  $('centerModal').classList.remove('hidden');
}

function closeEditModal() {
  $('centerModal').classList.add('hidden');
  if (state.nfcAbortController) {
    state.nfcAbortController.abort();
    state.nfcAbortController = null;
  }
}

function collectAccountsFromForm() {
  const accounts = {};
  document.querySelectorAll('#accountsFormContainer .cm-acc-edit-card').forEach((card) => {
    const key = card.dataset.svc;
    const obj = {};
    let hasAny = false;
    card.querySelectorAll('input[data-field]').forEach((inp) => {
      const v = inp.value.trim();
      if (v) {
        obj[inp.dataset.field] = v;
        hasAny = true;
      }
    });
    if (hasAny) accounts[key] = obj;
  });

  const custom = [];
  document.querySelectorAll('#customAccountsContainer .cm-custom-row').forEach((row) => {
    const item = {
      label: row.querySelector('.js-ca-label')?.value.trim() || '',
      username: row.querySelector('.js-ca-user')?.value.trim() || '',
      password: row.querySelector('.js-ca-pass')?.value.trim() || '',
      url: row.querySelector('.js-ca-url')?.value.trim() || '',
      notes: row.querySelector('.js-ca-notes')?.value.trim() || ''
    };
    if (item.label || item.username || item.password || item.url) custom.push(item);
  });
  if (custom.length) accounts.custom = custom;
  return accounts;
}

async function saveCenter() {
  const name = $('fName').value.trim();
  const nameZh = $('fNameZh').value.trim();
  if (!name && !nameZh) {
    setFormTab('basic');
    showToast(t('cm.alertNameRequired'), 'warning');
    $('fName').focus();
    return;
  }

  const displayName = name || nameZh;
  const existingId = $('entryId').value.trim();
  let linkedId = $('linkedCenterId').value.trim();
  const linkToKumonDb = $('fLinkKumonDb').checked;
  const status = $('fStatus').value;
  const now = new Date().toISOString();

  const latRaw = parseFloat($('fLat').value);
  const lngRaw = parseFloat($('fLng').value);
  const lat = Number.isFinite(latRaw) ? latRaw : null;
  const lng = Number.isFinite(lngRaw) ? lngRaw : null;

  const entryId = existingId || slugifyId(displayName);
  if (linkToKumonDb && !linkedId) {
    linkedId = entryId;
  }

  const dirPayload = {
    id: entryId,
    linkedCenterId: linkToKumonDb ? linkedId : '',
    brand: $('fBrand').value,
    code: $('fCode').value.trim(),
    status,
    name: displayName,
    legalName: findEntryById(entryId)?.legalName || '',
    nameZh,
    registration: {
      smeProfile: $('fSmeProfile').value.trim(),
      smeNote: $('fSmeNote').value.trim(),
      bizRegNo: $('fBizRegNo').value.trim(),
      licensee: $('fLicensee').value.trim(),
      taxNo: $('fTaxNo').value.trim(),
      entityNo: $('fEntityNo').value.trim(),
      ssNo: $('fSsNo').value.trim()
    },
    contact: {
      addressZh: $('fAddressZh').value.trim(),
      addressEn: $('fAddressEn').value.trim(),
      mapsUrl: $('fMapsUrl').value.trim(),
      telPhone: $('fTelPhone').value.trim(),
      mobilePhone: $('fMobilePhone').value.trim(),
      hours: $('fHours').value.trim(),
      lat,
      lng
    },
    access: {
      doorPw: $('fDoorPw').value.trim(),
      doorPwAlt: $('fDoorPwAlt').value.trim()
    },
    accounts: collectAccountsFromForm(),
    nfcUid: state.currentNfcUid,
    notes: $('fNotes').value.trim(),
    sortOrder: findEntryById(entryId)?.sortOrder ?? state.mergedEntries.length,
    updatedAt: now
  };
  if (!existingId) dirPayload.createdAt = now;

  const saveBtn = $('saveBtn');
  saveBtn.disabled = true;

  try {
    await set(ref(db, `centerDirectory/entries/${entryId}`), dirPayload);

    // Sync operational non-secret metadata to `centers/{linkedId}` when enabled
    if (linkToKumonDb && linkedId) {
      const operationalUpdate = {
        id: linkedId,
        name: displayName,
        nameZh,
        code: dirPayload.code,
        address: dirPayload.contact.addressEn || dirPayload.contact.addressZh,
        addressZh: dirPayload.contact.addressZh,
        mapsUrl: dirPayload.contact.mapsUrl,
        lat,
        lng,
        phone: dirPayload.contact.telPhone || dirPayload.contact.mobilePhone,
        mobilePhone: dirPayload.contact.mobilePhone,
        hours: dirPayload.contact.hours,
        nfcUid: state.currentNfcUid,
        isDisabled: status === 'disabled',
        updatedAt: now
      };
      if (!state.centers[linkedId]) {
        operationalUpdate.createdAt = now;
      }
      await update(ref(db, `centers/${linkedId}`), operationalUpdate);
    }

    showToast(existingId ? t('cm.alertUpdated') : t('cm.alertAdded'), 'success');
    closeEditModal();
    await loadAllData();
  } catch (err) {
    console.error('Save error:', err);
    showToast(t('cm.alertSaveFailed', { message: err.message }), 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteDirectoryEntry() {
  const entryId = $('entryId').value.trim();
  const entry = findEntryById(entryId);
  if (!entry || entry.isOperational) return;
  if (!confirm(t('cm.confirmDeleteEntry', { name: entry.name }))) return;

  try {
    await remove(ref(db, `centerDirectory/entries/${entryId}`));
    showToast(t('cm.alertDeleted'), 'success');
    closeEditModal();
    await loadAllData();
  } catch (err) {
    showToast(t('cm.alertSaveFailed', { message: err.message }), 'error');
  }
}

async function toggleCenterStatus(centerId, disable) {
  if (!centerId) return;
  if (!confirm(disable ? t('cm.confirmDisable') : t('cm.confirmEnable'))) return;

  try {
    const now = new Date().toISOString();
    await update(ref(db, `centers/${centerId}`), { isDisabled: disable, updatedAt: now });
    // Mirror status in linked directory entry if present
    const linkedDir = Object.values(state.dirEntries).find((d) => d.linkedCenterId === centerId || d.id === centerId);
    if (linkedDir) {
      await update(ref(db, `centerDirectory/entries/${linkedDir.id || centerId}`), {
        status: disable ? 'disabled' : 'active',
        updatedAt: now
      });
    }
    showToast(disable ? t('cm.alertDisabled') : t('cm.alertEnabled'), 'success');
    closeDetailModal();
    await loadAllData();
  } catch (err) {
    console.error('Status update failed:', err);
    showToast(t('cm.alertStatusFailed'), 'error');
  }
}

// ==========================================
// 8. SHARED IT RESOURCE EDITOR MODAL
// ==========================================
function openSharedEditModal(kind) {
  state.sharedEditKind = kind;
  const sr = state.sharedResources;
  const body = $('sharedModalBody');

  if (kind === 'portals') {
    $('sharedModalTitle').textContent = `🌐 ${t('cm.sharedPortalsTitle')}`;
    $('sharedModalSub').textContent = t('cm.sharedPortalsSub');
    body.innerHTML = `
      <div id="sharedPortalsEditor" style="display:flex;flex-direction:column;gap:0.75rem;"></div>
      <button type="button" id="addSharedPortalRowBtn" class="btn ghost small" style="margin-top:0.8rem;">＋ ${escapeHtml(t('cm.addPortalBtn'))}</button>
    `;
    const listWrap = $('sharedPortalsEditor');
    const addRow = (p = {}) => {
      const card = document.createElement('div');
      card.className = 'cm-acc-edit-card';
      card.innerHTML = `
        <div class="cm-acc-edit-title">
          <span>🌐 Portal</span>
          <button type="button" class="btn ghost-danger xs js-del-row">✕</button>
        </div>
        <div class="cm-acc-edit-fields">
          <input type="text" class="js-p-name" placeholder="Portal Name" value="${escapeHtml(p.name || '')}">
          <input type="url" class="js-p-url" placeholder="https://..." value="${escapeHtml(p.url || '')}">
          <input type="text" class="js-p-user" placeholder="Username / Email" value="${escapeHtml(p.username || '')}">
          <input type="text" class="js-p-pass" placeholder="Password" value="${escapeHtml(p.password || '')}">
          <input type="text" class="full js-p-notes" placeholder="Notes" value="${escapeHtml(p.notes || '')}">
        </div>
      `;
      card.querySelector('.js-del-row').addEventListener('click', () => card.remove());
      listWrap.appendChild(card);
    };
    (sr.portals || []).forEach(addRow);
    if (!(sr.portals || []).length) addRow();
    $('addSharedPortalRowBtn').addEventListener('click', () => addRow());
  } else if (kind === 'icloud') {
    const ic = sr.icloud || {};
    $('sharedModalTitle').textContent = `☁️ ${t('cm.sharedIcloudTitle')}`;
    $('sharedModalSub').textContent = t('cm.sharedIcloudSub');
    body.innerHTML = `
      <div class="cm-form-section">
        <h4>☁️ Main iCloud Account</h4>
        <div class="cm-form-grid">
          <div class="cm-field"><label>Apple ID / Email</label><input type="text" id="shIcEmail" value="${escapeHtml(ic.email || '')}"></div>
          <div class="cm-field"><label>Password</label><input type="text" id="shIcPass" value="${escapeHtml(ic.password || '')}"></div>
          <div class="cm-field"><label>${escapeHtml(t('cm.screenTimePw'))}</label><input type="text" id="shIcScreen" value="${escapeHtml(ic.screenTimePw || '')}"></div>
          <div class="cm-field"><label>${escapeHtml(t('cm.notes'))}</label><input type="text" id="shIcNotes" value="${escapeHtml(ic.notes || '')}"></div>
        </div>
      </div>
      <div class="cm-form-section">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.75rem;">
          <h4 style="margin:0;border:none;padding:0;">📱 ${escapeHtml(t('cm.managedIpads'))}</h4>
          <button type="button" id="addIpadRowBtn" class="btn ghost xs">＋ ${escapeHtml(t('cm.addDeviceBtn'))}</button>
        </div>
        <div id="sharedIpadsEditor" style="display:flex;flex-direction:column;gap:0.7rem;"></div>
      </div>
    `;
    const listWrap = $('sharedIpadsEditor');
    const addDevice = (d = {}) => {
      const card = document.createElement('div');
      card.className = 'cm-acc-edit-card';
      card.innerHTML = `
        <div class="cm-acc-edit-title">
          <span>📱 Device</span>
          <button type="button" class="btn ghost-danger xs js-del-row">✕</button>
        </div>
        <div class="cm-acc-edit-fields">
          <input type="text" class="js-d-name" placeholder="Device Name (e.g. iPad 1 (MK))" value="${escapeHtml(d.name || '')}">
          <input type="text" class="js-d-phone" placeholder="Phone" value="${escapeHtml(d.phone || '')}">
          <input type="text" class="js-d-email" placeholder="Email" value="${escapeHtml(d.email || '')}">
          <input type="text" class="js-d-bday" placeholder="Birthday" value="${escapeHtml(d.birthday || '')}">
          <input type="text" class="js-d-pass" placeholder="Password" value="${escapeHtml(d.password || '')}">
          <input type="text" class="js-d-notes" placeholder="Notes" value="${escapeHtml(d.notes || '')}">
        </div>
      `;
      card.querySelector('.js-del-row').addEventListener('click', () => card.remove());
      listWrap.appendChild(card);
    };
    (ic.devices || []).forEach(addDevice);
    $('addIpadRowBtn').addEventListener('click', () => addDevice());
  } else if (kind === 'synology') {
    const syn = sr.synology || {};
    $('sharedModalTitle').textContent = `🗄️ ${t('cm.sharedSynologyTitle')}`;
    $('sharedModalSub').textContent = t('cm.sharedSynologySub');
    body.innerHTML = `
      <div class="cm-form-grid">
        <div class="cm-field full"><label>Web Portal URL</label><input type="url" id="shSynWeb" value="${escapeHtml(syn.webUrl || '')}"></div>
        <div class="cm-field"><label>Server Name</label><input type="text" id="shSynServer" value="${escapeHtml(syn.serverName || '')}"></div>
        <div class="cm-field"><label>PC Network Path</label><input type="text" class="mono" id="shSynPc" value="${escapeHtml(syn.pcPath || '')}"></div>
        <div class="cm-field full"><label>Mac SMB Path</label><input type="text" class="mono" id="shSynMac" value="${escapeHtml(syn.macPath || '')}"></div>
        <div class="cm-field full"><label>Google Drive Setup Folder URL</label><input type="url" id="shSynDrive" value="${escapeHtml(syn.driveUrl || '')}"></div>
        <div class="cm-field full"><label>${escapeHtml(t('cm.notes'))}</label><textarea id="shSynNotes" rows="2">${escapeHtml(syn.notes || '')}</textarea></div>
      </div>
    `;
  } else if (kind === 'deviceNotes') {
    $('sharedModalTitle').textContent = `💻 ${t('cm.sharedNotesTitle')}`;
    $('sharedModalSub').textContent = t('cm.sharedNotesSub');
    body.innerHTML = `
      <div id="sharedNotesEditor" style="display:flex;flex-direction:column;gap:0.7rem;"></div>
      <button type="button" id="addDeviceNoteBtn" class="btn ghost small" style="margin-top:0.8rem;">＋ ${escapeHtml(t('cm.addNoteBtn'))}</button>
    `;
    const listWrap = $('sharedNotesEditor');
    const addNote = (n = {}) => {
      const card = document.createElement('div');
      card.className = 'cm-acc-edit-card';
      card.innerHTML = `
        <div class="cm-acc-edit-title">
          <span>💻 Note / Device</span>
          <button type="button" class="btn ghost-danger xs js-del-row">✕</button>
        </div>
        <div class="cm-acc-edit-fields">
          <input type="text" class="js-n-title" placeholder="Title (e.g. Office Laptop)" value="${escapeHtml(n.title || '')}">
          <input type="text" class="js-n-val" placeholder="Code / Value" value="${escapeHtml(n.value || '')}">
          <input type="text" class="full js-n-notes" placeholder="Additional details" value="${escapeHtml(n.notes || '')}">
        </div>
      `;
      card.querySelector('.js-del-row').addEventListener('click', () => card.remove());
      listWrap.appendChild(card);
    };
    (sr.deviceNotes || []).forEach(addNote);
    if (!(sr.deviceNotes || []).length) addNote();
    $('addDeviceNoteBtn').addEventListener('click', () => addNote());
  }

  $('sharedEditModal').classList.remove('hidden');
}

async function saveSharedResource() {
  const kind = state.sharedEditKind;
  if (!kind) return;
  const now = new Date().toISOString();

  try {
    if (kind === 'portals') {
      const portals = [];
      document.querySelectorAll('#sharedPortalsEditor .cm-acc-edit-card').forEach((card, i) => {
        const name = card.querySelector('.js-p-name').value.trim();
        const url = card.querySelector('.js-p-url').value.trim();
        const username = card.querySelector('.js-p-user').value.trim();
        const password = card.querySelector('.js-p-pass').value.trim();
        const notes = card.querySelector('.js-p-notes').value.trim();
        if (name || url || username || password) {
          portals.push({ id: slugifyId(name || `portal-${i}`), name: name || 'Portal', url, username, password, notes });
        }
      });
      await set(ref(db, 'centerDirectory/sharedResources/portals'), portals);
    } else if (kind === 'icloud') {
      const devices = [];
      document.querySelectorAll('#sharedIpadsEditor .cm-acc-edit-card').forEach((card) => {
        const d = {
          name: card.querySelector('.js-d-name').value.trim(),
          phone: card.querySelector('.js-d-phone').value.trim(),
          email: card.querySelector('.js-d-email').value.trim(),
          birthday: card.querySelector('.js-d-bday').value.trim(),
          password: card.querySelector('.js-d-pass').value.trim(),
          notes: card.querySelector('.js-d-notes').value.trim()
        };
        if (d.name || d.email || d.phone || d.password) devices.push(d);
      });
      await set(ref(db, 'centerDirectory/sharedResources/icloud'), {
        email: $('shIcEmail').value.trim(),
        password: $('shIcPass').value.trim(),
        screenTimePw: $('shIcScreen').value.trim(),
        notes: $('shIcNotes').value.trim(),
        devices
      });
    } else if (kind === 'synology') {
      await set(ref(db, 'centerDirectory/sharedResources/synology'), {
        webUrl: $('shSynWeb').value.trim(),
        serverName: $('shSynServer').value.trim(),
        pcPath: $('shSynPc').value.trim(),
        macPath: $('shSynMac').value.trim(),
        driveUrl: $('shSynDrive').value.trim(),
        notes: $('shSynNotes').value.trim()
      });
    } else if (kind === 'deviceNotes') {
      const deviceNotes = [];
      document.querySelectorAll('#sharedNotesEditor .cm-acc-edit-card').forEach((card, i) => {
        const title = card.querySelector('.js-n-title').value.trim();
        const value = card.querySelector('.js-n-val').value.trim();
        const notes = card.querySelector('.js-n-notes').value.trim();
        if (title || value || notes) {
          deviceNotes.push({ id: slugifyId(title || `note-${i}`), title: title || 'Note', value, notes });
        }
      });
      await set(ref(db, 'centerDirectory/sharedResources/deviceNotes'), deviceNotes);
    }

    await update(ref(db, 'centerDirectory/sharedResources'), { updatedAt: now });
    $('sharedEditModal').classList.add('hidden');
    showToast(t('cm.sharedSaved'), 'success');
    await loadAllData();
  } catch (err) {
    console.error('Save shared resource failed:', err);
    showToast(t('cm.alertSaveFailed', { message: err.message }), 'error');
  }
}

// ==========================================
// 9. EXCEL (.XLSX) IMPORTER & EXPORTER
// ==========================================
function openImportModal() {
  state.pendingImport = null;
  $('excelFileInput').value = '';
  $('importPreviewArea').classList.add('hidden');
  $('importFileMeta').textContent = '';
  $('confirmImportBtn').disabled = true;
  $('importModal').classList.remove('hidden');
}

function closeImportModal() {
  $('importModal').classList.add('hidden');
  state.pendingImport = null;
}

async function handleExcelFile(file) {
  if (!file) return;
  if (typeof window.XLSX === 'undefined') {
    showToast(t('cm.xlsxNotLoaded'), 'error');
    return;
  }
  try {
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array', cellStyles: true });
    const parsed = parseCentersWorkbook(wb, state.centers, window.XLSX);
    parsed.entries.forEach((e) => { e._include = true; });
    state.pendingImport = parsed;
    $('importFileMeta').textContent = `📄 ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    renderImportPreview();
    $('confirmImportBtn').disabled = false;
  } catch (err) {
    console.error('Excel parse error:', err);
    showToast(t('cm.importParseFailed', { message: err.message }), 'error');
  }
}

function renderImportPreview() {
  const p = state.pendingImport;
  if (!p) return;

  const linkedCount = p.entries.filter((e) => e.linkedCenterId).length;
  const ipadsCount = p.sharedResources.icloud?.devices?.length || 0;
  const portalsCount = p.sharedResources.portals?.length || 0;
  const notesCount = p.sharedResources.deviceNotes?.length || 0;

  $('importSummaryPills').innerHTML = `
    <span class="cm-pill brand-kumon">🏢 ${escapeHtml(t('cm.pillCenters', { count: p.entries.length }))}</span>
    <span class="cm-pill linked-db">🔗 ${escapeHtml(t('cm.pillLinked', { count: linkedCount }))}</span>
    <span class="cm-pill status-active">🌐 ${escapeHtml(t('cm.pillPortals', { count: portalsCount }))}</span>
    <span class="cm-pill brand-eyelevel">☁️ ${escapeHtml(t('cm.pillIcloud', { ipads: ipadsCount }))}</span>
    <span class="cm-pill brand-art">🗄️ Synology</span>
    ${notesCount ? `<span class="cm-pill status-planned_close">💻 ${escapeHtml(t('cm.pillNotes', { count: notesCount }))}</span>` : ''}
    ${p.skippedHiddenSheets.length ? `<span class="cm-pill status-archived">🚫 ${escapeHtml(t('cm.pillSkippedHidden', { sheets: p.skippedHiddenSheets.join(', ') }))}</span>` : ''}
  `;

  const existingOpts = Object.entries(state.centers)
    .map(([id, c]) => `<option value="${escapeHtml(id)}">${escapeHtml(c.name || id)}</option>`)
    .join('');

  $('importPreviewTbody').innerHTML = p.entries.map((e, idx) => {
    const creds = countEntryCredentials(e);
    return `
      <tr data-idx="${idx}">
        <td><input type="checkbox" class="js-imp-inc" ${e._include ? 'checked' : ''}></td>
        <td>${e.code ? `<span class="cm-code-badge">${escapeHtml(e.code)}</span>` : '—'}</td>
        <td>
          <div class="cell-name">${escapeHtml(e.name)}</div>
          ${e.nameZh && e.nameZh !== e.name ? `<div class="cell-sub">${escapeHtml(e.nameZh)}</div>` : ''}
        </td>
        <td>
          <select class="js-imp-brand">
            <option value="kumon" ${e.brand === 'kumon' ? 'selected' : ''}>Kumon</option>
            <option value="eyelevel" ${e.brand === 'eyelevel' ? 'selected' : ''}>EyeLevel</option>
            <option value="art" ${e.brand === 'art' ? 'selected' : ''}>Art</option>
            <option value="other" ${e.brand === 'other' ? 'selected' : ''}>Other</option>
          </select>
        </td>
        <td>
          <select class="js-imp-status">
            <option value="active" ${e.status === 'active' ? 'selected' : ''}>Active</option>
            <option value="planned_close" ${e.status === 'planned_close' ? 'selected' : ''}>Planned Close</option>
            <option value="archived" ${e.status === 'archived' ? 'selected' : ''}>Archived</option>
            <option value="disabled" ${e.status === 'disabled' ? 'selected' : ''}>Disabled</option>
          </select>
        </td>
        <td>
          <select class="js-imp-link">
            <option value="">${escapeHtml(t('cm.directoryOnlyOpt'))}</option>
            ${existingOpts}
          </select>
        </td>
        <td>
          <span class="cm-pill brand-kumon">🔐 ${creds}</span>
          ${e.registration?.smeNote ? `<span class="cm-pill status-planned_close" title="${escapeHtml(e.registration.smeNote)}">💰 SME Note</span>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  // Bind preview row controls & set selected linkedCenterId values
  $('importPreviewTbody').querySelectorAll('tr').forEach((tr) => {
    const idx = Number(tr.dataset.idx);
    const entry = p.entries[idx];
    const linkSel = tr.querySelector('.js-imp-link');
    linkSel.value = entry.linkedCenterId || '';

    tr.querySelector('.js-imp-inc').addEventListener('change', (ev) => { entry._include = ev.target.checked; });
    tr.querySelector('.js-imp-brand').addEventListener('change', (ev) => { entry.brand = ev.target.value; });
    tr.querySelector('.js-imp-status').addEventListener('change', (ev) => { entry.status = ev.target.value; });
    linkSel.addEventListener('change', (ev) => {
      entry.linkedCenterId = ev.target.value;
      if (entry.linkedCenterId) entry.id = entry.linkedCenterId;
    });
  });

  const syn = p.sharedResources.synology || {};
  const ic = p.sharedResources.icloud || {};
  $('importSharedPreview').innerHTML = `
    <strong>☁️ ${escapeHtml(t('cm.sharedPreviewTitle'))}:</strong>
    <div style="margin-top:0.35rem;color:var(--muted);display:flex;flex-direction:column;gap:0.2rem;">
      <div>• <strong>Portals:</strong> ${(p.sharedResources.portals || []).map((x) => escapeHtml(x.name)).join(', ') || '—'}</div>
      <div>• <strong>iCloud:</strong> ${escapeHtml(ic.email || '—')} (${ipadsCount} iPads, Screen Time PIN ${ic.screenTimePw ? '✓' : '—'})</div>
      <div>• <strong>Synology:</strong> ${escapeHtml([syn.pcPath, syn.macPath, syn.serverName].filter(Boolean).join(' · ') || '—')}</div>
      ${notesCount ? `<div>• <strong>Device Notes:</strong> ${p.sharedResources.deviceNotes.map((n) => escapeHtml(n.title)).join(', ')}</div>` : ''}
    </div>
  `;

  $('importPreviewArea').classList.remove('hidden');
}

async function confirmImportToFirebase() {
  const p = state.pendingImport;
  if (!p) return;

  const selected = p.entries.filter((e) => e._include);
  if (!selected.length) {
    showToast(t('cm.importNoneSelected'), 'warning');
    return;
  }

  const syncCenters = $('importSyncCentersCb').checked;
  const btn = $('confirmImportBtn');
  btn.disabled = true;

  try {
    const now = new Date().toISOString();
    const entryUpdates = {};
    const operationalJobs = [];

    for (const raw of selected) {
      const entry = { ...raw };
      delete entry._include;
      const entryId = entry.linkedCenterId || entry.id;
      const existingLive = entry.linkedCenterId ? state.centers[entry.linkedCenterId] : null;
      if (existingLive?.name) entry.name = existingLive.name;
      entry.id = entryId;
      entry.updatedAt = now;

      // Preserve existing NFC / GPS / Hours / Notes if already stored
      const prevDir = state.dirEntries[entryId];
      const prevLive = entry.linkedCenterId ? state.centers[entry.linkedCenterId] : null;
      if (prevLive) {
        entry.contact.lat = prevLive.lat ?? entry.contact.lat ?? null;
        entry.contact.lng = prevLive.lng ?? entry.contact.lng ?? null;
        entry.contact.hours = prevLive.hours || entry.contact.hours || '';
        entry.nfcUid = prevLive.nfcUid || prevDir?.nfcUid || '';
      } else if (prevDir) {
        entry.contact.lat = prevDir.contact?.lat ?? entry.contact.lat ?? null;
        entry.contact.lng = prevDir.contact?.lng ?? entry.contact.lng ?? null;
        entry.contact.hours = prevDir.contact?.hours || entry.contact.hours || '';
        entry.nfcUid = prevDir.nfcUid || '';
      }

      entryUpdates[`centerDirectory/entries/${entryId}`] = entry;

      if (syncCenters && entry.linkedCenterId && state.centers[entry.linkedCenterId]) {
        // Safe non-secret operational update ONLY (never touches students, attendance, calendar, lat, lng, hours, nfcUid, isDisabled)
        const opPatch = {
          code: entry.code || '',
          nameZh: entry.nameZh || '',
          address: entry.contact.addressEn || entry.contact.addressZh || state.centers[entry.linkedCenterId].address || '',
          addressZh: entry.contact.addressZh || '',
          phone: entry.contact.telPhone || entry.contact.mobilePhone || state.centers[entry.linkedCenterId].phone || '',
          mobilePhone: entry.contact.mobilePhone || '',
          mapsUrl: entry.contact.mapsUrl || '',
          updatedAt: now
        };
        operationalJobs.push(update(ref(db, `centers/${entry.linkedCenterId}`), opPatch));
      }
    }

    entryUpdates['centerDirectory/sharedResources'] = {
      ...p.sharedResources,
      updatedAt: now,
      lastImportedAt: now,
      lastImportedBy: state.user?.email || ''
    };

    await update(ref(db), entryUpdates);
    if (operationalJobs.length) await Promise.all(operationalJobs);

    showToast(t('cm.importSuccess', { count: selected.length }), 'success');
    closeImportModal();
    await loadAllData();
  } catch (err) {
    console.error('Import failed:', err);
    showToast(t('cm.importFailed', { message: err.message }), 'error');
  } finally {
    btn.disabled = false;
  }
}

function exportToExcel() {
  if (typeof window.XLSX === 'undefined') {
    showToast(t('cm.xlsxNotLoaded'), 'error');
    return;
  }
  const wb = buildCentersWorkbook(state.mergedEntries, state.sharedResources, window.XLSX);
  const stamp = new Date().toISOString().slice(0, 10);
  window.XLSX.writeFile(wb, `Kumon_All_Centers_Info_${stamp}.xlsx`);
  showToast(t('cm.exportSuccess'), 'success');
}

// ==========================================
// 10. WEB NFC FUNCTIONALITY
// ==========================================
function checkNfcSupport() {
  const isSupported = 'NDEFReader' in window;
  if (!isSupported) {
    $('nfcWarning')?.classList.remove('hidden');
    if ($('readNfcBtn')) $('readNfcBtn').disabled = true;
    if ($('writeNfcBtn')) $('writeNfcBtn').disabled = true;
  }
}

function updateNfcUi() {
  const statusText = $('nfcStatusText');
  const statusBox = $('nfcStatusBox');
  const clearBtn = $('clearNfcBtn');
  const manualInput = $('manualNfcUid');

  if (state.currentNfcUid) {
    statusText.innerHTML = `${escapeHtml(t('cm.nfcRegisteredUid'))} <code>${escapeHtml(state.currentNfcUid)}</code>`;
    statusBox.classList.add('registered');
    clearBtn.classList.remove('hidden');
  } else {
    statusText.textContent = t('cm.nfcNoTag');
    statusBox.classList.remove('registered');
    clearBtn.classList.add('hidden');
  }

  if (manualInput && manualInput.value !== state.currentNfcUid) {
    manualInput.value = state.currentNfcUid;
  }
}

async function readNfcTag() {
  if (!('NDEFReader' in window)) return showToast(t('cm.nfcNotSupported'), 'warning');
  if (state.nfcAbortController) state.nfcAbortController.abort();
  state.nfcAbortController = new AbortController();

  try {
    const reader = new NDEFReader();
    reader.onreading = (event) => {
      if (state.nfcAbortController) state.nfcAbortController.abort();
      const uid = typeof event.serialNumber === 'string'
        ? event.serialNumber.toUpperCase()
        : Array.from(event.serialNumber || []).map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
      state.currentNfcUid = uid;
      updateNfcUi();
      showToast(t('cm.nfcReadSuccess', { uid }), 'success');
    };
    reader.onreadingerror = () => showToast(t('cm.nfcReadError'), 'error');
    await reader.scan({ signal: state.nfcAbortController.signal });
    showToast(t('cm.nfcScanning'), 'info');
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (err.name === 'NotAllowedError') showToast(t('cm.nfcPermissionDeniedRead'), 'warning');
    else showToast(t('cm.nfcScanFailed', { message: err.message }), 'error');
  }
}

async function writeNfcTag() {
  if (!('NDEFReader' in window)) return showToast(t('cm.nfcNotSupportedWrite'), 'warning');
  const centerId = $('linkedCenterId').value.trim() || $('entryId').value.trim();
  if (!centerId) return showToast(t('cm.nfcSaveCenterFirst'), 'warning');

  const baseUrl = window.location.origin + window.location.pathname.replace('center-management.html', 'timecard.html');
  const nfcUrl = `${baseUrl}?nfc_clock=1&center=${centerId}`;

  try {
    const ndef = new NDEFReader();
    await ndef.write({ records: [{ recordType: 'url', data: nfcUrl }] });
    showToast(t('cm.nfcWriteSuccess', { url: nfcUrl }), 'success');
  } catch (err) {
    if (err.name === 'NotAllowedError') showToast(t('cm.nfcPermissionDeniedWrite'), 'warning');
    else showToast(t('cm.nfcWriteFailed', { message: err.message }), 'error');
  }
}

// ==========================================
// 11. EVENT BINDINGS
// ==========================================
function bindEvents() {
  // KPI quick jumps
  document.querySelectorAll('.cm-kpi').forEach((card) => {
    card.addEventListener('click', () => {
      state.activeTab = card.dataset.kpiAction;
      updateTabState();
      renderActiveView();
    });
  });

  // Main tabs
  document.querySelectorAll('.cm-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      updateTabState();
      renderActiveView();
    });
  });

  // Top action buttons
  $('addCenterBtn').addEventListener('click', () => openEditModal(null));
  $('openImportBtn').addEventListener('click', openImportModal);
  $('bannerImportBtn').addEventListener('click', openImportModal);
  $('exportExcelBtn').addEventListener('click', exportToExcel);
  $('openRulesBtn').addEventListener('click', () => $('rulesModal').classList.remove('hidden'));
  $('bannerRulesBtn').addEventListener('click', () => $('rulesModal').classList.remove('hidden'));

  // Directory filters
  $('searchInput').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderCentersView();
  });
  $('brandFilter').addEventListener('change', (e) => {
    state.filters.brand = e.target.value;
    renderCentersView();
  });
  $('statusFilter').addEventListener('change', (e) => {
    state.filters.status = e.target.value;
    renderCentersView();
  });
  $('viewCardsBtn').addEventListener('click', () => {
    state.viewMode = 'cards';
    $('viewCardsBtn').classList.add('active');
    $('viewTableBtn').classList.remove('active');
    renderCentersView();
  });
  $('viewTableBtn').addEventListener('click', () => {
    state.viewMode = 'table';
    $('viewTableBtn').classList.add('active');
    $('viewCardsBtn').classList.remove('active');
    renderCentersView();
  });
  $('resetFiltersBtn').addEventListener('click', () => {
    state.filters = { search: '', brand: 'all', status: 'all' };
    $('searchInput').value = '';
    $('brandFilter').value = 'all';
    $('statusFilter').value = 'all';
    renderCentersView();
  });

  // Vault filters
  $('vaultSearchInput').addEventListener('input', (e) => {
    state.vault.search = e.target.value;
    renderVaultView();
  });
  $('vaultServiceFilter').addEventListener('change', (e) => {
    state.vault.service = e.target.value;
    renderVaultView();
  });
  $('vaultCenterFilter').addEventListener('change', (e) => {
    state.vault.center = e.target.value;
    renderVaultView();
  });
  $('vaultToggleAllBtn').addEventListener('click', () => {
    state.vault.revealAll = !state.vault.revealAll;
    $('vaultToggleAllBtn').innerHTML = state.vault.revealAll
      ? `🙈 <span>${escapeHtml(t('cm.maskAll'))}</span>`
      : `👁️ <span>${escapeHtml(t('cm.revealAll'))}</span>`;
    renderVaultView();
  });

  // Detail modal
  $('closeDetailModalBtn').addEventListener('click', closeDetailModal);
  $('detailEditBtn').addEventListener('click', () => {
    if (state.detailEntryId) openEditModal(state.detailEntryId, state.detailTab === 'credentials' ? 'accounts' : state.detailTab === 'nfc' ? 'nfc' : 'basic');
  });
  document.querySelectorAll('.cm-detail-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.detailTab = btn.dataset.dtab;
      renderDetailModal();
    });
  });

  // Add/Edit modal
  $('closeModalBtn').addEventListener('click', closeEditModal);
  $('cancelBtn').addEventListener('click', closeEditModal);
  $('saveBtn').addEventListener('click', saveCenter);
  $('deleteEntryBtn').addEventListener('click', deleteDirectoryEntry);
  $('addCustomAccountBtn').addEventListener('click', () => appendCustomAccountRow());
  document.querySelectorAll('.cm-form-tab').forEach((btn) => {
    btn.addEventListener('click', () => setFormTab(btn.dataset.ftab));
  });

  // NFC controls
  $('readNfcBtn').addEventListener('click', readNfcTag);
  $('writeNfcBtn').addEventListener('click', writeNfcTag);
  $('clearNfcBtn').addEventListener('click', () => {
    state.currentNfcUid = '';
    updateNfcUi();
  });
  $('manualNfcUid').addEventListener('input', (e) => {
    state.currentNfcUid = e.target.value.trim();
    updateNfcUi();
  });

  // Import modal
  $('closeImportModalBtn').addEventListener('click', closeImportModal);
  $('cancelImportBtn').addEventListener('click', closeImportModal);
  $('confirmImportBtn').addEventListener('click', confirmImportToFirebase);
  const dropZone = $('importDropZone');
  const fileInput = $('excelFileInput');
  $('chooseExcelBtn').addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) handleExcelFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleExcelFile(e.target.files[0]);
  });

  // Shared edit modal
  $('closeSharedModalBtn').addEventListener('click', () => $('sharedEditModal').classList.add('hidden'));
  $('cancelSharedModalBtn').addEventListener('click', () => $('sharedEditModal').classList.add('hidden'));
  $('saveSharedModalBtn').addEventListener('click', saveSharedResource);

  // Rules modal
  $('closeRulesModalBtn').addEventListener('click', () => $('rulesModal').classList.add('hidden'));
  $('closeRulesModalFootBtn').addEventListener('click', () => $('rulesModal').classList.add('hidden'));
  $('copyRulesBtn').addEventListener('click', () => copySecret(RECOMMENDED_DB_RULES, 'Firebase Rules'));

  // Delegated click handlers across cards, tables, modals & vault
  document.addEventListener('click', (e) => {
    const detailBtn = e.target.closest('.js-open-detail');
    if (detailBtn) {
      openDetailModal(detailBtn.dataset.id, detailBtn.dataset.dtab || 'overview');
      return;
    }

    const editBtn = e.target.closest('.js-open-edit');
    if (editBtn) {
      openEditModal(editBtn.dataset.id, editBtn.dataset.ftab || 'basic');
      return;
    }

    const toggleBtn = e.target.closest('.js-toggle-status');
    if (toggleBtn) {
      toggleCenterStatus(toggleBtn.dataset.id, toggleBtn.dataset.disable === 'true');
      return;
    }

    const sharedEditBtn = e.target.closest('.js-edit-shared');
    if (sharedEditBtn) {
      openSharedEditModal(sharedEditBtn.dataset.kind);
      return;
    }

    const copyBtn = e.target.closest('.js-copy-val');
    if (copyBtn) {
      copySecret(copyBtn.dataset.copy, copyBtn.dataset.copyLabel || '');
      return;
    }

    const revealBtn = e.target.closest('.js-toggle-secret');
    if (revealBtn) {
      const target = document.getElementById(revealBtn.dataset.target);
      if (!target) return;
      const revealed = target.dataset.revealed === '1';
      const secret = target.dataset.secret || '';
      if (revealed) {
        target.textContent = maskText(secret);
        target.classList.add('masked');
        target.dataset.revealed = '0';
        revealBtn.textContent = '👁️';
      } else {
        target.textContent = secret;
        target.classList.remove('masked');
        target.dataset.revealed = '1';
        revealBtn.textContent = '🙈';
      }
      return;
    }

    // Backdrop clicks close open modals
    if (e.target.classList.contains('cm-modal')) {
      if (e.target.id === 'detailModal') closeDetailModal();
      else if (e.target.id === 'centerModal') closeEditModal();
      else if (e.target.id === 'importModal') closeImportModal();
      else e.target.classList.add('hidden');
    }
  });

  // Escape closes topmost modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('rulesModal').classList.contains('hidden')) $('rulesModal').classList.add('hidden');
    else if (!$('sharedEditModal').classList.contains('hidden')) $('sharedEditModal').classList.add('hidden');
    else if (!$('importModal').classList.contains('hidden')) closeImportModal();
    else if (!$('centerModal').classList.contains('hidden')) closeEditModal();
    else if (!$('detailModal').classList.contains('hidden')) closeDetailModal();
  });
}
