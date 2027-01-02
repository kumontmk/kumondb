// ============================================================
// BOOTH GAMES — ADMIN
// Dashboard · Registrations · Builder · Share/QR · Check-in
// Seat-count integrity · School field · Multi-day events
// ============================================================
import { auth, db, getCentersMeta } from './auth.js';
import { ref, get, update, remove, onValue, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
GRADES, GRADE_CN, gradeIdx, gradeBand, gradeLabel, gradeInRange, rangeLabel,
INTERESTS, interestLabel, normalizeInterests, GAME_EMOJIS, PALETTE, BANNERS, bannerCss, bannerStops,
escapeHtml, randomCode, uid, localDateStr, calcAge, fmtDate, fmtDateShort, slotLabel, slotFullLabel,
validPhone, normalizePhone, slotsOverlap,
windowState, timeAgo, slugify, copyText, downloadDataUrl, loadImg,
renderQrCanvas, wrapLines, rr,
normalizeEventConfig, normalizeGames, eventRangeLabel, venueLines
} from './booth-shared.js';
import { i18nReady, t, currentLanguage, applyI18n } from './booth-games-i18n.js';

await i18nReady.catch(() => {});

const $ = id => document.getElementById(id);
const lang = () => currentLanguage();
const isZh = () => String(currentLanguage() || '').toLowerCase().startsWith('zh');
const dateLocale = () => isZh() ? 'zh-Hant-HK' : 'en-GB';
const gameDisplay = g => isZh() ? (g?.nameCn || g?.name || '') : (g?.name || g?.nameCn || '');
const DT_SUBJECT_KEYS = {
  'Math': 'boothGames.drawer.dt.subjects.math',
  'Chinese (Trad)': 'boothGames.drawer.dt.subjects.chineseTrad',
  'Chinese (Simp)': 'boothGames.drawer.dt.subjects.chineseSimp',
  'English ERP': 'boothGames.drawer.dt.subjects.englishErp',
  'English EFL': 'boothGames.drawer.dt.subjects.englishEfl'
};
const dtSubjectLabel = s => DT_SUBJECT_KEYS[s] ? t(DT_SUBJECT_KEYS[s]) : String(s || '');
const BANNER_KEYS = {
  fiesta: 'boothGames.builder.banners.fiesta',
  ocean: 'boothGames.builder.banners.ocean',
  candy: 'boothGames.builder.banners.candy',
  meadow: 'boothGames.builder.banners.meadow',
  night: 'boothGames.builder.banners.night'
};
const errMsg = err => t('boothGames.errors.generic', { message: err?.message || err });

// ============================================
// STATE
// ============================================
let eventsIndex = {};
let currentEventId = localStorage.getItem('booth_eventId') || '';
let creatingNew = false;
let config = {}, games = {}, counts = {}, regs = {};
let loaded = { config:false, games:false, counts:false, regs:false };
let unsubs = [];
let charts = {};
let drafts = {};
let selected = new Set();
let lastVisible = [];
let drawerRegId = null;
let staticBound = false;
let reconcileRunning = false;
let autoReconcileTimer = null;

const draftKey = () => creatingNew ? '__new' : currentEventId;

// ============================================
// INIT
// ============================================
onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.href = 'index.html'; return; }
  try { await refreshEventList(); } catch (err) { console.error(err); }
  if (!staticBound) { setupStatic(); staticBound = true; }
  applyMode();
  if (currentEventId && !creatingNew) subscribeEvent(currentEventId);
  renderAll();
  $('page-loader').classList.add('hidden');
  $('mainContent').classList.remove('hidden');
});

async function refreshEventList() {
  const snap = await get(ref(db, 'boothIndex'));
  eventsIndex = snap.val() || {};
  const ids = Object.keys(eventsIndex).sort((a, b) =>
    String(eventsIndex[b].createdAt || '').localeCompare(String(eventsIndex[a].createdAt || '')));
  const sel = $('eventSelect');
  sel.innerHTML = '';
  ids.forEach(id => {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = eventsIndex[id].title || eventsIndex[id].titleCn || id;
    sel.appendChild(opt);
  });
  if (!ids.includes(currentEventId)) currentEventId = ids[0] || '';
  if (currentEventId) { localStorage.setItem('booth_eventId', currentEventId); sel.value = currentEventId; }
}

function subscribeEvent(id) {
  unsubs.forEach(fn => fn()); unsubs = [];
  if (autoReconcileTimer) { clearTimeout(autoReconcileTimer); autoReconcileTimer = null; }
  config = {}; games = {}; counts = {}; regs = {};
  loaded = { config:false, games:false, counts:false, regs:false };
  selected.clear();
  const base = `boothEvents/${id}`;
  const sub = (path, fn) => {
    const un = onValue(ref(db, path), s => { fn(s.val() || {}); renderAll(); },
      err => console.error(`Listener error on ${path}:`, err));
    unsubs.push(un);
  };
  sub(`${base}/config`, v => {
    config = normalizeEventConfig(v);
    games = normalizeGames(games, config);
    loaded.config = true;
  });
  sub(`${base}/games`, v => { games = normalizeGames(v, config); loaded.games = true; });
  sub(`${base}/counts`, v => { counts = v; loaded.counts = true; });
  sub(`${base}/registrations`, v => { regs = v; loaded.regs = true; });

  autoReconcileTimer = setTimeout(() => {
    autoReconcileTimer = null;
    ensureSeqNumbers({ silent:true });
    reconcileCounts({ silent:true });
  }, 2500);
}

// ============================================
// MODE / TABS
// ============================================
function activeTab() {
  const b = document.querySelector('.tab-btn.active');
  return b ? b.dataset.tab : 'dashboard';
}

function applyMode() {
  const hasEvents = Object.keys(eventsIndex).length > 0;
  const sel = $('eventSelect');
  let temp = sel.querySelector('option[value="__new"]');
  if (creatingNew) {
    if (!temp) { temp = document.createElement('option'); temp.value = '__new'; temp.textContent = t('boothGames.eventBar.newEventOption'); sel.appendChild(temp); }
    sel.value = '__new';
  } else if (temp) temp.remove();

  $('emptyState').classList.toggle('hidden', hasEvents || creatingNew);
  $('tabsBar').classList.toggle('hidden', !hasEvents && !creatingNew);
  sel.classList.toggle('hidden', !hasEvents && !creatingNew);
  $('dupEventBtn').classList.toggle('hidden', creatingNew || !currentEventId);
  $('delEventBtn').classList.toggle('hidden', creatingNew || !currentEventId);

  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('hidden', creatingNew && b.dataset.tab !== 'builder'));
  if (!hasEvents && !creatingNew) {
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  } else if (creatingNew) {
    switchTab('builder', true);
  } else if (!document.querySelector('.tab-content.active')) {
    switchTab('dashboard', true);
  }
  updateEventBar();
}

function switchTab(name, silent = false) {
  if (creatingNew && name !== 'builder') name = 'builder';
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  $(`tab-${name}`).classList.add('active');
  if (!silent) renderAll();
}

function updateEventBar() {
  const badge = $('windowBadge');
  if (creatingNew) { badge.textContent = t('boothGames.eventBar.statusDraft'); badge.className = 'event-status pending'; return; }
  if (!currentEventId || !loaded.config) { badge.textContent = ''; badge.className = 'event-status hidden'; return; }
  const ws = windowState(config);
  badge.classList.remove('hidden');
  if (ws.state === 'open') {
    badge.textContent = ws.daysLeft != null
      ? t('boothGames.eventBar.statusOpenDays', { days: ws.daysLeft })
      : t('boothGames.eventBar.statusOpen');
    badge.className = 'event-status active';
  } else if (ws.state === 'before') {
    badge.textContent = t('boothGames.eventBar.statusOpens', { date: fmtDate(config.regStart, false, lang()) });
    badge.className = 'event-status pending';
  } else if (ws.state === 'paused') {
    badge.textContent = t('boothGames.eventBar.statusPaused');
    badge.className = 'event-status pending';
  } else {
    badge.textContent = t('boothGames.eventBar.statusClosed');
    badge.className = 'event-status inactive';
  }
}

function renderAll() {
updateEventBar();
refreshPickers();
if (!currentEventId && !creatingNew) return;
const t = activeTab();
if (t === 'dashboard') renderDashboard();
else if (t === 'regs') renderRegs();
else if (t === 'builder') renderBuilder(false);
else if (t === 'share') renderShare();
else if (t === 'checkin') renderCheckin();
else if (t === 'results') renderResults();
else if (t === 'followups') renderFollowups();
}

// ============================================
// STATIC BINDINGS
// ============================================
function setupStatic() {
  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  $('eventSelect').addEventListener('change', e => {
    if (e.target.value === '__new') return;
    creatingNew = false;
    currentEventId = e.target.value;
    localStorage.setItem('booth_eventId', currentEventId);
    subscribeEvent(currentEventId);
    applyMode(); renderAll();
  });

  $('newEventBtn').addEventListener('click', startNewEvent);
  $('emptyCreateBtn').addEventListener('click', startNewEvent);
  $('demoBtn').addEventListener('click', createDemoEvent);
  $('emptyDemoBtn').addEventListener('click', createDemoEvent);
  $('dupEventBtn').addEventListener('click', duplicateEvent);
  $('delEventBtn').addEventListener('click', deleteEvent);

  const bind = (id, fn) => $(id).addEventListener('input', () => {
    const d = drafts[draftKey()]; if (!d) return;
    fn(d, $(id)); d.dirty = true; $('draftChip').classList.remove('hidden');
  });
  bind('bTitle',    (d, el) => { d.config.title = el.value; renderBannerPreview(d); });
  bind('bTitleCn',  (d, el) => { d.config.titleCn = el.value; renderBannerPreview(d); });
  bind('bDesc',     (d, el) => { d.config.description = el.value; });
  bind('bEventStart', (d, el) => {
    d.config.eventStart = el.value;
    if (!d.config.eventEnd || d.config.eventEnd < el.value) {
      d.config.eventEnd = el.value;
      $('bEventEnd').value = el.value;
    }
  });
  bind('bEventEnd', (d, el) => { d.config.eventEnd = el.value; });
  bind('bTimeText', (d, el) => { d.config.timeText = el.value; });
  bind('bVenueEn',  (d, el) => { d.config.venueEn = el.value; });
  bind('bVenueCn',  (d, el) => { d.config.venueCn = el.value; });
  bind('bRegStart', (d, el) => { d.config.regStart = el.value; });
  bind('bRegEnd',   (d, el) => { d.config.regEnd = el.value; });
  bind('bActive',   (d, el) => { d.config.isActive = el.value === 'true'; });

  $('bannerFile').addEventListener('change', handleBannerUpload);
  $('bannerRemove').addEventListener('click', () => {
    const d = drafts[draftKey()]; if (!d) return;
    d.config.bannerDataUrl = null; d.dirty = true;
    $('draftChip').classList.remove('hidden');
    $('bannerFile').value = '';
    renderPresetRow(d); renderBannerPreview(d);
  });
  $('addGameBtn').addEventListener('click', () => {
    const d = drafts[draftKey()]; if (!d) return;
    const n = Object.keys(d.games).length;
    d.games[uid('g')] = {
      name:'', nameCn:'', emoji:GAME_EMOJIS[n % GAME_EMOJIS.length],
      minGrade:'K0', maxGrade:'F6', color:PALETTE[n % PALETTE.length],
      slots:{ [uid('s')]:{ date:d.config.eventStart || localDateStr(), start:'14:00', end:'14:20', capacity:10 } }
    };
    d.dirty = true; $('draftChip').classList.remove('hidden');
    renderGamesEditor(d);
  });
  $('saveEventBtn').addEventListener('click', saveEvent);
  $('cancelDraftBtn').addEventListener('click', cancelDraft);

  ['regSearch','regGameFilter','regBandFilter','regCurrentFilter','regStatusFilter','regSort'].forEach(id => {
    $(id).addEventListener('input', () => { persistFilters(); renderRegs(); });
  });
  $('regClearFilters').addEventListener('click', () => {
    $('regSearch').value = ''; $('regGameFilter').value = ''; $('regBandFilter').value = '';
    $('regCurrentFilter').value = ''; $('regStatusFilter').value = ''; $('regSort').value = 'newest';
    persistFilters(); renderRegs();
  });
  $('exportRegsBtn').addEventListener('click', () => exportExcel());
  $('checkAll').addEventListener('change', e => {
    if (e.target.checked) lastVisible.forEach(id => selected.add(id));
    else selected.clear();
    renderRegs();
  });
  $('bulkAttendBtn').addEventListener('click', () => markAttended([...selected]));
  $('bulkDeleteBtn').addEventListener('click', () => {
    if (!selected.size) return;
    if (confirm(t('boothGames.regs.bulk.deleteConfirm', { count: selected.size }))) deleteRegs([...selected]);
  });
  $('bulkExportBtn').addEventListener('click', () => exportExcel([...selected]));
  $('bulkClearBtn').addEventListener('click', () => { selected.clear(); renderRegs(); });

  $('copyLinkBtn').addEventListener('click', async () => { await copyText(publicUrl()); showToast(t('boothGames.share.copiedToast'), 'success'); });
  $('waShareBtn').addEventListener('click', () => window.open(`https://wa.me/?text=${encodeURIComponent(shareMessage())}`, '_blank'));
  $('openLinkBtn').addEventListener('click', () => window.open(publicUrl(), '_blank'));
  $('applyCodeBtn').addEventListener('click', () => applyCustomCode($('customCode').value));
  $('regenCodeBtn').addEventListener('click', regenerateCode);
  $('activeToggle').addEventListener('change', async e => {
    if (!currentEventId) return;
    const val = e.target.checked;
    config.isActive = val; renderAll();
    try {
      await update(ref(db), {
        [`boothEvents/${currentEventId}/config/isActive`]: val,
        [`boothIndex/${currentEventId}/isActive`]: val
      });
      showToast(val ? t('boothGames.share.resumedToast') : t('boothGames.share.pausedToast'), 'success');
    } catch (err) { showToast(errMsg(err), 'error'); }
  });
  $('dlQrBtn').addEventListener('click', downloadQr);
  $('dlPosterBtn').addEventListener('click', downloadPoster);

  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerScrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (closeTopModal()) return; closeDrawer(); } });
  $('drawerAttendBtn').addEventListener('click', () => {
    if (!drawerRegId) return;
    toggleAttend(drawerRegId);
    setTimeout(() => { if (drawerRegId) fillDrawer(drawerRegId); }, 60);
  });
  $('drawerDeleteBtn').addEventListener('click', () => {
    if (!drawerRegId) return;
    if (confirm(t('boothGames.drawer.deleteConfirm'))) { deleteRegs([drawerRegId]); closeDrawer(); }
  });

  restoreFilters();
}

function startNewEvent() {
  creatingNew = true;
  if (!drafts.__new) drafts.__new = defaultDraft();
  applyMode();
  switchTab('builder', true);
  renderBuilder(true);
}

// ============================================
// DASHBOARD
// ============================================
function statCard(icon, value, label, color) {
  return `<div class="stat-card" style="--sc:${color}"><div class="stat-icon">${icon}</div><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></div>`;
}

function renderDashboard() {
  if (creatingNew) return;
  const list = Object.values(regs);
  const total = list.length;
  const attended = list.filter(r => r.status === 'attended').length;
  const current = list.filter(r => r.isCurrentStudent === 'yes').length;
  const ages = list.map(r => Number(r.ageYears)).filter(n => !isNaN(n));
  const avgAge = ages.length ? (ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1) : '—';
  let cap = 0, booked = 0;
  Object.entries(games).forEach(([gid, g]) => Object.entries(g.slots || {}).forEach(([sid, s]) => {
    cap += Number(s.capacity) || 0; booked += Number(counts[gid]?.[sid]) || 0;
  }));
  const fill = cap ? Math.round(booked / cap * 100) + '%' : '—';

  $('dashStats').innerHTML =
    statCard('📝', total, escapeHtml(t('boothGames.dashboard.stats.registrations')), PALETTE[0]) +
    statCard('✅', attended, escapeHtml(t('boothGames.dashboard.stats.attended')), PALETTE[3]) +
    statCard('🎓', current, escapeHtml(t('boothGames.dashboard.stats.currentStudents')), PALETTE[5]) +
    statCard('🌱', total - current, escapeHtml(t('boothGames.dashboard.stats.prospects')), PALETTE[4]) +
    statCard('🎂', avgAge, escapeHtml(t('boothGames.dashboard.stats.averageAge')), PALETTE[2]) +
    statCard('🎟️', fill, escapeHtml(t('boothGames.dashboard.stats.seatsFilled')), PALETTE[1]);

  renderCharts(list);
  renderOccupancy();
  renderRecent(list);
}

function makeChart(key, cfg) {
  const el = $(key);
  if (!el || typeof Chart === 'undefined') return;
  if (charts[key]) charts[key].destroy();
  charts[key] = new Chart(el.getContext('2d'), cfg);
}

function renderCharts(list) {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const tickCol = isDark ? '#94a3b8' : '#5b6b84';
  const gridCol = isDark ? 'rgba(148,163,184,.14)' : 'rgba(47,111,178,.08)';
  const legendCol = isDark ? '#cbd5e1' : '#3b4a63';
  const donutBorder = isDark ? '#131e32' : '#fff';
  const baseOpts = { responsive:true, maintainAspectRatio:false, animation:{ duration:450 }, plugins:{ legend:{ display:false } } };
  const axis = { ticks:{ color:tickCol, font:{ family:'Nunito', weight:'700', size:11 } }, grid:{ color:gridCol } };

  const dayCount = {};
  list.forEach(r => { const d = localDateStr(new Date(r.submittedAt || Date.now())); dayCount[d] = (dayCount[d] || 0) + 1; });
  let start = config.regStart || localDateStr();
  const subDays = Object.keys(dayCount).sort();
  if (subDays.length && subDays[0] < start) start = subDays[0];
  const days = [];
  const d0 = new Date(start + 'T00:00:00');
  const today = new Date(localDateStr() + 'T00:00:00');
  for (let d = new Date(d0); d <= today && days.length < 31; d.setDate(d.getDate() + 1)) days.push(localDateStr(d));
  if (!days.length) days.push(localDateStr());
  makeChart('chTimeline', {
    type:'bar',
    data:{ labels:days.map(d => fmtDateShort(d, lang())),
      datasets:[{ data:days.map(d => dayCount[d] || 0), backgroundColor:days.map(d => d === localDateStr() ? PALETTE[2] : PALETTE[0]), borderRadius:6, maxBarThickness:34 }] },
    options:{ ...baseOpts, scales:{ x:axis, y:{ ...axis, beginAtZero:true, ticks:{ ...axis.ticks, precision:0 } } } }
  });

  const bandColor = { K:PALETTE[2], P:PALETTE[0], F:PALETTE[4] };
  makeChart('chGrades', {
    type:'bar',
    data:{ labels:GRADES, datasets:[{ data:GRADES.map(g => list.filter(r => r.grade === g).length), backgroundColor:GRADES.map(g => bandColor[g[0]]), borderRadius:5 }] },
    options:{ ...baseOpts, scales:{ x:axis, y:{ ...axis, beginAtZero:true, ticks:{ ...axis.ticks, precision:0 } } } }
  });

  const gEntries = Object.entries(games);
  makeChart('chGames', {
    type:'doughnut',
    data:{ labels:gEntries.map(([, g]) => `${g.emoji || '🎮'} ${gameDisplay(g) || t('boothGames.dashboard.charts.defaultGame')}`),
      datasets:[{ data:gEntries.map(([gid]) => list.filter(r => (r.selections || []).some(s => s.gameId === gid)).length),
        backgroundColor:gEntries.map(([, g], i) => g.color || PALETTE[i % PALETTE.length]), borderWidth:2, borderColor:donutBorder }] },
    options:{ ...baseOpts, cutout:'56%', plugins:{ legend:{ display:true, position:'right', labels:{ color:legendCol, font:{ family:'Nunito', weight:'700', size:11 }, boxWidth:14 } } } }
  });

  makeChart('chInterests', {
    type:'bar',
    data:{ labels:INTERESTS.map(o => isZh() ? o.cn : o.en),
      datasets:[{ data:INTERESTS.map(o => list.filter(r => normalizeInterests(r.interests).includes(o.id)).length), backgroundColor:INTERESTS.map((_, i) => PALETTE[i % PALETTE.length]), borderRadius:5 }] },  
    options:{ ...baseOpts, indexAxis:'y', scales:{ x:{ ...axis, beginAtZero:true, ticks:{ ...axis.ticks, precision:0 } }, y:axis } }
  });

  const wcOnly = list.filter(r => r.contactApps?.wechat && !r.contactApps?.whatsapp).length;
  const waOnly = list.filter(r => r.contactApps?.whatsapp && !r.contactApps?.wechat).length;
  const both = list.filter(r => r.contactApps?.wechat && r.contactApps?.whatsapp).length;
  makeChart('chApps', {
    type:'doughnut',
    data:{ labels:[t('boothGames.dashboard.charts.wechatOnly'), t('boothGames.dashboard.charts.whatsappOnly'), t('boothGames.dashboard.charts.bothApps')], datasets:[{ data:[wcOnly, waOnly, both], backgroundColor:[PALETTE[3], PALETTE[0], PALETTE[2]], borderWidth:2, borderColor:donutBorder }] },
    options:{ ...baseOpts, cutout:'56%', plugins:{ legend:{ display:true, position:'right', labels:{ color:legendCol, font:{ family:'Nunito', weight:'700', size:11 }, boxWidth:14 } } } }
  });
}

window.addEventListener('kumon-theme-change', () => {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const tickCol = isDark ? '#94a3b8' : '#5b6b84';
  const gridCol = isDark ? 'rgba(148,163,184,.14)' : 'rgba(47,111,178,.08)';
  const legendCol = isDark ? '#cbd5e1' : '#3b4a63';
  const donutBorder = isDark ? '#131e32' : '#fff';
  Object.values(charts).forEach(ch => {
    if (!ch || !ch.options) return;
    if (ch.options.scales) {
      ['x', 'y'].forEach(ax => {
        const s = ch.options.scales[ax];
        if (!s) return;
        if (s.ticks) s.ticks.color = tickCol;
        if (s.grid) s.grid.color = gridCol;
      });
    }
    if (ch.options.plugins?.legend?.labels) ch.options.plugins.legend.labels.color = legendCol;
    if (ch.config?.type === 'doughnut' && ch.data?.datasets?.[0]) ch.data.datasets[0].borderColor = donutBorder;
    ch.update('none');
  });
});

function renderRecent(list) {
  const wrap = $('recentList');
  const top = [...list].sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || ''))).slice(0, 5);
  if (!top.length) { wrap.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.dashboard.recent.empty'))}</p>`; return; }
  wrap.innerHTML = top.map(r => {
    const emojis = (r.selections || []).map(s => games[s.gameId]?.emoji || '🎮').join(' ');
    return `<div class="recent-row"><span class="recent-name">${escapeHtml(r.studentName || '')}</span><span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span><span>${emojis}</span><span class="recent-time">${escapeHtml(timeAgo(r.submittedAt, lang()))}</span></div>`;
  }).join('');
}

// ============================================
// REGISTRATIONS TABLE
// ============================================
function persistFilters() {
  try {
    localStorage.setItem('booth_regs_filters', JSON.stringify({
      game:$('regGameFilter').value, band:$('regBandFilter').value,
      current:$('regCurrentFilter').value, status:$('regStatusFilter').value, sort:$('regSort').value
    }));
  } catch {}
}
function restoreFilters() {
  try {
    const f = JSON.parse(localStorage.getItem('booth_regs_filters') || '{}');
    if (f.band) $('regBandFilter').value = f.band;
    if (f.current) $('regCurrentFilter').value = f.current;
    if (f.status) $('regStatusFilter').value = f.status;
    if (f.sort) $('regSort').value = f.sort;
  } catch {}
}

function filteredRegs() {
  const q = ($('regSearch').value || '').trim().toLowerCase();
  const gf = $('regGameFilter').value, bf = $('regBandFilter').value;
  const cf = $('regCurrentFilter').value, sf = $('regStatusFilter').value;
  const sort = $('regSort').value;
  let entries = Object.entries(regs).filter(([, r]) => {
    if (gf && !(r.selections || []).some(s => s.gameId === gf)) return false;
    if (bf && gradeBand(r.grade) !== bf) return false;
    if (cf && (r.isCurrentStudent || 'no') !== cf) return false;
    if (sf && (r.status || 'registered') !== sf) return false;
    if (q) {
      const hay = [regIdLabel(r.seq), r.studentName, r.school, r.parentPhone, r.currentCenter, r.code, r.wechatId].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const cmp = {
    newest:(a, b) => String(b[1].submittedAt || '').localeCompare(String(a[1].submittedAt || '')),
    oldest:(a, b) => String(a[1].submittedAt || '').localeCompare(String(b[1].submittedAt || '')),
    id:(a, b) => (Number(a[1].seq) || 0) - (Number(b[1].seq) || 0),
    name:(a, b) => String(a[1].studentName || '').localeCompare(String(b[1].studentName || ''), 'zh-Hant'),
    grade:(a, b) => gradeIdx(a[1].grade) - gradeIdx(b[1].grade),
    age:(a, b) => (Number(a[1].ageYears) || 0) - (Number(b[1].ageYears) || 0)
  }[sort] || (() => 0);
  return entries.sort(cmp);
}

function renderRegs() {
  if (creatingNew) return;
  const curLang = lang();
  const gfSel = $('regGameFilter');
  const keep = gfSel.value;
  gfSel.innerHTML = `<option value="">${escapeHtml(t('boothGames.regs.allGames'))}</option>` +
    Object.entries(games).map(([gid, g]) => `<option value="${escapeHtml(gid)}">${g.emoji || '🎮'} ${escapeHtml(gameDisplay(g) || gid)}</option>`).join('');
  gfSel.value = Object.keys(games).includes(keep) ? keep : '';

  const entries = filteredRegs();
  lastVisible = entries.map(([id]) => id);
  [...selected].forEach(id => { if (!regs[id]) selected.delete(id); });

  const tbody = $('regTableBody');
  tbody.innerHTML = '';
  entries.forEach(([id, r], i) => {
    const status = r.status || 'registered';
    const apps = [
      r.contactApps?.wechat ? `<span class="app-badge app-wechat">${escapeHtml(t('boothGames.drawer.info.wechat'))}</span>` : '',
      r.contactApps?.whatsapp ? `<span class="app-badge app-whatsapp">${escapeHtml(t('boothGames.drawer.info.whatsapp'))}</span>` : ''
    ].join('');
    const kumon = r.isCurrentStudent === 'yes'
      ? `<div>${escapeHtml(r.currentCenter || '—')}</div><div class="cell-sub">${escapeHtml(r.currentSubjects || '')}</div>`
      : `<span class="prospect-chip">${escapeHtml(t('boothGames.regs.table.prospectChip'))}</span>`;
    const chips = (r.selections || []).map(s => {
      const g = games[s.gameId];
      const day = s.date ? fmtDateShort(s.date, curLang) + ' ' : '';
      return `<span class="game-chip" style="--gc:${g?.color || PALETTE[0]}">${g?.emoji || '🎮'} ${escapeHtml(day)}${escapeHtml(s.start || '')}</span>`;
    }).join('');
    const schoolLine = r.school ? `<div class="cell-sub">🏫 ${escapeHtml(r.school)}</div>` : '';
    const tr = document.createElement('tr');
    if (selected.has(id)) tr.classList.add('row-selected');
    tr.innerHTML =
      `<td class="col-check"><input type="checkbox" class="row-check" data-id="${escapeHtml(id)}" ${selected.has(id) ? 'checked' : ''}></td>` +
      `<td class="row-num" style="width:56px;font-family:'Courier New',monospace;font-weight:800;color:#245a94;">${escapeHtml(regIdLabel(r.seq))}</td>` +
      `<td><div class="cell-name">${escapeHtml(r.studentName || '')}</div><span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span> <span class="cell-sub">${r.ageYears != null ? escapeHtml(t('boothGames.regs.table.ageShort', { years: r.ageYears })) : ''}</span>${schoolLine}</td>` +
      `<td><div>${escapeHtml(r.parentPhone || '')}</div>${apps}</td>` +
      `<td>${kumon}</td>` +
      `<td>${chips || '—'}</td>` +
      `<td class="cell-sub">${r.submittedAt ? new Date(r.submittedAt).toLocaleDateString(dateLocale()) : '—'}</td>` +
      `<td><span class="status-badge st-${status}">${escapeHtml(status === 'attended' ? t('boothGames.regs.table.badgeAttended') : t('boothGames.regs.table.badgeRegistered'))}</span></td>` +
      `<td><div class="row-actions"><button class="btn-small primary" data-act="view" data-id="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.regs.table.viewTitle'))}">👁</button><button class="btn-small secondary" data-act="attend" data-id="${escapeHtml(id)}" title="${escapeHtml(status === 'attended' ? t('boothGames.regs.table.undoAttendTitle') : t('boothGames.regs.table.attendTitle'))}">${status === 'attended' ? '↩' : '✓'}</button><button class="btn-small danger" data-act="del" data-id="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.regs.table.deleteTitle'))}">🗑</button></div></td>`;
    tr.addEventListener('click', e => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      openDrawer(id);
    });
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.row-check').forEach(ch => ch.addEventListener('change', () => {
    if (ch.checked) selected.add(ch.dataset.id); else selected.delete(ch.dataset.id);
    renderRegs();
  }));
  tbody.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.id;
    if (btn.dataset.act === 'view') openDrawer(id);
    else if (btn.dataset.act === 'attend') toggleAttend(id);
    else if (btn.dataset.act === 'del') {
      if (confirm(t('boothGames.regs.table.deleteOneConfirm'))) deleteRegs([id]);
    }
  }));

  $('regsEmpty').classList.toggle('hidden', entries.length > 0);
  $('regCount').textContent = t('boothGames.regs.table.countSummary', { shown: entries.length, total: Object.keys(regs).length });
  $('bulkBar').classList.toggle('hidden', selected.size === 0);
  $('bulkCount').textContent = t('boothGames.regs.bulk.selectedCount', { count: selected.size });
  const all = $('checkAll');
  all.checked = lastVisible.length > 0 && lastVisible.every(id => selected.has(id));
  all.indeterminate = selected.size > 0 && !all.checked;
}

async function toggleAttend(id) {
  const r = regs[id]; if (!r) return;
  const to = r.status === 'attended' ? 'registered' : 'attended';
  const attendedAt = to === 'attended' ? new Date().toISOString() : null;
  r.status = to; r.attendedAt = attendedAt;
  renderAll();
  try {
    await update(ref(db, `boothEvents/${currentEventId}/registrations/${id}`), { status:to, attendedAt });
    showToast(to === 'attended' ? t('boothGames.regs.toasts.checkedIn') : t('boothGames.regs.toasts.checkinUndone'), 'success');
  } catch (err) { showToast(errMsg(err), 'error'); }
}

async function markAttended(ids) {
  if (!ids.length) return;
  const now = new Date().toISOString();
  const updates = {};
  ids.forEach(id => {
    if (!regs[id]) return;
    regs[id].status = 'attended'; regs[id].attendedAt = now;
    updates[`boothEvents/${currentEventId}/registrations/${id}/status`] = 'attended';
    updates[`boothEvents/${currentEventId}/registrations/${id}/attendedAt`] = now;
  });
  selected.clear(); renderAll();
  try { await update(ref(db), updates); showToast(t('boothGames.regs.toasts.bulkAttended', { count: ids.length }), 'success'); }
  catch (err) { showToast(errMsg(err), 'error'); }
}

