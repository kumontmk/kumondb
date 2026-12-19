// ashr-present.js — ASHR Stage Presenter (realtime controller)
import { auth, db } from './auth.js';
import { ref, get, set, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t as tCore, applyI18n } from './ashr-i18n.js';
import { mountStage, matchScan, searchHonorees, medalFor } from './ashr-stage.js';
import { initStageEditor } from './ashr-stage-editor.js';

const t = (key, fallbackOrOpts, maybeOpts) => {
  if (fallbackOrOpts && typeof fallbackOrOpts === 'object') {
    const v = tCore(key, fallbackOrOpts);
    return (v && v !== key) ? v : key;
  }
  const v = maybeOpts ? tCore(key, maybeOpts) : tCore(key);
  return (v && v !== key) ? v : (fallbackOrOpts ?? key);
};
await i18nReady.catch(() => {});

// ============================================
// STATE
// ============================================
const DEFAULT_ASPECT = '21:9';
const ASPECT_OPTIONS = ['4:3', '16:9', '16:10', '21:9', '32:9'];

let currentEventId = localStorage.getItem('ashr_eventId') || '2026';
let eventSettings = {},
  honorees = {},
  checkins = {},
  presState = null;
let families = {}, timeslots = {};          // 🔢 needed for the auto ceremony order
let honoreesLoaded = false;
let queue = [],
  queueIndex = 0,
  recent = [];
let effectsOn = localStorage.getItem(`ashr_fx_${currentEventId}`) !== '0';
let soundOn = localStorage.getItem(`ashr_sound_${currentEventId}`) === '1';
let aspectRatio = localStorage.getItem(`ashr_aspect_${currentEventId}`) || DEFAULT_ASPECT;
let currentLayout = null; // 🎛 saved stage layout (single source: presentation.layout)
let stage = null,
  html5QrCode = null;
let unsubs = [],
  syncingToggles = false;
let allStudentsFlat = [];   // 🏫 centers DB (grade / current level lookup)
let showToken = 0;          // 🛡 guards against stale async writes clobbering queue position

// 🔢 AUTO CEREMONY ORDER STATE
let autoOrder = localStorage.getItem(`ashr_autoq_${currentEventId}`) !== '0'; // default ON
let autoItems = [];        // computed sequence metadata
let lastShownKey = null;   // progress anchor so rebuilds never lose your place

// ✏️ NAME FIXER STATE
let nameFixOpen = false;
let nameFixRows = new Map();   // honoree key -> row refs
const nfMeta = new Map();      // honoree key -> { prev, centersDone } for Undo
let nowEditBtn = null;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const aspectKey = () => `ashr_aspect_${currentEventId}`;
const autoKey = () => `ashr_autoq_${currentEventId}`;
const autoProgKey = () => `ashr_autoqp_${currentEventId}`;

function eventDisplayName() {
  const base = String(eventSettings.eventName || `ASHR ${currentEventId}`).trim();
  return /^kumon\b/i.test(base) ? base : `Kumon ${base}`;
}

// ============================================
// 🏫 SCHOOL GRADE & CURRENT LEVEL (from centers DB)
// ============================================
async function loadAllCenters() {
  try {
    const snap = await get(ref(db, 'centers'));
    allStudentsFlat = [];
    if (snap.exists()) {
      snap.forEach(c => {
        const v = c.val() || {};
        const centerId = c.key;
        const centerName = v.name || centerId;
        Object.entries(v.students || {}).forEach(([sid, s]) => {
          allStudentsFlat.push({ id: sid, centerId, centerName, ...s });
        });
      });
    }
  } catch (err) { console.error('Failed to load centers:', err); }
}

function dbStudentFor(h) {
  const num = String(h.studentNumber || '').trim();
  const sid = String(h.studentId || '').trim();
  const cid = h.centerId || '';
  return allStudentsFlat.find(s => cid && s.centerId === cid && sid && String(s.id || '') === sid)
    || allStudentsFlat.find(s => cid && s.centerId === cid && num && String(s.studentNumber || '').trim() === num)
    || allStudentsFlat.find(s => num && String(s.studentNumber || '').trim() === num)
    || null;
}

// 🎓 Level code only — drop the trailing worksheet number (H50 → H, AII170 → AII)
function levelLettersOnly(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  const stripped = s.replace(/[\s-–]*\d+$/, '').trim();
  return stripped || s;
}

// 🏫 Grade: DB stores K1–K3 and 1–12 → display K1–K3, P 1–P6, F1–F6
function normalizeSchoolGrade(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return '';
  const s = raw.toUpperCase().replace(/\s+/g, '');
  if (/^K[1-3]$/.test(s) || /^P[1-6]$/.test(s) || /^F[1-6]$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})(?:.0+)?$/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 6) return 'P' + n;
    if (n >= 7 && n <= 12) return 'F' + (n - 6);
  }
  return raw;
}

function schoolGradeText(s) {
  if (!s) return '';
  const v = s.schoolGrade ?? s.schoolgrade ?? s.school_grade ?? s.grade ?? s.schoolYear ?? s.schoolClass ?? '';
  return normalizeSchoolGrade(v);
}

function canonSubject(subject) {
  const s = String(subject || '').toLowerCase();
  if (s.includes('math')) return 'math';
  if (s.includes('chinese')) return 'chinese';
  if (s.includes('erp') || s.includes('efl') || s.includes('english')) return 'english';
  return '';
}

function subjectLevelMap(s) {
  const out = {};
  if (!s) return out;
  const put = (key, val) => {
    if (!key || out[key]) return;
    let v = val;
    if (v && typeof v === 'object') v = v.currentLevel ?? v.level ?? v.current ?? v.materialLevel ?? '';
    const txt = String(v ?? '').trim();
    if (txt) out[key] = txt;
  };
  const flat = s.currentLevel ?? s.level ?? '';
  const objSrc = (flat && typeof flat === 'object') ? flat : (s.currentLevels || s.levels || s.subjectLevels || null);
  const norm = {};
  Object.entries(objSrc || {}).forEach(([k, v]) => { norm[String(k).toLowerCase()] = v; });
  if (Array.isArray(s.subjects)) {
    s.subjects.forEach(x => put(canonSubject(x?.subject || x?.name), x));
  } else if (s.subjects && typeof s.subjects === 'object') {
    Object.entries(s.subjects).forEach(([k, v]) => {
      const lk = String(k).toLowerCase();
      if (norm[lk] === undefined) norm[lk] = v;
    });
  }
  put('math', norm.math ?? norm.maths ?? s.mathLevel ?? s.currentMathLevel ?? s.mathCurrentLevel);
  put('english', norm.english ?? norm.erp ?? norm.efl ?? s.englishLevel ?? s.erpLevel ?? s.eflLevel ?? s.currentEnglishLevel);
  put('chinese', norm.chinese ?? s.chineseLevel ?? s.currentChineseLevel);
  Object.entries(norm).forEach(([k, v]) => put(canonSubject(k), v));
  return out;
}

function stageLevelText(h, s) {
  const map = subjectLevelMap(s);
  const wanted = new Set();
  (h.awards || []).forEach(a => { const k = canonSubject(a.subject); if (k) wanted.add(k); });
  (h.completions || []).forEach(c => {
    const k = canonSubject(c.subject || c.subjectCanon || c.subjectOriginal);
    if (k) wanted.add(k);
  });
  const labels = { math: 'Math', english: 'English', chinese: 'Chinese' };
  return ['math', 'english', 'chinese']
    .filter(k => wanted.has(k) && map[k])
    .map(k => `${labels[k]} ${levelLettersOnly(map[k])}`)
    .join('  ·  ');
}

