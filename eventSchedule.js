// eventSchedule.js v5.4 — ★ staff drag-to-reorder (⠿ handle, saved per event) on top of v5.3
// (legend dropdown + staff-brief text export + UX polish; ALL existing IDs & behaviors unchanged)
import { db, getCentersMeta } from './auth.js';
import { ref, get, set, push, update, remove, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t, currentLanguage } from './eventSchedule-i18n.js';

const AUTHORIZED_EMAIL = "kumonchamps@gmail.com";
const auth = getAuth();
const $ = (id) => document.getElementById(id);
const PALETTE = ['#4682B4','#e07a5f','#3d8b63','#9b5de5','#f4a261','#e63946','#2a9d8f','#6d6875','#d81159','#0096c7','#80b918','#b5838d'];
const ZOOM_STEPS = [90, 140, 200, 260, 340, 440];   // S  M  L  XL  XXL  3XL
const LANE_H = 48;        // normal lane height (px)
const LANE_H_XXL = 64;    // taller lanes at XXL/3XL so 3-line titles fit
const XXL_AT = 340;       // px/hour from which lanes grow + titles get 3 lines
const ZOOM_MAX = 440;     // hard clamp for "fit"
const LEAD_RE = /^lead\s*[:：]\s*/i;   // "Lead: X" / "lead：X" auto-detect

const state = {
  events: {}, partTimers: {}, employeesCache: {}, centersCache: {},
  currentEventId: null,
  pxPerHour: (() => { const v = Number(localStorage.getItem('ev_pxh')); return (v && v !== 90) ? v : 0; })(),
  snap: Number(localStorage.getItem('ev_snap') || 15),
  search: '', hideEmpty: false, highlight: null, boothHighlight: null,
  focusConflicts: false,                 // ★ click ⚠️ chip => spotlight conflicts only
  legendOpen: false, legendQuery: '', legendGroups: [],   // ★ legend dropdown state
  metrics: null, editingStaffId: null, editingTaskId: null, staffTab: 'emp', taskColor: ''
};
let drag = null, staffDrag = null, suppressClick = false, employeesLoaded = false, legendClickHandled = false;

/* ============ HELPERS ============ */
const t2m = (t) => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const m2t = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
const norm = (s) => String(s || '').trim().toLowerCase();
function hash(s) { let h = 0; const str = String(s || ''); for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0; return Math.abs(h); }
function groupColor(title, override) { return override || PALETTE[hash(norm(title)) % PALETTE.length]; }
function getEmpPositions(emp) {
  if (!emp) return [];
  if (Array.isArray(emp.positions)) return emp.positions.filter(Boolean);
  if (emp.position) return [emp.position];
  return [];
}
// ★ LEAD: explicit flag OR "Lead: " prefix in the title
function leadInfo(t) {
  const raw = String(t?.title || '');
  const hasPrefix = LEAD_RE.test(raw);
  return { lead: t?.lead === true || hasPrefix, title: (hasPrefix ? raw.replace(LEAD_RE, '').trim() : raw) || raw };
}
const shortCenter = (n) => String(n || '').replace(/Centro de Educa[cç][ãa]o\s+/i, '').replace(/\s+/g, ' ').trim();
function centerLabelForEmp(e) {
  const cn = e?.contract?.employerName;
  if (cn) return shortCenter(cn);
  const perms = e?.permissions?.centers || {};
  return Object.keys(perms).filter(k => perms[k] === true)
    .map(k => shortCenter(state.centersCache[k]?.name || k)).join(', ');
}
/* ★ BOOTH helpers */
const boothsOf = (ev) => Object.entries(ev?.booths || {}).map(([id, b]) => ({ id, name: b?.name || t('evSched.untitledBooth') }));
const boothName = (ev, id) => (id && ev?.booths?.[id]?.name) ? ev.booths[id].name : '';
const staffName = (ev, id) => ev?.staff?.[id]?.name || '?';

function toast(msg, type = 'ok') {
  const el = document.createElement('div'); el.className = `toast ${type}`; el.textContent = msg;
  $('toasts')?.appendChild(el); setTimeout(() => el.remove(), 3200);
}
function openModal(id) { $(id)?.classList.remove('hidden'); }
function closeModal(id) { $(id)?.classList.add('hidden'); }
document.addEventListener('click', (e) => { const c = e.target.dataset?.close; if (c) closeModal(c); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal:not(.hidden)').forEach(m => m.classList.add('hidden')); });

/* ============ 🔐 ACCESS (Manager / Master Admin only) ============ */
async function checkAuthorization(user) {
  if (!user) return false;
  if (user.email?.toLowerCase() === AUTHORIZED_EMAIL) return true;
  try {
    const uSnap = await get(ref(db, `users/${user.uid}`));
    if (uSnap.exists()) {
      const pos = getEmpPositions(uSnap.val()).map(p => norm(p).trim());
      if (pos.includes('manager') || pos.includes('master admin')) return true;
    }
    const eSnap = await get(ref(db, 'employees'));
    const match = Object.values(eSnap.val() || {}).find(e => norm(e.email) === norm(user.email));
    if (match) {
      const mp = getEmpPositions(match).map(p => norm(p).trim());
      if (mp.includes('manager') || mp.includes('master admin')) return true;
    }
  } catch (err) { console.error('Auth check error:', err); }
  return false;
}
onAuthStateChanged(auth, async (user) => {
  await i18nReady.catch(() => {});
  $('backToCenters')?.addEventListener('click', () => location.href = 'centers.html');
  const ok = await checkAuthorization(user);
  if (!ok) {
    $('mainContent')?.classList.add('hidden');
    $('accessDenied')?.classList.remove('hidden');
    return;
  }
  $('accessDenied')?.classList.add('hidden');
  $('mainContent')?.classList.remove('hidden');
  if (user && $('userEmail')) {
    let headerName = '';
    try { headerName = JSON.parse(sessionStorage.getItem('kumonUser') || '{}')?.name || ''; } catch (_) {}
    $('userEmail').textContent = headerName || user.email;
    $('userEmail').title = user.email;
  }
  initApp();
});

/* ============ INIT ============ */
function initApp() {
  onValue(ref(db, 'eventTimetables'), (snap) => {
    state.events = snap.val() || {};
    if (!state.currentEventId || !state.events[state.currentEventId]) {
      const ids = Object.keys(state.events).sort((a, b) => String(state.events[b].date || '').localeCompare(state.events[a].date || ''));
      state.currentEventId = ids[0] || null;
    }
    populateEventSelect();
    if (!state.pxPerHour) readableFitZoom();
    renderAll();
  });
  onValue(ref(db, 'eventPartTimers'), (snap) => { state.partTimers = snap.val() || {}; });
  getCentersMeta().then(meta => { state.centersCache = meta || {}; populateCenterSelect(); renderPrintHead(); }).catch(() => {});

  $('eventSelect')?.addEventListener('change', e => { state.currentEventId = e.target.value || null; state.boothHighlight = null; state.highlight = null; renderAll(); });
  $('newEventBtn')?.addEventListener('click', () => openEventModal(null));
  $('emptyNewBtn')?.addEventListener('click', () => openEventModal(null));
  $('editEventBtn')?.addEventListener('click', () => state.currentEventId && openEventModal(state.currentEventId));
  $('saveEventBtn')?.addEventListener('click', saveEvent);
  $('deleteEventBtn')?.addEventListener('click', deleteEvent);
  $('dupEventBtn')?.addEventListener('click', duplicateEvent);

  $('zoomSeg')?.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.zoom === 'fit') fitZoom();
    else { state.pxPerHour = Number(b.dataset.zoom); localStorage.setItem('ev_pxh', state.pxPerHour); }
    $('zoomSeg').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    renderGantt();
  });
  if ($('snapSelect')) $('snapSelect').value = String(state.snap);
  $('snapSelect')?.addEventListener('change', e => { state.snap = Number(e.target.value); localStorage.setItem('ev_snap', state.snap); });
  $('searchInput')?.addEventListener('input', e => { state.search = norm(e.target.value); renderGantt(); });
  $('hideEmptyChk')?.addEventListener('change', e => { state.hideEmpty = e.target.checked; renderGantt(); });
  $('addStaffBtn')?.addEventListener('click', () => openStaffModal(null));
  $('managePtBtn')?.addEventListener('click', openPtModal);

  /* ★ Booths */
  $('boothBtn')?.addEventListener('click', openBoothModal);
  $('boothAddBtn')?.addEventListener('click', () => { addBooth($('boothNewName').value); $('boothNewName').value = ''; });
  $('boothNewName')?.addEventListener('keydown', e => { if (e.key === 'Enter') { addBooth(e.target.value); e.target.value = ''; } });
  $('boothQuickToggle')?.addEventListener('click', () => {
    const box = $('boothQuickAdd'); box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) $('boothQuickName').focus();
  });
  $('boothQuickSave')?.addEventListener('click', quickAddBoothFromTask);

  /* ★ NEW: jump to current time (or middle of event if not today) */
  $('nowBtn')?.addEventListener('click', () => {
    const sc = $('ganttScroll'); if (!sc || !state.metrics) return;
    const { win, pxm } = state.metrics;
    const ev = currentEvent();
    const today = new Date().toISOString().split('T')[0];
    let m;
    if (ev?.date === today) { const n = new Date(); m = n.getHours() * 60 + n.getMinutes(); }
    else m = (win.start + win.end) / 2;
    sc.scrollTo({ left: Math.max(0, (m - win.start) * pxm - sc.clientWidth / 2), behavior: 'smooth' });
  });

  /* ★ NEW: conflict spotlight via the ⚠️ stat chip */
  $('statChips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-act="focus-conflicts"]'); if (!chip) return;
    state.focusConflicts = !state.focusConflicts;
    renderStats(); renderGantt();
  });

  /* ★ NEW: legend dropdown (open / pick / clear / filter) — delegated, survives re-renders */
  $('legendBar')?.addEventListener('click', (e) => {
    legendClickHandled = true;   // ★ click started inside the dropdown → the outside-closer must ignore this same click
    if (e.target.closest('#legendBtn')) {
      state.legendOpen = !state.legendOpen;
      renderLegend();
      if (state.legendOpen) $('legendSearch')?.focus();
      return;
    }
    const row = e.target.closest('.dd-row');
    if (row) {
      const k = row.dataset.group;
      state.highlight = state.highlight === k ? null : k;
      renderLegend(); renderGantt();
      return;
    }
    if (e.target.closest('#legendClear')) { state.highlight = null; renderLegend(); renderGantt(); }
  });
  $('legendBar')?.addEventListener('input', (e) => {
    if (e.target.id === 'legendSearch') {
      state.legendQuery = e.target.value;
      const list = $('legendList'); if (list) list.innerHTML = legendRows();
    }
  });
  document.addEventListener('click', (e) => {
    if (legendClickHandled) { legendClickHandled = false; return; }   // ★ same click that just opened/used the panel
    if (state.legendOpen && !e.target.closest('#legendBar')) { state.legendOpen = false; renderLegend(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.legendOpen) { state.legendOpen = false; renderLegend(); }
  });

  $('exportMenuBtn') && setupExportMenu();
  $('printBtn')?.addEventListener('click', () => window.print());
  $('windowChipBtn')?.addEventListener('click', () => { const w = getWindow(currentEvent()); $('sfShiftStart').value = m2t(w.start); $('sfShiftEnd').value = m2t(w.end); });
  $('saveStaffBtn')?.addEventListener('click', saveStaff);
  $('removeStaffBtn')?.addEventListener('click', removeStaff);
  $('empSearch')?.addEventListener('input', renderStaffLists);
  $('staffTabs')?.addEventListener('click', e => {
    const b = e.target.closest('.tab-btn'); if (!b) return;
    state.staffTab = b.dataset.stab;
    $('staffTabs').querySelectorAll('.tab-btn').forEach(x => x.classList.toggle('active', x === b));
    $('tabEmp').classList.toggle('active', state.staffTab === 'emp');
    $('tabPt').classList.toggle('active', state.staffTab === 'pt');
  });
  $('taskLead')?.addEventListener('change', e => $('leadToggleBox')?.classList.toggle('on', e.target.checked));
  $('saveTaskBtn')?.addEventListener('click', saveTask);
  $('deleteTaskBtn')?.addEventListener('click', deleteTask);

  setInterval(() => { if (!drag && !staffDrag) renderNowLine(); }, 30000);
  setupGanttPointer();

  /* ★ hint: staff reorder (localized in evSched.hintBar) */
  const hb = document.querySelector('.hint-bar');
  if (hb) hb.textContent = t('evSched.hintBar');
}