// ============================================
// REGISTRATION ID NUMBERS (001–999, never reused)
// ============================================
function regIdLabel(seq) {
  const n = Number(seq);
  return (n >= 1 && n <= 999) ? String(n).padStart(3, '0') : '—';
}

let seqRunning = false;

async function ensureSeqNumbers({ silent = true } = {}) {
  if (!currentEventId || creatingNew || seqRunning) return;
  seqRunning = true;
  const eid = currentEventId;
  try {
    const [regsSnap, seqSnap] = await Promise.all([
      get(ref(db, `boothEvents/${eid}/registrations`)),
      get(ref(db, `boothEvents/${eid}/seq`))
    ]);
    const all = regsSnap.val() || {};
    let highest = Number(seqSnap.val()) || 0;
    Object.values(all).forEach(r => { highest = Math.max(highest, Number(r.seq) || 0); });

    const missing = Object.entries(all)
      .filter(([, r]) => !Number(r.seq))
      .sort((a, b) => String(a[1].submittedAt || '').localeCompare(String(b[1].submittedAt || '')));

    let n = highest;
    const updates = {};
    for (const [rid] of missing) {
      if (n >= 999) break;
      n += 1;
      updates[`boothEvents/${eid}/registrations/${rid}/seq`] = n;
    }
    if (Object.keys(updates).length) await update(ref(db), updates);

    if (n > (Number(seqSnap.val()) || 0)) {
      await runTransaction(ref(db, `boothEvents/${eid}/seq`),
        cur => Math.max(Number(cur) || 0, n), { applyLocally:false });
    }

    if (eid === currentEventId && Object.keys(updates).length) {
      Object.entries(updates).forEach(([path, val]) => {
        const m = path.match(/registrations\/([^/]+)\/seq$/);
        if (m && regs[m[1]]) regs[m[1]].seq = val;
      });
      renderAll();
    }
    if (!silent) showToast(t('boothGames.regs.toasts.idsUpdated'), 'success');
  } catch (err) {
    if (!silent) showToast(errMsg(err), 'error');
    else console.error('ID backfill failed:', err);
  } finally { seqRunning = false; }
}

// ============================================
// SEAT COUNT INTEGRITY
// ============================================
function selectionsOf(list) {
  const out = [];
  (list || []).forEach(r => (r?.selections || []).forEach(s => {
    if (s && s.gameId && s.slotId) out.push({ gid:s.gameId, sid:s.slotId });
  }));
  return out;
}

function expectedCountsFrom(sourceRegs, sourceGames) {
  const exp = {};
  Object.entries(sourceGames || {}).forEach(([gid, g]) => {
    exp[gid] = {};
    Object.keys((g && g.slots) || {}).forEach(sid => { exp[gid][sid] = 0; });
  });
  Object.values(sourceRegs || {}).forEach(r => {
    ((r && r.selections) || []).forEach(s => {
      if (s && exp[s.gameId] && exp[s.gameId][s.slotId] !== undefined) exp[s.gameId][s.slotId] += 1;
    });
  });
  return exp;
}

function countsDrift() {
  const exp = expectedCountsFrom(regs, games);
  const diffs = [];
  Object.entries(exp).forEach(([gid, slots]) => {
    Object.entries(slots).forEach(([sid, n]) => {
      const actual = Number(counts[gid]?.[sid]) || 0;
      if (actual !== n) diffs.push({ gid, sid, actual, expected:n });
    });
  });
  Object.keys(counts).forEach(gid => {
    Object.keys(counts[gid] || {}).forEach(sid => {
      if (!exp[gid] || exp[gid][sid] === undefined) {
        const actual = Number(counts[gid][sid]) || 0;
        if (actual !== 0) diffs.push({ gid, sid, actual, expected:0 });
      }
    });
  });
  return diffs;
}

function applyLocalCount(gid, sid, delta) {
  counts[gid] = counts[gid] || {};
  const next = Math.max(0, (Number(counts[gid][sid]) || 0) + delta);
  if (next === 0) delete counts[gid][sid]; else counts[gid][sid] = next;
  if (!Object.keys(counts[gid]).length) delete counts[gid];
}

async function bumpSlotCount(eid, gid, sid, delta) {
  await runTransaction(
    ref(db, `boothEvents/${eid}/counts/${gid}/${sid}`),
    cur => Math.max(0, (Number(cur) || 0) + delta),
    { applyLocally:false }
  );
}

async function reconcileCounts({ silent = true } = {}) {
  if (!currentEventId || creatingNew || reconcileRunning) return;
  reconcileRunning = true;
  const eid = currentEventId;
  const btn = $('rebuildCountsBtn');
  if (btn && !silent) { btn.disabled = true; btn.textContent = t('boothGames.dashboard.occupancy.rebuilding'); }
  try {
    const [regsSnap, gamesSnap, countsSnap] = await Promise.all([
      get(ref(db, `boothEvents/${eid}/registrations`)),
      get(ref(db, `boothEvents/${eid}/games`)),
      get(ref(db, `boothEvents/${eid}/counts`))
    ]);
    const freshGames = normalizeGames(gamesSnap.val() || {}, config);
    const exp = expectedCountsFrom(regsSnap.val() || {}, freshGames);
    const actual = countsSnap.val() || {};
    const updates = {};
    Object.entries(exp).forEach(([gid, slots]) => {
      Object.entries(slots).forEach(([sid, n]) => {
        if ((Number(actual[gid]?.[sid]) || 0) !== n) updates[`boothEvents/${eid}/counts/${gid}/${sid}`] = n;
      });
    });
    Object.keys(actual).forEach(gid => {
      if (!exp[gid]) { updates[`boothEvents/${eid}/counts/${gid}`] = null; return; }
      Object.keys(actual[gid] || {}).forEach(sid => {
        if (exp[gid][sid] === undefined) updates[`boothEvents/${eid}/counts/${gid}/${sid}`] = null;
      });
    });
    const changed = Object.keys(updates).length;
    if (changed) {
      await update(ref(db), updates);
      if (eid === currentEventId) {
        const local = {};
        Object.entries(exp).forEach(([gid, slots]) => {
          Object.entries(slots).forEach(([sid, v]) => {
            if (v > 0) { local[gid] = local[gid] || {}; local[gid][sid] = v; }
          });
        });
        counts = local;
        renderAll();
      }
    }
    if (!silent) showToast(changed ? t('boothGames.dashboard.occupancy.rebuiltToast', { count: changed }) : t('boothGames.dashboard.occupancy.alreadyCorrectToast'), 'success');
  } catch (err) {
    if (!silent) showToast(errMsg(err), 'error');
    else console.error('Seat count reconcile failed:', err);
  } finally {
    reconcileRunning = false;
    if (btn && !silent) { btn.disabled = false; btn.textContent = t('boothGames.dashboard.occupancy.rebuildBtn'); }
  }
}

function renderOccupancy() {
  const wrap = $('slotOccupancy');
  const warn = $('countsSyncWarn');
  const entries = Object.entries(games);
  const curLang = lang();
  if (!entries.length) {
    wrap.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.dashboard.occupancy.noGames'))}</p>`;
    if (warn) warn.classList.add('hidden');
    return;
  }
  const exp = expectedCountsFrom(regs, games);
  const drift = countsDrift();
  if (warn) {
    warn.classList.toggle('hidden', drift.length === 0);
    if (drift.length) warn.textContent = t('boothGames.dashboard.occupancy.syncWarn', { count: drift.length });
  }
  wrap.innerHTML = entries.map(([gid, g]) => {
    const slots = Object.entries(g.slots || {}).sort((a, b) =>
      String(a[1].date || '').localeCompare(String(b[1].date || '')) || String(a[1].start).localeCompare(String(b[1].start)));
    const rows = slots.map(([sid, s]) => {
      const b = Number(counts[gid]?.[sid]) || 0;
      const truth = (exp[gid] && exp[gid][sid] !== undefined) ? exp[gid][sid] : 0;
      const cap = Number(s.capacity) || 0;
      const pct = cap ? Math.min(100, Math.round(b / cap * 100)) : 0;
      const full = cap > 0 && b >= cap;
      const fix = b !== truth ? `<span class="occ-fix" title="${escapeHtml(t('boothGames.dashboard.occupancy.shouldBe', { count: truth }))}">→ ${truth}</span>` : '';
      return `<div class="occ-row"><span class="occ-time">${escapeHtml(fmtDateShort(s.date, curLang))} · ${escapeHtml(slotLabel(s))}</span><div class="occ-bar"><div class="occ-fill" style="--oc:${g.color || PALETTE[0]};width:${pct}%"></div></div><span class="occ-num">${b} / ${cap}${fix}</span><span class="status-badge ${full ? 'st-full' : 'st-open'}">${escapeHtml(full ? t('boothGames.dashboard.occupancy.full') : t('boothGames.dashboard.occupancy.open'))}</span></div>`;
    }).join('');
    return `<div class="occ-game"><div class="occ-game-head"><span>${g.emoji || '🎮'}</span><span>${escapeHtml(gameDisplay(g))}</span><span class="range-chip">${escapeHtml(rangeLabel(g.minGrade, g.maxGrade, curLang))}</span></div>${rows || `<p class="hint">${escapeHtml(t('boothGames.dashboard.occupancy.noSlots'))}</p>`}</div>`;
  }).join('');
}

async function deleteRegs(ids) {
  const stash = ids.filter(id => regs[id]).map(id => ({ id, data:JSON.parse(JSON.stringify(regs[id])) }));
  if (!stash.length) return;
  const eid = currentEventId;
  const affected = selectionsOf(stash.map(s => s.data));
  const updates = {};
  stash.forEach(({ id }) => {
    delete regs[id]; selected.delete(id);
    updates[`boothEvents/${eid}/registrations/${id}`] = null;
  });
  affected.forEach(({ gid, sid }) => applyLocalCount(gid, sid, -1));
  renderAll();
  try {
    await update(ref(db), updates);
    for (const { gid, sid } of affected) {
      try { await bumpSlotCount(eid, gid, sid, -1); }
      catch (e) { console.error('Seat release failed:', e); }
    }
    showToast(t('boothGames.regs.toasts.deletedUndo', { count: stash.length }), 'info', {
      label: t('boothGames.regs.toasts.undoLabel'),
      fn: async () => {
        const back = {};
        stash.forEach(({ id, data }) => {
          back[`boothEvents/${eid}/registrations/${id}`] = data;
          if (eid === currentEventId) regs[id] = data;
        });
        try {
          await update(ref(db), back);
          for (const { gid, sid } of affected) {
            if (eid === currentEventId && !games[gid]?.slots?.[sid]) continue;
            try { await bumpSlotCount(eid, gid, sid, +1); }
            catch (e) { console.error('Seat re-book failed:', e); }
            if (eid === currentEventId) applyLocalCount(gid, sid, +1);
          }
          renderAll();
          showToast(t('boothGames.regs.toasts.restored'), 'success');
        } catch (err) { showToast(errMsg(err), 'error'); }
      }
    });
  } catch (err) {
    stash.forEach(({ id, data }) => { regs[id] = data; });
    affected.forEach(({ gid, sid }) => applyLocalCount(gid, sid, +1));
    renderAll();
    showToast(errMsg(err), 'error');
  }
}

(function bindRebuildCounts() {
  const btn = document.getElementById('rebuildCountsBtn');
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => reconcileCounts({ silent:false }));
  }
})();

// ============================================
// DETAIL DRAWER
// ============================================
function openDrawer(id) {
  drawerRegId = id;
  fillDrawer(id);
  $('drawerScrim').classList.remove('hidden');
  $('regDrawer').classList.remove('hidden');
}
function closeDrawer() {
const rid = drawerRegId;
if (rid && regs[rid] && (resDirty.has(rid) || dtDirty.has(rid) || recDirty.has(rid) || infoDirty.has(rid))) {
if (!confirm(t('boothGames.drawer.discardUnsavedConfirm'))) return;
resDrop(rid); dtDrop(rid); recDrop(rid); infoDrop(rid);
}
if (rid && !regs[rid]) { resDrop(rid); dtDrop(rid); recDrop(rid); infoDrop(rid); }
drawerRegId = null;
$('drawerScrim').classList.add('hidden');
$('regDrawer').classList.add('hidden');
}
function dwRow(label, value) {
  return `<div class="dw-row"><span class="dw-label">${escapeHtml(label)}</span><span class="dw-value">${value || '—'}</span></div>`;
}
function fillDrawer(id) {
const r = regs[id]; if (!r) { closeDrawer(); return; }
const status = r.status || 'registered';
const curLang = lang();
$('drawerTitle').innerHTML = `${escapeHtml(r.studentName || '')} <span class="status-badge st-${status}" style="margin-left:.4rem">${escapeHtml(status === 'attended' ? t('boothGames.drawer.badgeAttended') : t('boothGames.drawer.badgeRegistered'))}</span>`;
const selHtml = (r.selections || []).map((s, i) => {
const g = games[s.gameId];
return `<span class="game-chip" style="--gc:${g?.color || PALETTE[0]}">${g?.emoji || '🎮'} ${escapeHtml((g ? gameDisplay(g) : s.gameName) || '')} · ${escapeHtml(slotFullLabel(s, curLang))}<button type="button" class="chip-x" data-rm-game="${i}" title="${escapeHtml(t('boothGames.drawer.removeGameTitle'))}">✕</button></span>`;
}).join('');
$('drawerBody').innerHTML =
`<div id="dwInfoWrap">${infoSectionsHtml(r, id)}</div>` +
`<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.gamesSection'))}</h4><div class="dw-chips">${selHtml || '—'}</div><button type="button" class="btn ghost small dw-add-game" id="dwAddGameBtn">${escapeHtml(t('boothGames.drawer.addGameBtn'))}</button></div>` +
resultsSectionHtml(r, id) +
dtSectionHtml(r, id) +
`<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.recordSection'))}</h4>` +
dwRow(t('boothGames.drawer.idLabel'), '<strong>' + escapeHtml(regIdLabel(r.seq)) + '</strong>') +
dwRow(t('boothGames.drawer.submittedLabel'), r.submittedAt ? escapeHtml(new Date(r.submittedAt).toLocaleString(dateLocale())) : '') +
recSectionHtml(r, id) +
`</div>`;
$('drawerAttendBtn').textContent = status === 'attended' ? t('boothGames.drawer.undoAttendBtn') : t('boothGames.drawer.attendBtn');
bindDrawerGames(id);
bindResults(id);
bindDt(id);
bindRec(id);
bindInfo(id);
}

// ============================================
// GAME RESULTS 遊戲成績 (per registration, per game)
// Stored at registrations/{rid}/results/{gid}
// { set, time, timeSec, remarks, updatedAt, updatedBy }
// ============================================
const resEdits = {};          // rid -> { gid -> {set,time,remarks} } unsaved edits
const resDirty = new Set();   // rids with unsaved edits
const resTimers = {};         // 'rid|gid' -> { running, start, base }
let resTickTimer = null;

const resKey = (rid, gid) => rid + '|' + gid;

function resDrop(rid) {
  delete resEdits[rid];
  resDirty.delete(rid);
  Object.keys(resTimers).forEach(k => { if (k.startsWith(rid + '|')) delete resTimers[k]; });
  resEnsureTick();
}
function resVals(rid, gid) {
const saved = (regs[rid]?.results || {})[gid] || {};
const ed = (resEdits[rid] || {})[gid] || {};
return {
set: ed.set ?? saved.set ?? '',
time: ed.time ?? saved.time ?? '',
remarks: ed.remarks ?? saved.remarks ?? '',
score: ed.score ?? saved.score ?? ''
};
}

function resUpdateScoreHint(gid) {
const body = $('drawerBody');
const inp = body.querySelector(`[data-res="score"][data-gid="${gid}"]`);
const hint = body.querySelector(`[data-score-hint="${gid}"]`);
if (!inp || !hint) return;
const s = String(inp.value || '').trim();
const n = s ? parseScoreNum(s) : null;
hint.textContent = n == null ? '' : (isNaN(n) ? t('boothGames.drawer.results.formatWarn') : t('boothGames.drawer.results.scoreUnit'));
hint.classList.toggle('bad', isNaN(n));
}

function resSetEdit(rid, gid, field, value) {
  resEdits[rid] = resEdits[rid] || {};
  resEdits[rid][gid] = resEdits[rid][gid] || { ...resVals(rid, gid) };
  resEdits[rid][gid][field] = value;
  resDirty.add(rid);
  if (drawerRegId === rid) {
    const chip = $('drawerBody').querySelector('[data-res-dirty]');
    if (chip) chip.classList.remove('hidden');
  }
}
// "83", "83.4" = seconds · "1:23", "1:23.4" = minutes:seconds
function parseTimeSec(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{1,4}(\.\d{1,3})?$/.test(s)) return parseFloat(s);
  const m = s.match(/^(\d{1,3}):([0-5]?\d(?:\.\d{1,3})?)$/);
  if (m) return parseInt(m[1], 10) * 60 + parseFloat(m[2]);
  return NaN;
}
function fmtTimeSec(sec) {
  if (sec == null || isNaN(sec)) return '';
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return m + ':' + s.toFixed(1).padStart(4, '0');
}
function resultsSectionHtml(r, rid) {
const seen = new Set();
const sels = [];
const curLang = lang();
(r.selections || []).forEach(s => {
if (s && s.gameId && !seen.has(s.gameId)) { seen.add(s.gameId); sels.push(s); }
});
let html = `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.results.sectionTitle'))}</h4>`;
if (!sels.length) return html + `<p class="hint">${escapeHtml(t('boothGames.drawer.results.noGames'))}</p></div>`;
html += `<p class="hint res-hint">${escapeHtml(t('boothGames.drawer.results.hint'))}</p>`;
sels.forEach(s => {
const gid = s.gameId, g = games[gid] || {};
const isMath = rtGameIsMath(gid);
const v = resVals(rid, gid);
const tm = resTimers[resKey(rid, gid)];
const running = !!(tm && tm.running);
const saved = (r.results || {})[gid];
const meta = saved && saved.updatedAt
? `${escapeHtml(t('boothGames.drawer.results.recordedMeta', { date: new Date(saved.updatedAt).toLocaleString(dateLocale(), { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) }))}${saved.timeSec != null ? ` · ${saved.timeSec}s` : ''}${isMath && saved.score ? ` · 🎯 ${escapeHtml(saved.score)}` : ''}`
: '';
html +=
`<div class="res-game${isMath ? ' res-game-math' : ''}" style="--gc:${g.color || PALETTE[0]}">` +
`<div class="res-game-head"><span class="res-emoji">${g.emoji || '🎮'}</span>` +
`<div class="res-names"><div class="res-name">${escapeHtml(gameDisplay(g) || s.gameName || '')}</div>` +
`<div class="res-slot">${escapeHtml(slotFullLabel(s, curLang))}</div></div>` +
(isMath ? `<span class="res-math-chip" title="${escapeHtml(t('boothGames.drawer.results.mathChipTitle'))}">${escapeHtml(t('boothGames.drawer.results.mathChip'))}</span>` : '') +
`<button type="button" class="res-clear" data-res-clear="${escapeHtml(gid)}" title="${escapeHtml(t('boothGames.drawer.results.clearTitle'))}">✕</button></div>` +
`<div class="res-grid">` +
`<label class="res-field"><span>${escapeHtml(t('boothGames.drawer.results.setLabel'))}</span>` +
`<input type="text" data-res="set" data-gid="${escapeHtml(gid)}" maxlength="20" placeholder="${escapeHtml(t('boothGames.drawer.results.setPlaceholder'))}" value="${escapeHtml(v.set)}"></label>` +
`<div class="res-field"><span>${escapeHtml(t('boothGames.drawer.results.timeLabel'))} <em class="res-sec" data-sec="${escapeHtml(gid)}"></em></span>` +
`<div class="res-time-row">` +
`<input type="text" data-res="time" data-gid="${escapeHtml(gid)}" inputmode="decimal" placeholder="${escapeHtml(t('boothGames.drawer.results.timePlaceholder'))}" class="${running ? 'timing' : ''}" ${running ? 'readonly' : ''} value="${escapeHtml(v.time)}">` +
`<button type="button" class="res-timer-btn${running ? ' stop' : ''}" data-timer="${escapeHtml(gid)}" title="${escapeHtml(running ? t('boothGames.drawer.results.stopTitle') : t('boothGames.drawer.results.startTitle'))}">${running ? '⏹' : '▶'}</button>` +
`<button type="button" class="res-timer-btn ghost" data-timer-reset="${escapeHtml(gid)}" title="${escapeHtml(t('boothGames.drawer.results.resetTitle'))}">↺</button>` +
`</div></div>` +
(isMath
? `<label class="res-field res-score-field"><span>${escapeHtml(t('boothGames.drawer.results.scoreLabel'))} <em class="res-sec" data-score-hint="${escapeHtml(gid)}"></em></span>` +
  `<input type="text" data-res="score" data-gid="${escapeHtml(gid)}" inputmode="decimal" maxlength="8" placeholder="${escapeHtml(t('boothGames.drawer.results.scorePlaceholder'))}" value="${escapeHtml(v.score)}"></label>`
: '') +
`<label class="res-field wide"><span>${escapeHtml(t('boothGames.drawer.results.remarksLabel'))}</span>` +
`<input type="text" data-res="remarks" data-gid="${escapeHtml(gid)}" maxlength="200" placeholder="${escapeHtml(t('boothGames.drawer.results.remarksPlaceholder'))}" value="${escapeHtml(v.remarks)}"></label>` +
`</div>` +
(isMath ? `<div class="res-math-note">${escapeHtml(t('boothGames.drawer.results.mathNote'))}</div>` : '') +
(meta ? `<div class="res-meta">${meta}</div>` : '') +
`</div>`;
});
const stamps = Object.values(r.results || {}).map(x => x && x.updatedAt).filter(Boolean).sort();
const statusTxt = stamps.length
? `✓ ${escapeHtml(new Date(stamps[stamps.length - 1]).toLocaleString(dateLocale(), { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }))}`
: escapeHtml(t('boothGames.drawer.results.notRecorded'));
html +=
`<div class="res-save-bar">` +
`<span class="res-status">${statusTxt}</span>` +
`<span class="draft-chip${resDirty.has(rid) ? '' : ' hidden'}" data-res-dirty>${escapeHtml(t('boothGames.drawer.results.unsavedChip'))}</span>` +
`<button type="button" class="btn primary small" data-res-save>${escapeHtml(t('boothGames.drawer.results.saveBtn'))}</button>` +
`</div></div>`;
return html;
}
function bindResults(rid) {
const body = $('drawerBody');
body.querySelectorAll('[data-res]').forEach(inp => {
inp.addEventListener('input', () => {
resSetEdit(rid, inp.dataset.gid, inp.dataset.res, inp.value);
inp.classList.remove('invalid');
if (inp.dataset.res === 'time') resUpdateSecHint(inp.dataset.gid);
if (inp.dataset.res === 'score') resUpdateScoreHint(inp.dataset.gid);
});
});
body.querySelectorAll('[data-timer]').forEach(btn =>
btn.addEventListener('click', () => resTimerToggle(rid, btn.dataset.timer)));
body.querySelectorAll('[data-timer-reset]').forEach(btn =>
btn.addEventListener('click', () => resTimerReset(rid, btn.dataset.timerReset)));
body.querySelectorAll('[data-res-clear]').forEach(btn =>
btn.addEventListener('click', () => {
const gid = btn.dataset.resClear;
resTimers[resKey(rid, gid)] = { running:false, start:0, base:0 };
resEdits[rid] = resEdits[rid] || {};
resEdits[rid][gid] = { set:'', time:'', remarks:'', score:'' };
resDirty.add(rid);
resEnsureTick();
fillDrawer(rid);
}));
const save = body.querySelector('[data-res-save]');
if (save) save.addEventListener('click', saveResults);
body.querySelectorAll('[data-res="time"]').forEach(inp => resUpdateSecHint(inp.dataset.gid));
body.querySelectorAll('[data-res="score"]').forEach(inp => resUpdateScoreHint(inp.dataset.gid));
}
function resUpdateSecHint(gid) {
  const body = $('drawerBody');
  const inp = body.querySelector(`[data-res="time"][data-gid="${gid}"]`);
  const hint = body.querySelector(`[data-sec="${gid}"]`);
  if (!inp || !hint) return;
  const v = parseTimeSec(inp.value);
  hint.textContent = v == null ? '' : (isNaN(v) ? t('boothGames.drawer.results.formatWarn') : (Math.round(v * 10) / 10) + 's');
  hint.classList.toggle('bad', isNaN(v));
}
function resTimerToggle(rid, gid) {
  const k = resKey(rid, gid);
  const t = resTimers[k] = resTimers[k] || { running:false, start:0, base:0 };
  if (t.running) {
    t.base += Date.now() - t.start;
    t.running = false;
    resSetEdit(rid, gid, 'time', fmtTimeSec(t.base / 1000));
  } else {
    t.running = true;
    t.start = Date.now();
  }
  resEnsureTick();
  if (drawerRegId === rid) fillDrawer(rid);
}
function resTimerReset(rid, gid) {
  resTimers[resKey(rid, gid)] = { running:false, start:0, base:0 };
  resSetEdit(rid, gid, 'time', '');
  resEnsureTick();
  if (drawerRegId === rid) fillDrawer(rid);
}
function resEnsureTick() {
  const anyRunning = Object.values(resTimers).some(t => t.running);
  if (anyRunning && !resTickTimer) resTickTimer = setInterval(resTick, 100);
  if (!anyRunning && resTickTimer) { clearInterval(resTickTimer); resTickTimer = null; }
}

async function saveResults() {
const rid = drawerRegId;
if (!rid || !regs[rid]) return;
const r = regs[rid];
let stopped = false;
(r.selections || []).forEach(s => {
const t = resTimers[resKey(rid, s.gameId)];
if (t && t.running) {
t.base += Date.now() - t.start; t.running = false;
resSetEdit(rid, s.gameId, 'time', fmtTimeSec(t.base / 1000));
stopped = true;
}
});
resEnsureTick();
const seen = new Set(), updates = {}, nextLocal = { ...(r.results || {}) };
const now = new Date().toISOString();
const by = auth.currentUser?.email || '';
let badGid = null, badScoreGid = null;
(r.selections || []).forEach(s => {
const gid = s.gameId;
if (!gid || seen.has(gid)) return;
seen.add(gid);
const isMath = rtGameIsMath(gid);
const v = resVals(rid, gid);
const set = String(v.set || '').trim();
const time = String(v.time || '').trim();
const remarks = String(v.remarks || '').trim();
const scoreRaw = isMath ? String(v.score || '').trim() : '';
const sec = time ? parseTimeSec(time) : null;
if (time && isNaN(sec)) { badGid = badGid || gid; return; }
const scoreNum = scoreRaw ? parseScoreNum(scoreRaw) : null;
if (scoreRaw && (scoreNum == null || isNaN(scoreNum))) { badScoreGid = badScoreGid || gid; return; }
const path = `boothEvents/${currentEventId}/registrations/${rid}/results/${gid}`;
if (!set && !time && !remarks && !scoreRaw) {
updates[path] = null;
delete nextLocal[gid];
} else {
const obj = { set, time, remarks, updatedAt:now, updatedBy:by };
if (sec != null && !isNaN(sec)) obj.timeSec = Math.round(sec * 1000) / 1000;
if (isMath && scoreNum != null && !isNaN(scoreNum)) {
obj.score = scoreRaw;
obj.scoreNum = Math.round(scoreNum * 1000) / 1000;
}
updates[path] = obj;
nextLocal[gid] = obj;
}
});
if (badGid || badScoreGid) {
if (stopped) fillDrawer(rid);
const gid = badGid || badScoreGid;
const field = badGid ? 'time' : 'score';
const inp = $('drawerBody').querySelector(`[data-res="${field}"][data-gid="${gid}"]`);
if (inp) { inp.classList.add('invalid'); inp.focus(); }
showToast(badGid
? t('boothGames.drawer.results.errInvalidTime')
: t('boothGames.drawer.results.errInvalidScore'), 'error');
return;
}
if (!Object.keys(updates).length) { showToast(t('boothGames.drawer.results.nothingToSave'), 'info'); return; }
const prev = r.results;
const prevEdits = resEdits[rid];
r.results = nextLocal;
delete resEdits[rid];
resDirty.delete(rid);
const btn = $('drawerBody').querySelector('[data-res-save]');
if (btn) { btn.disabled = true; btn.textContent = t('boothGames.drawer.results.saving'); }
try {
await update(ref(db), updates);
showToast(t('boothGames.drawer.results.savedToast'), 'success');
if (drawerRegId === rid) fillDrawer(rid);
} catch (err) {
r.results = prev;
if (prevEdits) resEdits[rid] = prevEdits;
resDirty.add(rid);
showToast(errMsg(err), 'error');
if (drawerRegId === rid) fillDrawer(rid);
}
}
// ============================================
// DIAGNOSTIC TESTS (DT) + TRANSFER TO STUDENT RECORD
// ============================================
const DT_SUBJECTS = ['Math', 'Chinese (Trad)', 'Chinese (Simp)', 'English ERP', 'English EFL'];
const dtEdits = {};
const dtDirty = new Set();
const kcEdits = {};
function dtDrop(rid) { delete dtEdits[rid]; delete kcEdits[rid]; dtDirty.delete(rid); }
function kcVal(rid) { return kcEdits[rid] ?? regs[rid]?.kcNo ?? ''; }
function kcSetEdit(rid, value) {
  kcEdits[rid] = value;
  dtDirty.add(rid);
  if (drawerRegId === rid) $('drawerBody').querySelector('[data-dt-dirty]')?.classList.remove('hidden');
}
let bdt = { rid:null, centerId:'', match:null, students:[], busy:false };
let bdtCentersCache = null;
const bdtStudentsCache = {};