// ============================================
// INIT
// ============================================
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = 'index.html';
    return;
  }
  applyI18n();
  stage = mountStage($('previewHost'), { mini: true, silent: true });
  loadPrefs();
  loadQueueStorage();
  loadRecentStorage();
  if (autoOrder) loadAutoProgress();
  stage.setAspect?.(aspectRatio);
  $('fxToggle').checked = effectsOn;
  $('soundToggle').checked = soundOn;
  $('autoQueueToggle').checked = autoOrder;
  await loadAllCenters();
  await setupEventSelect();
  setupControls();
  setupCamera();
  updateQueueModeUI();
  buildNameFixer();   // ✏️ inject Fix Names button + editor (no HTML/CSS edits needed)
  // 🎛 Stage Layout Editor — button under the live preview
  initStageEditor({
    getEventId: () => currentEventId,
    getAspect: () => aspectRatio,
    getPresState: () => presState,
    getLayout: () => currentLayout,
    saveLayout: saveStageLayout,
    notify: (msg, type) => showToast(msg, type)
  });
  subscribe(currentEventId);
  $('page-loader').classList.add('hidden');
  $('mainContent').style.display = 'block';
  $('presScan').focus();
});

// ============================================
// REALTIME
// ============================================
function subscribe(eventId) {
  unsubs.forEach(fn => fn());
  unsubs = [];
  const on = (path, cb) => {
    const u = onValue(ref(db, path), cb, err => console.error(`Listener error on ${path}:`, err));
    unsubs.push(() => u());
  };
  on(`ashrEvents/${eventId}/settings`, s => {
    eventSettings = s.val() || {};
  });
  on(`ashrEvents/${eventId}/honorees`, s => {
    honorees = s.val() || {};
    honoreesLoaded = true;
    rebuildAutoQueue();          // 🔢 numbers may have changed in the Check-in tab
    renderRecent();
    if (nameFixOpen) {           // ✏️ keep the editor in sync without losing drafts
      renderNameFixList();
      applyNameFixFilter();
      updateNameFixContext();
    }
  });
  on(`ashrEvents/${eventId}/checkins`, s => {
    checkins = s.val() || {};
    renderQueue();               // arrived chips in auto rows
  });
  // 🔢 NEW: families + timeslots drive the auto ceremony order
  on(`ashrEvents/${eventId}/families`, s => {
    families = s.val() || {};
    rebuildAutoQueue();
  });
  on(`ashrEvents/${eventId}/timeslots`, s => {
    timeslots = s.val() || {};
    rebuildAutoQueue();
  });
  on(`ashrEvents/${eventId}/presentation`, s => {
    presState = s.val() || null;
    currentLayout = (presState && presState.layout) || null;
    stage.apply(presState || {
      mode: 'backdrop',
      aspect: aspectRatio
    });
    updateNowBar();
    syncToggles();
    updateNameFixContext();      // ✏️ pencil + ON SCREEN badges
  });
  on('.info/connected', s => $('connDot').classList.toggle('on', s.val() === true));
}

function presRef() {
  return ref(db, `ashrEvents/${currentEventId}/presentation`);
}

// ============================================
// 🎛 SAVE STAGE LAYOUT
// ============================================
async function saveStageLayout(layout) {
  if (presState && presState.mode) {
    await update(presRef(), { layout });
  } else {
    await set(presRef(), {
      mode: 'backdrop',
      honoreeKey: null,
      student: null,
      seq: Date.now(),
      eventName: eventDisplayName(),
      aspect: aspectRatio,
      effects: effectsOn,
      sound: soundOn,
      layout,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || ''
    });
  }
}