/* ============ DATA ============ */
const currentEvent = () => state.events[state.currentEventId];

/* ★ manual staff order (drag ⠿ handle) — legacy events stay alphabetical until first drag */
const staffCmp = (a, b) => {
  const ao = typeof a.order === 'number' ? a.order : null;
  const bo = typeof b.order === 'number' ? b.order : null;
  if (ao != null && bo != null && ao !== bo) return ao - bo;
  if (ao != null && bo == null) return -1;
  if (ao == null && bo != null) return 1;
  return String(a.name).localeCompare(String(b.name));
};
function nextStaffOrder(ev) {
  const nums = staffOf(ev).map(s => s.order).filter(n => typeof n === 'number');
  return nums.length ? Math.max(...nums) + 1 : null;
}
function staffOf(ev) { return Object.entries(ev?.staff || {}).map(([id, s]) => ({ id, ...s })).sort(staffCmp); }
function tasksOf(ev) { return Object.entries(ev?.assignments || {}).map(([id, t]) => ({ id, ...t, startMin: t2m(t.start), endMin: t2m(t.end) })); }
function getWindow(ev) {
  let s = t2m(ev?.start), e = t2m(ev?.end);
  if (s == null || e == null) {
    let mn = Infinity, mx = -Infinity;
    staffOf(ev).forEach(st => { const a = t2m(st.shiftStart), b = t2m(st.shiftEnd); if (a != null) mn = Math.min(mn, a); if (b != null) mx = Math.max(mx, b); });
    tasksOf(ev).forEach(t => { if (t.startMin != null) mn = Math.min(mn, t.startMin); if (t.endMin != null) mx = Math.max(mx, t.endMin); });
    if (!isFinite(mn)) { mn = 9 * 60; mx = 18 * 60; }
    s = Math.floor(mn / 60) * 60; e = Math.ceil(mx / 60) * 60;
    if (e <= s) e = s + 60;
  }
  return { start: s, end: e };
}
function assignLanes(tasks) {
  const sorted = [...tasks].sort((a, b) => a.startMin - b.startMin);
  const laneEnd = []; const conflicts = new Set();
  sorted.forEach(t => {
    let lane = laneEnd.findIndex(end => end <= t.startMin);
    if (lane === -1) { lane = laneEnd.length; laneEnd.push(t.endMin); } else laneEnd[lane] = t.endMin;
    t._lane = lane;
  });
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++)
    if (sorted[i].startMin < sorted[j].endMin && sorted[j].startMin < sorted[i].endMin) { conflicts.add(sorted[i].id); conflicts.add(sorted[j].id); }
  return { lanes: Math.max(1, laneEnd.length), conflicts };
}
// ⛓️ Chain new tasks: default start = end of this staff's LAST task (always)
function defaultStartForStaff(staffId, clickMin = null) {
  const ev = currentEvent();
  const win = getWindow(ev);
  const mine = tasksOf(ev).filter(t => t.staffId === staffId);
  if (!mine.length) return clickMin ?? win.start;
  const tail = Math.max(...mine.map(t => t.endMin));
  return Math.max(win.start, tail);
}

/* ============ RENDER ============ */
function populateEventSelect() {
  const sel = $('eventSelect');
  if (!sel) return;
  sel.innerHTML = Object.entries(state.events)
    .sort((a, b) => String(a[1].date || '').localeCompare(String(b[1].date || '')))
    .map(([id, ev]) => `<option value="${id}" ${id === state.currentEventId ? 'selected' : ''}>${esc(ev.name || t('evSched.untitledEvent'))} · ${esc(ev.date || '')}</option>`).join('');
  $('emptyState')?.classList.toggle('hidden', !!state.currentEventId);
  $('ganttScroll')?.classList.toggle('hidden', !state.currentEventId);
}
function populateCenterSelect() {
  const sel = $('evCenter');
  if (!sel) return;
  sel.innerHTML = '<option value="">—</option>' + Object.entries(state.centersCache).map(([id, c]) => `<option value="${id}">${esc(c.name || id)}</option>`).join('');
}
function renderAll() { renderPrintHead(); renderStats(); renderLegend(); renderBoothBar(); renderGantt(); }