function dtSectionHtml(r, rid) {
  const ids = dtIds(rid);
  let html = `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.dt.sectionTitle'))}</h4>`;
  html += `<p class="hint res-hint">${escapeHtml(t('boothGames.drawer.dt.hint'))}</p>`;
  html += `<label class="res-field dt-kc-field"><span>${escapeHtml(t('boothGames.drawer.dt.kcLabel'))} <em class="rec-tag send">${escapeHtml(t('boothGames.drawer.dt.kcTag'))}</em></span>` +
    `<input type="text" data-dt-kc maxlength="30" placeholder="${escapeHtml(t('boothGames.drawer.dt.kcPlaceholder'))}" value="${escapeHtml(kcVal(rid))}"></label>`;
  ids.forEach(id => {
    const saved = dtSaved(rid)[id];
    if (saved && saved.transferredAt) {
      html += `<div class="dt-sent"><span>✅ ${escapeHtml(dtSubjectLabel(saved.subject))} · ${escapeHtml(saved.date || '')} · ${escapeHtml(saved.test || '')} · ${escapeHtml(saved.score || '')} · ${escapeHtml(saved.time || '')}</span><em>${escapeHtml(t('boothGames.drawer.dt.sentLabel'))}${saved.transferredStudentName ? ' → ' + escapeHtml(saved.transferredStudentName) : ''}</em></div>`;
      return;
    }
    const v = dtVals(rid, id);
    const opts = `<option value="">${escapeHtml(t('boothGames.drawer.dt.subjectPlaceholder'))}</option>` + DT_SUBJECTS.map(s => `<option value="${escapeHtml(s)}" ${s === v.subject ? 'selected' : ''}>${escapeHtml(dtSubjectLabel(s))}</option>`).join('');
    const f = (label, key, type, val, ph = '') =>
      `<label class="res-field"><span>${escapeHtml(label)}</span><input type="${type}" data-dt="${key}" data-dtid="${escapeHtml(id)}" value="${escapeHtml(val)}" placeholder="${escapeHtml(ph)}"></label>`;
    html += `<div class="dt-card">` +
      `<div class="dt-card-head"><select data-dt="subject" data-dtid="${escapeHtml(id)}">${opts}</select><button type="button" class="res-clear" data-dt-del="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.drawer.dt.removeTitle'))}">✕</button></div>` +
      `<div class="dt-grid">` +
      f(t('boothGames.drawer.dt.dateLabel'), 'date', 'date', v.date) +
      f(t('boothGames.drawer.dt.timeslotLabel'), 'DTtimeslot', 'time', v.DTtimeslot) +
      f(t('boothGames.drawer.dt.testLabel'), 'test', 'text', v.test, t('boothGames.drawer.dt.testPlaceholder')) +
      f(t('boothGames.drawer.dt.scoreLabel'), 'score', 'text', v.score, t('boothGames.drawer.dt.scorePlaceholder')) +
      f(t('boothGames.drawer.dt.timeLabel'), 'time', 'text', v.time, t('boothGames.drawer.dt.timePlaceholder')) +
      f(t('boothGames.drawer.dt.suggestedLabel'), 'suggestedStart', 'text', v.suggestedStart, t('boothGames.drawer.dt.suggestedPlaceholder')) +
      f(t('boothGames.drawer.dt.actualLabel'), 'actualStart', 'text', v.actualStart, t('boothGames.drawer.dt.actualPlaceholder')) +
      `</div></div>`;
  });
  if (!ids.length) html += `<p class="hint">${escapeHtml(t('boothGames.drawer.dt.noDts'))}</p>`;
  const pend = dtPending(rid).length;
  html += `<div class="res-save-bar"><span class="res-status">${pend ? escapeHtml(t('boothGames.drawer.dt.readyToSend', { count: pend })) : '—'}</span>` +
    `<span class="draft-chip${dtDirty.has(rid) ? '' : ' hidden'}" data-dt-dirty>${escapeHtml(t('boothGames.drawer.dt.unsavedChip'))}</span>` +
    `<button type="button" class="btn ghost small" data-dt-add>${escapeHtml(t('boothGames.drawer.dt.addDtBtn'))}</button>` +
    `<button type="button" class="btn primary small" data-dt-save>${escapeHtml(t('boothGames.drawer.dt.saveBtn'))}</button></div>`;
  html += `<button type="button" class="btn secondary small dt-send-btn" data-dt-send ${pend ? '' : 'disabled'}>${escapeHtml(pend ? t('boothGames.drawer.dt.sendBtnCount', { count: pend }) : t('boothGames.drawer.dt.sendBtn'))}</button>`;
  html += '</div>';
  return html;
}
function dtSaved(rid) { return regs[rid]?.diagnosticTests || {}; }
function dtIds(rid) {
  const ids = new Set(Object.keys(dtSaved(rid)));
  const ed = dtEdits[rid] || {};
  Object.keys(ed).forEach(id => { if (ed[id] === null) ids.delete(id); else ids.add(id); });
  return [...ids];
}
function dtVals(rid, id) {
  const s = dtSaved(rid)[id] || {};
  const e = (dtEdits[rid] || {})[id] || {};
  const pick = k => e[k] ?? s[k] ?? '';
  return {
    subject:pick('subject'), date:pick('date'), DTtimeslot:pick('DTtimeslot'),
    test:pick('test'), score:pick('score'), time:pick('time'),
    suggestedStart:pick('suggestedStart'), actualStart:pick('actualStart')
  };
}
function dtSetEdit(rid, id, field, value) {
  dtEdits[rid] = dtEdits[rid] || {};
  dtEdits[rid][id] = dtEdits[rid][id] || { ...dtVals(rid, id) };
  dtEdits[rid][id][field] = value;
  dtDirty.add(rid);
  if (drawerRegId === rid) $('drawerBody').querySelector('[data-dt-dirty]')?.classList.remove('hidden');
}
function dtPending(rid) {
  return Object.entries(dtSaved(rid)).filter(([, d]) => d && !d.transferredAt).map(([id, d]) => ({ id, ...d }));
}
function boothGradeToForm(g) {
  const s = String(g || '').toUpperCase();
  if (/^K[0-3]$/.test(s)) return s;
  const m = s.match(/^([PF])([1-6])$/);
  if (m) return String((m[1] === 'P' ? 0 : 6) + Number(m[2]));
  return s;
}
function splitBoothName(full) {
  const s = String(full || '').trim();
  const cn = (s.match(/[\u3400-\u9FFF\uF900-\uFAFF]+/g) || []).join('');
  const py = s.replace(/[\u3400-\u9FFF\uF900-\uFAFF]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { nameCn:cn, namePinyin:py };
}
function dtPhoneKey(p) { return String(p || '').replace(/\D/g, ''); }
function dtPhoneMatch(a, b) {
  const x = dtPhoneKey(a), y = dtPhoneKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.length >= 8 && y.length >= 8 && x.slice(-8) === y.slice(-8);
}
function bindDt(rid) {
  const body = $('drawerBody');
  const kc = body.querySelector('[data-dt-kc]');
  if (kc) kc.addEventListener('input', () => kcSetEdit(rid, kc.value));
  body.querySelectorAll('[data-dt]').forEach(inp => inp.addEventListener('input', () => {
    dtSetEdit(rid, inp.dataset.dtid, inp.dataset.dt, inp.value);
    inp.classList.remove('invalid');
  }));
  body.querySelectorAll('[data-dt-del]').forEach(b => b.addEventListener('click', () => {
    dtEdits[rid] = dtEdits[rid] || {};
    dtEdits[rid][b.dataset.dtDel] = null;
    dtDirty.add(rid);
    fillDrawer(rid);
  }));
  body.querySelector('[data-dt-add]')?.addEventListener('click', () => {
    const id = uid('dt');
    dtEdits[rid] = dtEdits[rid] || {};
    dtEdits[rid][id] = { subject:'', date:localDateStr(), DTtimeslot:'', test:'', score:'', time:'', suggestedStart:'', actualStart:'' };
    dtDirty.add(rid);
    fillDrawer(rid);
  });
  body.querySelector('[data-dt-save]')?.addEventListener('click', () => saveDts(rid));
  body.querySelector('[data-dt-send]')?.addEventListener('click', () => openBdtModal(rid));
}
async function saveDts(rid) {
  const r = regs[rid]; if (!r) return;
  const eid = currentEventId;
  const saved = dtSaved(rid);
  const ed = dtEdits[rid] || {};
  const ids = new Set([...Object.keys(saved), ...Object.keys(ed)]);
  const updates = {};
  const next = { ...saved };
  const now = new Date().toISOString();
  const by = auth.currentUser?.email || '';
  ids.forEach(id => {
    const path = `boothEvents/${eid}/registrations/${rid}/diagnosticTests/${id}`;
    if (ed[id] === null) { updates[path] = null; delete next[id]; return; }
    const v = dtVals(rid, id);
    const empty = !v.subject && !v.date && !v.test && !v.score && !v.time && !v.DTtimeslot && !v.suggestedStart && !v.actualStart;
    if (empty) { updates[path] = null; delete next[id]; return; }
    next[id] = { ...(saved[id] || {}), ...v, updatedAt:now, updatedBy:by };
    updates[path] = next[id];
  });
  const kcNo = String(kcVal(rid)).trim();
  const kcChanged = kcNo !== String(r.kcNo || '');
  if (kcChanged) updates[`boothEvents/${eid}/registrations/${rid}/kcNo`] = kcNo;
  if (!Object.keys(updates).length) return showToast(t('boothGames.drawer.dt.nothingToSave'), 'info');
  const prevAll = r.diagnosticTests;
  const prevEdits = dtEdits[rid];
  const prevKc = r.kcNo;
  const prevKcEdit = kcEdits[rid];
  r.diagnosticTests = next;
  if (kcChanged) r.kcNo = kcNo;
  delete dtEdits[rid];
  delete kcEdits[rid];
  dtDirty.delete(rid);
  const btn = $('drawerBody').querySelector('[data-dt-save]');
  if (btn) { btn.disabled = true; btn.textContent = '⏳'; }
  try {
    await update(ref(db), updates);
    showToast(kcChanged ? t('boothGames.drawer.dt.savedDtsKcToast') : t('boothGames.drawer.dt.savedDtsToast'), 'success');
    if (drawerRegId === rid) fillDrawer(rid);
  } catch (err) {
    r.diagnosticTests = prevAll;
    r.kcNo = prevKc;
    if (prevEdits) dtEdits[rid] = prevEdits;
    if (prevKcEdit !== undefined) kcEdits[rid] = prevKcEdit;
    dtDirty.add(rid);
    showToast(errMsg(err), 'error');
    if (drawerRegId === rid) fillDrawer(rid);
  }
}
function closeBdtModal() { $('bdtModal')?.classList.add('hidden'); bdt.rid = null; bdt.match = null; }
async function openBdtModal(rid) {
  const r = regs[rid]; if (!r) return;
  if (dtDirty.has(rid) || recDirty.has(rid)) return showToast(t('boothGames.drawer.dt.saveChangesFirst'), 'error');
  const pend = dtPending(rid);
  if (!pend.length) return showToast(t('boothGames.drawer.dt.noSavedDts'), 'error');
  if (pend.some(d => !d.subject || !d.date || !d.test || !d.score || !d.time)) {
    return showToast(t('boothGames.drawer.dt.fieldsRequired'), 'error');
  }
  bdt = { rid, centerId:'', match:null, students:[], busy:false };
  $('bdtSummary').innerHTML =
    `<div class="bdt-stu"><strong>${escapeHtml(r.studentName || '')}</strong><span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span><span>📞 ${escapeHtml(r.parentPhone || '—')}</span><span>${escapeHtml(t('boothGames.drawer.bdtModal.dtCount', { count: pend.length }))}</span></div>` +
    `<div class="bdt-kc-line"><span>${escapeHtml(t('boothGames.drawer.bdtModal.kcLine'))} ${r.kcNo ? `<code>${escapeHtml(r.kcNo)}</code>` : '—'}</span><span>${escapeHtml(t('boothGames.drawer.bdtModal.remarksStayBooth'))}</span></div>`;
  $('bdtList').innerHTML = pend.map(d =>
    `<div class="bdt-dt-row">${escapeHtml(dtSubjectLabel(d.subject))} · ${escapeHtml(d.date)}${d.DTtimeslot ? ' ' + escapeHtml(d.DTtimeslot) : ''} · ${escapeHtml(d.test)} · ${escapeHtml(d.score)} · ${escapeHtml(d.time)}${d.suggestedStart ? ' → ' + escapeHtml(d.suggestedStart) : ''}</div>`).join('');
  $('bdtModal').classList.remove('hidden');
  const sel = $('bdtCenter');
  sel.innerHTML = `<option value="">${escapeHtml(t('boothGames.drawer.bdtModal.loadingCenters'))}</option>`;
  try {
    if (!bdtCentersCache) {
      const meta = await getCentersMeta();
      bdtCentersCache = Object.entries(meta || {}).map(([id, c]) => ({ id, name: c?.name || id })).sort((a, b) => a.name.localeCompare(b.name));
    }
    sel.innerHTML = bdtCentersCache.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    const pref = sessionStorage.getItem('selectedCenter') || '';
    bdt.centerId = bdtCentersCache.some(c => c.id === pref) ? pref : (bdtCentersCache[0]?.id || '');
    sel.value = bdt.centerId;
    await bdtLoadStudents();
  } catch (err) {
    sel.innerHTML = `<option value="">${escapeHtml(t('boothGames.drawer.bdtModal.errorLoadingCenters'))}</option>`;
    showToast(errMsg(err), 'error');
  }
}
async function bdtLoadStudents() {
  const cid = bdt.centerId;
  const r = regs[bdt.rid];
  const box = $('bdtMatch');
  if (!cid || !r) { box.innerHTML = ''; return; }
  box.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.drawer.bdtModal.checkingPhone'))}</p>`;
  try {
    if (!bdtStudentsCache[cid]) {
      const snap = await get(ref(db, `centers/${cid}/students`));
      const list = [];
      snap.forEach(ch => list.push({ id:ch.key, ...ch.val() }));
      bdtStudentsCache[cid] = list;
    }
    bdt.students = bdtStudentsCache[cid];
    bdt.match = bdt.students.find(s =>
      dtPhoneMatch(s.phone?.mom, r.parentPhone) ||
      dtPhoneMatch(s.phone?.dad, r.parentPhone) ||
      dtPhoneMatch(s.phone?.own, r.parentPhone)) || null;
    renderBdtMatch();
  } catch (err) {
    box.innerHTML = `<p class="hint">${escapeHtml(errMsg(err))}</p>`;
  }
}
function renderBdtMatch() {
  const box = $('bdtMatch');
  const add = $('bdtAddBtn');
  const nw = $('bdtNewBtn');
  if (bdt.match) {
    const s = bdt.match;
    box.innerHTML = `<div class="bdt-match">${escapeHtml(t('boothGames.drawer.bdtModal.matchFound'))}<div class="bdt-match-name">${escapeHtml(s.nameCn || '')} ${escapeHtml(s.namePinyin || '')}</div><div class="bdt-match-meta">${escapeHtml(s.studentNumber || '—')} · ${escapeHtml(s.grade || '—')} · ${escapeHtml(s.overallStatus || '')}</div></div>`;
    add.classList.remove('hidden');
    add.disabled = false;
    add.textContent = t('boothGames.drawer.bdtModal.addBtn');
    nw.className = 'btn ghost';
    nw.textContent = t('boothGames.drawer.bdtModal.newBtnInstead');
  } else {
    box.innerHTML = `<div class="bdt-none">${escapeHtml(t('boothGames.drawer.bdtModal.noMatch'))}</div>`;
    add.classList.add('hidden');
    nw.className = 'btn primary';
    nw.textContent = t('boothGames.drawer.bdtModal.newBtnOpen');
  }
}
async function bdtAddToExisting() {
  const rid = bdt.rid, r = regs[rid], s = bdt.match, cid = bdt.centerId;
  if (!r || !s || !cid || bdt.busy) return;
  const eid = currentEventId;
  bdt.busy = true;
  const btn = $('bdtAddBtn');
  btn.disabled = true; btn.textContent = t('boothGames.drawer.bdtModal.adding');
  try {
    const snap = await get(ref(db, `centers/${cid}/students/${s.id}`));
    if (!snap.exists()) throw new Error(t('boothGames.drawer.bdtModal.studentNotFound'));
    const cur = snap.val();
    const arr = Array.isArray(cur.diagnosticTests) ? cur.diagnosticTests : Object.values(cur.diagnosticTests || {});
    const pend = dtPending(rid);
    const clean = pend.map(d => ({
      subject:d.subject || '', date:d.date || '', DTtimeslot:d.DTtimeslot || '',
      test:d.test || '', score:d.score || '', time:d.time || '',
      suggestedStart:d.suggestedStart || '', actualStart:d.actualStart || '',
      dtNote:'Booth DT 攤位診斷測試'
    }));
    const additions = clean.filter(d => !arr.some(x =>
      x && x.subject === d.subject && x.date === d.date && x.test === d.test && x.score === d.score && x.time === d.time));
    const boothKc = String(r.kcNo || '').trim();
    const passKc = boothKc && !String(cur.kcNo || '').trim();
    if (!additions.length && !passKc) {
      showToast(t('boothGames.drawer.bdtModal.alreadyOnRecord'), 'info');
      closeBdtModal();
      return;
    }
    const now = new Date().toISOString();
    const updates = {};
    if (additions.length) updates[`centers/${cid}/students/${s.id}/diagnosticTests`] = [...arr, ...additions];
    if (passKc) updates[`centers/${cid}/students/${s.id}/kcNo`] = boothKc;
    updates[`centers/${cid}/students/${s.id}/updatedAt`] = now;
    const nextLocal = { ...(r.diagnosticTests || {}) };
    const stampName = s.nameCn || s.namePinyin || '';
    pend.forEach(d => {
      const base = `boothEvents/${eid}/registrations/${rid}/diagnosticTests/${d.id}`;
      updates[`${base}/transferredAt`] = now;
      updates[`${base}/transferredStudentId`] = s.id;
      updates[`${base}/transferredCenterId`] = cid;
      updates[`${base}/transferredStudentName`] = stampName;
      nextLocal[d.id] = { ...(nextLocal[d.id] || {}), transferredAt:now, transferredStudentId:s.id, transferredCenterId:cid, transferredStudentName:stampName };
    });
    await update(ref(db), updates);
    r.diagnosticTests = nextLocal;
    delete bdtStudentsCache[cid];
    closeBdtModal();
    if (drawerRegId === rid) fillDrawer(rid);
    const toastKey = passKc ? 'boothGames.drawer.bdtModal.addedToastWithKc' : 'boothGames.drawer.bdtModal.addedToast';
    showToast(t(toastKey, { count: additions.length, name: stampName || t('boothGames.drawer.bdtModal.studentFallback') }), 'success', {
      label: t('boothGames.drawer.bdtModal.openAction'),
      fn: () => {
        sessionStorage.setItem('selectedCenter', cid);
        window.location.href = `student-form.html?id=${encodeURIComponent(s.id)}&returnUrl=booth-games.html`;
      }
    });
  } catch (err) {
    showToast(errMsg(err), 'error');
  } finally {
    bdt.busy = false;
    btn.disabled = false;
    btn.textContent = t('boothGames.drawer.bdtModal.addBtn');
  }
}
function bdtOpenNew() {
  const rid = bdt.rid, r = regs[rid], cid = bdt.centerId;
  if (!r || !cid) return;
  const pend = dtPending(rid);
  const { nameCn, namePinyin } = splitBoothName(r.studentName);
  const kcNo = String(kcEdits[rid] ?? r.kcNo ?? '').trim();
  const payload = {
    ts:Date.now(),
    centerId:cid,
    date:localDateStr(),
    kcNo,
    student:{
      nameCn:nameCn || r.studentName || '', namePinyin,
      grade:boothGradeToForm(r.grade), school:r.school || '',
      birthday:r.birthday || '', phone:r.parentPhone || '',
      kcNo
    },
    diagnosticTests:pend.map(d => ({
      subject:d.subject, date:d.date, DTtimeslot:d.DTtimeslot || '',
      test:d.test, score:d.score, time:d.time,
      suggestedStart:d.suggestedStart || '', actualStart:d.actualStart || ''
    }))
  };
  try {
    sessionStorage.setItem('boothDtHandoff', JSON.stringify(payload));
    sessionStorage.setItem('boothKcHandoff', JSON.stringify({ kcNo, ts:Date.now() }));
    sessionStorage.setItem('selectedCenter', cid);
  } catch {}
  window.location.href = 'student-form.html?returnUrl=booth-games.html';
}
(function buildBdtModal() {
  if (document.getElementById('bdtModal')) return;
  const m = document.createElement('div');
  m.id = 'bdtModal'; m.className = 'modal hidden';
  m.innerHTML =
    `<div class="modal-box mr-box">` +
    `<div class="mr-head"><h3>${escapeHtml(t('boothGames.drawer.bdtModal.title'))}</h3><button type="button" class="close-btn" id="bdtClose">✕</button></div>` +
    `<div class="mr-body">` +
    `<div id="bdtSummary"></div>` +
    `<div class="mr-field"><label>${escapeHtml(t('boothGames.drawer.bdtModal.centerLabel'))}</label><select id="bdtCenter"></select></div>` +
    `<div id="bdtMatch"></div>` +
    `<div class="mr-sec">${escapeHtml(t('boothGames.drawer.bdtModal.dtsToSend'))}</div>` +
    `<div id="bdtList"></div>` +
    `</div>` +
    `<div class="mr-foot"><button type="button" class="btn ghost" id="bdtCancel">${escapeHtml(t('boothGames.drawer.bdtModal.cancelBtn'))}</button><button type="button" class="btn ghost hidden" id="bdtAddBtn">${escapeHtml(t('boothGames.drawer.bdtModal.addBtn'))}</button><button type="button" class="btn primary" id="bdtNewBtn">${escapeHtml(t('boothGames.drawer.bdtModal.newBtn'))}</button></div>` +
    `</div>`;
  document.body.appendChild(m);
  m.addEventListener('click', e => { if (e.target === m) closeBdtModal(); });
  document.getElementById('bdtClose').addEventListener('click', closeBdtModal);
  document.getElementById('bdtCancel').addEventListener('click', closeBdtModal);
  document.getElementById('bdtCenter').addEventListener('change', e => { bdt.centerId = e.target.value; bdtLoadStudents(); });
  document.getElementById('bdtAddBtn').addEventListener('click', bdtAddToExisting);
  document.getElementById('bdtNewBtn').addEventListener('click', bdtOpenNew);
})();

// ============================================
// RECORD INPUTS — booth-only Remarks
// (KC No. lives at the top of the DT section)
// ============================================
const recEdits = {};
const recDirty = new Set();

function recDrop(rid) { delete recEdits[rid]; recDirty.delete(rid); }
function recVals(rid) {
  const r = regs[rid] || {};
  const e = recEdits[rid] || {};
  return { remarks: e.remarks ?? r.remarks ?? '' };
}
function recSetEdit(rid, field, value) {
  recEdits[rid] = recEdits[rid] || { ...recVals(rid) };
  recEdits[rid][field] = value;
  recDirty.add(rid);
  if (drawerRegId === rid) $('drawerBody').querySelector('[data-rec-dirty]')?.classList.remove('hidden');
}
function recSectionHtml(r, rid) {
  const v = recVals(rid);
  const status = r.recordUpdatedAt
    ? '✓ ' + escapeHtml(new Date(r.recordUpdatedAt).toLocaleString(dateLocale(), { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }))
    : '—';
  return `<div class="rec-grid">` +
    `<label class="res-field"><span>${escapeHtml(t('boothGames.drawer.rec.remarksLabel'))} <em class="rec-tag booth">${escapeHtml(t('boothGames.drawer.rec.boothOnlyTag'))}</em></span>` +
    `<textarea data-rec="remarks" rows="2" maxlength="300" placeholder="${escapeHtml(t('boothGames.drawer.rec.remarksPlaceholder'))}">${escapeHtml(v.remarks)}</textarea></label>` +
    `</div>` +
    `<div class="res-save-bar"><span class="res-status">${status}</span>` +
    `<span class="draft-chip${recDirty.has(rid) ? '' : ' hidden'}" data-rec-dirty>${escapeHtml(t('boothGames.drawer.rec.unsavedChip'))}</span>` +
    `<button type="button" class="btn primary small" data-rec-save>${escapeHtml(t('boothGames.drawer.rec.saveBtn'))}</button></div>`;
}
function bindRec(rid) {
  const body = $('drawerBody');
  body.querySelectorAll('[data-rec]').forEach(inp =>
    inp.addEventListener('input', () => recSetEdit(rid, inp.dataset.rec, inp.value)));
  body.querySelector('[data-rec-save]')?.addEventListener('click', () => saveRec(rid));
}
async function saveRec(rid) {
  const r = regs[rid]; if (!r) return;
  const remarks = String(recVals(rid).remarks || '').trim();
  if (remarks === String(r.remarks || '')) {
    return showToast(t('boothGames.drawer.rec.nothingToSave'), 'info');
  }
  const eid = currentEventId;
  const now = new Date().toISOString();
  const by = auth.currentUser?.email || '';
  const prev = { remarks:r.remarks, recordUpdatedAt:r.recordUpdatedAt, recordUpdatedBy:r.recordUpdatedBy };
  const prevEdits = recEdits[rid];
  r.remarks = remarks; r.recordUpdatedAt = now; r.recordUpdatedBy = by;
  delete recEdits[rid]; recDirty.delete(rid);
  const btn = $('drawerBody').querySelector('[data-rec-save]');
  if (btn) { btn.disabled = true; btn.textContent = '⏳'; }
  try {
    await update(ref(db, `boothEvents/${eid}/registrations/${rid}`), { remarks, recordUpdatedAt:now, recordUpdatedBy:by });
    showToast(t('boothGames.drawer.rec.savedToast'), 'success');
    if (drawerRegId === rid) fillDrawer(rid);
  } catch (err) {
    Object.assign(r, prev);
    if (prevEdits) recEdits[rid] = prevEdits;
    recDirty.add(rid);
    showToast(errMsg(err), 'error');
    if (drawerRegId === rid) fillDrawer(rid);
  }
}
// ============================================
// MANUAL REGISTRATION + ADD GAMES AFTER REGISTRATION
// ============================================
let agPick = { rid:null, sel:{}, override:false };
let mrPick = { sel:{}, override:false };
let mrState = { apps:{ wechat:false, whatsapp:false }, current:'no', interests:new Set() };

async function claimSlotCount(eid, gid, sid, cap) {
  const res = await runTransaction(
    ref(db, `boothEvents/${eid}/counts/${gid}/${sid}`),
    cur => {
      const n = Number(cur) || 0;
      if (cap && n >= cap) return;
      return n + 1;
    },
    { applyLocally:false }
  );
  return res.committed;
}
async function releaseClaims(eid, done) {
  for (const { gid, sid } of done) {
    try { await bumpSlotCount(eid, gid, sid, -1); }
    catch (e) { console.error('Seat release failed:', e); }
  }
}
async function claimSeq(eid) {
  const res = await runTransaction(
    ref(db, `boothEvents/${eid}/seq`),
    cur => { const n = Number(cur) || 0; if (n >= 999) return; return n + 1; },
    { applyLocally:false }
  );
  return res.committed ? Number(res.snapshot.val()) : null;
}
function pickerConflicts(pick, existing) {
  const items = [];
  (existing || []).forEach(s => {
    if (s && s.start) items.push({ label:(games[s.gameId]?.emoji || '🎮') + ' ' + (s.gameName || games[s.gameId]?.name || ''), s });
  });
  Object.entries(pick.sel).forEach(([gid, sid]) => {
    const s = games[gid]?.slots?.[sid];
    if (s) items.push({ label:(games[gid]?.emoji || '🎮') + ' ' + (games[gid]?.name || games[gid]?.nameCn || ''), s });
  });
  const out = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (slotsOverlap(items[i].s, items[j].s)) out.push(items[i].label + ' ↔ ' + items[j].label);
  return out;
}
function renderPicker(wrap, pick, grade, existing, mode) {
  if (!wrap) return;
  const bookedByGid = {};
  (existing || []).forEach(s => { if (s) bookedByGid[s.gameId] = s; });
  const entries = Object.entries(games);
  let html = `<label class="pick-override"><input type="checkbox" data-pick-override ${pick.override ? 'checked' : ''}> ${escapeHtml(t('boothGames.picker.overrideLabel'))}</label>`;
  if (!entries.length) html += `<p class="hint">${escapeHtml(t('boothGames.picker.noGames'))}</p>`;
  entries.forEach(([gid, g]) => {
    const c = g.color || PALETTE[0];
    const eligible = !grade || gradeInRange(grade, g.minGrade, g.maxGrade);
    const booked = bookedByGid[gid];
    const locked = (!eligible && !pick.override) || !!booked;
    const slots = Object.entries(g.slots || {}).sort((a, b) =>
      String(a[1].date || '').localeCompare(String(b[1].date || '')) || String(a[1].start).localeCompare(String(b[1].start)));
    let note = '';
    if (booked) note = `<span class="pick-booked">${escapeHtml(t('boothGames.picker.booked', { slot: slotFullLabel(booked) }))}</span>`;
    else if (!eligible) note = `<span class="pick-lock">${escapeHtml(t('boothGames.picker.lockRange', { range: rangeLabel(g.minGrade, g.maxGrade) }))}</span>`;
    const rows = slots.map(([sid, s]) => {
      const cap = Number(s.capacity) || 0;
      const used = Number(counts[gid]?.[sid]) || 0;
      const left = Math.max(0, cap - used);
      const selected = pick.sel[gid] === sid;
      const full = left <= 0 && !selected;
      const dis = locked || full;
      const seats = full ? `<span class="full-badge">${escapeHtml(t('boothGames.picker.fullBadge'))}</span>`
        : left <= 3 ? `<span class="ps-low">${escapeHtml(t('boothGames.picker.seatsLeft', { count: left }))}</span>`
        : `<span>${escapeHtml(t('boothGames.picker.seatsLeft', { count: left }))}</span>`;
      return `<button type="button" class="pick-slot${selected ? ' selected' : ''}" data-pick-slot="${escapeHtml(gid)}|${escapeHtml(sid)}" ${dis ? 'disabled' : ''}>` +
        `<span class="ps-time">🎟 ${escapeHtml(fmtDateShort(s.date))} · ${escapeHtml(slotLabel(s))}</span>` +
        `<span class="ps-seats">${seats}</span><span class="ps-radio">${selected ? '✓' : ''}</span></button>`;
    }).join('');
    html += `<div class="pick-game${locked ? ' locked' : ''}" style="--gc:${c}">` +
      `<div class="pick-head"><span class="pick-emoji">${g.emoji || '🎮'}</span>` +
      `<div class="pick-names"><div class="pick-en">${escapeHtml(g.name || '')}</div><div class="pick-cn">${escapeHtml(g.nameCn || '')}</div></div>` +
      `<span class="range-chip">${escapeHtml(rangeLabel(g.minGrade, g.maxGrade))}</span></div>` +
      (note ? `<div class="pick-note">${note}</div>` : '') +
      `<div class="pick-slots">${rows || `<p class="hint">${escapeHtml(t('boothGames.picker.noSlots'))}</p>`}</div></div>`;
  });
  const conflicts = pickerConflicts(pick, mode === 'add' ? existing : []);
  if (conflicts.length) html += `<div class="pick-warn">${escapeHtml(t('boothGames.picker.conflictHeader'))}<br>${conflicts.map(c => escapeHtml(c)).join('<br>')}<br>${escapeHtml(t('boothGames.picker.conflictHint'))}</div>`;
  wrap.innerHTML = html;
  wrap.querySelector('[data-pick-override]')?.addEventListener('change', e => {
    pick.override = e.target.checked;
    renderPicker(wrap, pick, grade, existing, mode);
  });
  wrap.querySelectorAll('[data-pick-slot]').forEach(btn => btn.addEventListener('click', () => {
    const [gid, sid] = btn.dataset.pickSlot.split('|');
    if (pick.sel[gid] === sid) delete pick.sel[gid]; else pick.sel[gid] = sid;
    renderPicker(wrap, pick, grade, existing, mode);
  }));
}
function refreshPickers() {
  const ag = $('agModal'), mr = $('mrModal');
  if (ag && !ag.classList.contains('hidden')) {
    const r = regs[agPick.rid];
    if (!r || creatingNew) { closeAgModal(); return; }
    renderPicker($('agPicker'), agPick, r.grade, r.selections || [], 'add');
  }
  if (mr && !mr.classList.contains('hidden')) {
    if (!currentEventId || creatingNew) { closeMrModal(); return; }
    renderPicker($('mrPicker'), mrPick, $('mrGrade').value, [], 'manual');
  }
}
function closeTopModal() {
  const bdt = $('bdtModal'), ag = $('agModal'), mr = $('mrModal');
  if (bdt && !bdt.classList.contains('hidden')) { closeBdtModal(); return true; }
  if (ag && !ag.classList.contains('hidden')) { closeAgModal(); return true; }
  if (mr && !mr.classList.contains('hidden')) { closeMrModal(); return true; }
  return false;
}
function closeAgModal() { $('agModal')?.classList.add('hidden'); agPick = { rid:null, sel:{}, override:false }; }
function closeMrModal() { $('mrModal')?.classList.add('hidden'); }

function bindDrawerGames(rid) {
  const body = $('drawerBody');
  body.querySelectorAll('[data-rm-game]').forEach(btn =>
    btn.addEventListener('click', () => removeStudentGame(rid, Number(btn.dataset.rmGame))));
  const add = body.querySelector('#dwAddGameBtn');
  if (add) add.addEventListener('click', () => openAddGameModal(rid));
}
function openAddGameModal(rid) {
  const r = regs[rid]; if (!r) return;
  agPick = { rid, sel:{}, override:false };
  $('agTitle').innerHTML = `${escapeHtml(t('boothGames.addGameModal.titlePrefix'))} ${escapeHtml(r.studentName || '')} <span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span>`;
  renderPicker($('agPicker'), agPick, r.grade, r.selections || [], 'add');
  const btn = $('agSave'); btn.disabled = false; btn.textContent = t('boothGames.addGameModal.saveBtn');
  $('agModal').classList.remove('hidden');
}
async function commitAddGames() {
  const rid = agPick.rid;
  const r = regs[rid];
  if (!rid || !r) { closeAgModal(); return; }
  const eid = currentEventId;
  const list = Object.entries(agPick.sel)
    .map(([gid, sid]) => ({ gid, sid, g:games[gid], s:games[gid]?.slots?.[sid] }))
    .filter(x => x.g && x.s);
  if (!list.length) return showToast(t('boothGames.addGameModal.pickRequired'), 'error');
  if (!agPick.override) {
    const bad = list.find(x => !gradeInRange(r.grade, x.g.minGrade, x.g.maxGrade));
    if (bad) return showToast(t('boothGames.addGameModal.gradeNotEligible', { game: gameDisplay(bad.g), grade: r.grade }), 'error');
  }
  if (pickerConflicts(agPick, r.selections || []).length) return showToast(t('boothGames.addGameModal.overlapError'), 'error');
  const btn = $('agSave'); btn.disabled = true; btn.textContent = t('boothGames.addGameModal.addingBtn');
  const done = [];
  const prevSels = JSON.parse(JSON.stringify(r.selections || []));
  try {
    for (const { gid, sid, g, s } of list) {
      const ok = await claimSlotCount(eid, gid, sid, Number(s.capacity) || 0);
      if (!ok) {
        await releaseClaims(eid, done);
        showToast(t('boothGames.addGameModal.slotJustFilled', { game: gameDisplay(g), slot: slotFullLabel(s) }), 'error');
        refreshPickers();
        return;
      }
      done.push({ gid, sid });
    }
    const newSels = list.map(({ gid, sid, g, s }) => ({
      gameId:gid, slotId:sid, gameName:g.name || g.nameCn || '', date:s.date || '', start:s.start, end:s.end
    }));
    r.selections = [...prevSels, ...newSels];
    done.forEach(({ gid, sid }) => applyLocalCount(gid, sid, +1));
    renderAll();
    if (drawerRegId === rid) fillDrawer(rid);
    await runTransaction(
      ref(db, `boothEvents/${eid}/registrations/${rid}/selections`),
      cur => {
        const arr = Array.isArray(cur) ? cur : [];
        const have = new Set(arr.map(s => s && s.gameId));
        newSels.forEach(s => { if (!have.has(s.gameId)) arr.push(s); });
        return arr;
      },
      { applyLocally:false }
    );
    closeAgModal();
    showToast(t('boothGames.addGameModal.addedToast', { count: done.length, name: r.studentName || '' }), 'success');
  } catch (err) {
    r.selections = prevSels;
    done.forEach(({ gid, sid }) => applyLocalCount(gid, sid, -1));
    await releaseClaims(eid, done);
    renderAll();
    if (drawerRegId === rid) fillDrawer(rid);
    showToast(errMsg(err), 'error');
  } finally {
    btn.disabled = false; btn.textContent = t('boothGames.addGameModal.saveBtn');
  }
}
async function removeStudentGame(rid, idx) {
  const r = regs[rid];
  const sel = r?.selections?.[idx];
  if (!r || !sel) return;
  const eid = currentEventId;
  const g = games[sel.gameId];
  const label = `${g?.emoji || '🎮'} ${sel.gameName || g?.name || ''} · ${slotFullLabel(sel)}`;
  if (!confirm(t('boothGames.addGameModal.removeConfirm', { label, name: r.studentName || '' }))) return;
  const prevSels = JSON.parse(JSON.stringify(r.selections || []));
  const prevResult = r.results?.[sel.gameId] ? JSON.parse(JSON.stringify(r.results[sel.gameId])) : null;
  const nextSels = prevSels.filter((_, i) => i !== idx);
  r.selections = nextSels;
  if (r.results) delete r.results[sel.gameId];
  const tk = resKey(rid, sel.gameId);
  if (resTimers[tk]) { delete resTimers[tk]; resEnsureTick(); }
  if (resEdits[rid]) delete resEdits[rid][sel.gameId];
  applyLocalCount(sel.gameId, sel.slotId, -1);
  renderAll();
  if (drawerRegId === rid) fillDrawer(rid);
  const updates = {};
  updates[`boothEvents/${eid}/registrations/${rid}/selections`] = nextSels.length ? nextSels : null;
  updates[`boothEvents/${eid}/registrations/${rid}/results/${sel.gameId}`] = null;
  try {
    await update(ref(db), updates);
    try { await bumpSlotCount(eid, sel.gameId, sel.slotId, -1); } catch (e) { console.error('Seat release failed:', e); }
    showToast(t('boothGames.addGameModal.removedToast'), 'info', {
      label: t('boothGames.addGameModal.undoLabel'),
      fn: async () => {
        const cap = Number(games[sel.gameId]?.slots?.[sel.slotId]?.capacity) || 0;
        let ok = false;
        try { ok = await claimSlotCount(eid, sel.gameId, sel.slotId, cap); } catch {}
        if (!ok) return showToast(t('boothGames.addGameModal.slotFullRestore'), 'error');
        const cur = regs[rid];
        if (!cur) {
          try { await bumpSlotCount(eid, sel.gameId, sel.slotId, -1); } catch {}
          return showToast(t('boothGames.addGameModal.regNotExist'), 'error');
        }
        const arr = [...(cur.selections || [])];
        if (!arr.some(s => s && s.gameId === sel.gameId)) arr.splice(Math.min(idx, arr.length), 0, sel);
        const up = {};
        up[`boothEvents/${eid}/registrations/${rid}/selections`] = arr;
        if (prevResult) up[`boothEvents/${eid}/registrations/${rid}/results/${sel.gameId}`] = prevResult;
        try {
          await update(ref(db), up);
          cur.selections = arr;
          if (prevResult) { cur.results = cur.results || {}; cur.results[sel.gameId] = prevResult; }
          applyLocalCount(sel.gameId, sel.slotId, +1);
          renderAll();
          if (drawerRegId === rid) fillDrawer(rid);
          showToast(t('boothGames.addGameModal.restoredToast'), 'success');
        } catch (err) {
          try { await bumpSlotCount(eid, sel.gameId, sel.slotId, -1); } catch {}
          showToast(errMsg(err), 'error');
        }
      }
    });
  } catch (err) {
    r.selections = prevSels;
    if (prevResult) { r.results = r.results || {}; r.results[sel.gameId] = prevResult; }
    applyLocalCount(sel.gameId, sel.slotId, +1);
    renderAll();
    if (drawerRegId === rid) fillDrawer(rid);
    showToast(errMsg(err), 'error');
  }
}
function openManualModal() {
  if (!currentEventId || creatingNew) return showToast(t('boothGames.manualModal.selectEventFirst'), 'error');
  mrState = { apps:{ wechat:false, whatsapp:false }, current:'no', interests:new Set() };
  mrPick = { sel:{}, override:false };
  ['mrName','mrSchool','mrBirth','mrPhone','mrWeChatId','mrCenter','mrSubjects','mrRemarks'].forEach(id => { $(id).value = ''; $(id).classList.remove('invalid'); });
  $('mrGrade').value = '';
  $('mrGrade').classList.remove('invalid');
  $('mrBirth').max = localDateStr();
  $('mrAgeHint').textContent = t('boothGames.manualModal.ageAutoHint');
  $('mrAgeHint').classList.remove('has-age');
  syncMrToggles();
  renderMrInterests();
  renderPicker($('mrPicker'), mrPick, '', [], 'manual');
  const btn = $('mrSave'); btn.disabled = false; btn.textContent = t('boothGames.manualModal.saveBtn');
  $('mrModal').classList.remove('hidden');
  setTimeout(() => $('mrName').focus(), 60);
}
function syncMrToggles() {
  $('mrAppWeChat').classList.toggle('selected', mrState.apps.wechat);
  $('mrAppWhatsApp').classList.toggle('selected', mrState.apps.whatsapp);
  $('mrWeChatWrap').classList.toggle('hidden', !mrState.apps.wechat);
  $('mrCurYes').classList.toggle('selected', mrState.current === 'yes');
  $('mrCurNo').classList.toggle('selected', mrState.current === 'no');
  $('mrCurDetails').classList.toggle('hidden', mrState.current !== 'yes');
}
function renderMrInterests() {
  const wrap = $('mrInterests');
  wrap.innerHTML = INTERESTS.map(o =>
    `<button type="button" class="mr-chip${mrState.interests.has(o.id) ? ' selected' : ''}" data-mr-int="${o.id}" title="${escapeHtml(isZh() ? o.en : o.cn)}">${escapeHtml(isZh() ? o.cn : o.en)}</button>`).join('');
  wrap.querySelectorAll('[data-mr-int]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.mrInt;
    const o = INTERESTS.find(x => x.id === id);
    if (o?.exclusive) {
      if (mrState.interests.has(id)) mrState.interests.delete(id);
      else { mrState.interests.clear(); mrState.interests.add(id); }
    } else {
      INTERESTS.filter(x => x.exclusive).forEach(x => mrState.interests.delete(x.id));
      if (mrState.interests.has(id)) mrState.interests.delete(id); else mrState.interests.add(id);
    }
    renderMrInterests();
  }));
}
async function commitManualReg() {
  if (!currentEventId || creatingNew) return;
  const eid = currentEventId;
  const name = $('mrName').value.trim();
  const grade = $('mrGrade').value;
  const birth = $('mrBirth').value;
  const phone = $('mrPhone').value.trim();
  if (!name) { $('mrName').classList.add('invalid'); $('mrName').focus(); return showToast(t('boothGames.manualModal.errName'), 'error'); }
  if (!grade) { $('mrGrade').classList.add('invalid'); return showToast(t('boothGames.manualModal.errGrade'), 'error'); }
  if (birth && !calcAge(birth)) { $('mrBirth').classList.add('invalid'); return showToast(t('boothGames.manualModal.errBirthday'), 'error'); }
  if (phone && !validPhone(phone)) { $('mrPhone').classList.add('invalid'); return showToast(t('boothGames.manualModal.errPhone'), 'error'); }
  if (mrState.current === 'yes') {
    if (!$('mrCenter').value.trim()) { $('mrCenter').classList.add('invalid'); return showToast(t('boothGames.manualModal.errCenter'), 'error'); }
    if (!$('mrSubjects').value.trim()) { $('mrSubjects').classList.add('invalid'); return showToast(t('boothGames.manualModal.errSubjects'), 'error'); }
  }
  const list = Object.entries(mrPick.sel)
    .map(([gid, sid]) => ({ gid, sid, g:games[gid], s:games[gid]?.slots?.[sid] }))
    .filter(x => x.g && x.s);
  if (!mrPick.override) {
    const bad = list.find(x => !gradeInRange(grade, x.g.minGrade, x.g.maxGrade));
    if (bad) return showToast(t('boothGames.manualModal.errGradeRange', { game: gameDisplay(bad.g), grade }), 'error');
  }
  if (pickerConflicts(mrPick, []).length) return showToast(t('boothGames.manualModal.errOverlap'), 'error');
  const btn = $('mrSave'); btn.disabled = true; btn.textContent = t('boothGames.manualModal.registeringBtn');
  const done = [];
  let newId = null;
  try {
    for (const { gid, sid, g, s } of list) {
      const ok = await claimSlotCount(eid, gid, sid, Number(s.capacity) || 0);
      if (!ok) {
        await releaseClaims(eid, done);
        showToast(t('boothGames.manualModal.errSlotFull', { game: gameDisplay(g), slot: slotFullLabel(s) }), 'error');
        refreshPickers();
        return;
      }
      done.push({ gid, sid });
    }
    const seq = await claimSeq(eid);
    if (!seq) {
      await releaseClaims(eid, done);
      showToast(t('boothGames.manualModal.errLimit'), 'error');
      return;
    }
    const a = birth ? calcAge(birth) : null;
    const reg = {
      seq, code:'BG-' + randomCode(6),
      studentName:name, grade,
      school:$('mrSchool').value.trim(),
      birthday:birth || '',
      ageYears:a ? a.years : null, ageMonths:a ? a.months : null,
      parentPhone:normalizePhone(phone),
      contactApps:{ wechat:!!mrState.apps.wechat, whatsapp:!!mrState.apps.whatsapp },
      wechatId:mrState.apps.wechat ? $('mrWeChatId').value.trim() : '',
      isCurrentStudent:mrState.current,
      currentCenter:mrState.current === 'yes' ? $('mrCenter').value.trim() : '',
      currentSubjects:mrState.current === 'yes' ? $('mrSubjects').value.trim() : '',
      interests:[...mrState.interests],
      selections:list.map(({ gid, sid, g, s }) => ({
        gameId:gid, slotId:sid, gameName:g.name || g.nameCn || '', date:s.date || '', start:s.start, end:s.end
      })),
      remarks:$('mrRemarks').value.trim(),
      status:'registered', submittedAt:new Date().toISOString(),
      source:'manual', createdBy:auth.currentUser?.email || ''
    };
    newId = uid('r');
    regs[newId] = reg;
    done.forEach(({ gid, sid }) => applyLocalCount(gid, sid, +1));
    renderAll();
    await update(ref(db), { [`boothEvents/${eid}/registrations/${newId}`]: reg });
    closeMrModal();
    showToast(t('boothGames.manualModal.registeredToast', { name, id: regIdLabel(seq) }), 'success');
    switchTab('regs');
    openDrawer(newId);
  } catch (err) {
    if (newId) delete regs[newId];
    done.forEach(({ gid, sid }) => applyLocalCount(gid, sid, -1));
    await releaseClaims(eid, done);
    renderAll();
    showToast(errMsg(err), 'error');
  } finally {
    btn.disabled = false; btn.textContent = t('boothGames.manualModal.saveBtn');
  }
}
(function buildManualModals() {
  if (document.getElementById('mrModal')) return;
  const gradeOpts = `<option value="">${escapeHtml(t('boothGames.manualModal.gradePlaceholder'))}</option>` + GRADES.map(g => `<option value="${g}">${escapeHtml(gradeLabel(g, lang()))}</option>`).join('');
  const optTag = `<span class="mr-opt">${escapeHtml(t('boothGames.manualModal.optionalTag'))}</span>`;
  const mr = document.createElement('div');
  mr.id = 'mrModal'; mr.className = 'modal hidden';
  mr.innerHTML =
    `<div class="modal-box mr-box">` +
    `<div class="mr-head"><h3>${escapeHtml(t('boothGames.manualModal.title'))}</h3><button type="button" class="close-btn" id="mrClose">✕</button></div>` +
    `<div class="mr-body">` +
    `<p class="hint">${escapeHtml(t('boothGames.manualModal.hint'))}</p>` +
    `<div class="mr-grid">` +
    `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.manualModal.nameLabel'))}</label><input id="mrName" type="text" maxlength="60" placeholder="${escapeHtml(t('boothGames.manualModal.namePlaceholder'))}"></div>` +
    `<div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.gradeLabel'))}</label><select id="mrGrade">${gradeOpts}</select></div>` +
    `<div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.birthdayLabel'))} ${optTag}</label><input id="mrBirth" type="date"><span class="mr-sub" id="mrAgeHint">${escapeHtml(t('boothGames.manualModal.ageAutoHint'))}</span></div>` +
    `<div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.schoolLabel'))} ${optTag}</label><input id="mrSchool" type="text" maxlength="80"></div>` +
    `<div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.phoneLabel'))} ${optTag}</label><input id="mrPhone" type="tel" maxlength="20" placeholder="${escapeHtml(t('boothGames.manualModal.phonePlaceholder'))}"></div>` +
    `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.manualModal.appsLabel'))}</label><div class="mr-chips"><button type="button" class="mr-chip" id="mrAppWeChat">${escapeHtml(t('boothGames.manualModal.wechat'))}</button><button type="button" class="mr-chip" id="mrAppWhatsApp">${escapeHtml(t('boothGames.manualModal.whatsapp'))}</button></div></div>` +
    `<div class="mr-field span2 hidden" id="mrWeChatWrap"><label>${escapeHtml(t('boothGames.manualModal.wechatIdLabel'))}</label><input id="mrWeChatId" type="text" maxlength="60"></div>` +
    `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.manualModal.currentQuestion'))}</label><div class="mr-chips"><button type="button" class="mr-chip" id="mrCurYes">${escapeHtml(t('boothGames.manualModal.yes'))}</button><button type="button" class="mr-chip" id="mrCurNo">${escapeHtml(t('boothGames.manualModal.no'))}</button></div></div>` +
    `<div class="mr-field span2 hidden" id="mrCurDetails"><div class="mr-grid inner"><div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.centerLabel'))}</label><input id="mrCenter" type="text" maxlength="60"></div><div class="mr-field"><label>${escapeHtml(t('boothGames.manualModal.subjectsLabel'))}</label><input id="mrSubjects" type="text" maxlength="60"></div></div></div>` +
    `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.manualModal.interestsLabel'))} ${optTag}</label><div class="mr-chips" id="mrInterests"></div></div>` +
    `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.manualModal.remarksLabel'))} ${optTag}</label><textarea id="mrRemarks" rows="2" maxlength="300"></textarea></div>` +
    `</div>` +
    `<div class="mr-sec">${escapeHtml(t('boothGames.manualModal.gamesSecTitle'))} <span class="mr-opt">${escapeHtml(t('boothGames.manualModal.gamesSecOpt'))}</span></div>` +
    `<div id="mrPicker"></div>` +
    `</div>` +
    `<div class="mr-foot"><button type="button" class="btn ghost" id="mrCancel">${escapeHtml(t('boothGames.manualModal.cancelBtn'))}</button><button type="button" class="btn primary" id="mrSave">${escapeHtml(t('boothGames.manualModal.saveBtn'))}</button></div>` +
    `</div>`;
  document.body.appendChild(mr);
  const ag = document.createElement('div');
  ag.id = 'agModal'; ag.className = 'modal hidden';
  ag.innerHTML =
    `<div class="modal-box mr-box">` +
    `<div class="mr-head"><h3 id="agTitle">${escapeHtml(t('boothGames.addGameModal.defaultTitle'))}</h3><button type="button" class="close-btn" id="agClose">✕</button></div>` +
    `<div class="mr-body"><p class="hint">${escapeHtml(t('boothGames.addGameModal.hint'))}</p><div id="agPicker"></div></div>` +
    `<div class="mr-foot"><button type="button" class="btn ghost" id="agCancel">${escapeHtml(t('boothGames.addGameModal.cancelBtn'))}</button><button type="button" class="btn primary" id="agSave">${escapeHtml(t('boothGames.addGameModal.saveBtn'))}</button></div>` +
    `</div>`;
  document.body.appendChild(ag);
  mr.addEventListener('click', e => { if (e.target === mr) closeMrModal(); });
  ag.addEventListener('click', e => { if (e.target === ag) closeAgModal(); });
  $('mrClose').addEventListener('click', closeMrModal);
  $('mrCancel').addEventListener('click', closeMrModal);
  $('agClose').addEventListener('click', closeAgModal);
  $('agCancel').addEventListener('click', closeAgModal);
  $('mrSave').addEventListener('click', commitManualReg);
  $('agSave').addEventListener('click', commitAddGames);
  $('mrAppWeChat').addEventListener('click', () => { mrState.apps.wechat = !mrState.apps.wechat; syncMrToggles(); });
  $('mrAppWhatsApp').addEventListener('click', () => { mrState.apps.whatsapp = !mrState.apps.whatsapp; syncMrToggles(); });
  $('mrCurYes').addEventListener('click', () => { mrState.current = 'yes'; syncMrToggles(); });
  $('mrCurNo').addEventListener('click', () => { mrState.current = 'no'; syncMrToggles(); });
  $('mrGrade').addEventListener('change', () => {
    $('mrGrade').classList.remove('invalid');
    renderPicker($('mrPicker'), mrPick, $('mrGrade').value, [], 'manual');
  });
  $('mrBirth').addEventListener('input', () => {
    $('mrBirth').classList.remove('invalid');
    const a = calcAge($('mrBirth').value);
    $('mrAgeHint').textContent = a ? `🎂 ${t('boothGames.drawer.info.ageFull', { years: a.years, months: a.months })}` : t('boothGames.manualModal.ageAutoHint');
    $('mrAgeHint').classList.toggle('has-age', !!a);
  });
  ['mrName','mrPhone','mrCenter','mrSubjects'].forEach(id => $(id).addEventListener('input', () => $(id).classList.remove('invalid')));
  const exportBtn = document.getElementById('exportRegsBtn');
  if (exportBtn && !document.getElementById('addStudentBtn')) {
    const b = document.createElement('button');
    b.id = 'addStudentBtn'; b.type = 'button'; b.className = 'btn primary';
    b.textContent = t('boothGames.regs.addStudentBtn');
    b.addEventListener('click', openManualModal);
    exportBtn.insertAdjacentElement('beforebegin', b);
  }
})();