// ============================================
// SEND ACTIONS
// ============================================
// anchor: when true (default), auto-order progress re-anchors to this student.
// showPrev passes { anchor: false } so stepping back is never undone.
async function showStudent(key, { anchor = true } = {}) {
  const token = ++showToken;
  const h = honorees[key];
  if (!h) {
    feedback(`❌ ${t('pres.gone', 'Student no longer in honoree list')}`, 'error');
    return;
  }
  const awards = h.awards || [];
  const completions = h.completions || [];
  const hasAward = awards.length > 0;
  const hasComp = completions.length > 0;
  const presentationType =
    hasAward && hasComp ? 'both'
    : hasComp ? 'completer'
    : 'award';
  const tier =
    awards.some(a => a.tier === 'Gold') ? 'Gold'
    : awards.some(a => a.tier === 'Silver') ? 'Silver'
    : hasAward ? 'Bronze'
    : hasComp ? 'Completer'
    : 'Bronze';
  const dbStudent = dbStudentFor(h);
  const schoolGrade = schoolGradeText(dbStudent);
  const currentLevel = stageLevelText(h, dbStudent);
  try {
    await set(presRef(), {
      mode: 'student',
      honoreeKey: key,
      seq: Date.now(),
      eventName: eventDisplayName(),
      aspect: aspectRatio,
      layout: currentLayout,
      student: {
        nameCn: h.nameCn || '',
        nameEn: h.nameEn || '',
        centerName: h.centerName || '',
        studentNumber: h.studentNumber || '',
        schoolGrade,
        currentLevel,
        presentationType,
        tier,
        awards: awards.map(a => ({
          subject: a.subject,
          stars: a.stars,
          tier: a.tier
        })),
        completions: completions.map(c => ({
          subject: c.subject || c.subjectCanon || '',
          subjectOriginal: c.subjectOriginal || '',
          dateOfCompletion: c.dateOfCompletion || '',
          completerTestDate: c.completerTestDate || ''
        }))
      },
      effects: effectsOn,
      sound: soundOn,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || ''
    });
    pushRecent(key);
    // 🔢 keep auto progress anchored to the student just shown —
    // but only if no newer show action has happened meanwhile,
    // and never move the pointer forward when stepping back.
    if (autoOrder && token === showToken) {
      const at = queue.indexOf(key);
      if (at >= 0) {
        lastShownKey = key;
        if (anchor) queueIndex = at + 1;
        saveAutoProgress();
        renderQueue();
      }
    }
    feedback(`✅ ${t('pres.showing', 'Now showing')}: ${h.nameCn || h.nameEn}`, 'success');
  } catch (err) {
    feedback(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
  }
}

async function sendMode(mode) {
  try {
    await set(presRef(), {
      mode,
      honoreeKey: null,
      student: null,
      seq: Date.now(),
      eventName: eventDisplayName(),
      aspect: aspectRatio,
      layout: currentLayout,
      effects: effectsOn,
      sound: soundOn,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || ''
    });
    feedback(
      mode === 'blank'
        ? '⬛ ' + t('pres.blank', 'Screen blanked')
        : '🧹 ' + t('pres.cleared', 'Cleared to backdrop'),
      'success'
    );
  } catch (err) {
    feedback(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
  }
}

// ============================================
// SCAN / SEARCH PIPELINE
// ============================================
function processInput(raw) {
  const v = String(raw || '').trim();
  if (!v) return;
  if (!honoreesLoaded) {
    feedback('⏳ ' + t('pres.loading', 'Still loading honorees…'), 'info');
    return;
  }
  const exact = matchScan(honorees, v, currentEventId);
  if (exact) {
    hideDrop();
    $('presScan').value = '';
    showStudent(exact.key);
    return;
  }
  const results = searchHonorees(honorees, v, 10);
  if (results.length === 1) {
    hideDrop();
    $('presScan').value = '';
    showStudent(results[0].key);
    return;
  }
  if (results.length > 1) {
    renderSearchDrop(v);
    feedback(`🔎 ${results.length} ${t('pres.matches', 'matches — pick one from the list')}`, 'info');
    return;
  }
  feedback(
    `❌ "${esc(v)}" ${t('pres.notFound', 'not found. Check the spelling, or use 🧹 Clear to show the backdrop only.')}`,
    'error'
  );
}

function renderSearchDrop(q) {
  const drop = $('searchDrop');
  const results = searchHonorees(honorees, q, 10);
  drop.innerHTML = '';
  if (!results.length) {
    drop.classList.add('hidden');
    return;
  }
  results.forEach(r => {
    const div = document.createElement('div');
    div.className = 'result-item pres-result';
    const awardBadges = (r.awards || []).map(a =>
      `<span class="mini-award tier-${String(a.tier || 'bronze').toLowerCase()}">${medalFor(a.tier)} ${esc(a.subject)} ${'★'.repeat(a.stars || 0)}</span>`
    ).join('');
    const completerBadges = (r.completions || []).map(c => {
      const subject = c.subject || c.subjectCanon || c.subjectOriginal || '';
      return `<span class="mini-award tier-completer">🎓 ${esc(subject)} ${esc(t('hon.completerWord', 'Completer'))}</span>`;
    }).join('');
    const medals = awardBadges + completerBadges;
    const arrived = checkins[r.key]
      ? `<span class="arrived">✓ ${t('pres.here', 'checked in')}</span>`
      : '';
    div.innerHTML = `<div class="ri-main"><strong>${esc(r.nameCn || r.nameEn || '')}</strong> <small>${esc(r.nameEn && r.nameCn ? r.nameEn : '')}</small> ${arrived}<div class="ri-meta">${esc(r.centerName || '')} · #${esc(r.studentNumber || '')}</div><div class="ri-awards">${medals}</div></div><button class="btn-small primary ri-show">▶ ${t('pres.show', 'Show')}</button><button class="btn-small secondary ri-queue">＋ ${t('pres.queue', 'Queue')}</button>`;
    div.querySelector('.ri-show').onclick = e => {
      e.stopPropagation();
      hideDrop();
      showStudent(r.key);
    };
    div.querySelector('.ri-queue').onclick = e => {
      e.stopPropagation();
      addToQueue(r.key);
    };
    div.onclick = () => {
      hideDrop();
      $('presScan').value = '';
      showStudent(r.key);
    };
    drop.appendChild(div);
  });
  drop.classList.remove('hidden');
}

function hideDrop() {
  $('searchDrop').classList.add('hidden');
}

// ============================================
// 🔢 AUTO CEREMONY ORDER (check-in numbers)
// ============================================
function keyForStoredMember(mid) {
  if (honorees[mid]) return mid;
  const sn = String(mid).slice(String(mid).lastIndexOf('_') + 1).trim();
  if (!sn) return null;
  const found = Object.entries(honorees).find(([, h]) =>
    String(h.studentNumber || h.studentId || '').trim() === sn);
  return found ? found[0] : null;
}

function computeCeremonyOrder() {
  const byUid = new Map();
  Object.values(families).forEach(fam => {
    const rsvp = fam && fam.rsvp;
    if (!rsvp || rsvp.status !== 'attending') return;
    (fam.memberHonoreeIds || []).forEach(mid => {
      const key = keyForStoredMember(mid);
      if (!key) return;
      const h = honorees[key];
      const ps = rsvp.perStudentStatus || {};
      const st = ps[mid] || ps[key] || rsvp.status;
      if (st !== 'attending') return;
      const slots = rsvp.perStudentSlots || {};
      const sid = (rsvp.sameTimeslot && rsvp.sharedSlotId)
        ? rsvp.sharedSlotId
        : (slots[mid] || slots[key] || null);
      const uid = String(h.studentNumber || h.studentId || '').trim() || key;
      let it = byUid.get(uid);
      if (!it) {
        it = {
          key, keys: [key], uid, num: null,
          nameCn: h.nameCn || '', nameEn: h.nameEn || '',
          centerName: h.centerName || '', slotId: sid
        };
        byUid.set(uid, it);
      } else {
        if (!it.keys.includes(key)) it.keys.push(key);
        if (!it.slotId && sid) it.slotId = sid;
      }
      const n = h.checkinNumber;
      if (it.num === null && n !== undefined && n !== null && n !== '' && isFinite(Number(n))) {
        it.num = Number(n);
      }
    });
  });
  const items = [...byUid.values()];
  items.forEach(it => {
    const s = it.slotId ? timeslots[it.slotId] : null;
    it.slotStart = s?.start || '99:99';
    it.slotLabel = s ? `${s.start} – ${s.end}` : '';
  });
  const nameOf = it => String(it.nameEn || it.nameCn || '');
  const cmpName = (a, b) => nameOf(a).localeCompare(nameOf(b), 'en', { sensitivity: 'base', numeric: true });
  const cmpSlot = (a, b) => String(a.slotStart).localeCompare(String(b.slotStart));
  items.sort((a, b) => {
    const an = a.num !== null, bn = b.num !== null;
    if (an && bn) return (a.num - b.num) || cmpSlot(a, b) || cmpName(a, b);
    if (an) return -1;
    if (bn) return 1;
    return cmpSlot(a, b) || cmpName(a, b);
  });
  return items;
}

function rebuildAutoQueue() {
  autoItems = computeCeremonyOrder();
  if (!autoOrder) { renderQueue(); return; }
  queue = autoItems.map(i => i.key);
  if (lastShownKey) {
    const at = queue.indexOf(lastShownKey);
    queueIndex = at >= 0 ? at + 1 : Math.min(queueIndex, queue.length);
  } else {
    queueIndex = Math.min(queueIndex, queue.length);
  }
  saveAutoProgress();
  renderQueue();
}

function loadAutoProgress() {
  try {
    const d = JSON.parse(localStorage.getItem(autoProgKey()) || '{}');
    queueIndex = Number.isInteger(d.index) ? d.index : 0;
    lastShownKey = d.lastKey || null;
  } catch {
    queueIndex = 0;
    lastShownKey = null;
  }
}

function saveAutoProgress() {
  localStorage.setItem(autoProgKey(), JSON.stringify({ index: queueIndex, lastKey: lastShownKey }));
}

function saveProgress() {
  if (autoOrder) saveAutoProgress();
  else saveQueue();
}

function updateQueueModeUI() {
  const hint = $('queueModeHint');
  if (autoOrder) {
    hint.classList.remove('hidden');
    hint.textContent = t('pres.autoHint', 'Sequence = check-in number, then timeslot + alphabetical. Set numbers in the Check-in tab and press Save there.');
  } else {
    hint.classList.add('hidden');
  }
  $('qAddShownBtn').disabled = autoOrder;
  $('qClearBtn').disabled = autoOrder;
}

// ============================================
// QUEUE (localStorage per event)
// ============================================
function qKey() {
  return `ashr_pq_${currentEventId}`;
}

function loadQueueStorage() {
  try {
    const d = JSON.parse(localStorage.getItem(qKey()) || '{}');
    queue = Array.isArray(d.items) ? d.items : [];
    queueIndex = Number.isInteger(d.index) ? d.index : 0;
  } catch {
    queue = [];
    queueIndex = 0;
  }
}

function saveQueue() {
  localStorage.setItem(qKey(), JSON.stringify({ items: queue, index: queueIndex }));
}

function addToQueue(key) {
  if (autoOrder) {
    feedback(`🔢 ${t('pres.autoManualGuard', 'Auto order is ON — the queue follows check-in numbers. Turn Auto off to edit it manually.')}`, 'info');
    return;
  }
  const at = queue.indexOf(key);
  if (at >= 0) {
    feedback(`ℹ️ ${t('pres.alreadyQ', 'Already in queue at position')} ${at + 1}`, 'info');
    return;
  }
  queue.push(key);
  saveQueue();
  renderQueue();
  const h = honorees[key];
  feedback(`➕ ${t('pres.queued', 'Queued')}: ${h ? (h.nameCn || h.nameEn) : key}`, 'success');
}

function renderQueue() {
  const list = $('queueList');
  list.innerHTML = '';
  if (!queue.length) {
    list.innerHTML = autoOrder
      ? `<p class="hint">${t('pres.autoEmpty', 'No attending students yet — confirm RSVPs in the admin page, then set numbers in the Check-in tab.')}</p>`
      : `<p class="hint">${t('pres.qEmpty', 'Queue is empty — add honorees via the ＋ Queue button in search results to plan the ceremony order.')}</p>`;
  }
  const metaByKey = new Map(autoItems.map(i => [i.key, i]));
  queue.forEach((key, i) => {
    const h = honorees[key];
    const meta = autoOrder ? metaByKey.get(key) : null;
    const li = document.createElement('li');
    li.className =
      'q-item' +
      (i < queueIndex ? ' q-done' : '') +
      (i === queueIndex ? ' q-next' : '');
    let detailText = '';
    if (autoOrder && meta) {
      const arrived = meta.keys.some(k => checkins[k])
        ? `<span class="arrived">✓ ${t('pres.here', 'checked in')}</span>`
        : '';
      detailText =
        (meta.num !== null ? `<span class="q-tag">🔢 ${meta.num}</span>` : '') +
        esc(meta.centerName || '') +
        (meta.slotLabel ? ` · <span class="q-slot">${esc(meta.slotLabel)}</span>` : '') +
        arrived;
    } else if (h) {
      const parts = [];
      const awardCount = (h.awards || []).length;
      const compCount = (h.completions || []).length;
      if (awardCount) parts.push(t('pres.awardCount', `${awardCount} award(s)`, { count: awardCount }));
      if (compCount) parts.push(t('pres.completionCount', `${compCount} completion(s)`, { count: compCount }));
      detailText = esc(`${h.centerName || ''}${parts.length ? ' · ' + parts.join(' · ') : ''}`);
    }
    const name = h ? (h.nameCn || h.nameEn) : key;
    const manualBtns = autoOrder ? '' :
      `<button class="btn-small secondary q-up" title="${esc(t('pres.moveUp', 'Move up'))}">↑</button><button class="btn-small secondary q-down" title="${esc(t('pres.moveDown', 'Move down'))}">↓</button><button class="btn-small danger q-del" title="${esc(t('pres.remove', 'Remove'))}">✕</button>`;
    li.innerHTML = `<span class="q-num">${i + 1}</span><div class="q-info"><strong>${esc(name)}</strong><small>${autoOrder ? detailText : (h ? detailText : esc(t('pres.removed', 'no longer in honorees')))}</small></div><button class="btn-small primary q-show" title="${esc(t('pres.showNow', 'Show now'))}">▶</button>${manualBtns}`;
    li.querySelector('.q-show').onclick = () => {
      queueIndex = i + 1;
      if (autoOrder) lastShownKey = key;
      saveProgress();
      renderQueue();
      showStudent(key);
    };
    if (!autoOrder) {
      li.querySelector('.q-up').onclick = () => moveQueue(i, -1);
      li.querySelector('.q-down').onclick = () => moveQueue(i, 1);
      li.querySelector('.q-del').onclick = () => {
        queue.splice(i, 1);
        if (i < queueIndex) queueIndex--;
        saveQueue();
        renderQueue();
      };
    }
    list.appendChild(li);
  });
  $('queueProgress').textContent = queue.length
    ? `${Math.min(queueIndex, queue.length)} / ${queue.length} ${t('pres.shown', 'shown')}`
    : '';
}

function moveQueue(i, dir) {
  if (autoOrder) return;
  const j = i + dir;
  if (j < 0 || j >= queue.length) return;
  const nextKey = queue[queueIndex];
  [queue[i], queue[j]] = [queue[j], queue[i]];
  queueIndex = nextKey === undefined
    ? queue.length
    : Math.max(0, queue.indexOf(nextKey));
  saveQueue();
  renderQueue();
}

function showNext() {
  if (!queue.length) {
    feedback(`ℹ️ ${t('pres.qEmptyShort', 'Queue is empty')}`, 'info');
    return;
  }
  if (queueIndex >= queue.length) {
    feedback(`🏁 ${t('pres.qDone', 'Queue finished — use ↺ Reset to replay')}`, 'info');
    return;
  }
  const key = queue[queueIndex];
  queueIndex++;
  saveProgress();
  renderQueue();
  showStudent(key);
}

// ◀ queueIndex points PAST the last shown student, so the previous
// student lives at queueIndex - 2. Step back one slot and suppress
// the auto re-anchor so the position is never pushed forward again.
function showPrev() {
  const at = Math.min(queueIndex, queue.length) - 2;
  if (at < 0) {
    feedback(`🏁 ${t('pres.qStart', 'Already at the start')}`, 'info');
    return;
  }
  const key = queue[at];
  queueIndex = at + 1;
  saveProgress();
  renderQueue();
  showStudent(key, { anchor: false });
}

// ============================================
// RECENT (localStorage per event)
// ============================================
function rKey() {
  return `ashr_recent_${currentEventId}`;
}

function loadRecentStorage() {
  try {
    recent = JSON.parse(localStorage.getItem(rKey()) || '[]');
  } catch {
    recent = [];
  }
}

function pushRecent(key) {
  recent = [key, ...recent.filter(k => k !== key)].slice(0, 10);
  localStorage.setItem(rKey(), JSON.stringify(recent));
  renderRecent();
}

function renderRecent() {
  const wrap = $('recentChips');
  wrap.innerHTML = '';
  if (!recent.length) {
    wrap.innerHTML = `<p class="hint">${t('pres.noRecent', 'Nothing shown yet.')}</p>`;
    return;
  }
  recent.forEach(key => {
    const h = honorees[key];
    const b = document.createElement('button');
    b.className = 'recent-chip';
    b.textContent = h ? (h.nameCn || h.nameEn) : key;
    b.onclick = () => showStudent(key);
    wrap.appendChild(b);
  });
}

// ============================================
// ✏️ NAME FIXER — correct misspelled student names
// Nothing is written until Save is pressed. Cancel restores the
// saved values; Undo reverts the last save. Manual fixes update the
// event honoree and (optionally) the Centers DB record. "Sync all"
// pulls names the other way: Centers DB → this event's honorees.
// ============================================
function injectNameFixerStyles() {
  if (document.getElementById('nameFixerStyles')) return;
  const style = document.createElement('style');
  style.id = 'nameFixerStyles';
  style.textContent = `
.nf-overlay {
  position: fixed; inset: 0; z-index: 2000;
  background: rgba(15, 23, 42, .58);
  backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center;
  padding: 1rem;
}
.nf-overlay.hidden { display: none; }
.nf-modal {
  background: #fff; width: 100%; max-width: 780px; max-height: 88vh;
  border-radius: 14px; border: 1px solid #e2e8f0;
  box-shadow: 0 24px 64px rgba(15, 23, 42, .35);
  display: flex; flex-direction: column; overflow: hidden;
  animation: nf-pop .18s ease;
}
@keyframes nf-pop { from { transform: translateY(10px) scale(.985); opacity: 0; } to { transform: none; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .nf-modal { animation: none; } }
.nf-head {
  display: flex; align-items: center; gap: .6rem;
  padding: .85rem 1.1rem;
  background: linear-gradient(135deg, #0f172a, #1e3a8a);
  color: #fff;
}
.nf-title { font-weight: 800; font-size: 1.02rem; display: flex; align-items: center; gap: .55rem; }
.nf-count {
  background: #fde047; color: #0f172a; border-radius: 999px;
  font-size: .7rem; font-weight: 800; padding: .1rem .55rem;
  font-variant-numeric: tabular-nums;
}
.nf-close {
  margin-left: auto; background: rgba(255,255,255,.12); color: #fff;
  border: 1px solid rgba(255,255,255,.28); border-radius: 8px;
  width: 32px; height: 32px; font-size: 1.15rem; line-height: 1; cursor: pointer;
}
.nf-close:hover { background: rgba(255,255,255,.24); }
.nf-tools {
  display: flex; flex-wrap: wrap; align-items: center; gap: .6rem;
  padding: .75rem 1.1rem; border-bottom: 1px solid #e2e8f0; background: #f8fafc;
}
.nf-search {
  flex: 1; min-width: 200px; padding: .45rem .6rem;
  border-radius: 8px; border: 1px solid #cbd5e1;
  font: inherit; font-weight: 600; color: #0f172a; background: #fff;
}
.nf-search:focus { outline: 2px solid var(--primary-dark, #1d4ed8); outline-offset: 1px; }
.nf-centers {
  display: inline-flex; align-items: center; gap: .4rem;
  font-size: .82rem; font-weight: 700; color: var(--text, #0f172a); cursor: pointer;
}
.nf-centers input { width: 16px; height: 16px; accent-color: var(--primary-dark, #1d4ed8); cursor: pointer; }
.nf-hint { margin: 0; padding: .55rem 1.1rem 0; font-size: .76rem; color: #64748b; }
.nf-list {
  overflow-y: auto; padding: .7rem 1.1rem 1rem;
  display: flex; flex-direction: column; gap: .6rem;
  scrollbar-width: thin; scrollbar-color: var(--primary-dark, #1d4ed8) #f1f5f9;
}
.nf-list::-webkit-scrollbar { width: 10px; }
.nf-list::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 8px; }
.nf-list::-webkit-scrollbar-thumb { background: var(--primary-dark, #1d4ed8); border-radius: 8px; border: 2px solid #f1f5f9; }
.nf-list::-webkit-scrollbar-thumb:hover { background: #1e40af; }
.nf-row {
  border: 1.5px solid #e2e8f0; border-radius: 10px;
  background: #f8fafc; padding: .6rem .7rem;
  transition: border-color .15s, background .15s;
}
.nf-row.hidden { display: none; }
.nf-row.nf-dirty { border-color: var(--amber, #d97706); background: #fffbeb; }
.nf-row.nf-saved { border-color: var(--green, #16a34a); background: #f0fdf4; }
.nf-row.nf-flash { border-color: var(--primary-dark, #1d4ed8); box-shadow: 0 0 0 3px rgba(29, 78, 216, .18); }
.nf-row-top { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; margin-bottom: .45rem; }
.nf-meta { font-size: .74rem; font-weight: 700; color: #64748b; }
.nf-onscreen {
  background: #fde047; color: #0f172a; border-radius: 999px;
  font-size: .62rem; font-weight: 800; letter-spacing: .06em; padding: .1rem .5rem;
}
.nf-onscreen.hidden { display: none; }
.nf-status { margin-left: auto; font-size: .76rem; font-weight: 800; }
.nf-status.ok { color: var(--green, #16a34a); }
.nf-status.err { color: var(--red, #dc2626); }
.nf-fields { display: grid; grid-template-columns: 1fr 1fr; gap: .55rem; }
.nf-field { display: flex; flex-direction: column; gap: .2rem; }
.nf-field span { font-size: .66rem; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #64748b; }
.nf-field input {
  padding: .45rem .55rem; border-radius: 8px; border: 1px solid #cbd5e1;
  font: inherit; font-weight: 600; color: #0f172a; background: #fff; width: 100%;
}
.nf-field input:focus { outline: 2px solid var(--primary-dark, #1d4ed8); outline-offset: 1px; }
.nf-dbhint { margin-top: .4rem; font-size: .73rem; color: #64748b; }
.nf-dbhint.hidden { display: none; }
.nf-dbhint strong { color: var(--primary-dark, #1d4ed8); }
.nf-actions { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .5rem; }
.nf-actions .btn-small:disabled { opacity: .45; cursor: not-allowed; }
.nf-undo.hidden { display: none; }
.nf-nomatch { padding: .4rem 1.1rem 1rem; margin: 0; color: #64748b; font-size: .85rem; }
.nf-nomatch.hidden { display: none; }
.nf-now-edit {
  background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.28);
  color: #fde047; border-radius: 6px; padding: .12rem .45rem;
  font-size: .8rem; cursor: pointer; flex: 0 0 auto;
}
.nf-now-edit:hover { background: rgba(255,255,255,.24); }
.nf-now-edit.hidden { display: none; }
@media (max-width: 560px) {
  .nf-fields { grid-template-columns: 1fr; }
  .nf-modal { max-height: 94vh; }
}
`;
  document.head.appendChild(style);
}

function buildNameFixer() {
  if (document.getElementById('nameFixModal')) return;
  injectNameFixerStyles();

  // Button in the existing control row — same classes as its siblings.
  const actions = $('blankBtn').closest('.ctrl-actions') || $('blankBtn').parentElement;
  const btn = document.createElement('button');
  btn.id = 'nameFixBtn';
  btn.type = 'button';
  btn.className = $('clearBtn').className || 'btn-small secondary';
  btn.innerHTML = `✏️ ${esc(t('pres.fixNamesBtn', 'Fix Names'))}`;
  btn.title = t('pres.fixNamesTitle', 'Correct student name spellings (N)');
  btn.onclick = () => openNameFixer();
  actions.appendChild(btn);

  // Pencil next to the on-screen name for a one-tap fix of the current student.
  const nowName = $('nowName');
  const bar = nowName.closest('.now-bar') || nowName.parentElement;
  nowEditBtn = document.createElement('button');
  nowEditBtn.type = 'button';
  nowEditBtn.id = 'nowEditBtn';
  nowEditBtn.className = 'nf-now-edit hidden';
  nowEditBtn.textContent = '✏️';
  nowEditBtn.title = t('pres.fixOnScreen', 'Fix this student’s name');
  nowEditBtn.onclick = () => openNameFixer(presState?.honoreeKey);
  bar.insertBefore(nowEditBtn, $('nowTime'));

  // Editor modal.
  const ov = document.createElement('div');
  ov.id = 'nameFixModal';
  ov.className = 'nf-overlay hidden';
  ov.innerHTML = `
    <div class="nf-modal" role="dialog" aria-modal="true" aria-label="${esc(t('pres.fixTitle', 'Fix Student Names'))}">
      <div class="nf-head">
        <div class="nf-title">✏️ ${esc(t('pres.fixTitle', 'Fix Student Names'))} <span class="nf-count" id="nfCount">0</span></div>
        <button type="button" class="nf-close" id="nfClose" title="${esc(t('pres.closeEsc', 'Close (Esc)'))}">×</button>
      </div>
      <div class="nf-tools">
        <input type="text" class="nf-search" id="nfSearch" autocomplete="off"
          placeholder="${esc(t('pres.fixSearch', 'Search name, student number, center…'))}">
        <label class="nf-centers" title="${esc(t('pres.fixAlsoCentersTitle', 'Write manual fixes to the Centers student record too, so future events inherit them'))}">
          <input type="checkbox" id="nfCentersChk"> ${esc(t('pres.fixAlsoCenters', 'Also update Centers DB'))}
        </label>
        <button type="button" class="btn-small secondary" id="nfSyncBtn"
          title="${esc(t('pres.fixSyncTitle', 'Copy the current names from the Centers database into this event'))}">🔄 ${esc(t('pres.fixSync', 'Sync all from Centers DB'))}</button>
      </div>
      <p class="nf-hint">${esc(t('pres.fixHint', 'Changes apply only when you press Save. If the student is on screen, the audience display updates instantly without replaying the entrance.'))}</p>
      <div class="nf-list" id="nfList"></div>
      <p class="nf-nomatch hidden" id="nfNoMatch">${esc(t('pres.fixNoMatch', 'No students match your search.'))}</p>
    </div>`;
  document.body.appendChild(ov);

  $('nfClose').onclick = closeNameFixer;
  ov.addEventListener('click', e => { if (e.target === ov) closeNameFixer(); });
  ov.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeNameFixer(); }
  });
  $('nfSearch').addEventListener('input', applyNameFixFilter);
  const chk = $('nfCentersChk');
  chk.checked = localStorage.getItem('ashr_namefix_centers') !== '0';
  chk.addEventListener('change', () =>
    localStorage.setItem('ashr_namefix_centers', chk.checked ? '1' : '0'));
  $('nfSyncBtn').onclick = syncAllFromDb;
  updateNameFixContext();
}