/* ★ print-only title block */
function renderPrintHead() {
  const el = $('printHead'); if (!el) return;
  const ev = currentEvent();
  if (!ev) { el.innerHTML = ''; return; }
  const cn = ev.centerId ? shortCenter(state.centersCache[ev.centerId]?.name || '') : '';
  el.innerHTML = `<h2>📊 ${esc(ev.name || t('evSched.defaultTitle'))}</h2><div class="ph-sub">${esc(ev.date || '')}${cn ? ' · ' + esc(cn) : ''} · ${esc(t('evSched.printHeadMeta', { staffCount: staffOf(ev).length, taskCount: tasksOf(ev).length }))}</div>`;
}
function filteredStaff(ev) {
  const tasks = tasksOf(ev);
  return staffOf(ev).filter(st => {
    const mine = tasks.filter(t => t.staffId === st.id);
    if (state.hideEmpty && mine.length === 0) return false;
    if (!state.search) return true;
    return norm(st.name).includes(state.search) || mine.some(t => norm(leadInfo(t).title).includes(state.search));
  }).sort(staffCmp);
}
function renderStats() {
  const ev = currentEvent(); const box = $('statChips'); if (!ev || !box) { if (box) box.innerHTML = ''; return; }
  const staff = staffOf(ev), tasks = tasksOf(ev);
  const pts = staff.filter(s => s.type === 'parttimer').length;
  let conflicts = 0;
  staff.forEach(st => { conflicts += assignLanes(tasks.filter(task => task.staffId === st.id)).conflicts.size; });
  const w = getWindow(ev); let gaps = 0;
  const tMin = Math.min(...tasks.map(task => task.startMin), Infinity), tMax = Math.max(...tasks.map(task => task.endMin), -Infinity);
  for (let b = Math.max(w.start, tMin); b < Math.min(w.end, tMax); b += 30)
    if (!tasks.some(task => task.startMin < b + 30 && task.endMin > b)) gaps++;
  const nBooths = boothsOf(ev).length;
  const nBoothTasks = tasks.filter(task => task.boothId).length;
  const confPairs = conflicts / 2 | 0;
  const confText = confPairs === 1 ? t('evSched.statConflictsOne', { count: confPairs }) : t('evSched.statConflictsMany', { count: confPairs });
  const boothText = nBooths === 1
    ? t('evSched.statBoothsOne', { count: nBooths, tagged: nBoothTasks })
    : t('evSched.statBoothsMany', { count: nBooths, tagged: nBoothTasks });
  box.innerHTML = `<span class="stat-chip">${esc(t('evSched.statStaff', { count: staff.length, ptCount: pts }))}</span> <span class="stat-chip">${esc(t('evSched.statTasks', { count: tasks.length }))}</span> <span class="stat-chip ${conflicts ? 'bad' : 'good'} ${state.focusConflicts ? 'active' : ''}" data-act="focus-conflicts" title="${esc(confPairs ? t('evSched.statConflictsTip') : t('evSched.statNoConflictsTip'))}" ${confPairs ? '' : 'style="cursor:default"'}>${esc(confText)}</span> <span class="stat-chip ${gaps ? 'warn' : 'good'}">${esc(t('evSched.statGapSlots', { count: gaps / 2 | 0 }))}</span>${nBooths ? ` <span class="stat-chip">${esc(boothText)}</span>` : ''} <span class="stat-chip">📅 ${esc(ev.date || t('evSched.noDate'))}</span>`;
}

/* ★ LEGEND = compact dropdown (was a crammed chip wall). Same spotlight behavior. */
function legendRows() {
  const q = norm(state.legendQuery || '');
  const rows = (state.legendGroups || []).filter(([k]) => !q || k.includes(q));
  if (!rows.length) return `<div class="dd-empty">${esc(t('evSched.noMatchingTasks'))}</div>`;
  return rows.map(([k, n]) =>
    `<button type="button" class="dd-row ${state.highlight === k ? 'active' : ''}" data-group="${esc(k)}" title="${esc(t('evSched.spotlightTitle', { name: k }))}">` +
    `<span class="legend-dot" style="background:${groupColor(k)}"></span>` +
    `<span class="dd-name">${esc(k)}</span><b class="dd-count">${n}</b>` +
    `${state.highlight === k ? '<span class="dd-check">✓</span>' : ''}</button>`).join('');
}
function renderLegend() {
  const ev = currentEvent(); const box = $('legendBar'); if (!box) return;
  const groups = {};
  tasksOf(ev).forEach(task => { const k = norm(leadInfo(task).title) || t('evSched.untitledTask'); groups[k] = (groups[k] || 0) + 1; });
  state.legendGroups = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  if (!ev || !state.legendGroups.length) { box.innerHTML = ''; return; }
  const active = state.highlight;
  const legendLabel = active
    ? t('evSched.legendSpotlightOn', { name: active })
    : (state.legendGroups.length === 1
      ? t('evSched.legendGroupsOne', { count: 1 })
      : t('evSched.legendGroupsMany', { count: state.legendGroups.length }));
  box.innerHTML =
    `<div class="dd">` +
    `<button type="button" class="dd-btn ${active ? 'active' : ''}" id="legendBtn" title="${esc(t('evSched.legendBtnTitle'))}">` +
    `🏷 <span class="dd-label">${esc(legendLabel)}</span>` +
    `<span class="dd-caret">▾</span></button>` +
    `<div class="dd-panel ${state.legendOpen ? '' : 'hidden'}" id="legendPanel">` +
    `<input type="search" id="legendSearch" placeholder="${esc(t('evSched.legendSearchPlaceholder'))}" value="${esc(state.legendQuery || '')}">` +
    `<div class="dd-list" id="legendList">${legendRows()}</div>` +
    `<div class="dd-foot"><button type="button" class="ghost" id="legendClear">${esc(t('evSched.legendClearBtn'))}</button><span class="dd-hint">${esc(t('evSched.legendHint'))}</span></div>` +
    `</div></div>`;
}