// ============================================
// EXCEL EXPORT
// ============================================
function exportExcel(ids) {
  if (typeof XLSX === 'undefined') return showToast(t('boothGames.export.xlsxNotLoaded'), 'error');
  const list = (ids || Object.keys(regs)).map(id => regs[id]).filter(Boolean)
    .sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')));
  if (!list.length) return showToast(t('boothGames.export.noRegs'), 'error');
  const wb = XLSX.utils.book_new();
  const rows = list.map(r => ({
    [t('boothGames.export.colId')]: regIdLabel(r.seq),
    [t('boothGames.export.colCode')]: r.code || '',
    [t('boothGames.export.colStudent')]: r.studentName || '',
    [t('boothGames.export.colGrade')]: r.grade || '',
    [t('boothGames.export.colSchool')]: r.school || '',
    [t('boothGames.export.colBirthday')]: r.birthday || '',
    [t('boothGames.export.colAge')]: r.ageYears ?? '',
    [t('boothGames.export.colPhone')]: r.parentPhone || '',
    [t('boothGames.export.colWeChat')]: r.contactApps?.wechat ? 'Y' : '',
    [t('boothGames.export.colWhatsApp')]: r.contactApps?.whatsapp ? 'Y' : '',
    [t('boothGames.export.colWeChatId')]: r.wechatId || '',
    [t('boothGames.export.colCurrentStudent')]: r.isCurrentStudent === 'yes' ? t('boothGames.export.yes') : t('boothGames.export.no'),
    [t('boothGames.export.colCenter')]: r.currentCenter || '',
    [t('boothGames.export.colCurrentSubjects')]: r.currentSubjects || '',
    [t('boothGames.export.colInterested')]: normalizeInterests(r.interests).map(i => interestLabel(i, lang())).join('; '),
    [t('boothGames.export.colGamesSlots')]: (r.selections || []).map(s => `${s.gameName || games[s.gameId]?.name || ''} ${slotFullLabel(s)}`).join('; '),
    [t('boothGames.export.colStatus')]: r.status || 'registered',
    [t('boothGames.export.colSubmitted')]: r.submittedAt || '',
    [t('boothGames.export.colRemarks')]: r.remarks || ''
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch:8 },{ wch:12 },{ wch:20 },{ wch:8 },{ wch:26 },{ wch:12 },{ wch:6 },{ wch:15 },{ wch:8 },{ wch:10 },{ wch:16 },{ wch:12 },{ wch:22 },{ wch:20 },{ wch:50 },{ wch:60 },{ wch:11 },{ wch:22 },{ wch:30 }];
  XLSX.utils.book_append_sheet(wb, ws, t('boothGames.export.sheetRegs'));

  const kDate = t('boothGames.export.colDate'), kSlot = t('boothGames.export.colSlot'), kStu = t('boothGames.export.colStudent');
  Object.entries(games).forEach(([gid, g]) => {
    const roster = [];
    list.forEach(r => (r.selections || []).filter(s => s.gameId === gid).forEach(s => roster.push({
      [kDate]: s.date || '',
      [kSlot]: slotLabel(s),
      [t('boothGames.export.colId')]: regIdLabel(r.seq), [t('boothGames.export.colCode')]: r.code || '', [kStu]: r.studentName || '', [t('boothGames.export.colGrade')]: r.grade || '',
      [t('boothGames.export.colSchool')]: r.school || '', [t('boothGames.export.colAge')]: r.ageYears ?? '', [t('boothGames.export.colPhone')]: r.parentPhone || '',
      [t('boothGames.export.colCurrent')]: r.isCurrentStudent === 'yes' ? t('boothGames.export.yes') : t('boothGames.export.no'), [t('boothGames.export.colStatus')]: r.status || 'registered'
    })));
    if (!roster.length) return;
    roster.sort((a, b) => String(a[kDate]).localeCompare(String(b[kDate])) || String(a[kSlot]).localeCompare(String(b[kSlot])) || String(a[kStu]).localeCompare(String(b[kStu]), 'zh-Hant'));
    const ws2 = XLSX.utils.json_to_sheet(roster);
    ws2['!cols'] = [{ wch:12 },{ wch:14 },{ wch:8 },{ wch:12 },{ wch:20 },{ wch:8 },{ wch:26 },{ wch:6 },{ wch:15 },{ wch:10 },{ wch:11 }];
    const name = `${gameDisplay(g) || t('boothGames.dashboard.charts.defaultGame')}`.replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws2, name);
  });

  XLSX.writeFile(wb, `BoothGames_${slugify(config.title || config.titleCn)}_${localDateStr()}.xlsx`);
  showToast(t('boothGames.export.exportedRegs', { count: list.length }), 'success');
}

// ============================================
// BUILDER
// ============================================
function defaultDraft() {
  const today = localDateStr();
  const regEnd = localDateStr(new Date(Date.now() + 14 * 86400000));
  const eventDay = localDateStr(new Date(Date.now() + 21 * 86400000));
  return {
    dirty:false,
    config:{
      title:'', titleCn:'', description:'',
      eventStart:eventDay, eventEnd:eventDay, timeText:'',
      venueEn:'', venueCn:'',
      regStart:today, regEnd:regEnd, isActive:true,
      bannerPreset:'fiesta', bannerDataUrl:null
    },
    games:{ [uid('g')]:{ name:'', nameCn:'', emoji:'🎯', minGrade:'K0', maxGrade:'F6', color:PALETTE[0],
      slots:{ [uid('s')]:{ date:eventDay, start:'14:00', end:'14:20', capacity:10 } } } }
  };
}

function snapshotDraft() {
  return { dirty:false, config:JSON.parse(JSON.stringify(config || {})), games:JSON.parse(JSON.stringify(games || {})) };
}

function renderBuilder(force = false) {
  if (!creatingNew && !loaded.config) return;
  const key = draftKey();
  let d = drafts[key];
  if (!d) { d = drafts[key] = creatingNew ? defaultDraft() : snapshotDraft(); force = true; }
  $('builderNewHint').classList.toggle('hidden', !creatingNew);
  $('draftChip').classList.toggle('hidden', !d.dirty);
  if (!force) return;
  $('bTitle').value = d.config.title || '';  $('bTitleCn').value = d.config.titleCn || '';
  $('bDesc').value = d.config.description || '';
  $('bEventStart').value = d.config.eventStart || '';
  $('bEventEnd').value = d.config.eventEnd || '';
  $('bTimeText').value = d.config.timeText || '';
  $('bVenueEn').value = d.config.venueEn || '';
  $('bVenueCn').value = d.config.venueCn || '';
  $('bRegStart').value = d.config.regStart || '';
  $('bRegEnd').value = d.config.regEnd || '';
  $('bActive').value = String(d.config.isActive !== false);
  renderPresetRow(d);
  renderBannerPreview(d);
  renderGamesEditor(d);
}

function renderPresetRow(d) {
  const row = $('presetRow');
  row.innerHTML = '';
  BANNERS.forEach(b => {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'preset-swatch' + (d.config.bannerPreset === b.id && !d.config.bannerDataUrl ? ' selected' : '');
    sw.style.background = bannerCss(b.id);
    sw.title = BANNER_KEYS[b.id] ? t(BANNER_KEYS[b.id]) : b.label;
    sw.addEventListener('click', () => {
      d.config.bannerPreset = b.id; d.config.bannerDataUrl = null; d.dirty = true;
      $('draftChip').classList.remove('hidden');
      renderPresetRow(d); renderBannerPreview(d);
    });
    row.appendChild(sw);
  });
}

function renderBannerPreview(d) {
  const p = $('bannerPreview');
  p.style.background = d.config.bannerDataUrl ? `url(${d.config.bannerDataUrl}) center/cover` : bannerCss(d.config.bannerPreset);
  p.innerHTML = `<div><div class="bp-title">${escapeHtml(d.config.title || t('boothGames.builder.previewDefaultTitle'))}</div><div class="bp-cn">${escapeHtml(d.config.titleCn || '')}</div></div>`;
}

async function handleBannerUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const d = drafts[draftKey()]; if (!d) return;
  try {
    const dataUrl = await compressBanner(file);
    d.config.bannerDataUrl = dataUrl; d.dirty = true;
    $('draftChip').classList.remove('hidden');
    renderPresetRow(d); renderBannerPreview(d);
    showToast(t('boothGames.builder.bannerReadyToast'), 'success');
  } catch (err) { showToast(t('boothGames.builder.imageError', { message: err.message }), 'error'); }
  e.target.value = '';
}

function compressBanner(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const W = 1600, H = 520;
        const canvas = document.createElement('canvas');
        canvas.width = W; canvas.height = H;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
        const sw = W / scale, sh = H / scale;
        const sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (err) { reject(err); }
      finally { URL.revokeObjectURL(url); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('boothGames.builder.couldNotReadImage'))); };
    img.src = url;
  });
}