function openNameFixer(focusKey) {
  if (!honoreesLoaded) {
    feedback('⏳ ' + t('pres.loading', 'Still loading honorees…'), 'info');
    return;
  }
  buildNameFixer();
  nameFixOpen = true;
  $('nameFixModal').classList.remove('hidden');
  $('nfSearch').value = '';
  renderNameFixList();
  applyNameFixFilter();
  updateNameFixContext();
  if (focusKey && nameFixRows.has(focusKey)) {
    const r = nameFixRows.get(focusKey);
    r.el.scrollIntoView({ block: 'center' });
    r.el.classList.add('nf-flash');
    setTimeout(() => r.el.classList.remove('nf-flash'), 1200);
    r.cn.focus();
  } else {
    $('nfSearch').focus();
  }
}

function closeNameFixer() {
  if (!nameFixOpen) return;
  nameFixOpen = false;
  $('nameFixModal')?.classList.add('hidden');
  nameFixRows.clear();
  nfMeta.clear();
  $('nameFixBtn')?.focus();
}

function setRowStatus(r, text, cls) {
  r.status.textContent = text;
  r.status.className = 'nf-status' + (cls ? ' ' + cls : '');
}

function updateDbHint(r) {
  const s = dbStudentFor(honorees[r.key]);
  if (s && ((s.nameCn || '') !== r.baseCn || (s.nameEn || '') !== r.baseEn)) {
    r.dbhint.innerHTML = `${esc(t('pres.fixDbHas', 'Centers DB'))}: <strong>${esc(s.nameCn || '')}</strong> / <strong>${esc(s.nameEn || '')}</strong>`;
    r.dbhint.classList.remove('hidden');
  } else {
    r.dbhint.classList.add('hidden');
  }
}