/* ★ BOOTH BAR — at-a-glance booth → staff overview; click to spotlight */
function renderBoothBar() {
  const ev = currentEvent(); const box = $('boothBar'); if (!box) return;
  const booths = boothsOf(ev);
  if (!ev || !booths.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const tasks = tasksOf(ev);
  box.innerHTML = booths.map(b => {
    const mine = tasks.filter(task => task.boothId === b.id);
    const names = [...new Set(mine.map(task => staffName(ev, task.staffId)))];
    const who = names.slice(0, 3).join(', ') + (names.length > 3 ? `+${names.length - 3}` : '');
    return `<span class="booth-item ${state.boothHighlight === b.id ? 'active' : ''}" data-booth="${b.id}" title="${esc(b.name)}${names.length ? ' · ' + esc(names.join(', ')) : esc(t('evSched.boothUnassigned'))}"><span class="booth-dot" style="background:${groupColor(b.name)}"></span>🏪 ${esc(b.name)} <b>(${mine.length})</b>${who ? ` <span class="booth-who">— ${esc(who)}</span>` : ''}</span>`;
  }).join('') + `<button class="chip-btn" id="boothBarAdd" type="button">${esc(t('evSched.boothBarAdd'))}</button>`;
  box.onclick = (e) => {
    if (e.target.closest('#boothBarAdd')) { openBoothModal(); return; }
    const item = e.target.closest('.booth-item'); if (!item) return;
    state.boothHighlight = state.boothHighlight === item.dataset.booth ? null : item.dataset.booth;
    renderBoothBar(); renderGantt();
  };
}

function renderGantt() {
  const ev = currentEvent(); const g = $('gantt'); if (!ev || !g) { if (g) g.innerHTML = ''; return; }
  const win = getWindow(ev);
  const pxm = state.pxPerHour / 60;
  const totalW = Math.ceil((win.end - win.start) * pxm);
  state.metrics = { win, pxm, totalW };
  /* ★ v5.2: taller lanes at XXL/3XL so 3-line titles fit inside bars */
  const laneH = state.pxPerHour >= XXL_AT ? LANE_H_XXL : LANE_H;
  g.classList.toggle('z-xxl', state.pxPerHour >= XXL_AT);
  const staff = filteredStaff(ev);
  const allTasks = tasksOf(ev);
  let ticks = '';
  for (let m = win.start; m < win.end; m += 60) ticks += `<div class="tick" style="left:${(m - win.start) * pxm}px">${m2t(m)}</div>`;
  let cov = '';
  for (let b = win.start; b < win.end; b += 30) {
    const n = allTasks.filter(task => task.startMin < b + 30 && task.endMin > b).length;
    cov += `<div class="cov cov${Math.min(3, n)}" style="flex:1" title="${m2t(b)}–${m2t(b + 30)} · ${esc(t('evSched.covTasks', { count: n }))}"></div>`;
  }
  const nowX = nowLineX(win, pxm);
  let rows = '';
  staff.forEach(st => {
    const mine = allTasks.filter(task => task.staffId === st.id);
    const { lanes, conflicts } = assignLanes(mine);
    const rowH = lanes * laneH + 10;
    const ss = t2m(st.shiftStart), se = t2m(st.shiftEnd);
    const band = (ss != null && se != null && se > ss)
      ? `<div class="shift-band" style="left:${(ss - win.start) * pxm}px;width:${(se - ss) * pxm}px"></div>` : '';
    const leads = mine.filter(task => leadInfo(task).lead).length;
    /* ★ NEW: workload at a glance (task count + booked hours) */
    const loadH = Math.round(mine.reduce((a, task) => a + (task.endMin - task.startMin), 0) / 6) / 10;
    const bars = mine.map(task => {
      const li = leadInfo(task);
      const bn = boothName(ev, task.boothId);
      const left = Math.max(0, (task.startMin - win.start) * pxm);
      const width = Math.max(26, (task.endMin - task.startMin) * pxm);
      const color = groupColor(li.title, task.color);
      const dimG = state.highlight && state.highlight !== norm(li.title);
      const dimB = state.boothHighlight && task.boothId !== state.boothHighlight;
      const dimC = state.focusConflicts && !conflicts.has(task.id);   // ★ conflict spotlight
      const dim = (dimG || dimB || dimC) ? ' dim' : '';
      const outside = (ss != null && (task.startMin < ss || task.endMin > se)) ? ' outside' : '';
      const conf = conflicts.has(task.id) ? ' conflict' : '';
      const boothTip = bn ? t('evSched.boothPrefix', { name: bn }) : '';
      /* ★ booth shown ONLY here on the bar: plain name pill, no emoji */
      return `<div class="task-bar${li.lead ? ' lead' : ''}${width < 70 ? ' xs' : ''}${dim}${outside}${conf}" data-task="${task.id}" data-staff="${st.id}" style="left:${left}px;width:${width}px;top:${4 + task._lane * laneH}px;background:${color}" title="${li.lead ? esc(t('evSched.leadPrefix')) : ''}${esc(li.title)}${bn ? ` · ${esc(boothTip)}` : ''} · ${task.start}–${task.end}${task.notes ? '\n' + esc(task.notes) : ''}"><i class="hdl l"></i><span class="tb-title">${li.lead ? '★ ' : ''}${esc(li.title)}</span><span class="tb-meta"><span class="tb-time">${task.start}–${task.end}</span>${bn ? `<span class="tb-booth" title="${esc(boothTip)}">${esc(bn)}</span>` : ''}</span><i class="hdl r"></i></div>`;
    }).join('');
    const workloadText = mine.length
      ? ` · ${mine.length === 1 ? t('evSched.staffTaskOne', { count: mine.length, hours: loadH }) : t('evSched.staffTaskMany', { count: mine.length, hours: loadH })}`
      : ` · ${t('evSched.staffIdle')}`;
    /* ★ staff meta = shift + workload · ★ v5.4: ⠿ drag handle for manual reorder */
    rows += `<div class="g-row" style="direction:ltr;grid-template-columns:var(--staff-w) 1fr"><div class="g-staff" style="grid-column:1" data-act="edit-staff" data-staff="${st.id}" title="${esc(t('evSched.staffCellTitle'))}"><span class="staff-drag" data-dragstaff="${st.id}" title="${esc(t('evSched.staffDragTitle'))}">⠿</span><div class="g-staff-name">${esc(st.name)} <span class="badge ${st.type === 'parttimer' ? 'pt' : 'emp'}">${esc(st.type === 'parttimer' ? t('evSched.badgePt') : t('evSched.badgeEmp'))}</span>${leads ? ` <span class="badge leadcount">★${leads}</span>` : ''}</div><div class="g-staff-meta">${ss != null ? `${st.shiftStart}–${st.shiftEnd}` : ''}${esc(workloadText)}</div></div><div class="g-lanes" data-staff="${st.id}" style="grid-column:2;width:${totalW}px;height:${rowH}px;--hourpx:${state.pxPerHour}px;--lane-h:${laneH}px">${band}${bars}</div></div>`;
  });
  g.innerHTML = `<div class="g-head" style="direction:ltr;grid-template-columns:var(--staff-w) 1fr"><div class="g-corner" style="grid-column:1">${esc(t('evSched.ganttStaffHeader', { count: staff.length }))}</div><div class="g-head-times" style="grid-column:2;width:${totalW}px">${ticks}<div class="cov-strip">${cov}</div>${nowX != null ? `<div class="now-line" style="left:${nowX}px"></div>` : ''}</div></div><div class="g-body">${rows || `<div style="padding:2rem;color:#64748b">${esc(t('evSched.noStaffYet'))}</div>`}</div>`;
  renderNowLine();
}
function nowLineX(win, pxm) {
  const ev = currentEvent(); if (!ev?.date) return null;
  const today = new Date().toISOString().split('T')[0];
  if (ev.date !== today) return null;
  const n = new Date(); const m = n.getHours() * 60 + n.getMinutes();
  if (m < win.start || m > win.end) return null;
  return (m - win.start) * pxm;
}
function renderNowLine() {
  if (!state.metrics) return;
  const x = nowLineX(state.metrics.win, state.metrics.pxm);
  document.querySelectorAll('.now-line').forEach(el => { if (x == null) el.remove(); else el.style.left = x + 'px'; });
}
function fitZoom() {
  if (!state.metrics) return;
  const avail = $('ganttScroll').clientWidth - 240;
  const hours = (state.metrics.win.end - state.metrics.win.start) / 60;
  state.pxPerHour = Math.max(40, Math.min(ZOOM_MAX, Math.floor(avail / hours)));
  localStorage.setItem('ev_pxh', state.pxPerHour);
  syncZoomSeg();
}
function syncZoomSeg() {
  $('zoomSeg')?.querySelectorAll('button').forEach(b =>
    b.classList.toggle('active', Number(b.dataset.zoom) === state.pxPerHour));
}
function readableFitZoom() {
  const ev = currentEvent();
  const w = ev ? getWindow(ev) : { start: 540, end: 1080 };
  const hours = Math.max(1, (w.end - w.start) / 60);
  const avail = Math.max(320, ($('ganttScroll')?.clientWidth || 800) - 240);
  const target = Math.max(140, Math.min(ZOOM_MAX, avail / hours));
  state.pxPerHour = [...ZOOM_STEPS].reverse().find(s => s <= target) || 140;
  localStorage.setItem('ev_pxh', state.pxPerHour);
  syncZoomSeg();
}

/* ============ DRAG / RESIZE / CLICK ============ */
function setupGanttPointer() {
  const g = $('gantt');
  if (!g) return;

  /* ---- task bars: move / resize (unchanged) ---- */
  g.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.staff-drag')) return;   // ★ staff reorder handled below
    const bar = e.target.closest('.task-bar'); if (!bar) return;
    e.preventDefault();
    const mode = e.target.classList.contains('hdl.l') ? 'l' : e.target.classList.contains('hdl.r') ? 'r' : 'move';
    const ev = currentEvent(); const task = (ev.assignments || {})[bar.dataset.task]; if (!task) return;
    drag = { bar, mode, startX: e.clientX, moved: false, id: bar.dataset.task, s: t2m(task.start), en: t2m(task.end), ns: t2m(task.start), ne: t2m(task.end) };
    bar.classList.add('dragging'); bar.setPointerCapture(e.pointerId);
  });
  g.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { pxm, win } = state.metrics;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) drag.moved = true;
    const dMin = Math.round(dx / pxm / state.snap) * state.snap;
    const dur = drag.en - drag.s;
    if (drag.mode === 'move') drag.ns = Math.max(win.start, Math.min(win.end - dur, drag.s + dMin)), drag.ne = drag.ns + dur;
    if (drag.mode === 'l') drag.ns = Math.max(win.start, Math.min(drag.en - state.snap, drag.s + dMin));
    if (drag.mode === 'r') drag.ne = Math.min(win.end, Math.max(drag.ns + state.snap, drag.en + dMin));
    drag.bar.style.left = ((drag.ns - win.start) * pxm) + 'px';
    drag.bar.style.width = Math.max(26, (drag.ne - drag.ns) * pxm) + 'px';
    drag.bar.querySelector('.tb-time').textContent = `${m2t(drag.ns)}–${m2t(drag.ne)}`;
  });
  g.addEventListener('pointerup', async (e) => {
    if (!drag) return;
    const d = drag; drag = null; d.bar.classList.remove('dragging');
    if (!d.moved) { openTaskModal(d.id); return; }
    suppressClick = true; setTimeout(() => suppressClick = false, 0);
    await update(ref(db, `eventTimetables/${state.currentEventId}/assignments/${d.id}`), { start: m2t(d.ns), end: m2t(d.ne) });
    toast(t('evSched.toastMoved', { start: m2t(d.ns), end: m2t(d.ne) }));
  });

  /* ---- ★ v5.4: staff rows — drag ⠿ up / down to reorder (mouse + touch) ---- */
  const finishStaffDrag = async (commit) => {
    if (!staffDrag) return;
    const d = staffDrag; staffDrag = null;
    d.row.classList.remove('reordering');
    document.body.classList.remove('staff-reordering');
    if (!d.moved) return;
    suppressClick = true; setTimeout(() => suppressClick = false, 0);
    if (!commit) { renderGantt(); return; }
    const ev = currentEvent(); if (!ev) { renderGantt(); return; }
    // DOM order of the visible rows → merge back into the full staff list
    // (hidden rows from search / "hide idle" keep their relative slots)
    const visibleIds = [...g.querySelectorAll('.g-body .g-row .g-staff')].map(el => el.dataset.staff);
    const all = staffOf(ev);
    const byId = Object.fromEntries(all.map(s => [s.id, s]));
    const visSet = new Set(visibleIds);
    const newVis = visibleIds.map(id => byId[id]).filter(Boolean);
    let vi = 0;
    const merged = all.map(s => visSet.has(s.id) ? newVis[vi++] : s);
    const updates = {};
    merged.forEach((s, i) => {
      if (s.order !== i) updates[`staff/${s.id}/order`] = i;
      if (ev.staff?.[s.id]) ev.staff[s.id].order = i;   // optimistic local update
    });
    renderGantt();
    if (!Object.keys(updates).length) return;
    try {
      await update(ref(db, `eventTimetables/${state.currentEventId}`), updates);
      toast(t('evSched.toastStaffOrderSaved'));
    } catch (err) { console.error('Staff reorder error:', err); toast(t('evSched.toastStaffOrderFailed'), 'err'); }
  };
  g.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.staff-drag'); if (!h) return;
    e.preventDefault(); e.stopPropagation();
    const row = h.closest('.g-row'); if (!row) return;
    staffDrag = { id: h.dataset.dragstaff, row, startY: e.clientY, moved: false };
    try { h.setPointerCapture(e.pointerId); } catch {}
    row.classList.add('reordering');
    document.body.classList.add('staff-reordering');
  });
  g.addEventListener('pointermove', (e) => {
    if (!staffDrag) return;
    if (!staffDrag.row.isConnected) { finishStaffDrag(false); return; }   // a sync re-render happened mid-drag
    e.preventDefault();
    if (Math.abs(e.clientY - staffDrag.startY) > 4) staffDrag.moved = true;
    if (!staffDrag.moved) return;
    // auto-scroll near the top / bottom edge of the timetable
    const sc = $('ganttScroll');
    if (sc) {
      const r = sc.getBoundingClientRect();
      if (e.clientY < r.top + 70) sc.scrollTop -= 14;
      else if (e.clientY > r.bottom - 50) sc.scrollTop += 14;
    }
    // live sortable: slide the dragged row past whichever row midpoint the pointer crosses
    const body = g.querySelector('.g-body'); if (!body) return;
    for (const r2 of body.querySelectorAll('.g-row')) {
      if (r2 === staffDrag.row) continue;
      const b = r2.getBoundingClientRect();
      if (e.clientY < b.top + b.height / 2) { body.insertBefore(staffDrag.row, r2); return; }
    }
    if (body.lastElementChild !== staffDrag.row) body.appendChild(staffDrag.row);
  });
  g.addEventListener('pointerup', () => finishStaffDrag(true));
  g.addEventListener('pointercancel', () => finishStaffDrag(false));

  g.addEventListener('click', (e) => {
    if (suppressClick) return;
    if (e.target.closest('.staff-drag')) return;   // ★ tapping the handle never opens the edit modal
    const staffCell = e.target.closest('[data-act="edit-staff"]');
    if (staffCell) { openStaffModal(staffCell.dataset.staff); return; }
    if (e.target.closest('.task-bar')) return;
    const lanes = e.target.closest('.g-lanes'); if (!lanes || !state.metrics) return;
    const rect = lanes.getBoundingClientRect();
    const { win, pxm } = state.metrics;
    const clicked = win.start + Math.floor((e.clientX - rect.left) / pxm / state.snap) * state.snap;
    openTaskModal(null, lanes.dataset.staff, defaultStartForStaff(lanes.dataset.staff, clicked));
  });
}