function renderGamesEditor(d) {
  const wrap = $('gamesList');
  wrap.innerHTML = '';
  const gradeOpts = sel => GRADES.map(g => `<option value="${g}" ${g === sel ? 'selected' : ''}>${gradeLabel(g, lang())}</option>`).join('');
  const minD = d.config.eventStart || '';
  const maxD = d.config.eventEnd || d.config.eventStart || '';
  Object.entries(d.games).forEach(([gid, g]) => {
    const card = document.createElement('div');
    card.className = 'game-card';
    card.style.setProperty('--gc', g.color || PALETTE[0]);
    card.innerHTML =
      `<div class="game-head">` +
        `<select class="emoji-pick">${GAME_EMOJIS.map(e => `<option value="${e}" ${e === g.emoji ? 'selected' : ''}>${e}</option>`).join('')}</select>` +
        `<input type="color" class="g-color" value="${escapeHtml(g.color || PALETTE[0])}" title="${escapeHtml(t('boothGames.builder.gameColorTitle'))}">` +
        `<input class="g-name" type="text" placeholder="${escapeHtml(t('boothGames.builder.gameNameEnPlaceholder'))}" value="${escapeHtml(g.name || '')}">` +
        `<input class="g-name-cn" type="text" placeholder="${escapeHtml(t('boothGames.builder.gameNameCnPlaceholder'))}" value="${escapeHtml(g.nameCn || '')}">` +
        `<button type="button" class="btn-small secondary g-dup">⧉</button>` +
        `<button type="button" class="btn-small danger g-del">🗑</button>` +
      `</div>` +
      `<div class="game-range">${escapeHtml(t('boothGames.builder.allowedGrades'))} <select class="g-min">${gradeOpts(g.minGrade)}</select> → <select class="g-max">${gradeOpts(g.maxGrade)}</select> <span class="range-chip g-range-preview">${escapeHtml(rangeLabel(g.minGrade, g.maxGrade))}</span></div>` +
      `<div class="g-slots"></div>` +
      `<button type="button" class="btn-small primary g-add-slot">${escapeHtml(t('boothGames.builder.addSlotBtn'))}</button>`;
    const dirty = () => { d.dirty = true; $('draftChip').classList.remove('hidden'); };

    card.querySelector('.emoji-pick').addEventListener('input', e => { g.emoji = e.target.value; dirty(); });
    card.querySelector('.g-color').addEventListener('input', e => { g.color = e.target.value; card.style.setProperty('--gc', g.color); dirty(); });
    card.querySelector('.g-name').addEventListener('input', e => { g.name = e.target.value; dirty(); });
    card.querySelector('.g-name-cn').addEventListener('input', e => { g.nameCn = e.target.value; dirty(); });
    card.querySelector('.g-min').addEventListener('input', e => { g.minGrade = e.target.value; card.querySelector('.g-range-preview').textContent = rangeLabel(g.minGrade, g.maxGrade); dirty(); });
    card.querySelector('.g-max').addEventListener('input', e => { g.maxGrade = e.target.value; card.querySelector('.g-range-preview').textContent = rangeLabel(g.minGrade, g.maxGrade); dirty(); });
    card.querySelector('.g-dup').addEventListener('click', () => {
      const copy = JSON.parse(JSON.stringify(g));
      copy.name = (copy.name || '') + ' ' + t('boothGames.builder.copySuffix');
      const newSlots = {};
      Object.values(copy.slots || {}).forEach(s => { newSlots[uid('s')] = s; });
      copy.slots = newSlots;
      d.games[uid('g')] = copy; dirty(); renderGamesEditor(d);
    });
    card.querySelector('.g-del').addEventListener('click', () => {
      const used = Object.values(regs).filter(r => (r.selections || []).some(s => s.gameId === gid)).length;
      const msg = used
        ? t('boothGames.builder.deleteGameUsedConfirm', { count: used })
        : t('boothGames.builder.deleteGameConfirm');
      if (!confirm(msg)) return;
      delete d.games[gid]; dirty(); renderGamesEditor(d);
    });
    card.querySelector('.g-add-slot').addEventListener('click', () => {
      const sorted = Object.values(g.slots || {}).sort((a, b) =>
        String(a.date || '').localeCompare(String(b.date || '')) || String(a.start).localeCompare(String(b.start)));
      const last = sorted[sorted.length - 1];
      const date = (last && last.date) || d.config.eventStart || localDateStr();
      const start = (last && last.date === date && last.end) ? last.end : '14:00';
      g.slots = g.slots || {};
      g.slots[uid('s')] = { date, start, end:addMinutes(start, 60), capacity:(last && last.capacity) || 10 };
      dirty(); renderGamesEditor(d);
    });

    const slotsWrap = card.querySelector('.g-slots');
    Object.entries(g.slots || {})
      .sort((a, b) => String(a[1].date || '').localeCompare(String(b[1].date || '')) || String(a[1].start).localeCompare(String(b[1].start)))
      .forEach(([sid, s]) => {
        const booked = Number(counts[gid]?.[sid]) || 0;
        const row = document.createElement('div');
        row.className = 'slot-row';
        row.innerHTML =
          `<input type="date" class="s-date" value="${escapeHtml(s.date || '')}" min="${escapeHtml(minD)}" max="${escapeHtml(maxD)}" title="${escapeHtml(t('boothGames.builder.slotDateTitle'))}">` +
          `<input type="time" class="s-start" value="${escapeHtml(s.start || '')}"> – ` +
          `<input type="time" class="s-end" value="${escapeHtml(s.end || '')}">` +
          `<label style="font-size:.8rem;font-weight:700;color:var(--muted)">${escapeHtml(t('boothGames.builder.capLabel'))}</label>` +
          `<input type="number" class="s-cap" min="1" max="500" value="${Number(s.capacity) || 10}">` +
          `<button type="button" class="btn-small danger s-del">🗑</button>` +
          (booked ? `<span class="slot-booked">${escapeHtml(t('boothGames.builder.slotBooked', { count: booked }))}</span>` : '');
        row.querySelector('.s-date').addEventListener('input', e => { s.date = e.target.value; dirty(); });
        row.querySelector('.s-start').addEventListener('input', e => { s.start = e.target.value; dirty(); });
        row.querySelector('.s-end').addEventListener('input', e => { s.end = e.target.value; dirty(); });
        row.querySelector('.s-cap').addEventListener('input', e => { s.capacity = parseInt(e.target.value) || 1; dirty(); });
        row.querySelector('.s-del').addEventListener('click', () => {
          if (booked && !confirm(t('boothGames.builder.deleteSlotUsedConfirm', { count: booked }))) return;
          delete g.slots[sid]; dirty(); renderGamesEditor(d);
        });
        slotsWrap.appendChild(row);
      });
    wrap.appendChild(card);
  });
  if (!Object.keys(d.games).length) wrap.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.builder.noGamesHint'))}</p>`;
}

function addMinutes(hhmm, mins) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + mins);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function validateDraft(d) {
  const errs = [];
  if (!String(d.config.title || '').trim() && !String(d.config.titleCn || '').trim()) errs.push(t('boothGames.builder.validation.titleRequired'));
  if (!d.config.eventStart || !d.config.eventEnd) errs.push(t('boothGames.builder.validation.eventDatesRequired'));
  else if (d.config.eventStart > d.config.eventEnd) errs.push(t('boothGames.builder.validation.eventEndBeforeStart'));
  if (!d.config.regStart || !d.config.regEnd) errs.push(t('boothGames.builder.validation.regDatesRequired'));
  else if (d.config.regStart > d.config.regEnd) errs.push(t('boothGames.builder.validation.regEndBeforeStart'));
  const gEntries = Object.entries(d.games);
  if (!gEntries.length) errs.push(t('boothGames.builder.validation.gameRequired'));
  gEntries.forEach(([, g]) => {
    const label = gameDisplay(g) || t('boothGames.builder.untitledGame');
    if (!String(g.name || '').trim() && !String(g.nameCn || '').trim()) errs.push(t('boothGames.builder.validation.gameNameRequired'));
    if (gradeIdx(g.minGrade) > gradeIdx(g.maxGrade)) errs.push(t('boothGames.builder.validation.invalidGradeRange', { label }));
    const slots = Object.values(g.slots || {});
    if (!slots.length) errs.push(t('boothGames.builder.validation.slotRequired', { label }));
    slots.forEach(s => {
      if (!s.date) errs.push(t('boothGames.builder.validation.slotDateRequired', { label }));
      else if (d.config.eventStart && d.config.eventEnd && (s.date < d.config.eventStart || s.date > d.config.eventEnd))
        errs.push(t('boothGames.builder.validation.slotDateOutside', { label, date: s.date }));
      if (!s.start || !s.end || s.start >= s.end) errs.push(t('boothGames.builder.validation.slotTimesInvalid', { label }));
      if (!(Number(s.capacity) >= 1)) errs.push(t('boothGames.builder.validation.slotCapInvalid', { label }));
    });
  });
  return errs;
}

async function saveEvent() {
  const d = drafts[draftKey()];
  if (!d) return;
  const errs = validateDraft(d);
  if (errs.length) return showToast(`⚠️ ${errs[0]}${errs.length > 1 ? t('boothGames.builder.validation.moreErrors', { count: errs.length - 1 }) : ''}`, 'error');

  if (!creatingNew) {
    const warns = [];
    Object.entries(d.games).forEach(([gid, g]) => Object.entries(g.slots || {}).forEach(([sid, s]) => {
      const booked = Number(counts[gid]?.[sid]) || 0;
      if (booked > Number(s.capacity)) warns.push(t('boothGames.builder.validation.capBelowLine', { game: gameDisplay(g), slot: slotFullLabel(s), booked, cap: s.capacity }));
    }));
    if (warns.length && !confirm(t('boothGames.builder.validation.capBelowConfirm', { lines: warns.join('\n') }))) return;
  }

  const btn = $('saveEventBtn');
  btn.disabled = true;
  const now = new Date().toISOString();
  try {
    if (creatingNew) {
      const id = uid('bg');
      const code = await uniqueCode();
      const cfg = { ...d.config, shortCode:code, createdAt:now, updatedAt:now, createdBy:auth.currentUser?.email || '' };
      delete cfg.eventDate; delete cfg.venue;
      const updates = {};
      updates[`boothEvents/${id}/config`] = cfg;
      updates[`boothEvents/${id}/games`] = d.games;
      updates[`boothCodes/${code}`] = { eventId:id, createdAt:now };
      updates[`boothIndex/${id}`] = indexEntry(cfg);
      await update(ref(db), updates);
      delete drafts.__new;
      creatingNew = false;
      currentEventId = id;
      localStorage.setItem('booth_eventId', id);
      await refreshEventList();
      subscribeEvent(id);
      applyMode();
      switchTab('share');
      showToast(t('boothGames.builder.toasts.created'), 'success');
    } else {
      const cfg = { ...d.config, shortCode:config.shortCode, createdAt:config.createdAt, createdBy:config.createdBy, updatedAt:now };
      delete cfg.eventDate; delete cfg.venue;
      const updates = {};
      updates[`boothEvents/${currentEventId}/config`] = cfg;
      updates[`boothEvents/${currentEventId}/games`] = d.games;
      updates[`boothIndex/${currentEventId}`] = indexEntry(cfg);
      Object.keys(counts).forEach(gid => {
        if (!d.games[gid]) updates[`boothEvents/${currentEventId}/counts/${gid}`] = null;
        else Object.keys(counts[gid] || {}).forEach(sid => {
          if (!d.games[gid].slots?.[sid]) updates[`boothEvents/${currentEventId}/counts/${gid}/${sid}`] = null;
        });
      });
      await update(ref(db), updates);
      config = normalizeEventConfig(cfg);
      games = normalizeGames(d.games, config);
      delete drafts[currentEventId];
      await refreshEventList();
      renderBuilder(true);
      renderAll();
      showToast(t('boothGames.builder.toasts.saved'), 'success');
    }
  } catch (err) { showToast(errMsg(err), 'error'); }
  finally { btn.disabled = false; }
}

function cancelDraft() {
  const key = draftKey();
  const had = drafts[key]?.dirty;
  delete drafts[key];
  if (creatingNew) {
    creatingNew = false;
    applyMode();
    if (currentEventId) switchTab('dashboard'); else renderAll();
  } else {
    renderBuilder(true);
  }
  showToast(had ? t('boothGames.builder.toasts.discarded') : t('boothGames.builder.toasts.editorReset'), 'info');
}

function indexEntry(cfg) {
  return { title:cfg.title || '', titleCn:cfg.titleCn || '', shortCode:cfg.shortCode || '',
    isActive:cfg.isActive !== false, regStart:cfg.regStart || '', regEnd:cfg.regEnd || '',
    createdAt:cfg.createdAt || '', updatedAt:cfg.updatedAt || '' };
}

async function uniqueCode() {
  for (let i = 0; i < 8; i++) {
    const code = randomCode(6);
    const snap = await get(ref(db, `boothCodes/${code}`));
    if (!snap.exists()) return code;
  }
  return randomCode(9);
}

async function duplicateEvent() {
  if (!currentEventId || !loaded.config) return;
  if (!confirm(t('boothGames.builder.confirms.duplicate'))) return;
  try {
    const id = uid('bg');
    const code = await uniqueCode();
    const now = new Date().toISOString();
    const cfg = JSON.parse(JSON.stringify(config));
    cfg.title = (cfg.title || cfg.titleCn || 'Event') + ' ' + t('boothGames.builder.copySuffix');
    cfg.shortCode = code; cfg.createdAt = now; cfg.updatedAt = now;
    const gCopy = JSON.parse(JSON.stringify(games));
    const newGames = {};
    Object.values(gCopy).forEach(g => {
      const ns = {};
      Object.values(g.slots || {}).forEach(s => { ns[uid('s')] = s; });
      g.slots = ns;
      newGames[uid('g')] = g;
    });
    const updates = {};
    updates[`boothEvents/${id}/config`] = cfg;
    updates[`boothEvents/${id}/games`] = newGames;
    updates[`boothCodes/${code}`] = { eventId:id, createdAt:now };
    updates[`boothIndex/${id}`] = indexEntry(cfg);
    await update(ref(db), updates);
    currentEventId = id;
    localStorage.setItem('booth_eventId', id);
    await refreshEventList();
    subscribeEvent(id);
    applyMode(); switchTab('share');
    showToast(t('boothGames.builder.toasts.duplicated'), 'success');
  } catch (err) { showToast(errMsg(err), 'error'); }
}

async function deleteEvent() {
  if (!currentEventId) return;
  const n = Object.keys(regs).length;
  if (!confirm(t('boothGames.builder.confirms.deleteFirst', { title: config.title || currentEventId, count: n }))) return;
  if (!confirm(t('boothGames.builder.confirms.deleteFinal'))) return;
  try {
    const updates = {};
    updates[`boothEvents/${currentEventId}`] = null;
    updates[`boothIndex/${currentEventId}`] = null;
    if (config.shortCode) updates[`boothCodes/${config.shortCode}`] = null;
    await update(ref(db), updates);
    delete drafts[currentEventId];
    unsubs.forEach(fn => fn()); unsubs = [];
    currentEventId = '';
    await refreshEventList();
    if (currentEventId) subscribeEvent(currentEventId);
    applyMode(); renderAll();
    showToast(t('boothGames.builder.toasts.deleted'), 'success');
  } catch (err) { showToast(errMsg(err), 'error'); }
}

// ============================================
// SHARE & QR
// ============================================
function publicUrl() {
  if (!config.shortCode) return '';
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}booth-register.html?f=${encodeURIComponent(config.shortCode)}`;
}

function shareMessage() {
  const title = [config.title, config.titleCn].filter(Boolean).join(' · ');
  const venues = venueLines(config).map(v => '📍 ' + v).join('\n');
  return `🎪 ${title}\n📅 ${eventRangeLabel(config)}${config.timeText ? ' · ' + config.timeText : ''}\n${venues}\n\n報名 Register here 請按連結報名:\n${publicUrl()}\n\n⏰ 截止 Deadline: ${fmtDate(config.regEnd, false)}`;
}

function renderShare() {
  const ready = !creatingNew && !!config.shortCode;
  const url = publicUrl();
  $('publicUrl').textContent = ready ? url : t('boothGames.share.saveFirstUrl');
  ['copyLinkBtn','waShareBtn','openLinkBtn','applyCodeBtn','regenCodeBtn','dlQrBtn','dlPosterBtn'].forEach(id => { $(id).disabled = !ready; });
  $('activeToggle').disabled = !ready;
  if (document.activeElement !== $('customCode')) $('customCode').value = config.shortCode || '';
  $('activeToggle').checked = config.isActive !== false;

  const wsEl = $('shareWindowState');
  if (ready) {
    const ws = windowState(config);
    const start = fmtDate(config.regStart, false), end = fmtDate(config.regEnd, false);
    const map = {
      open:['ws-open', ws.daysLeft != null
        ? t('boothGames.share.windowOpenDays', { start, end, days: ws.daysLeft })
        : t('boothGames.share.windowOpen', { start, end })],
      before:['ws-before', t('boothGames.share.windowBefore', { date: start, days: ws.days })],
      after:['ws-after', t('boothGames.share.windowAfter', { date: end })],
      paused:['ws-paused', t('boothGames.share.windowPaused')],
      invalid:['ws-paused', t('boothGames.share.windowInvalid')]
    }[ws.state];
    wsEl.className = `window-state ${map[0]}`;
    wsEl.textContent = map[1];
  } else { wsEl.className = 'window-state ws-paused'; wsEl.textContent = '—'; }

  const qp = $('qrPreview');
  qp.innerHTML = '';
  if (ready) {
    const c = renderQrCanvas(url, 220);
    if (c) qp.appendChild(c);
    else qp.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.share.qrLibMissing'))}</p>`;
  } else qp.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.share.qrAfterSave'))}</p>`;
}

async function applyCustomCode(raw) {
  const code = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,14}$/.test(code)) return showToast(t('boothGames.share.codeInvalid'), 'error');
  if (code === config.shortCode) return showToast(t('boothGames.share.codeUnchanged'), 'info');
  try {
    const snap = await get(ref(db, `boothCodes/${code}`));
    if (snap.exists() && snap.val().eventId !== currentEventId) return showToast(t('boothGames.share.codeInUse'), 'error');
    const updates = {};
    updates[`boothCodes/${code}`] = { eventId:currentEventId, createdAt:new Date().toISOString() };
    if (config.shortCode) updates[`boothCodes/${config.shortCode}`] = null;
    updates[`boothEvents/${currentEventId}/config/shortCode`] = code;
    updates[`boothIndex/${currentEventId}/shortCode`] = code;
    await update(ref(db), updates);
    config.shortCode = code;
    renderShare();
    showToast(t('boothGames.share.codeUpdated', { code }), 'success');
  } catch (err) { showToast(errMsg(err), 'error'); }
}

async function regenerateCode() {
  if (!confirm(t('boothGames.share.regenConfirm'))) return;
  try { await applyCustomCode(await uniqueCode()); }
  catch (err) { showToast(errMsg(err), 'error'); }
}

function downloadQr() {
  const url = publicUrl(); if (!url) return;
  const size = parseInt($('qrSize').value) || 768;
  const c = renderQrCanvas(url, size);
  if (!c) return showToast(t('boothGames.share.qrNotLoaded'), 'error');
  downloadDataUrl(c.toDataURL('image/png'), `BoothGames_QR_${config.shortCode}.png`);
  showToast(t('boothGames.share.qrDownloaded'), 'success');
}

async function downloadPoster() {
  const url = publicUrl(); if (!url) return;
  const qr = renderQrCanvas(url, 440);
  if (!qr) return showToast(t('boothGames.share.qrNotLoaded'), 'error');
  try {
    const W = 900, S = 2, M = 56, CW = W - M * 2;
    const FONT = "'Nunito','Segoe UI','PingFang TC','Microsoft JhengHei',sans-serif";
    const cap = (lines, n) => lines.length > n ? lines.slice(0, n).map((l, i) => i === n - 1 ? l + '…' : l) : lines;

    const m = document.createElement('canvas').getContext('2d');
    m.font = '900 40px ' + FONT;
    const titleLines = cap(wrapLines(m, config.title || config.titleCn || 'Booth Games', CW), 2);
    m.font = '700 26px ' + FONT;
    const cnLines = (config.title && config.titleCn) ? cap(wrapLines(m, config.titleCn, CW), 2) : [];
    m.font = '600 20px ' + FONT;
    const dateText = '📅 ' + eventRangeLabel(config) + (config.timeText ? '   ·   ⏰ ' + config.timeText : '');
    const dateLines = cap(wrapLines(m, dateText, CW), 2);
    m.font = '600 18px ' + FONT;
    const venEnLines = config.venueEn ? cap(wrapLines(m, '📍 ' + config.venueEn, CW), 2) : [];
    const venCnLines = config.venueCn ? cap(wrapLines(m, config.venueCn, CW), 2) : [];

    const blocks = [{ lines:['🎪'], font:'56px ' + FONT, lh:64, gap:0, color:'#ffffff' }];
    blocks.push({ lines:titleLines, font:'900 40px ' + FONT, lh:48, gap:16, color:'#ffffff' });
    if (cnLines.length) blocks.push({ lines:cnLines, font:'700 26px ' + FONT, lh:34, gap:6, color:'rgba(255,255,255,.96)' });
    blocks.push({ lines:dateLines, font:'600 20px ' + FONT, lh:28, gap:16, color:'rgba(255,255,255,.96)' });
    if (venEnLines.length) blocks.push({ lines:venEnLines, font:'600 18px ' + FONT, lh:26, gap:12, color:'rgba(255,255,255,.93)' });
    if (venCnLines.length) blocks.push({ lines:venCnLines, font:'600 18px ' + FONT, lh:26, gap:4, color:'rgba(255,255,255,.93)' });

    let naturalH = 76;
    blocks.forEach(b => { naturalH += b.gap + b.lines.length * b.lh; });
    const headerH = Math.max(280, naturalH);
    const topPad = 40 + (headerH - naturalH) / 2;

    const cardY = headerH + 52, cardH = 520;
    const urlY = cardY + cardH + 46;
    const hintY = urlY + 48;
    const winY = hintY + 42;
    const footerY = winY + 56;
    const H = footerY + 72;

    const canvas = document.createElement('canvas');
    canvas.width = W * S; canvas.height = H * S;
    const ctx = canvas.getContext('2d');
    ctx.scale(S, S);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);

    if (config.bannerDataUrl) {
      try {
        const img = await loadImg(config.bannerDataUrl);
        const sc = Math.max(W / img.naturalWidth, headerH / img.naturalHeight);
        const sw = W / sc, sh = headerH / sc;
        ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, headerH);
        ctx.fillStyle = 'rgba(12,20,38,.45)'; ctx.fillRect(0, 0, W, headerH);
      } catch { drawGradientHeader(ctx, W, headerH); }
    } else drawGradientHeader(ctx, W, headerH);

    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(10,18,36,.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 2;
    let y = topPad;
    blocks.forEach(b => {
      ctx.font = b.font;
      ctx.fillStyle = b.color;
      y += b.gap;
      b.lines.forEach(ln => { y += b.lh; ctx.fillText(ln, W / 2, y); });
    });
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

    ctx.fillStyle = '#f2b100'; ctx.fillRect(0, headerH, W, 10);

    const cardX = 190, cardW = 520;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#dbe5f2'; ctx.lineWidth = 3;
    rr(ctx, cardX, cardY, cardW, cardH, 26); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#16233b';
    ctx.font = '900 26px ' + FONT;
    ctx.fillText('SCAN ME · 掃描報名', W / 2, cardY + 48);
    ctx.drawImage(qr, W / 2 - 200, cardY + 76, 400, 400);

    const u = url.replace(/^https?:\/\//, '');
    let uSize = 17;
    ctx.font = '600 ' + uSize + 'px "Courier New",monospace';
    while (ctx.measureText(u).width > CW && uSize > 11) {
      uSize--;
      ctx.font = '600 ' + uSize + 'px "Courier New",monospace';
    }
    ctx.fillStyle = '#5b6b84';
    ctx.fillText(u, W / 2, urlY);

    ctx.fillStyle = '#16233b';
    ctx.font = '900 28px ' + FONT;
    ctx.fillText('Scan to register · 掃描即時報名', W / 2, hintY);
    ctx.fillStyle = '#5b6b84';
    ctx.font = '700 19px ' + FONT;
    ctx.fillText('Registration 報名期: ' + fmtDate(config.regStart, false) + ' → ' + fmtDate(config.regEnd, false), W / 2, winY);

    ctx.fillStyle = '#16233b'; ctx.fillRect(0, footerY, W, 72);
    ctx.fillStyle = '#fff';
    ctx.font = '800 21px ' + FONT;
    ctx.fillText('Kumon Booth Games · 公文式攤位遊戲', W / 2, footerY + 44);
    ctx.textAlign = 'left';

    downloadDataUrl(canvas.toDataURL('image/png'), `BoothGames_Poster_${slugify(config.title || config.shortCode)}.png`);
    showToast(t('boothGames.share.posterDownloaded'), 'success');
  } catch (err) { showToast(t('boothGames.share.posterError', { message: err.message }), 'error'); }
}