function refreshRowMeta(r) {
  const h = honorees[r.key];
  if (!h) return;
  const ac = (h.awards || []).length, cc = (h.completions || []).length;
  r.meta.textContent = `${h.centerName || '—'} · #${h.studentNumber || '—'}${ac ? ` · 🏅${ac}` : ''}${cc ? ` · 🎓${cc}` : ''}`;
  const s = dbStudentFor(h);
  r.pull.disabled = !s;
  r.pull.title = s
    ? t('pres.fixPullTitle', 'Fill the fields with the current Centers DB name (still needs Save)')
    : t('pres.fixNoDb', 'No matching student in the Centers DB');
  updateDbHint(r);
}

function buildNameFixRow(key) {
  const h = honorees[key];
  const el = document.createElement('div');
  el.className = 'nf-row';
  el.dataset.key = key;
  el.innerHTML = `
    <div class="nf-row-top">
      <span class="nf-meta"></span>
      <span class="nf-onscreen hidden">${esc(t('pres.fixOnScreenBadge', 'ON SCREEN'))}</span>
      <span class="nf-status"></span>
    </div>
    <div class="nf-fields">
      <label class="nf-field"><span>${esc(t('pres.fixCn', 'Chinese name'))}</span><input class="nf-cn" type="text" autocomplete="off"></label>
      <label class="nf-field"><span>${esc(t('pres.fixEn', 'English name'))}</span><input class="nf-en" type="text" autocomplete="off"></label>
    </div>
    <div class="nf-dbhint hidden"></div>
    <div class="nf-actions">
      <button type="button" class="btn-small primary nf-save" disabled>💾 ${esc(t('pres.fixSave', 'Save'))}</button>
      <button type="button" class="btn-small secondary nf-cancel" disabled>${esc(t('pres.fixCancel', 'Cancel'))}</button>
      <button type="button" class="btn-small secondary nf-pull">⤵ ${esc(t('pres.fixPull', 'DB name'))}</button>
      <button type="button" class="btn-small secondary nf-undo hidden">↩ ${esc(t('pres.fixUndo', 'Undo'))}</button>
    </div>`;
  const r = {
    el, key,
    cn: el.querySelector('.nf-cn'),
    en: el.querySelector('.nf-en'),
    save: el.querySelector('.nf-save'),
    cancel: el.querySelector('.nf-cancel'),
    pull: el.querySelector('.nf-pull'),
    undo: el.querySelector('.nf-undo'),
    status: el.querySelector('.nf-status'),
    meta: el.querySelector('.nf-meta'),
    badge: el.querySelector('.nf-onscreen'),
    dbhint: el.querySelector('.nf-dbhint'),
    baseCn: h.nameCn || '',
    baseEn: h.nameEn || '',
    dirty() { return this.cn.value !== this.baseCn || this.en.value !== this.baseEn; }
  };
  r.cn.value = r.baseCn;
  r.en.value = r.baseEn;

  const onInput = () => {
    const d = r.dirty();
    r.save.disabled = !d;
    r.cancel.disabled = !d;
    el.classList.toggle('nf-dirty', d);
    el.classList.remove('nf-saved');
    if (d) {
      setRowStatus(r, '', '');
      r.undo.classList.add('hidden');
      nfMeta.delete(key);
    }
    updateDbHint(r);
  };
  r.cn.addEventListener('input', onInput);
  r.en.addEventListener('input', onInput);
  const onEnter = e => {
    if (e.key === 'Enter' && r.dirty()) { e.preventDefault(); saveNameFix(r); }
  };
  r.cn.addEventListener('keydown', onEnter);
  r.en.addEventListener('keydown', onEnter);

  r.save.onclick = () => saveNameFix(r);
  r.cancel.onclick = () => {
    r.cn.value = r.baseCn;
    r.en.value = r.baseEn;
    onInput();
    r.cn.focus();
  };
  r.pull.onclick = () => {
    const s = dbStudentFor(honorees[key]);
    if (!s) return;
    r.cn.value = s.nameCn || '';
    r.en.value = s.nameEn || '';
    onInput();
    r.cn.focus();
  };
  r.undo.onclick = () => undoNameFix(r);

  refreshRowMeta(r);
  return r;
}