/* ============ EVENT MODAL ============ */
function openEventModal(id) {
  const ev = id ? state.events[id] : null;
  $('eventModalTitle').textContent = ev ? t('evSched.modalEditEvent') : t('evSched.modalNewEvent');
  $('evName').value = ev?.name || ''; $('evDate').value = ev?.date || new Date().toISOString().split('T')[0];
  $('evStart').value = ev?.start || ''; $('evEnd').value = ev?.end || '';
  $('evCenter').value = ev?.centerId || '';
  $('deleteEventBtn')?.classList.toggle('hidden', !ev);
  $('dupEventBtn')?.classList.toggle('hidden', !ev);
  $('eventModal').dataset.editId = id || '';
  openModal('eventModal');
}
async function saveEvent() {
  const name = $('evName').value.trim(), date = $('evDate').value;
  if (!name || !date) return toast(t('evSched.toastNameDateRequired'), 'warn');
  const data = { name, date, centerId: $('evCenter').value || '', start: $('evStart').value || '', end: $('evEnd').value || '', updatedAt: new Date().toISOString() };
  const editId = $('eventModal').dataset.editId;
  if (editId) { await update(ref(db, `eventTimetables/${editId}`), data); toast(t('evSched.toastEventUpdated')); }
  else { const r = push(ref(db, 'eventTimetables')); await set(r, { ...data, createdBy: auth.currentUser?.uid, createdAt: new Date().toISOString() }); state.currentEventId = r.key; toast(t('evSched.toastEventCreated')); }
  closeModal('eventModal');
}
async function deleteEvent() {
  const id = $('eventModal').dataset.editId; if (!id) return;
  if (!confirm(t('evSched.confirmDeleteEvent'))) return;
  await remove(ref(db, `eventTimetables/${id}`)); state.currentEventId = null;
  closeModal('eventModal'); toast(t('evSched.toastEventDeleted'), 'warn');
}
async function duplicateEvent() {
  const id = $('eventModal').dataset.editId; const ev = state.events[id]; if (!ev) return;
  const r = push(ref(db, 'eventTimetables'));
  await set(r, { name: ev.name + t('evSched.copySuffix'), date: ev.date, centerId: ev.centerId || '', start: ev.start || '', end: ev.end || '', createdAt: new Date().toISOString() });
  const idMap = {};
  for (const [sid, s] of Object.entries(ev.staff || {})) { const nr = push(ref(db, `eventTimetables/${r.key}/staff`)); idMap[sid] = nr.key; await set(nr, s); }
  for (const task of Object.values(ev.assignments || {})) await set(push(ref(db, `eventTimetables/${r.key}/assignments`)), { ...task, staffId: idMap[task.staffId] || task.staffId });
  /* ★ copy booths with the SAME keys so task boothId links stay valid */
  for (const [bid, b] of Object.entries(ev.booths || {})) await set(ref(db, `eventTimetables/${r.key}/booths/${bid}`), b);
  state.currentEventId = r.key; closeModal('eventModal'); toast(t('evSched.toastEventDuplicated'));
}