function drawGradientHeader(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  bannerStops(config.bannerPreset).forEach(([p, c]) => g.addColorStop(p, c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

// ============================================
// DEMO EVENT
// ============================================
async function createDemoEvent() {
  if (!confirm(t('boothGames.builder.confirms.createDemo'))) return;
  try {
    const id = uid('bg');
    const code = await uniqueCode();
    const now = new Date().toISOString();
    const day = n => localDateStr(new Date(Date.now() + n * 86400000));
    const gid = { toss:uid('g'), math:uid('g'), sci:uid('g'), art:uid('g') };
    const sid = {};
    const mkSlots = (key, arr) => { sid[key] = arr.map(() => uid('s')); const o = {}; arr.forEach((s, i) => { o[sid[key][i]] = s; }); return o; };
    const gamesSeed = {
      [gid.toss]:{ name:'Target Toss', nameCn:'拋彩虹', emoji:'🎯', minGrade:'K0', maxGrade:'P6', color:PALETTE[0],
        slots:mkSlots('toss', [
          { date:day(16), start:'14:00', end:'14:20', capacity:12 },
          { date:day(16), start:'14:20', end:'14:40', capacity:12 },
          { date:day(17), start:'14:00', end:'14:20', capacity:12 }]) },
      [gid.math]:{ name:'Math Sprint', nameCn:'數學快跑', emoji:'🧮', minGrade:'P1', maxGrade:'P6', color:PALETTE[1],
        slots:mkSlots('math', [
          { date:day(16), start:'15:00', end:'15:20', capacity:10 },
          { date:day(17), start:'15:00', end:'15:20', capacity:10 }]) },
      [gid.sci]:{ name:'Science Lab', nameCn:'科學實驗室', emoji:'🔬', minGrade:'P3', maxGrade:'F6', color:PALETTE[3],
        slots:mkSlots('sci', [
          { date:day(17), start:'16:00', end:'16:30', capacity:8 },
          { date:day(18), start:'16:00', end:'16:30', capacity:8 }]) },
      [gid.art]:{ name:'Mini Artists', nameCn:'小小藝術家', emoji:'🎨', minGrade:'K0', maxGrade:'K3', color:PALETTE[4],
        slots:mkSlots('art', [
          { date:day(16), start:'14:00', end:'14:30', capacity:8 },
          { date:day(18), start:'14:00', end:'14:30', capacity:8 }]) }
    };
    const cfg = {
      title:'Kumon Open Day — Booth Games', titleCn:'公文式開放日 · 攤位遊戲',
      description:'Three days of games, prizes and fun for the whole family! 一連三日攤位遊戲，一家大細齊齊玩！',
      eventStart:day(16), eventEnd:day(18), timeText:'14:00 – 18:00',
      venueEn:'The Venetian Macao, Cotai Exhibition Hall A, Booth E03 & F04',
      venueCn:'威尼斯人金光會展展館A 展位E03、F04',
      regStart:day(-6), regEnd:day(10), isActive:true, bannerPreset:'fiesta', bannerDataUrl:null,
      shortCode:code, createdAt:now, updatedAt:now, createdBy:auth.currentUser?.email || ''
    };
    const S = (game, slotKey, i) => {
      const g = gamesSeed[game]; const s = g.slots[sid[slotKey][i]];
      return { gameId:game, slotId:sid[slotKey][i], gameName:g.name, date:s.date, start:s.start, end:s.end };
    };
    const birth = (age, m, d) => `${new Date().getFullYear() - age}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const seed = [
      ['陳大文 Chan Tai Man','P2',7,1,14,'66123401',{wechat:true,whatsapp:true},'wx_taiman','yes','Kumon Champs 卓思','Math 數學',['none'],[S(gid.toss,'toss',0),S(gid.math,'math',0)],0,'attended','Pui Ching Middle School 培正中學'],
      ['黃美琪 Wong Mei Kei','K2',4,3,2,'66123402',{wechat:true,whatsapp:false},'wx_meikei','yes','Kumon Mei Keng 美景','Chinese 中文',['none'],[S(gid.toss,'toss',0),S(gid.art,'art',0)],0,'registered','Kwong Tai Kindergarten 廣大幼稚園'],
      ['李卓恆 Lei Cheok Hang','F1',12,5,21,'66123403',{wechat:false,whatsapp:true},'','no','','',['math','english'],[S(gid.sci,'sci',0)],1,'registered','Salesian School 慈幼中學'],
      ['張嘉偉 Cheong Ka Wai','P5',10,2,8,'66123404',{wechat:true,whatsapp:true},'','yes','Kumon Tap Siac 塔石','Math, English',['none'],[S(gid.math,'math',0),S(gid.sci,'sci',0)],1,'registered','St. Joseph Diocesan College 聖若瑟教區中學'],
      ['林月美 Lam Ut Mei','K1',3,6,11,'66123405',{wechat:true,whatsapp:false},'wx_utmei','no','','',['kindies','connect'],[S(gid.art,'art',0)],2,'registered','Holy Rosary Kindergarten 聖玫瑰幼稚園'],
      ['何承南 Ho Seng Nam','P3',8,4,19,'66123406',{wechat:false,whatsapp:true},'','yes','Kumon Pac Tat 北立','Math 數學',['none'],[S(gid.toss,'toss',1),S(gid.math,'math',1),S(gid.sci,'sci',1)],2,'attended','Chan Sui Ki Perpetual Help College 陳瑞祺永援中學'],
      ['梁慧珊 Leong Wai San','P6',11,1,25,'66123407',{wechat:true,whatsapp:true},'wx_waisan','no','','',['math','english'],[S(gid.math,'math',1),S(gid.sci,'sci',0)],3,'registered','Sacred Heart Canossian School 嘉諾撒聖心中學'],
      ['吳子豪 Ng Chi Hou','P1',6,3,30,'66123408',{wechat:true,whatsapp:false},'','yes','Kumon Champs 卓思','English 英文',['none'],[S(gid.toss,'toss',1),S(gid.math,'math',0)],3,'registered','Pui Ching Middle School 培正中學'],
      ['陳浩韻 Chan Hou Wan','K3',5,5,6,'66123409',{wechat:false,whatsapp:true},'','yes','Kumon Mei Keng 美景','Math 數學',['none'],[S(gid.toss,'toss',2),S(gid.art,'art',1)],4,'attended','Kwong Tai Kindergarten 廣大幼稚園'],
      ['楊美燕 Iong Mei Ieng','F3',14,2,17,'66123410',{wechat:true,whatsapp:true},'wx_meiien','no','','',['math','chinese'],[S(gid.sci,'sci',1)],4,'registered','Our Lady of Fatima Girls School 化地瑪聖母女子學校'],
      ['方家樂 Fong Ka Lok','P4',9,6,3,'66123411',{wechat:true,whatsapp:false},'wx_kalok','no','','',['connect'],[S(gid.toss,'toss',2),S(gid.math,'math',1),S(gid.sci,'sci',0)],5,'registered','Hou Kong Middle School 濠江中學'],
      ['蘇凱晴 Sou Hoi Ching','K0',2,4,22,'66123412',{wechat:false,whatsapp:true},'','no','','',['kindies'],[S(gid.art,'art',1)],5,'registered',''],
      ['麥志朗 Mak Chi Long','P2',7,1,9,'66123413',{wechat:true,whatsapp:true},'','yes','Kumon Champs 卓思','Math, Chinese',['none'],[S(gid.toss,'toss',0),S(gid.math,'math',0)],6,'registered','Pui Ching Middle School 培正中學'],
      ['鄺泳欣 Kuong Weng Ian','P6',12,5,14,'66123414',{wechat:true,whatsapp:false},'wx_wengian','no','','',['erp','chinese'],[S(gid.math,'math',1),S(gid.sci,'sci',1)],6,'registered','Sacred Heart Canossian School 嘉諾撒聖心中學']
    ];
    const registrations = {};
    const countsSeed = {};
    seed.forEach((row, i) => {
      const [name, grade, age, bm, bd, phone, apps, wx, cur, center, subs, interests, selections, off, status, school] = row;
      const rid = uid('r');
      const submittedAt = new Date(Date.now() - off * 86400000 - (i % 9) * 3600000).toISOString();
      registrations[rid] = {
        code:'BG-' + randomCode(6), studentName:name, grade, school, birthday:birth(age, bm, bd),
        ageYears:age, ageMonths:(i * 2) % 12, parentPhone:phone, contactApps:apps, wechatId:wx,
        isCurrentStudent:cur, currentCenter:center, currentSubjects:subs, interests, selections,
        remarks:i === 5 ? 'Sibling may join next year 弟弟明年或會入學' : '',
        status, submittedAt, attendedAt:status === 'attended' ? submittedAt : null
      };
      selections.forEach(s => {
        countsSeed[s.gameId] = countsSeed[s.gameId] || {};
        countsSeed[s.gameId][s.slotId] = (countsSeed[s.gameId][s.slotId] || 0) + 1;
      });
    });
    const updates = {};
    updates[`boothEvents/${id}/config`] = cfg;
    updates[`boothEvents/${id}/games`] = gamesSeed;
    updates[`boothEvents/${id}/counts`] = countsSeed;
    updates[`boothEvents/${id}/registrations`] = registrations;
    updates[`boothCodes/${code}`] = { eventId:id, createdAt:now };
    updates[`boothIndex/${id}`] = indexEntry(cfg);
    await update(ref(db), updates);
    creatingNew = false;
    currentEventId = id;
    localStorage.setItem('booth_eventId', id);
    await refreshEventList();
    subscribeEvent(id);
    applyMode(); switchTab('dashboard');
    showToast(t('boothGames.builder.toasts.demoCreated'), 'success');
  } catch (err) { showToast(errMsg(err), 'error'); }
}

// ============================================
// CHECK-IN CONSOLE
// ============================================
let ciLastId = null;
let ciLog = [];
let ciScanner = null;
let ciCamActive = false;

function ciPushLog(icon, text) {
  ciLog.unshift({ icon, text, time:new Date().toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', second:'2-digit' }) });
  ciLog = ciLog.slice(0, 30);
}
function ciNorm(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }

let ciLastDecode = { text:'', at:0 };

function ciLookup(raw, opts = {}) {
  const q = ciNorm(raw);
  if (!q) return false;
  const bare = q.replace(/^BG-?/, '');
  let entry = Object.entries(regs).find(([, r]) => ciNorm(r.code) === q);
  if (!entry) entry = Object.entries(regs).find(([, r]) => ciNorm(r.code) === 'BG-' + bare);
  if (!entry) entry = Object.entries(regs).find(([, r]) => ciNorm(r.code).replace(/^BG-?/, '') === bare);
  const inp = $('checkinInput');
  if (!entry) {
    if (!opts.fromCamera) {
      ciLastId = null;
      ciPushLog('❌', t('boothGames.checkin.qrNotRecognisedLog', { code: q }));
      renderCheckin();
      showToast(t('boothGames.checkin.qrNotRecognisedToast'), 'error');
    }
    return false;
  }
  ciLastId = entry[0];
  ciPushLog('🔎', `${entry[1].studentName || ''} · ${entry[1].grade || ''}`);
  renderCheckin();
  if (inp) { inp.value = ''; inp.focus(); }
  return true;
}

async function ciToggle(id) {
  const r = regs[id]; if (!r) return;
  const to = r.status === 'attended' ? 'registered' : 'attended';
  const attendedAt = to === 'attended' ? new Date().toISOString() : null;
  r.status = to; r.attendedAt = attendedAt;
  ciPushLog(to === 'attended' ? '✅' : '↩', `${r.studentName || ''} · ${r.grade || ''}`);
  renderAll();
  try { await update(ref(db, `boothEvents/${currentEventId}/registrations/${id}`), { status:to, attendedAt }); }
  catch (err) { showToast(errMsg(err), 'error'); }
}

function renderCheckin() {
  if (creatingNew) return;
  renderCheckinResult();
  renderCheckinSlots();
  renderCheckinLog();
}

function renderCheckinResult() {
  const wrap = $('checkinResult'); if (!wrap) return;
  if (!ciLastId || !regs[ciLastId]) {
    wrap.innerHTML = `<div class="ci-empty">${escapeHtml(t('boothGames.checkin.readyEmpty'))}</div>`;
    return;
  }
  const r = regs[ciLastId];
  const attended = r.status === 'attended';
  const today = localDateStr();

  const gameRows = (r.selections || []).map(s => {
    const g = games[s.gameId];
    const c = (g && g.color) || PALETTE[0];
    const isToday = (s.date || '') === today;
    const bg = isToday ? '#fff8e6' : '#f4f8fd';
    const bd = isToday ? '#fde68a' : '#dbe5f2';
    return '<div class="ci-game-row' + (isToday ? ' today' : '') + '" style="display:flex;align-items:flex-start;gap:.55rem;min-width:0;max-width:100%;box-sizing:border-box;padding:.5rem .65rem;border-radius:10px;background:' + bg + ';border:1px solid ' + bd + ';border-left:4px solid ' + c + ';">'
      + '<span style="flex:0 0 auto;font-size:1.05rem;line-height:1.35;">' + ((g && g.emoji) || '🎮') + '</span>'
      + '<span style="flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:.1rem;">'
      + '<span style="font-weight:800;color:var(--dm-text, #16233b);font-size:.9rem;line-height:1.35;white-space:normal;overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(s.gameName || (g && gameDisplay(g)) || '') + '</span>'
      + '<span style="font-weight:700;color:#5b6b84;font-size:.78rem;line-height:1.35;white-space:normal;overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(slotFullLabel(s)) + (isToday ? escapeHtml(t('boothGames.checkin.todayTag')) : '') + '</span>'
      + '</span></div>';
  }).join('');

  const metaBits = [];
  metaBits.push('<span style="white-space:nowrap;font-weight:900;color:#245a94;">' + escapeHtml(t('boothGames.checkin.idPrefix', { id: regIdLabel(r.seq) })) + '</span>');
  if (r.parentPhone) metaBits.push('<span style="min-width:0;overflow-wrap:anywhere;">📞 ' + escapeHtml(r.parentPhone) + '</span>');
  const apps = [r.contactApps?.wechat ? '💬 WeChat' : '', r.contactApps?.whatsapp ? '📱 WhatsApp' : ''].filter(Boolean).join(' · ');
  if (apps) metaBits.push('<span style="min-width:0;overflow-wrap:anywhere;">' + escapeHtml(apps) + '</span>');
  if (r.school) metaBits.push('<span style="min-width:0;overflow-wrap:anywhere;">🏫 ' + escapeHtml(r.school) + '</span>');
  if (r.ageYears != null) metaBits.push('<span style="white-space:nowrap;">🎂 ' + escapeHtml(t('boothGames.regs.table.ageShort', { years: r.ageYears })) + '</span>');

  wrap.innerHTML =
    '<div class="ci-card ' + (attended ? 'attended' : '') + '" style="min-width:0;max-width:100%;overflow:hidden;box-sizing:border-box;">'
    + '<div class="ci-head" style="min-width:0;max-width:100%;">'
    + '<div class="ci-name" style="min-width:0;overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(r.studentName || '')
    + ' <span class="grade-chip band-' + gradeBand(r.grade) + '">' + escapeHtml(r.grade || '') + '</span></div>'
    + '<span class="status-badge st-' + (attended ? 'attended' : 'registered') + '">' + escapeHtml(attended ? t('boothGames.checkin.badgeAttended') : t('boothGames.checkin.badgeRegistered')) + '</span>'
    + '</div>'
    + '<div class="ci-meta" style="display:flex;flex-wrap:wrap;gap:.35rem .8rem;min-width:0;max-width:100%;">' + metaBits.join('') + '</div>'
    + '<div class="ci-games" style="display:flex;flex-direction:column;gap:.4rem;min-width:0;max-width:100%;margin:.6rem 0 .8rem;">' + (gameRows || '<span class="hint">—</span>') + '</div>'
    + '<div class="ci-actions"><button class="btn ' + (attended ? 'secondary' : 'primary') + ' big" data-ci-toggle="' + escapeHtml(ciLastId) + '">' + escapeHtml(attended ? t('boothGames.checkin.undoCheckinBtn') : t('boothGames.checkin.checkinBtn')) + '</button></div>'
    + '</div>';
}

function renderCheckinSlots() {
  const wrap = $('checkinSlots'); const totals = $('checkinTotals');
  const all = Object.values(regs);
  const arrivedTotal = all.filter(r => r.status === 'attended').length;
  if (totals) totals.textContent = t('boothGames.checkin.totals', { arrived: arrivedTotal, total: all.length, remaining: all.length - arrivedTotal });
  const entries = Object.entries(games);
  if (!entries.length) { wrap.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.checkin.noGames'))}</p>`; return; }
  const today = localDateStr();
  wrap.innerHTML = entries.map(([gid, g]) => {
    const c = g.color || PALETTE[0];
    const slots = Object.entries(g.slots || {}).sort((a, b) =>
      String(a[1].date || '').localeCompare(String(b[1].date || '')) || String(a[1].start).localeCompare(String(b[1].start)));
    const rows = slots.map(([sid, s]) => {
      const sel = all.filter(r => (r.selections || []).some(x => x.gameId === gid && x.slotId === sid));
      const booked = sel.length;
      const arrived = sel.filter(r => r.status === 'attended').length;
      const pct = booked ? Math.round(arrived / booked * 100) : 0;
      const isToday = (s.date || '') === today;
      return '<div class="ci-slot-row' + (isToday ? ' today' : '') + '" style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.3rem .6rem;align-items:center;min-width:0;max-width:100%;box-sizing:border-box;padding:.5rem .6rem;border-radius:9px;margin-bottom:.35rem;background:' + (isToday ? '#fff8e6' : '#f6f9fd') + ';border:1px solid ' + (isToday ? '#fde68a' : '#e8eff8') + ';">'
        + '<span style="min-width:0;font-weight:800;color:#245a94;font-size:.82rem;overflow-wrap:anywhere;">' + escapeHtml(fmtDateShort(s.date)) + ' · ' + escapeHtml(slotLabel(s)) + '</span>'
        + '<span style="white-space:nowrap;font-weight:800;color:#5b6b84;font-size:.82rem;">' + arrived + ' / ' + booked + '</span>'
        + '<div style="grid-column:1/-1;height:8px;background:#e6edf6;border-radius:999px;overflow:hidden;">'
        + '<div style="height:100%;width:' + pct + '%;background:' + c + ';border-radius:999px;transition:width .4s ease;"></div>'
        + '</div></div>';
    }).join('');
    return '<div class="occ-game" style="min-width:0;max-width:100%;margin-bottom:1rem;">'
      + '<div style="display:flex;align-items:center;gap:.5rem;min-width:0;max-width:100%;margin-bottom:.4rem;">'
      + '<span style="flex:0 0 auto;font-size:1.15rem;">' + (g.emoji || '🎮') + '</span>'
      + '<span style="min-width:0;font-weight:800;color:var(--dm-text, #16233b);overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(g.name || '') + ' ' + escapeHtml(g.nameCn || '') + '</span>'
      + '</div>' + (rows || `<p class="hint">${escapeHtml(t('boothGames.checkin.noSlots'))}</p>`) + '</div>';
  }).join('');
}

function renderCheckinLog() {
  const wrap = $('checkinLog'); if (!wrap) return;
  if (!ciLog.length) { wrap.innerHTML = `<p class="hint">${escapeHtml(t('boothGames.checkin.noActivity'))}</p>`; return; }
  wrap.innerHTML = ciLog.slice(0, 8).map(e =>
    `<div class="ci-log-row"><span>${e.icon}</span><span>${escapeHtml(e.text)}</span><span class="t">${escapeHtml(e.time)}</span></div>`).join('');
}

async function ciStartCamera() {
  if (typeof Html5Qrcode === 'undefined') return showToast(t('boothGames.checkin.scannerLibMissing'), 'error');
  $('ciCameraModal').classList.remove('hidden');
  ciLastDecode = { text:'', at:0 };
  try {
    if (!ciScanner) {
      const opts = { verbose:false };
      if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        opts.formatsToSupport = [Html5QrcodeSupportedFormats.QR_CODE];
      }
      opts.experimentalFeatures = { useBarCodeDetectorIfSupported:true };
      ciScanner = new Html5Qrcode('ciCameraReader', opts);
    }
    await ciScanner.start(
      { facingMode:'environment' },
      {
        fps:15,
        aspectRatio:1.0,
        qrbox:(vw, vh) => { const s = Math.floor(Math.min(vw, vh) * 0.75); return { width:s, height:s }; }
      },
      (decodedText) => {
        const now = Date.now();
        if (decodedText === ciLastDecode.text && now - ciLastDecode.at < 1000) return;
        ciLastDecode = { text:decodedText, at:now };
        if (ciLookup(decodedText, { fromCamera:true })) {
          ciStopCamera();
          showToast(t('boothGames.checkin.participantFound'), 'success');
        }
      },
      () => {}
    );
    ciCamActive = true;
  } catch (err) {
    showToast(t('boothGames.checkin.cameraError', { message: err.message || err }), 'error');
    $('ciCameraModal').classList.add('hidden');
  }
}

async function ciStopCamera() {
  $('ciCameraModal').classList.add('hidden');
  if (ciScanner && ciCamActive) { try { await ciScanner.stop(); } catch {} ciCamActive = false; }
}

(function bindCheckin() {
  const sec = document.getElementById('tab-checkin');
  if (!sec || sec.dataset.bound) return;
  sec.dataset.bound = '1';
  const inp = document.getElementById('checkinInput');
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ciLookup(inp.value); } });
  document.getElementById('checkinLookupBtn')?.addEventListener('click', () => ciLookup(inp?.value));
  document.getElementById('checkinCameraBtn')?.addEventListener('click', ciStartCamera);
  document.getElementById('ciCameraClose')?.addEventListener('click', ciStopCamera);
  document.querySelector('[data-tab="checkin"]')?.addEventListener('click', () => setTimeout(() => inp?.focus(), 60));
  sec.addEventListener('click', e => {
    const btn = e.target.closest('[data-ci-toggle]');
    if (btn) ciToggle(btn.dataset.ciToggle);
  });
})();

// ============================================
// TOAST
// ============================================
let toastTimer = null;
function showToast(msg, type = 'success', action = null) {
  const toast = $('toast');
  $('toastMsg').textContent = msg;
  toast.className = `toast ${type}`;
  const btn = $('toastAction');
  if (action) {
    btn.textContent = action.label;
    btn.classList.remove('hidden');
    btn.onclick = () => { toast.classList.add('hidden'); action.fn(); };
  } else { btn.classList.add('hidden'); btn.onclick = null; }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), action ? 6500 : 3200);
}

// ============================================
// 🏆 RESULTS TAB 比賽成績
// Live rankings per game & grade category.
// Math Challenge = 50% time + 50% score.
// Additive only — reads existing results data,
// stores its own preferences in localStorage.
// ============================================
const RT_PRESETS = [
{ id:'board', rx:/number\s*board|數字盤/i, en:'Number Board Challenge', cn:'數字盤比賽', color:'#f5c33b',
  cats:[
    { label:'K1–K3', min:'K1', max:'K3', prize:'Kumon獨家拼圖 (Exclusive Puzzle)' },
    { label:'P1–P3', min:'P1', max:'P3', prize:'Kumon獨家拼圖 (Exclusive Puzzle)' },
    { label:'P4–P6', min:'P4', max:'P6', prize:'Momax' }
  ] },
{ id:'pencil', rx:/pencil|劃線/i, en:'Pencil Skill Challenge', cn:'幼兒劃線比賽', color:'#a8e063',
  cats:[ { label:'K1–K2', min:'K1', max:'K2', prize:'Kumon獨家拼圖 (Exclusive Puzzle)' } ] },
{ id:'writing', rx:/number\s*writ|寫數字/i, en:'Number Writing Challenge', cn:'寫數字比賽', color:'#f0924e',
  cats:[ { label:'K2–P1', min:'K2', max:'P1', prize:'Kumon獨家拼圖 (Exclusive Puzzle)' } ] },
{ id:'math', rx:/math|心算/i, en:'Math Challenge', cn:'數學心算力挑戰', color:'#5fd6ce',
  cats:[
    { label:'P1–P3', min:'P1', max:'P3', prize:'Momax' },
    { label:'P4–P6', min:'P4', max:'P6', prize:'Momax' }
  ] }
];
const RT_EPS = 1e-9;
const rtUI = { depth:'3', attended:false };
const rtExpanded = new Set();
let rtLastEid = null;

function rtSaveUI() { try { localStorage.setItem('booth_results_ui', JSON.stringify(rtUI)); } catch {} }
function rtMapStore() { try { return JSON.parse(localStorage.getItem('booth_results_map_' + currentEventId) || '{}'); } catch { return {}; } }
function rtSaveMap(s) { try { localStorage.setItem('booth_results_map_' + currentEventId, JSON.stringify(s)); } catch {} }
function rtPrizeStore() { try { return JSON.parse(localStorage.getItem('booth_results_prizes_' + currentEventId) || '{}'); } catch { return {}; } }
function rtSavePrize(s) { try { localStorage.setItem('booth_results_prizes_' + currentEventId, JSON.stringify(s)); } catch {} }
function rtPrizeVal(gid, c) { const s = rtPrizeStore(); return s[gid + '::' + c.label] ?? c.prize; }
function rtDetect(g) { return RT_PRESETS.find(p => p.rx.test(String(g.name || '') + ' ' + String(g.nameCn || ''))) || null; }
function rtMedal(rank) { return rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : String(rank); }
function rtGameTitle(d) {
return d.preset ? (isZh() ? d.preset.cn : d.preset.en)
  : (gameDisplay(d.g) || t('boothGames.dashboard.charts.defaultGame'));
}
function rtGameIsMath(gid) {
const g = games[gid]; if (!g) return false;
const pref = rtMapStore()[gid] || 'auto';
if (pref === 'math') return true;
if (pref !== 'auto') return false;
const p = rtDetect(g);
return !!(p && p.id === 'math');
}
function parseScoreNum(raw) {
const s = String(raw ?? '').trim();
if (!s) return null;
if (!/^\d{1,4}(\.\d{1,3})?$/.test(s)) return NaN;
return parseFloat(s);
}
function rtRankIn(d, it, list) {
return d.isMath
  ? 1 + list.filter(x => x.pct > it.pct + RT_EPS).length
  : 1 + list.filter(x => x.sec < it.sec).length;
}

function rtBuildData() {
const map = rtMapStore();
const out = [];
Object.entries(games).forEach(([gid, g]) => {
  const pref = map[gid] || 'auto';
  const preset = pref === 'auto' ? rtDetect(g)
    : pref === 'single' ? null
    : (RT_PRESETS.find(p => p.id === pref) || null);
  const isMath = !!preset && preset.id === 'math';
  const baseCats = preset ? preset.cats
    : [{ label:rangeLabel(g.minGrade, g.maxGrade), min:g.minGrade, max:g.maxGrade, prize:t('boothGames.results.defaultPrize') }];
  const cats = baseCats.map(c => ({ ...c, entries:[], pending:[] }));
  let extra = null, selCount = 0, noResult = 0;
  Object.entries(regs).forEach(([rid, r]) => {
    const sel = (r.selections || []).find(s => s && s.gameId === gid);
    if (!sel) return;
    selCount++;
    const res = (r.results || {})[gid];
    const hasAny = res && (String(res.set || '').trim() || String(res.time || '').trim() || String(res.remarks || '').trim() || String(res.score || '').trim());
    if (!hasAny) { noResult++; return; }
    let sec = null;
    if (res.timeSec != null && isFinite(Number(res.timeSec))) sec = Number(res.timeSec);
    else if (res.time) { const p = parseTimeSec(res.time); if (p != null && isFinite(p)) sec = p; }
    const scoreRaw = String(res.score || '').trim();
    let scoreNum = null;
    if (res.scoreNum != null && isFinite(Number(res.scoreNum))) scoreNum = Number(res.scoreNum);
    else if (scoreRaw) { const p = parseScoreNum(scoreRaw); if (p != null && isFinite(p)) scoreNum = p; }
    const item = { rid, r, set:res.set || '', remarks:res.remarks || '', time:res.time || '', sec, score:scoreRaw, scoreNum, attended:r.status === 'attended' };
    let cat = cats.find(c => gradeInRange(r.grade, c.min, c.max));
    if (!cat) {
      if (!extra) extra = { label:t('boothGames.results.otherGrades'), min:null, max:null, prize:t('boothGames.results.defaultPrize'), extra:true, entries:[], pending:[] };
      cat = extra;
    }
    const ready = sec != null && (!isMath || scoreNum != null);
    if (ready) { item.time = item.time || fmtTimeSec(sec); cat.entries.push(item); }
    else cat.pending.push(item);
  });
  if (extra) cats.push(extra);
  cats.forEach(c => {
    if (isMath && c.entries.length) {
      const minSec = Math.min(...c.entries.map(x => x.sec));
      const maxScore = Math.max(...c.entries.map(x => x.scoreNum));
      c.entries.forEach(x => {
        x.timePct = x.sec > 0 ? Math.min(1, minSec / x.sec) : 1;
        x.scorePct = maxScore > 0 ? Math.min(1, x.scoreNum / maxScore) : 1;
        x.pct = (x.timePct + x.scorePct) / 2;
      });
      c.entries.sort((a, b) => (b.pct - a.pct) || (a.sec - b.sec) || String(a.r.studentName || '').localeCompare(String(b.r.studentName || ''), 'zh-Hant'));
    } else {
      c.entries.sort((a, b) => a.sec - b.sec || String(a.r.studentName || '').localeCompare(String(b.r.studentName || ''), 'zh-Hant'));
    }
  });
  out.push({
    gid, g, preset, pref, isMath,
    color:(preset && preset.color) || g.color || PALETTE[0],
    cats, selCount, noResult,
    timed:cats.reduce((n, c) => n + c.entries.length, 0),
    pending:cats.reduce((n, c) => n + c.pending.length, 0),
    order:preset ? RT_PRESETS.indexOf(preset) : 99
  });
});
out.sort((a, b) => a.order - b.order || String(a.g.name || '').localeCompare(String(b.g.name || '')));
return out;
}

function rtCatHtml(d, c, ci, ctx) {
const { q, attendedOnly, depth } = ctx;
const match = it => (!attendedOnly || it.attended) &&
  (!q || [it.r.studentName, it.r.school, regIdLabel(it.r.seq), it.r.code].filter(Boolean).join(' ').toLowerCase().includes(q));
const vis = c.entries.filter(match);
const pend = c.pending.filter(match);
if (q && !vis.length && !pend.length) return '';
const ranked = vis.map(it => ({ it, rank:rtRankIn(d, it, vis) }));
const key = d.gid + '|' + ci;
const limit = (q || depth === 'all' || rtExpanded.has(key)) ? Infinity : Number(depth);
const rows = ranked.filter(x => x.rank <= limit);
const hidden = ranked.length - rows.length;
const tie = ranked.filter(x => x.rank === 1).length > 1;
const prize = rtPrizeVal(d.gid, c);

const rowsHtml = rows.map(({ it, rank }) => {
  const r = it.r;
  const sub = `${t('boothGames.checkin.idPrefix', { id: regIdLabel(r.seq) })}${it.set ? escapeHtml(t('boothGames.results.setSub', { set: it.set })) : ''}${it.remarks ? ' · 💬' : ''}`;
  const scoreCell = d.isMath
    ? `<td><div class="rt-time rt-score">${escapeHtml(it.score || (it.scoreNum != null ? String(it.scoreNum) : '—'))}</div><div class="rt-sec-sub">${escapeHtml(t('boothGames.results.ptsUnit'))}</div></td>`
    : '';
  const pctCell = d.isMath
    ? `<td><div class="rt-pct">${(it.pct * 100).toFixed(1)}%</div><div class="rt-pct-bar"><div class="rt-pct-fill" style="width:${Math.round(it.pct * 100)}%"></div></div><div class="rt-sec-sub">⏱ ${(it.timePct * 100).toFixed(0)} · 🎯 ${(it.scorePct * 100).toFixed(0)}</div></td>`
    : '';
  return `<tr class="${rank === 1 ? 'rt-row-1' : ''}" data-rt-open="${escapeHtml(it.rid)}" title="${it.remarks ? escapeHtml(it.remarks) : escapeHtml(t('boothGames.results.openRecordTitle'))}">` +
    `<td>${rank <= 3 ? `<span class="rt-medal">${rtMedal(rank)}</span>` : `<span class="rt-rank">${rank}</span>`}</td>` +
    `<td><div class="rt-name">${escapeHtml(r.studentName || '')}</div><div class="rt-name-sub">${sub}</div></td>` +
    `<td><span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span></td>` +
    `<td><div class="rt-time">${escapeHtml(it.time || fmtTimeSec(it.sec))}</div><div class="rt-sec-sub">${Math.round(it.sec * 10) / 10}s</div></td>` +
    scoreCell + pctCell +
    `<td><span class="status-badge ${it.attended ? 'st-attended' : 'st-registered'}" title="${escapeHtml(it.attended ? t('boothGames.results.attendedTitle') : t('boothGames.results.registeredTitle'))}">${it.attended ? '✅' : '📝'}</span></td>` +
    `<td>${rank === 1 ? `<span class="rt-prize-chip">🎁 ${escapeHtml(prize)}</span>` : '—'}</td></tr>`;
}).join('');

const pendHtml = pend.length
  ? `<div class="rt-pending"><span class="rt-pending-label">${escapeHtml(d.isMath ? t('boothGames.results.pendingMath') : t('boothGames.results.pendingNormal'))}</span>` +
    pend.map(it => `<button type="button" class="rt-pchip" data-rt-open="${escapeHtml(it.rid)}">${escapeHtml(it.r.studentName || '')} · ${escapeHtml(it.r.grade || '')}</button>`).join('') + `</div>`
  : '';

const emptyHtml = !rows.length && !pend.length
  ? `<div class="rt-empty-cat">${escapeHtml(d.isMath ? t('boothGames.results.emptyCatMath') : t('boothGames.results.emptyCatNormal'))}</div>`
  : '';

const moreHtml = hidden > 0
  ? `<button type="button" class="rt-more" data-rt-more="${escapeHtml(key)}">${escapeHtml(t('boothGames.results.showAll', { count: ranked.length }))}</button>`
  : (rtExpanded.has(key) && depth !== 'all' && ranked.length > Number(depth)
    ? `<button type="button" class="rt-more" data-rt-more="${escapeHtml(key)}">${escapeHtml(t('boothGames.results.collapse'))}</button>` : '');

const headCols = d.isMath
  ? `<th>${escapeHtml(t('boothGames.results.cols.rank'))}</th><th>${escapeHtml(t('boothGames.results.cols.student'))}</th><th>${escapeHtml(t('boothGames.results.cols.grade'))}</th><th>${escapeHtml(t('boothGames.results.cols.time'))}</th><th>${escapeHtml(t('boothGames.results.cols.score'))}</th><th>${escapeHtml(t('boothGames.results.cols.combined'))}</th><th>✓</th><th>${escapeHtml(t('boothGames.results.cols.prize'))}</th>`
  : `<th>${escapeHtml(t('boothGames.results.cols.rank'))}</th><th>${escapeHtml(t('boothGames.results.cols.student'))}</th><th>${escapeHtml(t('boothGames.results.cols.grade'))}</th><th>${escapeHtml(t('boothGames.results.cols.time'))}</th><th>✓</th><th>${escapeHtml(t('boothGames.results.cols.prize'))}</th>`;

return `<div class="rt-cat">` +
  `<div class="rt-cat-head">` +
  `<span class="rt-band">${escapeHtml(c.label)}</span>` +
  (tie ? `<span class="rt-tie">${escapeHtml(t('boothGames.results.tieBadge'))}</span>` : '') +
  `<span class="rt-prize-wrap">🎁 <input type="text" class="rt-prize" data-rt-prize="${escapeHtml(d.gid + '::' + c.label)}" value="${escapeHtml(prize)}" maxlength="80" title="${escapeHtml(t('boothGames.results.prizeInputTitle'))}"></span>` +
  `<span class="rt-cat-count">${escapeHtml(t('boothGames.results.catRankedCount', { count: vis.length }))}</span>` +
  `</div>` +
  (rowsHtml ? `<div class="rt-table-wrap"><table class="rt-table${d.isMath ? ' rt-table-math' : ''}"><thead><tr>${headCols}</tr></thead><tbody>${rowsHtml}</tbody></table></div>` : '') +
  emptyHtml + pendHtml + moreHtml + `</div>`;
}