function renderNameFixList() {
  const list = $('nfList');
  // Preserve unsaved drafts and focus across realtime rebuilds.
  const drafts = new Map();
  nameFixRows.forEach((r, key) => {
    if (r.dirty()) drafts.set(key, { cn: r.cn.value, en: r.en.value });
  });
  const active = document.activeElement;
  let focusInfo = null;
  if (active && active.closest && active.closest('.nf-row')) {
    const rowEl = active.closest('.nf-row');
    focusInfo = {
      key: rowEl.dataset.key,
      field: active.classList.contains('nf-cn') ? 'cn' : active.classList.contains('nf-en') ? 'en' : null,
      pos: active.selectionStart ?? 0
    };
  }
  list.innerHTML = '';
  nameFixRows.clear();
  const keys = Object.keys(honorees).sort((a, b) => {
    const na = String(honorees[a].nameEn || honorees[a].nameCn || '');
    const nb = String(honorees[b].nameEn || honorees[b].nameCn || '');
    return na.localeCompare(nb, 'en', { sensitivity: 'base', numeric: true });
  });
  if (!keys.length) {
    list.innerHTML = `<p class="hint">${esc(t('pres.fixEmpty', 'No honorees loaded yet.'))}</p>`;
  }
  keys.forEach(key => {
    const r = buildNameFixRow(key);
    const d = drafts.get(key);
    if (d) {
      r.cn.value = d.cn;
      r.en.value = d.en;
      const dd = r.dirty();
      r.save.disabled = !dd;
      r.cancel.disabled = !dd;
      r.el.classList.toggle('nf-dirty', dd);
    }
    const m = nfMeta.get(key);
    if (m && !d) {
      setRowStatus(r, m.centersDone
        ? t('pres.fixSavedBoth', 'Saved ✓ · Centers ✓')
        : t('pres.fixSavedOk', 'Saved ✓'), 'ok');
      r.undo.classList.remove('hidden');
      r.el.classList.add('nf-saved');
    }
    nameFixRows.set(key, r);
    list.appendChild(r.el);
  });
  if (focusInfo && focusInfo.field) {
    const r = nameFixRows.get(focusInfo.key);
    if (r) {
      const inp = r[focusInfo.field];
      inp.focus();
      try { inp.setSelectionRange(focusInfo.pos, focusInfo.pos); } catch {}
    }
  }
  $('nfCount').textContent = `${keys.length}`;
}

function applyNameFixFilter() {
  const q = $('nfSearch').value.trim().toLowerCase();
  let visible = 0;
  nameFixRows.forEach(r => {
    const h = honorees[r.key] || {};
    const hay = `${h.nameCn || ''} ${h.nameEn || ''} ${h.studentNumber || ''} ${h.centerName || ''}`.toLowerCase();
    const show = !q || hay.includes(q);
    r.el.classList.toggle('hidden', !show);
    if (show) visible++;
  });
  $('nfNoMatch').classList.toggle('hidden', visible > 0 || !nameFixRows.size);
  $('nfCount').textContent = q ? `${visible} / ${nameFixRows.size}` : `${nameFixRows.size}`;
}

function updateNameFixContext() {
  const onKey = presState?.mode === 'student' ? presState.honoreeKey : null;
  if (nowEditBtn) nowEditBtn.classList.toggle('hidden', !onKey);
  if (nameFixOpen) {
    nameFixRows.forEach((r, key) => r.badge.classList.toggle('hidden', key !== onKey));
  }
}