/* ============ STAFF MODAL ============ */
async function openStaffModal(staffId) {
  const ev = currentEvent(); if (!ev) return toast(t('evSched.toastCreateEventFirst'), 'warn');
  state.editingStaffId = staffId;
  const st = staffId ? ev.staff?.[staffId] : null;
  $('staffModalTitle').textContent = st ? t('evSched.modalEditStaff', { name: st.name }) : t('evSched.modalAddStaff');
  const editing = !!st;
  $('staffTabs')?.classList.toggle('hidden', editing);
  $('tabEmp')?.classList.toggle('hidden', editing);
  $('tabPt')?.classList.toggle('hidden', editing);
  $('empSearch')?.classList.toggle('hidden', editing);
  $('staffEditInfo')?.classList.toggle('hidden', !editing);
  if (st && $('staffEditInfo')) $('staffEditInfo').innerHTML = `${esc(st.type === 'parttimer' ? t('evSched.typePartTimerIcon') : t('evSched.typeEmployeeIcon'))}: <b>${esc(st.name)}</b>${st.center ? ' · ' + esc(st.center) : ''}`;
  $('sfShiftStart').value = st?.shiftStart || ''; $('sfShiftEnd').value = st?.shiftEnd || ''; $('sfNotes').value = st?.notes || '';
  $('removeStaffBtn')?.classList.toggle('hidden', !editing);
  $('ptName').value = ''; $('ptContact').value = ''; $('ptRole').value = '';
  if (!employeesLoaded) { const s = await get(ref(db, 'employees')); state.employeesCache = s.val() || {}; employeesLoaded = true; }
  renderStaffLists();
  openModal('staffModal');
}
function renderStaffLists() {
  const q = norm($('empSearch')?.value || '');
  const ev = currentEvent();
  const usedRef = new Set(staffOf(ev).map(s => s.refId));
  const all = Object.entries(state.employeesCache).filter(([id, e]) => e.isDisabled !== true);
  const empDisp = (e) => String(e?.displayName || '').trim() || e?.englishName || '';
  const matchEmp = (e) => !q || [e.displayName || '', e.englishName, e.chineseName || '', getEmpPositions(e).join(' '), centerLabelForEmp(e)].join(' ').toLowerCase().includes(q);
  const ft = all.filter(([id, e]) => (e.terms || 'Full-time') !== 'Part-time').filter(([id, e]) => matchEmp(e))
    .sort((a, b) => String(empDisp(a[1])).localeCompare(String(empDisp(b[1]))));
  const ptEmps = all.filter(([id, e]) => (e.terms || 'Full-time') === 'Part-time').filter(([id, e]) => matchEmp(e))
    .sort((a, b) => String(empDisp(a[1])).localeCompare(String(empDisp(b[1]))));
  const pool = Object.entries(state.partTimers).filter(([id, p]) => !q || [p.name, p.role || '', p.contact || ''].join(' ').toLowerCase().includes(q));
  const empRow = ([id, e], isPt) => {
    const pos = getEmpPositions(e).join(', ') || e.position || '';
    const ctr = centerLabelForEmp(e);
    return `<label class="pick-row"><input type="radio" name="${isPt ? 'ptPick' : 'empPick'}" value="emp:${id}" ${usedRef.has(id) ? `disabled title="${esc(t('evSched.alreadyAdded'))}"` : ''}> <span>${esc(empDisp(e))}${e.chineseName ? ' ' + esc(e.chineseName) : ''}</span> <span class="sub">${isPt ? `<span class="badge pt">${esc(t('evSched.badgePt'))}</span>` : ''}${esc(pos)}${ctr ? ' · ' + esc(ctr) : ''}</span></label>`;
  };
  const poolRow = ([id, p]) => `<label class="pick-row"><input type="radio" name="ptPick" value="pool:${id}" ${usedRef.has(id) ? `disabled title="${esc(t('evSched.alreadyAdded'))}"` : ''}> <span>${esc(p.name)}</span><span class="sub"><span class="badge pt">${esc(t('evSched.badgePool'))}</span>${esc(p.role || '')}${p.contact ? ' · ' + esc(p.contact) : ''}</span></label>`;
  if ($('empList')) $('empList').innerHTML = ft.map(r => empRow(r, false)).join('') || `<div style="padding:1rem;color:#64748b">${esc(t('evSched.noMatches'))}</div>`;
  if ($('ptList')) $('ptList').innerHTML =
    (ptEmps.length ? `<div class="pick-group">${esc(t('evSched.groupFromEmployees'))}</div>` + ptEmps.map(r => empRow(r, true)).join('') : '') +
    (pool.length ? `<div class="pick-group">${esc(t('evSched.groupPartTimerPool'))}</div>` + pool.map(poolRow).join('') : '') ||
    `<div style="padding:1rem;color:#64748b">${esc(t('evSched.noPartTimersYetBelow'))}</div>`;
}
async function saveStaff() {
  const evId = state.currentEventId;
  const shiftStart = $('sfShiftStart').value || null, shiftEnd = $('sfShiftEnd').value || null, notes = $('sfNotes').value.trim();
  if (state.editingStaffId) {
    await update(ref(db, `eventTimetables/${evId}/staff/${state.editingStaffId}`), { shiftStart, shiftEnd, notes });
    toast(t('evSched.toastStaffUpdated')); closeModal('staffModal'); return;
  }
  let entry = null;
  if (state.staffTab === 'pt') {
    const newName = $('ptName').value.trim();
    if (newName) {
      const r = push(ref(db, 'eventPartTimers'));
      await set(r, { name: newName, contact: $('ptContact').value.trim(), role: $('ptRole').value.trim(), createdAt: new Date().toISOString() });
      entry = { type: 'parttimer', refId: r.key, name: newName, position: $('ptRole').value.trim() || 'Part-timer', center: '', source: 'pool' };
      toast(t('evSched.toastNewPtSaved'));
    } else {
      const pick = document.querySelector('input[name="ptPick"]:checked');
      if (!pick) return toast(t('evSched.toastSelectPtOrFill'), 'warn');
      const [src, id] = [pick.value.slice(0, pick.value.indexOf(':')), pick.value.slice(pick.value.indexOf(':') + 1)];
      if (src === 'emp') {
        const e = state.employeesCache[id];
        entry = { type: 'parttimer', refId: id, name: String(e.displayName || '').trim() || e.englishName, position: getEmpPositions(e).join(', ') || e.position || '', center: centerLabelForEmp(e), source: 'emp' };
      } else {
        const p = state.partTimers[id];
        entry = { type: 'parttimer', refId: id, name: p.name, position: p.role || 'Part-timer', center: '', source: 'pool' };
      }
    }
  } else {
    const pick = document.querySelector('input[name="empPick"]:checked');
    if (!pick) return toast(t('evSched.toastSelectEmployee'), 'warn');
    const id = pick.value.slice(pick.value.indexOf(':') + 1);
    const e = state.employeesCache[id];
    const isPt = (e.terms || 'Full-time') === 'Part-time';
    entry = { type: isPt ? 'parttimer' : 'employee', refId: id, name: String(e.displayName || '').trim() || e.englishName, position: getEmpPositions(e).join(', ') || e.position || '', center: centerLabelForEmp(e), source: 'emp' };
  }
  const newStaff = { ...entry, shiftStart, shiftEnd, notes };
  const ord = nextStaffOrder(currentEvent());
  if (ord != null) newStaff.order = ord;   // ★ new staff joins at the bottom of the manual order
  await set(push(ref(db, `eventTimetables/${evId}/staff`)), newStaff);
  toast(t('evSched.toastStaffAdded')); closeModal('staffModal');
}
async function removeStaff() {
  const sid = state.editingStaffId; if (!sid) return;
  if (!confirm(t('evSched.confirmRemoveStaff'))) return;
  const ev = currentEvent(); const updates = {};
  Object.entries(ev.assignments || {}).forEach(([tid, task]) => { if (task.staffId === sid) updates[`assignments/${tid}`] = null; });
  updates[`staff/${sid}`] = null;
  await update(ref(db, `eventTimetables/${state.currentEventId}`), updates);
  closeModal('staffModal'); toast(t('evSched.toastStaffRemoved'), 'warn');
}