function renderResults() {
if (creatingNew) return;
const wrap = $('rtGames'); if (!wrap) return;
if (rtLastEid !== currentEventId) {
  rtLastEid = currentEventId; rtExpanded.clear();
  const s = $('rtSearch'); if (s) s.value = '';
}
const data = rtBuildData();
const timedTotal = data.reduce((n, d) => n + d.timed, 0);
const selTotal = data.reduce((n, d) => n + d.selCount, 0);
const pendTotal = data.reduce((n, d) => n + d.pending, 0);
const winners = data.reduce((n, d) => n + d.cats.reduce((m, c) =>
  m + (c.entries.length ? c.entries.filter(x => rtRankIn(d, x, c.entries) === 1).length : 0), 0), 0);
const cov = selTotal ? Math.round(timedTotal / selTotal * 100) : 0;

$('rtStats').innerHTML =
  `<span class="rt-stat">${escapeHtml(t('boothGames.results.statsGames', { count: data.length }))}</span>` +
  `<span class="rt-stat s-teal">${escapeHtml(t('boothGames.results.statsRanked', { count: timedTotal }))}</span>` +
  `<span class="rt-stat s-gold">${escapeHtml(t('boothGames.results.statsWinners', { count: winners }))}</span>` +
  (pendTotal ? `<span class="rt-stat s-amber">${escapeHtml(t('boothGames.results.statsIncomplete', { count: pendTotal }))}</span>` : '') +
  `<span class="rt-stat">${escapeHtml(t('boothGames.results.statsRecorded', { pct: cov }))}</span>`;
$('rtExportBtn').disabled = !timedTotal;
$('rtCopyBtn').disabled = !timedTotal;
$('rtPrintBtn').disabled = !data.length;
const wBtn = $('rtWinnersBtn');
if (wBtn) {
  wBtn.disabled = !winners;
  const c = $('rtWinnersCount');
  if (c) c.textContent = winners;
}

if (!data.length) {
  wrap.innerHTML = `<div class="empty-hero"><div class="empty-emoji">🎪</div><h2>${escapeHtml(t('boothGames.results.noGamesTitle'))}</h2><p>${escapeHtml(t('boothGames.results.noGamesDesc'))}</p><div class="empty-actions"><button type="button" class="btn primary" data-rt-goto="builder">${escapeHtml(t('boothGames.results.goToBuilderBtn'))}</button></div></div>`;
  return;
}

const ctx = {
  q:($('rtSearch').value || '').trim().toLowerCase(),
  attendedOnly:!!rtUI.attended,
  depth:rtUI.depth
};
const map = rtMapStore();
let html = '';
if (!timedTotal) {
  html += `<div class="empty-hero rt-hero"><div class="empty-emoji">🏆</div><h2>${escapeHtml(t('boothGames.results.noResultsTitle'))}</h2><p>${escapeHtml(t('boothGames.results.noResultsDesc'))}</p><div class="empty-actions"><button type="button" class="btn primary" data-rt-goto="regs">${escapeHtml(t('boothGames.results.goToRegsBtn'))}</button></div></div>`;
}
data.forEach(d => {
  const catsHtml = d.cats.map((c, ci) => rtCatHtml(d, c, ci, ctx)).join('');
  if (ctx.q && !catsHtml) return;
  const mapVal = map[d.gid] || 'auto';
  const autoP = rtDetect(d.g);
  const autoLbl = autoP ? (isZh() ? autoP.cn : autoP.en) : t('boothGames.results.autoSingle');
  const opts = `<option value="auto" ${mapVal === 'auto' ? 'selected' : ''}>${escapeHtml(t('boothGames.results.autoOption', { label: autoLbl }))}</option>` +
    RT_PRESETS.map(p => `<option value="${p.id}" ${mapVal === p.id ? 'selected' : ''}>${escapeHtml(isZh() ? p.cn : p.en)}</option>`).join('') +
    `<option value="single" ${mapVal === 'single' ? 'selected' : ''}>${escapeHtml(t('boothGames.results.singleCategory'))}</option>`;
  const pct = d.selCount ? Math.round(d.timed / d.selCount * 100) : 0;
  const subBits = [d.g.name, d.g.nameCn].filter(Boolean).map(escapeHtml).join(' · ');
  const mathHint = d.isMath
    ? `<p class="hint rt-math-hint">${escapeHtml(t('boothGames.results.mathHint'))}</p>`
    : '';
  html += `<div class="rt-game" style="--rc:${d.color}">` +
    `<div class="rt-game-head">` +
    `<span class="rt-emoji">${d.g.emoji || '🎮'}</span>` +
    `<div class="rt-titles"><div class="rt-title">${escapeHtml(rtGameTitle(d))}</div>` +
    `<div class="rt-sub">${d.preset ? subBits + ' · ' : ''}${escapeHtml(rangeLabel(d.g.minGrade, d.g.maxGrade))}${d.noResult ? escapeHtml(t('boothGames.results.awaitingCount', { count: d.noResult })) : ''}</div></div>` +
    (d.isMath ? `<span class="rt-formula" title="${escapeHtml(t('boothGames.results.formulaTitle'))}">${escapeHtml(t('boothGames.results.formulaBadge'))}</span>` : '') +
    `<select class="rt-map" data-rt-map="${escapeHtml(d.gid)}" title="${escapeHtml(t('boothGames.results.categoryPresetTitle'))}">${opts}</select>` +
    `<div class="rt-cover"><div class="rt-cover-bar"><div class="rt-cover-fill" style="width:${pct}%"></div></div><span>${escapeHtml(t('boothGames.results.rankedCover', { timed: d.timed, total: d.selCount }))}</span></div>` +
    `<button type="button" class="btn ghost small" data-rt-record="${escapeHtml(d.gid)}">${escapeHtml(t('boothGames.results.recordBtn'))}</button>` +
    `</div><div class="rt-body">${mathHint}${catsHtml || `<p class="hint">${escapeHtml(t('boothGames.results.noCatMatches'))}</p>`}</div></div>`;
});
wrap.innerHTML = html || `<div class="empty-block">${escapeHtml(t('boothGames.results.noSearchMatches'))}</div>`;
}

// ---------- Excel export (results workbook) ----------
function rtSheetName(base, used) {
let n = String(base || t('boothGames.dashboard.charts.defaultGame')).replace(/[\\\/?*\[\]:]/g, ' ').trim().slice(0, 28) || 'Game';
let name = n, i = 2;
while (used.has(name)) name = (n + ' ' + i++).slice(0, 31);
used.add(name);
return name;
}
function rtExportExcel() {
if (typeof XLSX === 'undefined') return showToast(t('boothGames.export.xlsxNotLoaded'), 'error');
const data = rtBuildData();
const all = [];
data.forEach(d => d.cats.forEach(c => {
  const prize = rtPrizeVal(d.gid, c);
  c.entries.forEach(it => all.push({ d, c, it, rank:rtRankIn(d, it, c.entries), prize }));
}));
if (!all.length) return showToast(t('boothGames.results.toasts.noResultsExport'), 'error');
const anyMath = data.some(d => d.isMath);
const wb = XLSX.utils.book_new();
const cGame = t('boothGames.export.colGame'), cCat = t('boothGames.export.colCategory'), cRank = t('boothGames.export.colRank'),
  cId = t('boothGames.export.colId'), cStu = t('boothGames.export.colStudent'), cGr = t('boothGames.export.colGrade'),
  cTime = t('boothGames.export.colTime'), cSec = t('boothGames.export.colSeconds'), cScore = t('boothGames.export.colScore'),
  cComb = t('boothGames.export.colCombined'), cSet = t('boothGames.export.colSet'), cAtt = t('boothGames.export.colAttended'),
  cPrize = t('boothGames.export.colPrize'), cRem = t('boothGames.export.colRemarks');
const rowOf = (x, withGame) => {
const r = x.it.r;
const o = {};
if (withGame) o[cGame] = rtGameTitle(x.d);
Object.assign(o, {
  [cCat]:x.c.label, [cRank]:x.rank,
  [cId]:regIdLabel(r.seq), [cStu]:r.studentName || '', [cGr]:r.grade || '',
  [cTime]:x.it.time || fmtTimeSec(x.it.sec), [cSec]:Math.round(x.it.sec * 1000) / 1000
});
if (x.d.isMath) {
  o[cScore] = x.it.scoreNum != null ? x.it.scoreNum : '';
  o[cComb] = Math.round(x.it.pct * 1000) / 10;
}
Object.assign(o, {
  [cSet]:x.it.set || '', [cAtt]:x.it.attended ? t('boothGames.export.yes') : t('boothGames.export.no'),
  [cPrize]:x.rank === 1 ? x.prize : '', [cRem]:x.it.remarks || ''
});
return o;
};
const sumHeader = [cGame,cCat,cRank,cId,cStu,cGr,cTime,cSec,
  ...(anyMath ? [cScore,cComb] : []), cSet,cAtt,cPrize,cRem];
const ws = XLSX.utils.json_to_sheet(all.map(x => rowOf(x, true)), { header:sumHeader });
ws['!cols'] = sumHeader.map(h => ({ wch: h === cStu ? 22 : h === cGame ? 30 : h === cPrize || h === cRem ? 30 : h === cCat ? 14 : 10 }));
const sheetSummary = t('boothGames.export.sheetSummary');
XLSX.utils.book_append_sheet(wb, ws, sheetSummary);
const used = new Set([sheetSummary]);
data.forEach(d => {
const rows = [];
d.cats.forEach(c => {
  const prize = rtPrizeVal(d.gid, c);
  c.entries.forEach(it => rows.push(rowOf({ d, c, it, rank:rtRankIn(d, it, c.entries), prize }, false)));
  c.pending.forEach(it => {
    const o = {
      [cCat]:c.label, [cRank]:'—', [cId]:regIdLabel(it.r.seq),
      [cStu]:it.r.studentName || '', [cGr]:it.r.grade || '',
      [cTime]:it.sec != null ? (it.time || fmtTimeSec(it.sec)) : t('boothGames.export.pending'), [cSec]:it.sec != null ? Math.round(it.sec * 1000) / 1000 : ''
    };
    if (d.isMath) { o[cScore] = it.scoreNum != null ? it.scoreNum : t('boothGames.export.pending'); o[cComb] = ''; }
    Object.assign(o, { [cSet]:it.set || '', [cAtt]:it.attended ? t('boothGames.export.yes') : t('boothGames.export.no'), [cPrize]:'', [cRem]:it.remarks || '' });
    rows.push(o);
  });
});
if (!rows.length) return;
const header = [cCat,cRank,cId,cStu,cGr,cTime,cSec,
  ...(d.isMath ? [cScore,cComb] : []), cSet,cAtt,cPrize,cRem];
const ws2 = XLSX.utils.json_to_sheet(rows, { header });
ws2['!cols'] = header.map(h => ({ wch: h === cStu ? 22 : h === cPrize || h === cRem ? 30 : h === cCat ? 14 : 10 }));
XLSX.utils.book_append_sheet(wb, ws2, rtSheetName(d.preset ? (isZh() ? d.preset.cn : d.preset.en) : gameDisplay(d.g), used));
});
XLSX.writeFile(wb, `BoothResults_${slugify(config.title || config.titleCn || 'event')}_${localDateStr()}.xlsx`);
showToast(t('boothGames.results.toasts.exportedResults', { count: all.length }), 'success');
}

// ---------- WhatsApp-ready summary ----------
async function rtCopySummary() {
const data = rtBuildData();
const lines = [t('boothGames.results.summary.header', { title: config.title || config.titleCn || 'Booth Games' }), `📅 ${eventRangeLabel(config)}`, ''];
let any = false;
data.forEach(d => {
const catLines = [];
d.cats.forEach(c => {
  const top = c.entries.filter(it => rtRankIn(d, it, c.entries) <= 3);
  if (!top.length) return;
  catLines.push(`▸ ${c.label} · 🎁 ${rtPrizeVal(d.gid, c)}`);
  top.forEach(it => {
    const rank = rtRankIn(d, it, c.entries);
    const tail = d.isMath
      ? `⏱ ${it.time || fmtTimeSec(it.sec)} · 🎯 ${it.scoreNum} · ⚖ ${(it.pct * 100).toFixed(1)}%`
      : (it.time || fmtTimeSec(it.sec));
    catLines.push(`${rtMedal(rank)} ${it.r.studentName || ''} (${it.r.grade || ''}) — ${tail}`);
  });
});
if (catLines.length) {
  lines.push(`${d.g.emoji || '🎮'} ${rtGameTitle(d)}`);
  if (d.isMath) lines.push(t('boothGames.results.summary.mathRule'));
  lines.push(...catLines, '');
  any = true;
}
});
if (!any) return showToast(t('boothGames.results.toasts.noResultsCopy'), 'error');
await copyText(lines.join('\n'));
showToast(t('boothGames.results.toasts.copiedSummary'), 'success');
}