// Write names to the event honoree (+ Centers record when requested),
// refresh caches, and patch the live screen without bumping seq.
async function commitNames(key, cn, en, alsoCenters) {
  const h = honorees[key];
  if (!h) throw new Error(t('pres.gone', 'Student no longer in honoree list'));
  const prev = { cn: h.nameCn || '', en: h.nameEn || '' };
  await update(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), { nameCn: cn, nameEn: en });
  let centersDone = false;
  if (alsoCenters) {
    const s = dbStudentFor(h);
    if (s && s.centerId && s.id) {
      await update(ref(db, `centers/${s.centerId}/students/${s.id}`), { nameCn: cn, nameEn: en });
      s.nameCn = cn;
      s.nameEn = en;
      centersDone = true;
    }
  }
  h.nameCn = cn;
  h.nameEn = en;
  if (presState?.mode === 'student' && presState.honoreeKey === key) {
    await update(presRef(), {
      'student/nameCn': cn,
      'student/nameEn': en,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || ''
    });
    presState.student = { ...(presState.student || {}), nameCn: cn, nameEn: en };
    updateNowBar();
  }
  rebuildAutoQueue();   // alphabetical order may shift; anchor keeps your place
  renderRecent();
  return { prev, centersDone };
}

async function saveNameFix(r) {
  const cn = r.cn.value.trim(), en = r.en.value.trim();
  if (!cn && !en) {
    setRowStatus(r, t('pres.fixNeedName', 'Enter at least one name'), 'err');
    return;
  }
  if (!r.dirty()) return;
  const also = $('nfCentersChk').checked;
  const label = r.save.innerHTML;
  r.save.disabled = true;
  r.save.textContent = t('pres.fixSaving', 'Saving…');
  try {
    const res = await commitNames(r.key, cn, en, also);
    r.baseCn = cn;
    r.baseEn = en;
    r.cn.value = cn;
    r.en.value = en;
    r.el.classList.remove('nf-dirty');
    r.el.classList.add('nf-saved');
    r.cancel.disabled = true;
    r.save.disabled = true;
    r.save.innerHTML = label;
    nfMeta.set(r.key, { prev: res.prev, centersDone: res.centersDone });
    setRowStatus(r, res.centersDone
      ? t('pres.fixSavedBoth', 'Saved ✓ · Centers ✓')
      : t('pres.fixSavedOk', 'Saved ✓'), 'ok');
    r.undo.classList.remove('hidden');
    refreshRowMeta(r);
    showToast(`✏️ ${t('pres.fixSaved', 'Name updated')}: ${cn || en}`, 'success');
  } catch (err) {
    r.save.disabled = false;
    r.save.innerHTML = label;
    setRowStatus(r, `${t('toast.err', 'Error')}: ${err.message}`, 'err');
  }
}

async function undoNameFix(r) {
  const m = nfMeta.get(r.key);
  if (!m) return;
  r.undo.disabled = true;
  try {
    await commitNames(r.key, m.prev.cn, m.prev.en, m.centersDone);
    r.baseCn = m.prev.cn;
    r.baseEn = m.prev.en;
    r.cn.value = r.baseCn;
    r.en.value = r.baseEn;
    r.el.classList.remove('nf-dirty', 'nf-saved');
    r.save.disabled = true;
    r.cancel.disabled = true;
    nfMeta.delete(r.key);
    r.undo.classList.add('hidden');
    r.undo.disabled = false;
    setRowStatus(r, t('pres.fixReverted', 'Reverted ↩'), 'ok');
    refreshRowMeta(r);
    showToast(`↩ ${t('pres.fixRevertedToast', 'Name reverted')}: ${m.prev.cn || m.prev.en}`, 'success');
  } catch (err) {
    r.undo.disabled = false;
    setRowStatus(r, `${t('toast.err', 'Error')}: ${err.message}`, 'err');
  }
}

// Centers DB → event honorees, for names already corrected at the source.
async function syncAllFromDb() {
  const btn = $('nfSyncBtn');
  const changes = [];
  Object.entries(honorees).forEach(([key, h]) => {
    const s = dbStudentFor(h);
    if (!s) return;
    const cn = s.nameCn || '', en = s.nameEn || '';
    if (cn !== (h.nameCn || '') || en !== (h.nameEn || '')) changes.push({ key, cn, en, h });
  });
  if (!changes.length) {
    showToast(t('pres.fixSyncNone', 'All names already match the Centers DB'), 'success');
    return;
  }
  if (!confirm(`${t('pres.fixSyncConfirm', 'Update honoree names from the Centers database?')} (${changes.length})`)) return;
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = t('pres.fixSyncing', 'Syncing…');
  try {
    const payload = {};
    changes.forEach(c => {
      payload[`${c.key}/nameCn`] = c.cn;
      payload[`${c.key}/nameEn`] = c.en;
    });
    await update(ref(db, `ashrEvents/${currentEventId}/honorees`), payload);
    changes.forEach(c => { c.h.nameCn = c.cn; c.h.nameEn = c.en; });
    const onKey = presState?.mode === 'student' ? presState.honoreeKey : null;
    const onScreen = changes.find(c => c.key === onKey);
    if (onScreen) {
      await update(presRef(), {
        'student/nameCn': onScreen.cn,
        'student/nameEn': onScreen.en,
        updatedAt: new Date().toISOString(),
        updatedBy: auth.currentUser?.email || ''
      });
      presState.student = { ...(presState.student || {}), nameCn: onScreen.cn, nameEn: onScreen.en };
      updateNowBar();
    }
    rebuildAutoQueue();
    renderRecent();
    if (nameFixOpen) {
      renderNameFixList();
      applyNameFixFilter();
      updateNameFixContext();
    }
    showToast(`🔄 ${t('pres.fixSynced', 'Synced')} ${changes.length} ${t('pres.fixNameCount', 'name(s)')} ✓`, 'success');
  } catch (err) {
    showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
  }
  btn.disabled = false;
  btn.innerHTML = label;
}

// ============================================
// UI HELPERS
// ============================================
function updateNowBar() {
  const n = $('nowName');
  if (!presState || presState.mode === 'backdrop') {
    n.textContent = '🖼 ' + t('pres.backdropOnly', 'Backdrop only');
    n.className = 'now-name m-backdrop';
  } else if (presState.mode === 'blank') {
    n.textContent = '⬛ ' + t('pres.blankScreen', 'Blank screen');
    n.className = 'now-name m-blank';
  } else {
    const s = presState.student || {};
    n.textContent = `${s.nameCn || s.nameEn || ''} — ${s.centerName || ''}`;
    n.className = 'now-name m-student';
  }
  $('nowTime').textContent = presState?.updatedAt
    ? new Date(presState.updatedAt).toLocaleTimeString()
    : '';
}

function syncToggles() {
  if (!presState) return;
  syncingToggles = true;
  if (typeof presState.effects === 'boolean') {
    effectsOn = presState.effects;
    $('fxToggle').checked = effectsOn;
  }
  if (typeof presState.sound === 'boolean') {
    soundOn = presState.sound;
    $('soundToggle').checked = soundOn;
  }
  if (presState.aspect && ASPECT_OPTIONS.includes(presState.aspect)) {
    aspectRatio = presState.aspect;
    localStorage.setItem(aspectKey(), aspectRatio);
    const aspectSelect = $('aspectSelect');
    if (aspectSelect) aspectSelect.value = aspectRatio;
  }
  syncingToggles = false;
}

let fbTimer = null;
function feedback(html, type = 'info') {
  const el = $('presFeedback');
  el.innerHTML = html;
  el.className = `scan-feedback ${type}`;
  clearTimeout(fbTimer);
  fbTimer = setTimeout(() => {
    el.innerHTML = '';
  }, 4500);
}

let toastTimer = null;
function showToast(msg, type = 'success') {
  const toast = $('toast');
  toast.textContent = msg;
  toast.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
}