/* ============ TASK MODAL (with ★ LEAD + 🏪 BOOTH) ============ */
function populateBoothSelect(selectedId) {
  const ev = currentEvent(); const sel = $('taskBooth'); if (!sel) return;
  sel.innerHTML = `<option value="">${esc(t('evSched.boothNoneOption'))}</option>` +
    boothsOf(ev).sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map(b => `<option value="${b.id}" ${b.id === selectedId ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
}
function openTaskModal(taskId, staffId = null, startMin = null) {
  const ev = currentEvent(); if (!ev) return;
  state.editingTaskId = taskId;
  const task = taskId ? { ...ev.assignments[taskId], id: taskId } : null;
  const li = task ? leadInfo(task) : { lead: false, title: '' };
  $('taskModalTitle').textContent = task ? t('evSched.modalEditTask') : t('evSched.modalNewTask');
  $('taskStaff').innerHTML = staffOf(ev).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(s => `<option value="${s.id}" ${(task?.staffId || staffId) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  $('taskTitle').value = li.title;
  $('titlesList').innerHTML = [...new Set(tasksOf(ev).map(x => leadInfo(x).title))].map(x => `<option value="${esc(x)}">`).join('');
  const s = task?.start ? t2m(task.start) : (startMin ?? getWindow(ev).start);
  const e2 = task?.end ? t2m(task.end) : s + 30;
  $('taskStart').value = m2t(s); $('taskEnd').value = m2t(e2);
  /* ★ booth picker */
  populateBoothSelect(task?.boothId || '');
  $('boothQuickAdd')?.classList.add('hidden');
  if ($('boothQuickName')) $('boothQuickName').value = '';
  $('taskLead').checked = li.lead; $('leadToggleBox')?.classList.toggle('on', li.lead);
  $('taskNotes').value = task?.notes || '';
  state.taskColor = task?.color || '';
  $('colorSwatches').innerHTML = `<span class="swatch auto ${!state.taskColor ? 'active' : ''}" data-color="" title="${esc(t('evSched.colorAutoTitle'))}">A</span>` +
    PALETTE.map(c => `<span class="swatch ${state.taskColor === c ? 'active' : ''}" data-color="${c}" style="background:${c}"></span>`).join('');
  $('colorSwatches').onclick = (e) => {
    const sw = e.target.closest('.swatch'); if (!sw) return;
    state.taskColor = sw.dataset.color;
    $('colorSwatches').querySelectorAll('.swatch').forEach(x => x.classList.toggle('active', x === sw));
  };
  $('deleteTaskBtn')?.classList.toggle('hidden', !task);
  openModal('taskModal');
}
async function saveTask() {
  const raw = $('taskTitle').value.trim();
  const staffId = $('taskStaff').value;
  const start = $('taskStart').value, end = $('taskEnd').value;
  if (!raw || !staffId || !start || !end) return toast(t('evSched.toastFillTaskFields'), 'warn');
  if (t2m(end) <= t2m(start)) return toast(t('evSched.toastEndAfterStart'), 'warn');
  const hadPrefix = LEAD_RE.test(raw);
  const title = hadPrefix ? raw.replace(LEAD_RE, '').trim() : raw;
  const lead = $('taskLead').checked || hadPrefix;
  const data = { staffId, title, start, end, lead, color: state.taskColor, notes: $('taskNotes').value.trim(), boothId: $('taskBooth').value || '' };
  if (state.editingTaskId) { await update(ref(db, `eventTimetables/${state.currentEventId}/assignments/${state.editingTaskId}`), data); toast(t('evSched.toastTaskUpdated')); }
  else { await set(push(ref(db, `eventTimetables/${state.currentEventId}/assignments`)), data); toast(t('evSched.toastTaskAdded')); }
  closeModal('taskModal');
}
async function deleteTask() {
  if (!state.editingTaskId) return;
  if (!confirm(t('evSched.confirmDeleteTask'))) return;
  await remove(ref(db, `eventTimetables/${state.currentEventId}/assignments/${state.editingTaskId}`));
  closeModal('taskModal'); toast(t('evSched.toastTaskDeleted'), 'warn');
}

/* ============ ★ BOOTH MODAL (per-event booth names) ============ */
function openBoothModal() {
  const ev = currentEvent(); if (!ev) return toast(t('evSched.toastCreateEventFirst'), 'warn');
  renderBoothList();
  openModal('boothModal');
}
function renderBoothList() {
  const ev = currentEvent(); const body = $('boothListBody'); if (!body) return;
  const tasks = tasksOf(ev);
  body.innerHTML = boothsOf(ev).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(b => {
    const n = tasks.filter(task => task.boothId === b.id).length;
    const countLabel = n === 1 ? t('evSched.boothTaskCountOne', { count: n }) : t('evSched.boothTaskCountMany', { count: n });
    return `<div class="pick-row"><input style="flex:1" value="${esc(b.name)}" data-bf="name" data-id="${b.id}"><span class="sub">${esc(countLabel)}</span><button class="ghost" data-bsave="${b.id}" title="${esc(t('evSched.saveNameTitle'))}">💾</button><button class="danger" data-bdel="${b.id}" title="${esc(t('evSched.deleteBoothTitle'))}">🗑</button></div>`;
  }).join('') || `<div style="padding:1rem;color:#64748b">${esc(t('evSched.noBoothsYet'))}</div>`;
  body.onclick = async (e) => {
    const save = e.target.closest('[data-bsave]'), del = e.target.closest('[data-bdel]');
    if (save) {
      const id = save.dataset.bsave;
      const name = body.querySelector(`[data-bf="name"][data-id="${id}"]`).value.trim();
      if (!name) return toast(t('evSched.toastNameRequired'), 'warn');
      await update(ref(db, `eventTimetables/${state.currentEventId}/booths/${id}`), { name });
      const ev2 = currentEvent(); if (ev2?.booths?.[id]) ev2.booths[id].name = name;
      toast(t('evSched.toastBoothSaved')); renderBoothList(); renderBoothBar(); renderGantt();
    }
    if (del) {
      const id = del.dataset.bdel;
      if (!confirm(t('evSched.confirmDeleteBooth'))) return;
      const ev2 = currentEvent(); const updates = {}; updates[`booths/${id}`] = null;
      Object.entries(ev2.assignments || {}).forEach(([tid, task]) => { if (task.boothId === id) updates[`assignments/${tid}/boothId`] = ''; });
      await update(ref(db, `eventTimetables/${state.currentEventId}`), updates);
      if (state.boothHighlight === id) state.boothHighlight = null;
      renderBoothList(); renderBoothBar(); renderGantt(); toast(t('evSched.toastBoothDeleted'), 'warn');
    }
  };
}
async function addBooth(name) {
  name = (name || '').trim(); if (!name) return toast(t('evSched.toastBoothNameRequired'), 'warn');
  const ev = currentEvent(); if (!ev) return toast(t('evSched.toastCreateEventFirst'), 'warn');
  const r = push(ref(db, `eventTimetables/${state.currentEventId}/booths`));
  await set(r, { name, createdAt: new Date().toISOString() });
  ev.booths = ev.booths || {}; ev.booths[r.key] = { name };
  toast(t('evSched.toastBoothAdded')); renderBoothList(); renderBoothBar();
  return r.key;
}
async function quickAddBoothFromTask() {
  const key = await addBooth($('boothQuickName').value);
  if (!key) return;
  populateBoothSelect(key);
  $('boothQuickAdd').classList.add('hidden'); $('boothQuickName').value = '';
}

/* ============ PART-TIMER POOL MODAL ============ */
function openPtModal() {
  const rows = Object.entries(state.partTimers).map(([id, p]) =>
    `<div class="pick-row"><input style="flex:1" value="${esc(p.name)}" data-ptf="name" data-id="${id}"><input style="flex:1" value="${esc(p.contact || '')}" data-ptf="contact" data-id="${id}"><button class="ghost" data-ptsave="${id}">💾</button><button class="danger" data-ptdel="${id}">🗑</button></div>`).join('');
  if ($('ptListBody')) $('ptListBody').innerHTML = rows || `<div style="padding:1rem;color:#64748b">${esc(t('evSched.noPartTimersYet'))}</div>`;
  $('ptListBody').onclick = async (e) => {
    const save = e.target.closest('[data-ptsave]'), del = e.target.closest('[data-ptdel]');
    if (save) {
      const id = save.dataset.ptsave;
      const name = $('ptListBody').querySelector(`[data-ptf="name"][data-id="${id}"]`).value.trim();
      const contact = $('ptListBody').querySelector(`[data-ptf="contact"][data-id="${id}"]`).value.trim();
      if (!name) return toast(t('evSched.toastNameRequired'), 'warn');
      await update(ref(db, `eventPartTimers/${id}`), { name, contact }); toast(t('evSched.toastSaved'));
    }
    if (del) {
      if (!confirm(t('evSched.confirmRemoveFromPool'))) return;
      await remove(ref(db, `eventPartTimers/${del.dataset.ptdel}`)); openPtModal(); toast(t('evSched.toastRemoved'), 'warn');
    }
  };
  openModal('ptModal');
}

/* ============ ★ STAFF BRIEF (plain text) ============
   Format:
     Marie (11:15 - 19:00)
       11:25 to 12:15 - ASHR Orientation (Lead)
   (booth-tagged tasks append "[Booth name]" — remove the booth suffix if unwanted) */
function staffBriefText() {
  const ev = currentEvent(); if (!ev) return '';
  const staff = staffOf(ev).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const blocks = staff.map(s => {
    const mine = tasksOf(ev).filter(task => task.staffId === s.id).sort((a, b) => a.startMin - b.startMin);
    const shift = s.shiftStart ? `(${s.shiftStart} - ${s.shiftEnd})` : '';
    const lines = mine.map(task => {
      const li = leadInfo(task);
      const booth = boothName(ev, task.boothId);
      return `- ${t('evSched.briefTimeRange', { start: task.start, end: task.end })} - ${li.title}${li.lead ? t('evSched.briefLeadSuffix') : ''}${booth ? ` [${booth}]` : ''}`;
    });
    return `${s.name}${shift}\n${lines.length ? lines.join('\n') : t('evSched.briefNoTasks')}`;
  });
  const head = `${ev.name || t('evSched.briefDefaultEvent')}${ev.date ? ' · ' + ev.date : ''}\n${'='.repeat(40)}\n\n`;
  return head + blocks.join('\n\n') + '\n';
}
function exportText() {
  const ev = currentEvent(); if (!ev) return toast(t('evSched.toastNoEventSelected'), 'warn');
  const blob = new Blob([staffBriefText()], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Staff_Brief_${(ev.name || 'event').replace(/\s+/g, '_')}_${ev.date || ''}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(t('evSched.toastBriefExported'));
}
function copyTextFallback(txt) {
  const ta = document.createElement('textarea');
  ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast(t('evSched.toastCopied')); }
  catch { toast(t('evSched.toastCopyFailed'), 'err'); }
  ta.remove();
}
async function copyBrief() {
  const ev = currentEvent(); if (!ev) return toast(t('evSched.toastNoEventSelected'), 'warn');
  const txt = staffBriefText();
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(txt); toast(t('evSched.toastCopied')); return; } catch {}
  }
  copyTextFallback(txt);
}