// ---------- Printable award sheets (matches the paper form) ----------
function rtPrintHtml(data) {
const esc = escapeHtml;
const winLbl = esc(t('boothGames.results.print.winnerLabel'));
const sheets = data.map(d => {
const cols = d.isMath ? 6 : 5;
const rows = d.cats.map(c => {
  const prize = esc(rtPrizeVal(d.gid, c));
  const winners = c.entries.filter(it => rtRankIn(d, it, c.entries) === 1);
  const band = `<tr class="band"><td colspan="${cols}">${esc(c.label)}</td></tr>`;
  if (!winners.length) {
    return band + (d.isMath
      ? `<tr><td>${winLbl}</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td class="prize">${prize}</td></tr>`
      : `<tr><td>${winLbl}</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td class="prize">${prize}</td></tr>`);
  }
  return band + winners.map(w => d.isMath
    ? `<tr><td>${winLbl}</td><td class="name">${esc(w.r.studentName || '')}</td><td>${esc(w.r.grade || '')}</td><td>${esc(w.time || fmtTimeSec(w.sec))}</td><td>${esc(String(w.scoreNum))}</td><td class="prize">${prize}</td></tr>`
    : `<tr><td>${winLbl}</td><td class="name">${esc(w.r.studentName || '')}</td><td>${esc(w.r.grade || '')}</td><td>${esc(w.time || fmtTimeSec(w.sec))}</td><td class="prize">${prize}</td></tr>`).join('');
}).join('');
const head = d.isMath
  ? `<th style="width:12%">${esc(t('boothGames.results.cols.rank'))}</th><th style="width:26%">${esc(t('boothGames.results.cols.name'))}</th><th style="width:10%">${esc(t('boothGames.results.cols.grade'))}</th><th style="width:14%">${esc(t('boothGames.results.cols.time'))}</th><th style="width:10%">${esc(t('boothGames.results.cols.score'))}</th><th>${esc(t('boothGames.results.cols.prize'))}</th>`
  : `<th style="width:14%">${esc(t('boothGames.results.cols.rank'))}</th><th style="width:30%">${esc(t('boothGames.results.cols.name'))}</th><th style="width:12%">${esc(t('boothGames.results.cols.grade'))}</th><th style="width:16%">${esc(t('boothGames.results.cols.time'))}</th><th>${esc(t('boothGames.results.cols.prize'))}</th>`;
return `<div class="sheet"><div class="sheet-title" style="background:${d.color}">${esc(rtGameTitle(d))}</div>` +
  (d.isMath ? `<div class="sheet-note">${esc(t('boothGames.results.print.mathNote'))}</div>` : '') +
  `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}).join('');
const appendix = data.map(d => {
const cols = d.isMath ? 7 : 6;
const rows = d.cats.map(c => {
  if (!c.entries.length) return '';
  return `<tr class="band"><td colspan="${cols}">${esc(c.label)}</td></tr>` + c.entries.map(it => {
    const rank = rtRankIn(d, it, c.entries);
    return d.isMath
      ? `<tr><td>${rank}</td><td class="name">${esc(it.r.studentName || '')}</td><td>${esc(it.r.grade || '')}</td><td>${esc(it.time || fmtTimeSec(it.sec))}</td><td>${esc(String(it.scoreNum))}</td><td>${(it.pct * 100).toFixed(1)}%</td><td>${it.attended ? '✓' : ''}</td></tr>`
      : `<tr><td>${rank}</td><td class="name">${esc(it.r.studentName || '')}</td><td>${esc(it.r.grade || '')}</td><td>${esc(it.time || fmtTimeSec(it.sec))}</td><td>${esc(it.set || '')}</td><td>${it.attended ? '✓' : ''}</td></tr>`;
  }).join('');
}).join('');
if (!rows) return '';
const head = d.isMath
  ? `<th>${esc(t('boothGames.results.cols.rank'))}</th><th>${esc(t('boothGames.results.cols.name'))}</th><th>${esc(t('boothGames.results.cols.grade'))}</th><th>${esc(t('boothGames.results.cols.time'))}</th><th>${esc(t('boothGames.results.cols.score'))}</th><th>${esc(t('boothGames.results.cols.combined'))}</th><th>✓</th>`
  : `<th>${esc(t('boothGames.results.cols.rank'))}</th><th>${esc(t('boothGames.results.cols.name'))}</th><th>${esc(t('boothGames.results.cols.grade'))}</th><th>${esc(t('boothGames.results.cols.time'))}</th><th>${esc(t('boothGames.results.cols.set'))}</th><th>✓</th>`;
return `<div class="sheet"><div class="sheet-title" style="background:${d.color}">${esc(t('boothGames.results.print.gameFullRankings', { game: rtGameTitle(d) }))}</div>` +
  `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}).join('');
return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(t('boothGames.results.print.docTitle'))}</title><style>
body{font-family:-apple-system,'Segoe UI','PingFang TC','Microsoft JhengHei',sans-serif;color:#111;margin:24px;}
.hdr{text-align:center;margin-bottom:16px}.hdr h1{font-size:20px;margin:0 0 4px}.hdr p{margin:2px;font-size:12px;color:#333}
.sheet{border:2px solid #1e40af;margin:0 0 22px;page-break-inside:avoid}
.sheet-title{padding:8px 10px;text-align:center;font-weight:900;font-size:17px;border-bottom:2px solid #1e40af}
.sheet-note{padding:4px 10px;text-align:center;font-size:11px;font-weight:700;color:#0b7a6b;background:#f0fbf8;border-bottom:1.5px solid #1e40af}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{border:1.5px solid #1e40af;padding:8px;text-align:center}
th{font-weight:900}td.name{text-align:left;font-weight:700}.band td{font-weight:900}.prize{font-size:12px}
.appendix{page-break-before:always}.appendix h2{font-size:16px;text-align:center}
.foot{font-size:10px;color:#555;text-align:center;margin-top:10px}
@page{margin:12mm}
</style></head><body>
<div class="hdr"><h1>${esc(t('boothGames.results.print.header', { title: config.title || config.titleCn || 'Booth Games' }))}</h1><p>📅 ${esc(eventRangeLabel(config))}</p></div>
${sheets}
${appendix ? `<div class="appendix"><h2>${esc(t('boothGames.results.print.fullRankings'))}</h2>${appendix}</div>` : ''}
<div class="foot">${esc(t('boothGames.results.print.generatedFooter', { date: new Date().toLocaleString(dateLocale()) }))}</div>
<!-- ${Date.now()} --></body></html>`;
}
function rtPrintSheets() {
const data = rtBuildData();
if (!data.length) return showToast(t('boothGames.results.toasts.addGamesFirst'), 'error');
const html = rtPrintHtml(data);
let f = document.getElementById('rtPrintFrame');
if (!f) {
  f = document.createElement('iframe');
  f.id = 'rtPrintFrame';
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(f);
}
f.onload = () => {
  try { f.contentWindow.focus(); f.contentWindow.print(); showToast(t('boothGames.results.toasts.printReady'), 'info'); }
  catch (err) {
    const w = window.open('', '_blank');
    if (!w) return showToast(t('boothGames.results.toasts.allowPopups'), 'error');
    w.document.write(html); w.document.close(); w.focus(); w.print();
  }
};
f.srcdoc = html;
}

// ---------- bindings ----------
(function rtBind() {
const sec = document.getElementById('tab-results');
if (!sec || sec.dataset.bound) return;
sec.dataset.bound = '1';
try { Object.assign(rtUI, JSON.parse(localStorage.getItem('booth_results_ui') || '{}')); } catch {}
$('rtDepth').value = rtUI.depth;
$('rtAttended').checked = !!rtUI.attended;
$('rtSearch').addEventListener('input', renderResults);
$('rtDepth').addEventListener('change', e => { rtUI.depth = e.target.value; rtSaveUI(); renderResults(); });
$('rtAttended').addEventListener('change', e => { rtUI.attended = e.target.checked; rtSaveUI(); renderResults(); });
$('rtExportBtn').addEventListener('click', rtExportExcel);
$('rtPrintBtn').addEventListener('click', rtPrintSheets);
$('rtCopyBtn').addEventListener('click', rtCopySummary);
const wrap = $('rtGames');
wrap.addEventListener('change', e => {
  const mp = e.target.closest('[data-rt-map]');
  if (mp) {
    const s = rtMapStore(); s[mp.dataset.rtMap] = mp.value; rtSaveMap(s);
    renderResults();
    showToast(t('boothGames.results.toasts.categoriesUpdated'), 'success');
    return;
  }
  const pr = e.target.closest('[data-rt-prize]');
  if (pr) {
    const s = rtPrizeStore(); s[pr.dataset.rtPrize] = pr.value; rtSavePrize(s);
    renderResults();
    showToast(t('boothGames.results.toasts.prizeSaved'), 'success');
  }
});
wrap.addEventListener('click', e => {
  const go = e.target.closest('[data-rt-goto]');
  if (go) { switchTab(go.dataset.rtGoto || 'regs'); return; }
  const rec = e.target.closest('[data-rt-record]');
  if (rec) {
    $('regGameFilter').value = rec.dataset.rtRecord;
    persistFilters();
    switchTab('regs');
    showToast(t('boothGames.results.toasts.filteredToRecord'), 'info');
    return;
  }
  const more = e.target.closest('[data-rt-more]');
  if (more) {
    const k = more.dataset.rtMore;
    if (rtExpanded.has(k)) rtExpanded.delete(k); else rtExpanded.add(k);
    renderResults();
    return;
  }
  const open = e.target.closest('[data-rt-open]');
  if (open) openDrawer(open.dataset.rtOpen);
});
document.addEventListener('keydown', e => {
  if (e.key === '/' && activeTab() === 'results' && !e.target.closest('input,textarea,select')) {
    e.preventDefault();
    $('rtSearch').focus();
  }
});
})();

window.addEventListener('beforeunload', () => {
  unsubs.forEach(fn => fn());
  if (autoReconcileTimer) clearTimeout(autoReconcileTimer);
  if (ciScanner && ciCamActive) ciScanner.stop().catch(() => {});
  
});

// ============================================
// 📞 FOLLOW UPS TAB 學生跟進
// Lists every student with contact + DT details.
// Group & Enrolled are staged locally and only
// written on explicit Save, under a NEW node:
// registrations/{rid}/followUp { group, enrolled }
// ============================================
const fuEdits = {};
let fuSelected = new Set();
let fuLastVisible = [];
let fuSaving = false;
let fuLastEid = null;

function fuSaved(rid) { return regs[rid]?.followUp || {}; }
function fuVal(rid) {
const s = fuSaved(rid), e = fuEdits[rid] || {};
return { group:e.group ?? s.group ?? 'none', enrolled:e.enrolled ?? s.enrolled ?? 'no' };
}
function fuDirty(rid) { return !!fuEdits[rid]; }
function fuSetEdit(rid, field, value) {
if (!regs[rid]) return;
const s = fuSaved(rid);
const def = field === 'group' ? 'none' : 'no';
const next = { ...(fuEdits[rid] || {}) };
if (value === (s[field] ?? def)) delete next[field]; else next[field] = value;
if (Object.keys(next).length) fuEdits[rid] = next; else delete fuEdits[rid];
fuMarkRow(rid);
fuRefreshBar();
fuRenderStats();
}
function fuMarkRow(rid) {
const tr = $('fuTableBody').querySelector(`tr[data-fu-row="${rid}"]`);
if (!tr) return;
const dirty = fuDirty(rid);
tr.classList.toggle('fu-row-dirty', dirty);
const dot = tr.querySelector('.fu-dot');
if (dot) dot.classList.toggle('hidden', !dirty);
const v = fuVal(rid);
const gs = tr.querySelector('[data-fu-group]');
if (gs) { gs.value = v.group; gs.className = 'fu-select fu-g-' + v.group; }
const es = tr.querySelector('[data-fu-enrolled]');
if (es) { es.value = v.enrolled; es.className = 'fu-select fu-e-' + v.enrolled; }
}
function fuRefreshBar() {
Object.keys(fuEdits).forEach(id => { if (!regs[id]) delete fuEdits[id]; });
const n = Object.keys(fuEdits).length;
$('fuSaveBar').classList.toggle('hidden', n === 0);
$('fuDirtyChip').textContent = t('boothGames.followups.saveBar.unsavedCount', { count: n });
}
function fuRenderStats() {
const all = Object.entries(regs);
let dt = 0, grp = 0, en = 0, call = 0;
all.forEach(([id, r]) => {
  const v = fuVal(id);
  if (Object.keys(r.diagnosticTests || {}).length) dt++;
  if (v.group !== 'none') grp++;
  if (v.enrolled === 'yes') en++;
  if (v.enrolled !== 'yes' && v.group === 'none') call++;
});
$('fuStats').innerHTML =
  `<span class="fu-stat">${escapeHtml(t('boothGames.followups.stats.students', { count: all.length }))}</span>` +
  `<span class="fu-stat s-violet">${escapeHtml(t('boothGames.followups.stats.dtTaken', { count: dt }))}</span>` +
  `<span class="fu-stat s-teal">${escapeHtml(t('boothGames.followups.stats.inGroup', { count: grp }))}</span>` +
  `<span class="fu-stat s-green">${escapeHtml(t('boothGames.followups.stats.enrolled', { count: en }))}</span>` +
  `<span class="fu-stat s-amber">${escapeHtml(t('boothGames.followups.stats.toFollowUp', { count: call }))}</span>`;
}
function fuFiltered() {
const q = ($('fuSearch').value || '').trim().toLowerCase();
const gf = $('fuGroupFilter').value, ef = $('fuEnrolledFilter').value;
const df = $('fuDtFilter').value, cf = $('fuCurrentFilter').value, af = $('fuAppFilter').value;
const sort = $('fuSort').value;
const entries = Object.entries(regs).filter(([id, r]) => {
  const v = fuVal(id);
  if (gf && v.group !== gf) return false;
  if (ef && v.enrolled !== ef) return false;
  if (cf && (r.isCurrentStudent || 'no') !== cf) return false;
  if (af) {
    const w = !!r.contactApps?.wechat, wa = !!r.contactApps?.whatsapp;
    if (af === 'wechat' && !w) return false;
    if (af === 'whatsapp' && !wa) return false;
    if (af === 'none' && (w || wa)) return false;
  }
  const dts = Object.values(r.diagnosticTests || {}).filter(Boolean);
  if (df === 'taken' && !dts.length) return false;
  if (df === 'none' && dts.length) return false;
  if (df === 'sent' && !dts.some(d => d.transferredAt)) return false;
  if (df === 'pending' && !dts.some(d => !d.transferredAt)) return false;
  if (q) {
    const hay = [regIdLabel(r.seq), r.studentName, r.school, r.parentPhone, r.code, r.wechatId, r.currentCenter]
      .filter(Boolean).join(' ').toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
});
const cmp = {
  newest:(a, b) => String(b[1].submittedAt || '').localeCompare(String(a[1].submittedAt || '')),
  name:(a, b) => String(a[1].studentName || '').localeCompare(String(b[1].studentName || ''), 'zh-Hant'),
  grade:(a, b) => gradeIdx(a[1].grade) - gradeIdx(b[1].grade),
  age:(a, b) => (Number(a[1].ageYears) || 0) - (Number(b[1].ageYears) || 0),
  id:(a, b) => (Number(a[1].seq) || 0) - (Number(b[1].seq) || 0)
}[sort] || (() => 0);
return entries.sort(cmp);
}
function fuRowHtml(id, r) {
const v = fuVal(id);
const dirty = fuDirty(id);
const apps = [
  r.contactApps?.wechat ? '<span class="app-badge app-wechat">💬 WeChat</span>' : '',
  r.contactApps?.whatsapp ? '<span class="app-badge app-whatsapp">📱 WhatsApp</span>' : ''
].join(' ') || '<span class="cell-sub">—</span>';
const kumon = r.isCurrentStudent === 'yes'
  ? `<div>${escapeHtml(t('boothGames.followups.table.yes'))}</div><div class="cell-sub">${escapeHtml(r.currentCenter || '')}</div>`
  : `<span class="prospect-chip">${escapeHtml(t('boothGames.followups.table.no'))}</span>`;
const dts = Object.values(r.diagnosticTests || {}).filter(Boolean);
const dtCell = dts.length
  ? dts.slice(0, 2).map(d => {
      const subj = dtSubjectLabel(d.subject);
      const bits = [subj, d.test].filter(Boolean).join(' ') || 'DT';
      const res = [d.score, d.time].filter(Boolean).join(' · ');
      const tip = [subj, d.date, d.test, d.score && t('boothGames.followups.table.dtScore', { val: d.score }), d.time && t('boothGames.followups.table.dtTime', { val: d.time }),
        d.transferredAt ? t('boothGames.followups.table.dtSent') : t('boothGames.followups.table.dtNotSent')].filter(Boolean).join(' · ');
      return `<span class="fu-dt-chip ${fuDtClass(d.subject)}${d.transferredAt ? ' sent' : ''}" title="${escapeHtml(tip)}">${d.transferredAt ? '✅' : '📝'} ${escapeHtml(bits)}${res ? ' · ' + escapeHtml(res) : ''}</span>`;
    }).join('') + (dts.length > 2 ? `<span class="fu-dt-more">+${dts.length - 2}</span>` : '')
  : `<span class="cell-sub">${escapeHtml(t('boothGames.followups.table.dtNotTaken'))}</span>`;
const phone = r.parentPhone
  ? `<a class="fu-tel" href="tel:${escapeHtml(r.parentPhone)}">${escapeHtml(r.parentPhone)}</a>`
  : '<span class="cell-sub">—</span>';
const age = r.ageYears != null
  ? `<span title="${escapeHtml(t('boothGames.drawer.info.ageFull', { years: r.ageYears, months: r.ageMonths ?? 0 }))}">${escapeHtml(t('boothGames.regs.table.ageShort', { years: r.ageYears }))}</span>`
  : '<span class="cell-sub">—</span>';
return `<tr data-fu-row="${escapeHtml(id)}" class="${dirty ? 'fu-row-dirty' : ''}${fuSelected.has(id) ? ' row-selected' : ''}">` +
  `<td class="col-check"><input type="checkbox" data-fu-check="${escapeHtml(id)}" ${fuSelected.has(id) ? 'checked' : ''}></td>` +
  `<td class="row-num" style="font-family:'Courier New',monospace;font-weight:800;color:#245a94;">${escapeHtml(regIdLabel(r.seq))}</td>` +
  `<td><div class="cell-name">${escapeHtml(r.studentName || '')}<span class="fu-dot${dirty ? '' : ' hidden'}" title="${escapeHtml(t('boothGames.followups.table.unsavedTitle'))}">●</span></div>${r.wechatId ? `<div class="cell-sub">💬 ${escapeHtml(r.wechatId)}</div>` : ''}</td>` +
  `<td><span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(r.grade || '')}</span></td>` +
  `<td class="fu-school">${escapeHtml(r.school || '') || '<span class="cell-sub">—</span>'}</td>` +
  `<td>${age}</td>` +
  `<td>${phone}</td>` +
  `<td>${apps}</td>` +
  `<td>${kumon}</td>` +
  `<td class="fu-dt-cell">${dtCell}</td>` +
  `<td><select class="fu-select fu-g-${v.group}" data-fu-group="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.followups.table.groupSelectTitle'))}">` +
    `<option value="none" ${v.group === 'none' ? 'selected' : ''}>${escapeHtml(t('boothGames.followups.table.optNone'))}</option>` +
    `<option value="wechat" ${v.group === 'wechat' ? 'selected' : ''}>${escapeHtml(t('boothGames.followups.table.optWeChat'))}</option>` +
    `<option value="whatsapp" ${v.group === 'whatsapp' ? 'selected' : ''}>${escapeHtml(t('boothGames.followups.table.optWhatsApp'))}</option>` +
  `</select></td>` +
  `<td><select class="fu-select fu-e-${v.enrolled}" data-fu-enrolled="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.followups.table.enrolledSelectTitle'))}">` +
    `<option value="no" ${v.enrolled === 'no' ? 'selected' : ''}>${escapeHtml(t('boothGames.followups.table.optEnrolledNo'))}</option>` +
    `<option value="yes" ${v.enrolled === 'yes' ? 'selected' : ''}>${escapeHtml(t('boothGames.followups.table.optEnrolledYes'))}</option>` +
  `</select></td>` +
  `<td><button type="button" class="btn-small primary" data-fu-open="${escapeHtml(id)}" title="${escapeHtml(t('boothGames.followups.table.openRecordTitle'))}">👁</button></td>` +
  `</tr>`;
}
function renderFollowups() {
if (creatingNew) return;
const tbody = $('fuTableBody'); if (!tbody) return;
if (fuLastEid !== currentEventId) {
  fuLastEid = currentEventId;
  fuSelected.clear();
  Object.keys(fuEdits).forEach(k => delete fuEdits[k]);
  const s = $('fuSearch'); if (s) s.value = '';
}
[...fuSelected].forEach(id => { if (!regs[id]) fuSelected.delete(id); });
Object.keys(fuEdits).forEach(id => { if (!regs[id]) delete fuEdits[id]; });
const entries = fuFiltered();
fuLastVisible = entries.map(([id]) => id);
tbody.innerHTML = entries.map(([id, r]) => fuRowHtml(id, r)).join('');
$('fuEmpty').classList.toggle('hidden', entries.length > 0);
$('fuCount').textContent = t('boothGames.followups.table.countSummary', { shown: entries.length, total: Object.keys(regs).length });
$('fuBulkBar').classList.toggle('hidden', fuSelected.size === 0);
$('fuBulkCount').textContent = t('boothGames.followups.bulk.selectedCount', { count: fuSelected.size });
const all = $('fuCheckAll');
all.checked = fuLastVisible.length > 0 && fuLastVisible.every(id => fuSelected.has(id));
all.indeterminate = fuSelected.size > 0 && !all.checked;
fuRenderStats();
fuRefreshBar();
}
async function saveFollowups() {
if (fuSaving) return;
const ids = Object.keys(fuEdits).filter(id => regs[id]);
if (!ids.length) return showToast(t('boothGames.followups.saveBar.nothingToSave'), 'info');
fuSaving = true;
const btn = $('fuSaveBtn');
btn.disabled = true; btn.textContent = t('boothGames.followups.saveBar.savingBtn');
const now = new Date().toISOString();
const by = auth.currentUser?.email || '';
const updates = {}, prev = {}, prevEdits = {};
ids.forEach(id => {
  const r = regs[id];
  prev[id] = r.followUp;
  prevEdits[id] = fuEdits[id];
  const v = fuVal(id);
  const obj = { group:v.group, enrolled:v.enrolled, updatedAt:now, updatedBy:by };
  r.followUp = obj;
  updates[`boothEvents/${currentEventId}/registrations/${id}/followUp`] = obj;
  delete fuEdits[id];
});
renderFollowups();
try {
  await update(ref(db), updates);
  showToast(t('boothGames.followups.saveBar.savedToast', { count: ids.length }), 'success');
} catch (err) {
  ids.forEach(id => {
    if (regs[id]) {
      if (prev[id] === undefined) delete regs[id].followUp; else regs[id].followUp = prev[id];
    }
    if (prevEdits[id]) fuEdits[id] = prevEdits[id];
  });
  renderFollowups();
  showToast(errMsg(err), 'error');
} finally {
  fuSaving = false;
  btn.disabled = false;
  btn.textContent = t('boothGames.followups.saveBar.saveBtn');
}
}
function exportFuExcel(ids) {
if (typeof XLSX === 'undefined') return showToast(t('boothGames.export.xlsxNotLoaded'), 'error');
const list = (ids || fuFiltered().map(([id]) => id)).map(id => [id, regs[id]]).filter(([, r]) => r);
if (!list.length) return showToast(t('boothGames.followups.export.noStudents'), 'error');
const rows = list.map(([id, r]) => {
  const v = fuVal(id);
  const dts = Object.values(r.diagnosticTests || {}).filter(Boolean);
  return {
    [t('boothGames.export.colId')]:regIdLabel(r.seq),
    [t('boothGames.export.colName')]:r.studentName || '',
    [t('boothGames.export.colGrade')]:r.grade || '',
    [t('boothGames.export.colSchool')]:r.school || '',
    [t('boothGames.export.colAge')]:r.ageYears ?? '',
    [t('boothGames.export.colPhone')]:r.parentPhone || '',
    [t('boothGames.export.colWeChat')]:r.contactApps?.wechat ? 'Y' : '',
    [t('boothGames.export.colWhatsApp')]:r.contactApps?.whatsapp ? 'Y' : '',
    [t('boothGames.export.colWeChatId')]:r.wechatId || '',
    [t('boothGames.export.colCurrent')]:r.isCurrentStudent === 'yes' ? t('boothGames.export.yes') : t('boothGames.export.no'),
    [t('boothGames.export.colCenter')]:r.currentCenter || '',
    [t('boothGames.export.colKcNo')]:r.kcNo || '',
    [t('boothGames.export.colDtTaken')]:dts.length,
    [t('boothGames.export.colDtResults')]:dts.map(d => [d.subject, d.date, d.test, d.score, d.time, d.transferredAt ? t('boothGames.export.dtSentVal') : t('boothGames.export.dtPendingVal')].filter(Boolean).join(' · ')).join(' ; '),
    [t('boothGames.export.colGroup')]:v.group,
    [t('boothGames.export.colEnrolled')]:v.enrolled,
    [t('boothGames.export.colStatus')]:r.status || 'registered',
    [t('boothGames.export.colSubmitted')]:r.submittedAt || '',
    [t('boothGames.export.colRemarks')]:r.remarks || ''
  };
});
const ws = XLSX.utils.json_to_sheet(rows);
ws['!cols'] = [{ wch:8 },{ wch:22 },{ wch:8 },{ wch:26 },{ wch:6 },{ wch:15 },{ wch:8 },{ wch:10 },{ wch:16 },{ wch:9 },{ wch:20 },{ wch:16 },{ wch:9 },{ wch:60 },{ wch:10 },{ wch:9 },{ wch:11 },{ wch:22 },{ wch:30 }];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, t('boothGames.export.sheetFollowUps'));
XLSX.writeFile(wb, `BoothFollowUps_${slugify(config.title || config.titleCn || 'event')}_${localDateStr()}.xlsx`);
showToast(t('boothGames.followups.export.exportedToast', { count: list.length }), 'success');
}
async function fuCopyCallList() {
const list = fuFiltered().filter(([id]) => fuVal(id).enrolled !== 'yes');
if (!list.length) return showToast(t('boothGames.followups.calls.noUnenrolled'), 'error');
const lines = [
  t('boothGames.followups.calls.header', { title: config.title || config.titleCn || 'Booth Games' }),
  `📅 ${eventRangeLabel(config)}`, ''
];
list.forEach(([id, r]) => {
  const v = fuVal(id);
  const apps = [r.contactApps?.wechat ? 'WeChat' : '', r.contactApps?.whatsapp ? 'WhatsApp' : ''].filter(Boolean).join('/') || '—';
  lines.push(`${r.studentName || ''} (${r.grade || ''}) — ${r.parentPhone || t('boothGames.followups.calls.noPhone')} · ${apps}${v.group !== 'none' ? t('boothGames.followups.calls.inGroup', { group: v.group }) : ''}`);
});
await copyText(lines.join('\n'));
showToast(t('boothGames.followups.calls.copiedToast', { count: list.length }), 'success');
}
(function fuBind() {
const sec = document.getElementById('tab-followups');
if (!sec || sec.dataset.bound) return;
sec.dataset.bound = '1';
const ids = ['fuSearch','fuGroupFilter','fuEnrolledFilter','fuDtFilter','fuCurrentFilter','fuAppFilter','fuSort'];
const persist = () => {
  try {
    localStorage.setItem('booth_fu_filters', JSON.stringify({
      group:$('fuGroupFilter').value, enrolled:$('fuEnrolledFilter').value, dt:$('fuDtFilter').value,
      current:$('fuCurrentFilter').value, app:$('fuAppFilter').value, sort:$('fuSort').value
    }));
  } catch {}
};
try {
  const f = JSON.parse(localStorage.getItem('booth_fu_filters') || '{}');
  if (f.group) $('fuGroupFilter').value = f.group;
  if (f.enrolled) $('fuEnrolledFilter').value = f.enrolled;
  if (f.dt) $('fuDtFilter').value = f.dt;
  if (f.current) $('fuCurrentFilter').value = f.current;
  if (f.app) $('fuAppFilter').value = f.app;
  if (f.sort) $('fuSort').value = f.sort;
} catch {}
ids.forEach(id => $(id).addEventListener('input', () => { persist(); renderFollowups(); }));
$('fuClearFilters').addEventListener('click', () => {
  $('fuSearch').value = '';
  $('fuGroupFilter').value = ''; $('fuEnrolledFilter').value = ''; $('fuDtFilter').value = '';
  $('fuCurrentFilter').value = ''; $('fuAppFilter').value = ''; $('fuSort').value = 'newest';
  persist(); renderFollowups();
});
$('fuCheckAll').addEventListener('change', e => {
  if (e.target.checked) fuLastVisible.forEach(id => fuSelected.add(id));
  else fuSelected.clear();
  renderFollowups();
});
const tbody = $('fuTableBody');
tbody.addEventListener('change', e => {
  const g = e.target.closest('[data-fu-group]');
  if (g) { fuSetEdit(g.dataset.fuGroup, 'group', g.value); return; }
  const en = e.target.closest('[data-fu-enrolled]');
  if (en) { fuSetEdit(en.dataset.fuEnrolled, 'enrolled', en.value); return; }
  const ch = e.target.closest('[data-fu-check]');
  if (ch) {
    const id = ch.dataset.fuCheck;
    if (ch.checked) fuSelected.add(id); else fuSelected.delete(id);
    renderFollowups();
  }
});
tbody.addEventListener('click', e => {
  const open = e.target.closest('[data-fu-open]');
  if (open) { openDrawer(open.dataset.fuOpen); return; }
  if (e.target.closest('select,input,a,button')) return;
  const tr = e.target.closest('[data-fu-row]');
  if (tr) openDrawer(tr.dataset.fuRow);
});
const stage = (field, value) => {
  const targets = [...fuSelected].filter(id => regs[id]);
  if (!targets.length) return;
  targets.forEach(id => fuSetEdit(id, field, value));
  renderFollowups();
  showToast(t('boothGames.followups.bulk.stagedToast', { count: targets.length }), 'info');
};
$('fuBulkGroupNone').addEventListener('click', () => stage('group', 'none'));
$('fuBulkGroupWeChat').addEventListener('click', () => stage('group', 'wechat'));
$('fuBulkGroupWhatsApp').addEventListener('click', () => stage('group', 'whatsapp'));
$('fuBulkEnrollYes').addEventListener('click', () => stage('enrolled', 'yes'));
$('fuBulkEnrollNo').addEventListener('click', () => stage('enrolled', 'no'));
$('fuBulkExportBtn').addEventListener('click', () => exportFuExcel([...fuSelected]));
$('fuBulkClearBtn').addEventListener('click', () => { fuSelected.clear(); renderFollowups(); });
$('fuExportBtn').addEventListener('click', () => exportFuExcel());
$('fuCopyCallsBtn').addEventListener('click', fuCopyCallList);
$('fuDiscardBtn').addEventListener('click', () => {
  Object.keys(fuEdits).forEach(k => delete fuEdits[k]);
  renderFollowups();
  showToast(t('boothGames.followups.saveBar.discardedToast'), 'info');
});
$('fuSaveBtn').addEventListener('click', saveFollowups);
})();

// DT pill color per subject 科目顏色
function fuDtClass(subject) {
const s = String(subject || '').toLowerCase();
if (s.includes('efl')) return 'fu-dt-efl';
if (s.includes('erp')) return 'fu-dt-erp';
if (s.includes('chinese') || s.includes('中文')) return 'fu-dt-chinese';
if (s.includes('math') || s.includes('數學')) return 'fu-dt-math';
return 'fu-dt-other';
}

// ============================================
// ✏️ EDIT STUDENT INFO 編輯學生資料
// Editable Child / Contact / Kumon sections in
// the drawer. Staged locally, written on Save.
// ============================================
const infoEdits = {};
const infoDirty = new Set();
const infoEditing = new Set();
let infoSaving = false;

function infoDrop(rid) { delete infoEdits[rid]; infoDirty.delete(rid); infoEditing.delete(rid); }
function infoVals(rid) {
const r = regs[rid] || {};
const e = infoEdits[rid] || {};
const pick = k => e[k] ?? r[k] ?? '';
return {
  studentName:pick('studentName'), grade:pick('grade'), school:pick('school'),
  birthday:pick('birthday'), parentPhone:pick('parentPhone'),
  wechat:e.wechat ?? !!r.contactApps?.wechat,
  whatsapp:e.whatsapp ?? !!r.contactApps?.whatsapp,
  wechatId:pick('wechatId'),
  current:e.current ?? (r.isCurrentStudent || 'no'),
  currentCenter:pick('currentCenter'), currentSubjects:pick('currentSubjects'),
  interests:e.interests ?? normalizeInterests(r.interests)
};
}
function infoSetEdit(rid, field, value) {
infoEdits[rid] = infoEdits[rid] || {};
infoEdits[rid][field] = value;
infoDirty.add(rid);
$('drawerBody').querySelectorAll('[data-info-dirty]').forEach(c => c.classList.remove('hidden'));
}
function infoAgeHint(rid) {
const wrap = $('dwInfoWrap'); if (!wrap) return;
const inp = wrap.querySelector('[data-info="birthday"]');
const hint = wrap.querySelector('[data-info-age]');
if (!inp || !hint) return;
const a = inp.value ? calcAge(inp.value) : null;
hint.textContent = a ? `🎂 ${t('boothGames.drawer.info.ageFull', { years: a.years, months: a.months })}` : t('boothGames.drawer.info.ageAutoHint');
hint.classList.toggle('has-age', !!a);
}
function infoSectionsHtml(r, rid) {
if (!infoEditing.has(rid)) {
const apps = [r.contactApps?.wechat ? '💬 WeChat' : '', r.contactApps?.whatsapp ? '📱 WhatsApp' : ''].filter(Boolean).join(' · ');
const interests = normalizeInterests(r.interests).map(i => `<span class="interest-chip">${escapeHtml(interestLabel(i, lang()))}</span>`).join('');
return `<div class="info-bar"><span class="info-bar-title">${escapeHtml(t('boothGames.drawer.info.studentRecord'))}</span>` +
  `<button type="button" class="btn ghost small" data-info-edit>${escapeHtml(t('boothGames.drawer.info.editBtn'))}</button></div>` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.childSection'))}</h4>` +
  dwRow(t('boothGames.drawer.info.nameLabel'), escapeHtml(r.studentName || '')) +
  dwRow(t('boothGames.drawer.info.gradeLabel'), `<span class="grade-chip band-${gradeBand(r.grade)}">${escapeHtml(gradeLabel(r.grade, lang()))}</span>`) +
  dwRow(t('boothGames.drawer.info.schoolLabel'), escapeHtml(r.school || '')) +
  dwRow(t('boothGames.drawer.info.birthdayLabel'), escapeHtml(r.birthday ? fmtDate(r.birthday, false) : '')) +
  dwRow(t('boothGames.drawer.info.ageLabel'), r.ageYears != null ? escapeHtml(t('boothGames.drawer.info.ageFull', { years: r.ageYears, months: r.ageMonths ?? 0 })) : '') +
  `</div>` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.contactSection'))}</h4>` +
  dwRow(t('boothGames.drawer.info.phoneLabel'), r.parentPhone ? `<a href="tel:${escapeHtml(r.parentPhone)}">${escapeHtml(r.parentPhone)}</a>` : '') +
  dwRow(t('boothGames.drawer.info.appsLabel'), escapeHtml(apps)) +
  dwRow(t('boothGames.drawer.info.wechatIdLabel'), escapeHtml(r.wechatId || '')) +
  `</div>` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.kumonSection'))}</h4>` +
  dwRow(t('boothGames.drawer.info.currentStudentLabel'), escapeHtml(r.isCurrentStudent === 'yes' ? t('boothGames.drawer.info.yes') : t('boothGames.drawer.info.no'))) +
  (r.isCurrentStudent === 'yes' ? dwRow(t('boothGames.drawer.info.centerLabel'), escapeHtml(r.currentCenter)) + dwRow(t('boothGames.drawer.info.subjectsLabel'), escapeHtml(r.currentSubjects)) : '') +
  dwRow(t('boothGames.drawer.info.interestedLabel'), `<div class="dw-chips">${interests || '—'}</div>`) +
  `</div>`;
}
const v = infoVals(rid);
const gradeOpts = `<option value="">${escapeHtml(t('boothGames.drawer.info.gradePlaceholder'))}</option>` + GRADES.map(g => `<option value="${g}" ${g === v.grade ? 'selected' : ''}>${escapeHtml(gradeLabel(g, lang()))}</option>`).join('');
const intChips = INTERESTS.map(o => `<button type="button" class="mr-chip${v.interests.includes(o.id) ? ' selected' : ''}" data-info-int="${o.id}" title="${escapeHtml(isZh() ? o.en : o.cn)}">${escapeHtml(isZh() ? o.cn : o.en)}</button>`).join('');
return `<div class="info-bar editing"><span class="info-bar-title">${escapeHtml(t('boothGames.drawer.info.editingTitle'))}</span>` +
  `<span class="draft-chip${infoDirty.has(rid) ? '' : ' hidden'}" data-info-dirty>${escapeHtml(t('boothGames.drawer.info.unsavedChip'))}</span></div>` +
  `<div class="info-zone">` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.childSection'))}</h4><div class="mr-grid inner">` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.nameRequiredLabel'))}</label><input type="text" data-info="studentName" maxlength="60" value="${escapeHtml(v.studentName)}"></div>` +
  `<div class="mr-field"><label>${escapeHtml(t('boothGames.drawer.info.gradeRequiredLabel'))}</label><select data-info="grade">${gradeOpts}</select></div>` +
  `<div class="mr-field"><label>${escapeHtml(t('boothGames.drawer.info.birthdayLabel'))}</label><input type="date" data-info="birthday" max="${localDateStr()}" value="${escapeHtml(v.birthday)}"><span class="mr-sub" data-info-age></span></div>` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.schoolLabel'))}</label><input type="text" data-info="school" maxlength="80" value="${escapeHtml(v.school)}"></div>` +
  `</div></div>` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.contactSection'))}</h4><div class="mr-grid inner">` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.phoneLabel'))}</label><input type="tel" data-info="parentPhone" maxlength="20" placeholder="${escapeHtml(t('boothGames.drawer.info.phonePlaceholder'))}" value="${escapeHtml(v.parentPhone)}"></div>` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.contactAppsLabel'))}</label><div class="mr-chips">` +
  `<button type="button" class="mr-chip${v.wechat ? ' selected' : ''}" data-info-app="wechat">${escapeHtml(t('boothGames.drawer.info.wechat'))}</button>` +
  `<button type="button" class="mr-chip${v.whatsapp ? ' selected' : ''}" data-info-app="whatsapp">${escapeHtml(t('boothGames.drawer.info.whatsapp'))}</button>` +
  `</div></div>` +
  `<div class="mr-field span2${v.wechat ? '' : ' hidden'}"><label>${escapeHtml(t('boothGames.drawer.info.wechatIdLabel'))}</label><input type="text" data-info="wechatId" maxlength="60" value="${escapeHtml(v.wechatId)}"></div>` +
  `</div></div>` +
  `<div class="dw-section"><h4>${escapeHtml(t('boothGames.drawer.info.kumonSection'))}</h4><div class="mr-grid inner">` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.currentQuestion'))}</label><div class="mr-chips">` +
  `<button type="button" class="mr-chip${v.current === 'yes' ? ' selected' : ''}" data-info-cur="yes">${escapeHtml(t('boothGames.drawer.info.yes'))}</button>` +
  `<button type="button" class="mr-chip${v.current !== 'yes' ? ' selected' : ''}" data-info-cur="no">${escapeHtml(t('boothGames.drawer.info.no'))}</button>` +
  `</div></div>` +
  `<div class="mr-field span2${v.current === 'yes' ? '' : ' hidden'}"><div class="mr-grid inner">` +
  `<div class="mr-field"><label>${escapeHtml(t('boothGames.drawer.info.centerRequiredLabel'))}</label><input type="text" data-info="currentCenter" maxlength="60" value="${escapeHtml(v.currentCenter)}"></div>` +
  `<div class="mr-field"><label>${escapeHtml(t('boothGames.drawer.info.subjectsRequiredLabel'))}</label><input type="text" data-info="currentSubjects" maxlength="60" value="${escapeHtml(v.currentSubjects)}"></div>` +
  `</div></div>` +
  `<div class="mr-field span2"><label>${escapeHtml(t('boothGames.drawer.info.interestsFieldLabel'))}</label><div class="mr-chips">${intChips}</div></div>` +
  `</div></div>` +
  `</div>` +
  `<div class="res-save-bar info-save-bar"><span class="res-status">${escapeHtml(t('boothGames.drawer.info.changesApplyHint'))}</span>` +
  `<button type="button" class="btn ghost small" data-info-cancel>${escapeHtml(t('boothGames.drawer.info.cancelBtn'))}</button>` +
  `<button type="button" class="btn primary small" data-info-save>${escapeHtml(t('boothGames.drawer.info.saveInfoBtn'))}</button></div>`;
}
function refreshInfo(rid) {
const wrap = $('dwInfoWrap'); if (!wrap || !regs[rid]) return;
wrap.innerHTML = infoSectionsHtml(regs[rid], rid);
bindInfo(rid);
infoAgeHint(rid);
}
function bindInfo(rid) {
const wrap = $('dwInfoWrap'); if (!wrap) return;
wrap.querySelector('[data-info-edit]')?.addEventListener('click', () => {
  infoEditing.add(rid);
  refreshInfo(rid);
});
wrap.querySelector('[data-info-cancel]')?.addEventListener('click', () => {
  infoDrop(rid);
  refreshInfo(rid);
  showToast(t('boothGames.drawer.info.discardedToast'), 'info');
});
wrap.querySelector('[data-info-save]')?.addEventListener('click', () => saveInfo(rid));
wrap.querySelectorAll('[data-info]').forEach(inp => {
  const fn = () => {
    infoSetEdit(rid, inp.dataset.info, inp.value);
    inp.classList.remove('invalid');
    if (inp.dataset.info === 'birthday') infoAgeHint(rid);
  };
  inp.addEventListener('input', fn);
  inp.addEventListener('change', fn);
});
wrap.querySelectorAll('[data-info-app]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.infoApp;
  infoSetEdit(rid, k, !infoVals(rid)[k]);
  refreshInfo(rid);
}));
wrap.querySelectorAll('[data-info-cur]').forEach(b => b.addEventListener('click', () => {
  infoSetEdit(rid, 'current', b.dataset.infoCur);
  refreshInfo(rid);
}));
wrap.querySelectorAll('[data-info-int]').forEach(b => b.addEventListener('click', () => {
  const id = b.dataset.infoInt;
  const o = INTERESTS.find(x => x.id === id);
  let list = [...infoVals(rid).interests];
  if (o?.exclusive) {
    list = list.includes(id) ? list.filter(x => x !== id) : [id];
  } else {
    list = list.filter(x => !INTERESTS.find(y => y.id === x)?.exclusive);
    list = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
  }
  infoSetEdit(rid, 'interests', list);
  refreshInfo(rid);
}));
infoAgeHint(rid);
}
async function saveInfo(rid) {
if (infoSaving) return;
const r = regs[rid]; if (!r) return;
const v = infoVals(rid);
const wrap = $('dwInfoWrap');
const mark = sel => { const el = wrap?.querySelector(sel); if (el) { el.classList.add('invalid'); el.focus(); } };
const name = String(v.studentName || '').trim();
const grade = v.grade;
const birth = String(v.birthday || '').trim();
const phone = String(v.parentPhone || '').trim();
if (!name) { mark('[data-info="studentName"]'); return showToast(t('boothGames.drawer.info.errName'), 'error'); }
if (!grade) { mark('[data-info="grade"]'); return showToast(t('boothGames.drawer.info.errGrade'), 'error'); }
if (birth && !calcAge(birth)) { mark('[data-info="birthday"]'); return showToast(t('boothGames.drawer.info.errBirthday'), 'error'); }
if (phone && !validPhone(phone)) { mark('[data-info="parentPhone"]'); return showToast(t('boothGames.drawer.info.errPhone'), 'error'); }
const current = v.current === 'yes' ? 'yes' : 'no';
const center = String(v.currentCenter || '').trim();
const subjects = String(v.currentSubjects || '').trim();
if (current === 'yes') {
  if (!center) { mark('[data-info="currentCenter"]'); return showToast(t('boothGames.drawer.info.errCenter'), 'error'); }
  if (!subjects) { mark('[data-info="currentSubjects"]'); return showToast(t('boothGames.drawer.info.errSubjects'), 'error'); }
}
const a = birth ? calcAge(birth) : null;
const payload = {
  studentName:name, grade,
  school:String(v.school || '').trim(),
  birthday:birth,
  ageYears:a ? a.years : null, ageMonths:a ? a.months : null,
  parentPhone:phone ? normalizePhone(phone) : '',
  contactApps:{ wechat:!!v.wechat, whatsapp:!!v.whatsapp },
  wechatId:v.wechat ? String(v.wechatId || '').trim() : '',
  isCurrentStudent:current,
  currentCenter:current === 'yes' ? center : '',
  currentSubjects:current === 'yes' ? subjects : '',
  interests:[...v.interests],
  infoUpdatedAt:new Date().toISOString(),
  infoUpdatedBy:auth.currentUser?.email || ''
};
const prev = {}; Object.keys(payload).forEach(k => prev[k] = r[k]);
const prevEdits = infoEdits[rid];
infoSaving = true;
Object.assign(r, payload);
infoDrop(rid);
renderAll();
if (drawerRegId === rid) fillDrawer(rid);
try {
  await update(ref(db, `boothEvents/${currentEventId}/registrations/${rid}`), payload);
  showToast(t('boothGames.drawer.info.savedToast'), 'success');
} catch (err) {
  Object.assign(r, prev);
  infoEditing.add(rid);
  if (prevEdits) infoEdits[rid] = prevEdits;
  infoDirty.add(rid);
  renderAll();
  if (drawerRegId === rid) fillDrawer(rid);
  showToast(errMsg(err), 'error');
} finally { infoSaving = false; }
}

// ============================================
// 🥇 WINNERS-ONLY EXPORT 只匯出得獎者
// Full student record + DT completion for every
// rank-1 finisher (ties included), per category.
// ============================================
function rtExportWinnersExcel() {
if (typeof XLSX === 'undefined') return showToast(t('boothGames.export.xlsxNotLoaded'), 'error');
const data = rtBuildData();
const anyMath = data.some(d => d.isMath);
const winRows = [];
const students = new Map();
data.forEach(d => d.cats.forEach(c => {
  const prize = rtPrizeVal(d.gid, c);
  c.entries.forEach(it => {
    if (rtRankIn(d, it, c.entries) !== 1) return;
    const r = it.r;
    const dts = Object.values(r.diagnosticTests || {}).filter(Boolean);
    const sentCount = dts.filter(x => x.transferredAt).length;
    const dtSent = !dts.length ? '' : (sentCount === dts.length ? t('boothGames.export.yes') : sentCount ? t('boothGames.export.partial') : t('boothGames.export.no'));
    const fu = (typeof fuVal === 'function') ? fuVal(it.rid) : { group:'none', enrolled:'no' };
    const apps = [r.contactApps?.wechat ? 'WeChat' : '', r.contactApps?.whatsapp ? 'WhatsApp' : ''].filter(Boolean).join(' / ');
    const dtResults = dts.map(x => [x.subject, x.date, x.test, x.score, x.time, x.transferredAt ? t('boothGames.export.dtSentVal') : t('boothGames.export.dtPendingVal')].filter(Boolean).join(' · ')).join(' ; ');
    const dtSubjects = [...new Set(dts.map(x => x.subject).filter(Boolean))].join('; ');
    const personal = {
      [t('boothGames.export.colId')]:regIdLabel(r.seq),
      [t('boothGames.export.colStudent')]:r.studentName || '',
      [t('boothGames.export.colGrade')]:r.grade || '',
      [t('boothGames.export.colSchool')]:r.school || '',
      [t('boothGames.export.colAge')]:r.ageYears != null ? t('boothGames.drawer.info.ageFull', { years: r.ageYears, months: r.ageMonths ?? 0 }) : '',
      [t('boothGames.export.colBirthday')]:r.birthday || '',
      [t('boothGames.export.colPhone')]:r.parentPhone || '',
      [t('boothGames.export.colContactApps')]:apps,
      [t('boothGames.export.colWeChatId')]:r.wechatId || '',
      [t('boothGames.export.colCurrent')]:r.isCurrentStudent === 'yes' ? t('boothGames.export.yes') : t('boothGames.export.no'),
      [t('boothGames.export.colCenter')]:r.currentCenter || '',
      [t('boothGames.export.colCurrentSubjects')]:r.currentSubjects || '',
      [t('boothGames.export.colInterested')]:normalizeInterests(r.interests).map(i => interestLabel(i, lang())).join('; ')
    };
    const dtBlock = {
      [t('boothGames.export.colDtCompleted')]:dts.length ? t('boothGames.export.yes') : t('boothGames.export.no'),
      [t('boothGames.export.colDtCount')]:dts.length,
      [t('boothGames.export.colDtSubjects')]:dtSubjects,
      [t('boothGames.export.colDtResults')]:dtResults,
      [t('boothGames.export.colDtSent')]:dtSent,
      [t('boothGames.export.colKcNo')]:r.kcNo || ''
    };
    const tail = {
      [t('boothGames.export.colGroup')]:fu.group,
      [t('boothGames.export.colEnrolled')]:fu.enrolled,
      [t('boothGames.export.colBoothRemarks')]:r.remarks || '',
      [t('boothGames.export.colStatus')]:r.status || 'registered',
      [t('boothGames.export.colSubmitted')]:r.submittedAt || ''
    };
    winRows.push({
      [t('boothGames.export.colGame')]:rtGameTitle(d),
      [t('boothGames.export.colCategory')]:c.label,
      [t('boothGames.export.colRank')]:1,
      [t('boothGames.export.colPrize')]:prize,
      ...personal,
      [t('boothGames.export.colTime')]:it.time || fmtTimeSec(it.sec),
      [t('boothGames.export.colSeconds')]:Math.round(it.sec * 1000) / 1000,
      ...(anyMath ? { [t('boothGames.export.colScore')]:d.isMath ? (it.scoreNum ?? '') : '', [t('boothGames.export.colCombined')]:d.isMath ? Math.round(it.pct * 1000) / 10 : '' } : {}),
      [t('boothGames.export.colSet')]:it.set || '',
      [t('boothGames.export.colAttended')]:it.attended ? t('boothGames.export.yes') : t('boothGames.export.no'),
      [t('boothGames.export.colGameRemarks')]:it.remarks || '',
      ...dtBlock,
      ...tail
    });
    if (!students.has(it.rid)) students.set(it.rid, { personal, dtBlock, tail, wins:[], prizes:[] });
    const agg = students.get(it.rid);
    agg.wins.push(`${rtGameTitle(d)} · ${c.label}`);
    agg.prizes.push(prize);
  });
}));
if (!winRows.length) return showToast(t('boothGames.results.toasts.noWinnersExport'), 'error');
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.json_to_sheet(winRows);
ws['!cols'] = Object.keys(winRows[0]).map(k => ({
  wch:/Remarks|Results|Interested|Prize|Game|Student|School|Center|subjects|Submitted|備註|成績|興趣|獎品|遊戲|學生|學校|教室|科目|提交/i.test(k) ? 30
    : /Category|Contact|Birthday|Time|Combined|DT Sent|DT Subjects|組別|聯絡|生日|時間|綜合|傳送/i.test(k) ? 16 : 12
}));
XLSX.utils.book_append_sheet(wb, ws, t('boothGames.export.sheetWinners'));
const stuRows = [...students.values()].map(a => ({
  ...a.personal,
  [t('boothGames.export.colWins')]:a.wins.join(' ; '),
  [t('boothGames.export.colPrizes')]:[...new Set(a.prizes)].join(' ; '),
  ...a.dtBlock,
  ...a.tail
}));
const ws2 = XLSX.utils.json_to_sheet(stuRows);
ws2['!cols'] = Object.keys(stuRows[0]).map(k => ({
  wch:/Wins|Prizes|Remarks|Results|Interested|Student|School|Center|subjects|Submitted|得獎|獎品|備註|成績|興趣|學生|學校|教室|科目|提交/i.test(k) ? 34 : 14
}));
XLSX.utils.book_append_sheet(wb, ws2, t('boothGames.export.sheetWinnerStudents'));
XLSX.writeFile(wb, `BoothWinners_${slugify(config.title || config.titleCn || 'event')}_${localDateStr()}.xlsx`);
showToast(t('boothGames.results.toasts.exportedWinners', { rows: winRows.length, students: students.size }), 'success');
}
(function rtBindWinners() {
const btn = document.getElementById('rtWinnersBtn');
if (!btn || btn.dataset.bound) return;
btn.dataset.bound = '1';
btn.addEventListener('click', rtExportWinnersExcel);
})();