// ============================================
// CONTROLS WIRING
// ============================================
function setupControls() {
  const input = $('presScan');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      processInput(input.value);
    }
    if (e.key === 'Escape') hideDrop();
  });
  input.addEventListener('input', () => renderSearchDrop(input.value));
  document.addEventListener('click', e => {
    if (!e.target.closest('#searchDrop') && e.target !== input) hideDrop();
  });
  $('nextBtn').onclick = showNext;
  $('prevBtn').onclick = showPrev;
  $('clearBtn').onclick = () => sendMode('backdrop');
  $('blankBtn').onclick = () => sendMode('blank');
  $('openDisplayBtn').onclick = () =>
    window.open(`ashr-display.html?e=${encodeURIComponent(currentEventId)}`, '_blank');
  $('fxToggle').addEventListener('change', async e => {
    effectsOn = e.target.checked;
    localStorage.setItem(`ashr_fx_${currentEventId}`, effectsOn ? '1' : '0');
    if (!syncingToggles) {
      try {
        await update(presRef(), { effects: effectsOn });
      } catch (err) {
        console.error(err);
      }
    }
  });
  $('soundToggle').addEventListener('change', async e => {
    soundOn = e.target.checked;
    localStorage.setItem(`ashr_sound_${currentEventId}`, soundOn ? '1' : '0');
    if (soundOn) {
      showToast(
        t('pres.soundHint', 'Reminder: click “🔊 Tap once to enable sound” on the display screen once.'),
        'success'
      );
    }
    if (!syncingToggles) {
      try {
        await update(presRef(), { sound: soundOn });
      } catch (err) {
        console.error(err);
      }
    }
  });
  const aspectSelect = $('aspectSelect');
  if (aspectSelect) {
    aspectSelect.addEventListener('change', async e => {
      aspectRatio = e.target.value;
      localStorage.setItem(aspectKey(), aspectRatio);
      stage.setAspect?.(aspectRatio);
      try {
        await update(presRef(), { aspect: aspectRatio });
      } catch (err) {
        console.error(err);
      }
    });
  }
  // 🔢 auto order toggle
  const aq = $('autoQueueToggle');
  aq.checked = autoOrder;
  aq.addEventListener('change', () => {
    autoOrder = aq.checked;
    localStorage.setItem(autoKey(), autoOrder ? '1' : '0');
    if (autoOrder) {
      loadAutoProgress();
      rebuildAutoQueue();
      feedback(`🔢 ${t('pres.autoOn', 'Auto order ON — queue follows check-in numbers')}`, 'info');
    } else {
      loadQueueStorage();
      renderQueue();
      feedback(`✋ ${t('pres.autoOff', 'Auto order OFF — manual queue restored')}`, 'info');
    }
    updateQueueModeUI();
  });
  $('qAddShownBtn').onclick = () => {
    if (autoOrder) return;
    if (presState?.mode === 'student' && presState.honoreeKey) {
      addToQueue(presState.honoreeKey);
    } else {
      feedback(`ℹ️ ${t('pres.noOne', 'No student is on screen right now')}`, 'info');
    }
  };
  $('qResetBtn').onclick = () => {
    queueIndex = 0;
    lastShownKey = null;
    saveProgress();
    renderQueue();
  };
  $('qClearBtn').onclick = () => {
    if (autoOrder) return;
    if (!queue.length) return;
    if (confirm(t('pres.qClearConfirm', 'Clear the whole queue?'))) {
      queue = [];
      queueIndex = 0;
      saveQueue();
      renderQueue();
    }
  };
  $('recentClearBtn').onclick = () => {
    recent = [];
    localStorage.setItem(rKey(), '[]');
    renderRecent();
  };
  // Global shortcuts (when not typing in a field)
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select')) return;
    if (nameFixOpen) return;   // ✏️ editor owns the keyboard while open (Esc handled inside)
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      showNext();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      showPrev();
    } else if (e.key === 'c' || e.key === 'C') {
      sendMode('backdrop');
    } else if (e.key === 'b' || e.key === 'B') {
      sendMode('blank');
    } else if (e.key === 'n' || e.key === 'N') {
      openNameFixer();
    }
  });
  renderQueue();
  renderRecent();
}

// ============================================
// EVENT SELECTOR (same pattern as ashr.js)
// ============================================
async function setupEventSelect() {
  const snap = await get(ref(db, 'ashrEvents'));
  const select = $('eventSelect');
  select.innerHTML = '';
  if (snap.exists()) {
    Object.keys(snap.val()).sort().reverse().forEach(eid => {
      const opt = document.createElement('option');
      opt.value = eid;
      opt.textContent = eid;
      if (eid === currentEventId) opt.selected = true;
      select.appendChild(opt);
    });
  }
  if (!select.options.length) {
    const opt = document.createElement('option');
    opt.value = currentEventId;
    opt.textContent = currentEventId;
    select.appendChild(opt);
  }
  select.onchange = e => switchEvent(e.target.value);
  $('newEventBtn').onclick = () => {
    const year = prompt(t('page.newEventPrompt', 'Enter event year/ID (e.g. 2027):'));
    if (year && year.trim()) {
      switchEvent(year.trim(), true);
    }
  };
}

function switchEvent(id, isNew = false) {
  closeNameFixer();
  nfMeta.clear();
  currentEventId = id;
  localStorage.setItem('ashr_eventId', id);
  if (isNew) {
    const sel = $('eventSelect');
    if (![...sel.options].some(o => o.value === id)) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      sel.prepend(opt);
    }
    sel.value = id;
  }
  honoreesLoaded = false;
  presState = null;
  currentLayout = null;
  families = {};
  timeslots = {};
  autoItems = [];
  lastShownKey = null;
  autoOrder = localStorage.getItem(autoKey()) !== '0';
  $('autoQueueToggle').checked = autoOrder;
  loadPrefs();
  if (autoOrder) loadAutoProgress();
  else loadQueueStorage();
  loadRecentStorage();
  $('fxToggle').checked = effectsOn;
  $('soundToggle').checked = soundOn;
  stage.setAspect?.(aspectRatio);
  subscribe(id);
  updateQueueModeUI();
  rebuildAutoQueue();
  renderRecent();
  updateNowBar();
  updateNameFixContext();
  stage.apply({
    mode: 'backdrop',
    aspect: aspectRatio
  });
}

function loadPrefs() {
  effectsOn = localStorage.getItem(`ashr_fx_${currentEventId}`) !== '0';
  soundOn = localStorage.getItem(`ashr_sound_${currentEventId}`) === '1';
  aspectRatio = localStorage.getItem(aspectKey()) || DEFAULT_ASPECT;
  const aspectSelect = $('aspectSelect');
  if (aspectSelect) aspectSelect.value = aspectRatio;
}

// ============================================
// CAMERA SCANNER (same library/pattern as ashr.js)
// ============================================
function setupCamera() {
  $('camBtn').onclick = startCamera;
  $('closeCameraModal').onclick = stopCamera;
}

async function startCamera() {
  if (typeof Html5Qrcode === 'undefined') {
    showToast(t('toast.scannerMissing', 'Scanner library missing — check the html5-qrcode script tag'), 'error');
    return;
  }
  $('cameraModal').classList.remove('hidden');
  if (html5QrCode && html5QrCode.isScanning) {
    try {
      await html5QrCode.stop();
    } catch (e) {}
  }
  try {
    if (!html5QrCode) {
      const opts = {};
      if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        opts.formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.QR_CODE
        ];
      }
      html5QrCode = new Html5Qrcode('cameraReader', opts);
    }
    await new Promise(r => requestAnimationFrame(r));
    await html5QrCode.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        qrbox: (vw, vh) => ({
          width: Math.floor(Math.min(vw * 0.85, 420)),
          height: Math.floor(Math.min(vw * 0.85 * 0.45, vh * 0.55))
        }),
        videoConstraints: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      },
      (decodedText) => {
        stopCamera();
        $('presScan').value = decodedText;
        processInput(decodedText);
      },
      () => {}
    );
  } catch (err) {
    console.error('Camera start failed:', err);
    showToast(`${t('toast.cameraErr', 'Camera error')}: ${err.message || err}`, 'error');
    $('cameraModal').classList.add('hidden');
  }
}

async function stopCamera() {
  $('cameraModal').classList.add('hidden');
  if (html5QrCode) {
    try {
      if (html5QrCode.isScanning) await html5QrCode.stop();
    } catch (e) {}
  }
}

window.addEventListener('beforeunload', () => {
  unsubs.forEach(fn => fn());
  if (html5QrCode && html5QrCode.isScanning) {
    html5QrCode.stop().catch(() => {});
  }
});