/* ============ EXCEL EXPORT (with booths) ============ */
function exportExcel() {
  if (typeof XLSX === 'undefined') return toast(t('evSched.toastExcelLibMissing'), 'err');
  const ev = currentEvent(); if (!ev) return;
  const win = getWindow(ev); const staff = staffOf(ev); const tasks = tasksOf(ev);
  const wb = XLSX.utils.book_new();
  /* Sheet 1: flat assignments with Booth column */
  const flat = [['#', t('evSched.xlsName'), t('evSched.xlsType'), t('evSched.xlsShift'), t('evSched.xlsBooth'), t('evSched.xlsTask'), t('evSched.xlsStart'), t('evSched.xlsEnd'), t('evSched.xlsLead'), t('evSched.xlsNotes')]];
  let i = 1;
  staff.forEach(s => tasks.filter(task => task.staffId === s.id).sort((a, b) => a.startMin - b.startMin).forEach(task => {
    const li = leadInfo(task);
    flat.push([i++, s.name, s.type === 'parttimer' ? t('evSched.typePartTimer') : t('evSched.typeEmployee'),
      s.shiftStart ? `${s.shiftStart}-${s.shiftEnd}` : 'WD',
      boothName(ev, task.boothId), li.title, task.start, task.end, li.lead ? t('evSched.xlsLeadMark') : '', task.notes || '']);
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(flat), t('evSched.xlsSheetAssignments'));
  /* Sheet 2: timeline grid, booth tagged inside cells (plain text, no emoji) */
  const hours = []; for (let m = win.start; m < win.end; m += 60) hours.push(m);
  const grid = [['#', t('evSched.xlsName'), t('evSched.xlsType'), t('evSched.xlsShift'), ...hours.map(m2t)]];
  staff.forEach((s, idx) => {
    const row = [idx + 1, s.name, s.type === 'parttimer' ? t('evSched.typePartTimer') : t('evSched.typeEmployee'),
      s.shiftStart ? `${s.shiftStart}-${s.shiftEnd}` : 'WD'];
    hours.forEach(h => {
      row.push(tasks.filter(task => task.staffId === s.id && task.startMin >= h && task.startMin < h + 60)
        .sort((a, b) => a.startMin - b.startMin)
        .map(task => { const li = leadInfo(task); const bn = boothName(ev, task.boothId); return `${task.start}-${task.end}: ${li.lead ? t('evSched.xlsTimelineLeadPrefix') : ''}${li.title}${bn ? ' @ ' + bn : ''}`; })
        .join('\n'));
    });
    grid.push(row);
  });
  const ws = XLSX.utils.aoa_to_sheet(grid);
  ws['!cols'] = [{ wch: 4 }, { wch: 24 }, { wch: 11 }, { wch: 14 }, ...hours.map(() => ({ wch: 26 }))];
  XLSX.utils.book_append_sheet(wb, ws, t('evSched.xlsSheetTimeline'));
  /* Sheet 3: booth overview */
  const booths = boothsOf(ev);
  if (booths.length) {
    const bo = [[t('evSched.xlsBooth'), t('evSched.xlsStaff'), t('evSched.xlsType'), t('evSched.xlsTask'), t('evSched.xlsStart'), t('evSched.xlsEnd'), t('evSched.xlsLead')]];
    booths.forEach(b => {
      tasks.filter(task => task.boothId === b.id).sort((a, b2) => a.startMin - b2.startMin).forEach(task => {
        const s = ev.staff?.[task.staffId]; const li = leadInfo(task);
        bo.push([b.name, s?.name || '?', s?.type === 'parttimer' ? t('evSched.typePartTimer') : t('evSched.typeEmployee'), li.title, task.start, task.end, li.lead ? '★' : '']);
      });
    });
    const ws3 = XLSX.utils.aoa_to_sheet(bo);
    ws3['!cols'] = [{ wch: 18 }, { wch: 24 }, { wch: 11 }, { wch: 26 }, { wch: 8 }, { wch: 8 }, { wch: 6 }];
    XLSX.utils.book_append_sheet(wb, ws3, t('evSched.xlsSheetBoothOverview'));
  }
  XLSX.writeFile(wb, `Event_Timetable_${(ev.name || 'event').replace(/\s+/g, '_')}_${ev.date || ''}.xlsx`);
  toast(t('evSched.toastExcelExported'));
}

/* ============ EXPORT MENU & PNG CAPTURE ============ */
const EXPORT_TABLE_SELECTOR = '#gantt';
const EXPORT_WRAP_SELECTOR = '#ganttScroll';
function setupExportMenu() {
  const btn = document.getElementById('exportMenuBtn');
  const menu = document.getElementById('exportMenu');
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.classList.add('hidden'); });
  document.getElementById('exportExcelOpt')?.addEventListener('click', () => { menu.classList.add('hidden'); exportExcel(); });
  document.getElementById('exportImageOpt')?.addEventListener('click', () => { menu.classList.add('hidden'); exportTableAsPNG(); });
  document.getElementById('exportTextOpt')?.addEventListener('click', () => { menu.classList.add('hidden'); exportText(); });
  document.getElementById('exportCopyOpt')?.addEventListener('click', () => { menu.classList.add('hidden'); copyBrief(); });
}
/* Pretty date for the banner: "Fri, 23 Oct 2026" (falls back to raw string) */
function fmtExportDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  if (isNaN(dt)) return String(d);
  return dt.toLocaleDateString(currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
async function exportTableAsPNG() {
  if (typeof html2canvas === 'undefined') return toast(t('evSched.toastImageLibMissing'), 'err');
  const source = document.querySelector(EXPORT_WRAP_SELECTOR) || document.querySelector(EXPORT_TABLE_SELECTOR);
  if (!source) return toast(t('evSched.toastNoTimetable'), 'warn');
  const btn = document.getElementById('exportMenuBtn');
  const oldLabel = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = t('evSched.renderingBtn'); }
  const clone = source.cloneNode(true);
  clone.style.cssText += ';position:static;overflow:visible;width:max-content;max-height:none;height:auto;background:#fff;margin:0;box-shadow:none;border-radius:0;';
  /* ★ v5.4: the ⠿ grip never appears in exported images */
  clone.querySelectorAll('.staff-drag').forEach(el => el.remove());
  /* ★ keep the sticky-fix: names column stays LEFT in the capture */
  clone.querySelectorAll('.g-staff, .g-corner').forEach(el => {
    el.style.position = 'static';
    el.style.left = 'auto';
    el.style.right = 'auto';
    el.style.zIndex = 'auto';
    if (el.classList.contains('g-staff')) el.style.paddingLeft = '.7rem';   // ★ restore pre-handle padding in the capture
  });
  const head = clone.querySelector('.g-head');
  if (head) { head.style.position = 'relative'; head.style.top = 'auto'; }
  /* ★ title banner with event name + date (+ center) */
  const ev = currentEvent();
  const centerName = ev?.centerId ? (state.centersCache[ev.centerId]?.name || '') : '';
  const banner = document.createElement('div');
  banner.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:16px;' +
    'background:#4682B4;color:#fff;padding:10px 16px;font-family:inherit;';
  banner.innerHTML =
    `<div style="display:flex;align-items:baseline;gap:10px;min-width:0;">` +
    `<span style="font-size:17px;font-weight:800;white-space:nowrap;">📊 ${esc(ev?.name || t('evSched.defaultTitle'))}</span>` +
    `${centerName ? `<span style="font-size:12px;font-weight:600;opacity:.9;white-space:nowrap;">· ${esc(shortCenter(centerName))}</span>` : ''}` +
    `</div>` +
    `<span style="font-size:13px;font-weight:700;white-space:nowrap;">📅 ${esc(fmtExportDate(ev?.date))}</span>`;
  /* wrapper = banner + grid, parked off-screen for the capture */
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;left:-9999px;top:0;background:#fff;width:max-content;';
  wrap.appendChild(banner);
  wrap.appendChild(clone);
  document.body.appendChild(wrap);
  try {
    const canvas = await html2canvas(wrap, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      windowWidth: wrap.scrollWidth,
      windowHeight: wrap.scrollHeight
    });
    const a = document.createElement('a');
    const fname = `Timetable_${(ev?.name || 'event').replace(/\s+/g, '_')}_${ev?.date || ''}.png`;
    a.href = canvas.toDataURL('image/png');
    a.download = fname;
    a.click();
    toast(t('evSched.toastImageExported'));
  } catch (err) {
    console.error('Image export error:', err);
    toast(t('evSched.toastImageFailed', { message: err.message }), 'err');
  } finally {
    wrap.remove();
    if (btn) { btn.disabled = false; btn.textContent = oldLabel || t('evSched.exportBtn'); }
  }
}