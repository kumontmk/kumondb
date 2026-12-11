// ashr-present.js — ASHR Stage Presenter (realtime controller)
import { auth, db } from './auth.js';
import { ref, get, set, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t as tCore, applyI18n } from './ashr-i18n.js';
import { mountStage, matchScan, searchHonorees, medalFor } from './ashr-stage.js';
import { initStageEditor } from './ashr-stage-editor.js';

const t = (key, fallback) => {
  const v = tCore(key);
  return (v && v !== key) ? v : fallback;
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
      return `<span class="mini-award tier-completer">🎓 ${esc(subject)} Completer</span>`;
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
// Numbered students first (ascending number).
// Unnumbered students follow: by timeslot, then
// alphabetical — same ordering as the Check-in tab.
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
      if (awardCount) parts.push(`${awardCount} award(s)`);
      if (compCount) parts.push(`${compCount} completion(s)`);
      detailText = esc(`${h.centerName || ''}${parts.length ? ' · ' + parts.join(' · ') : ''}`);
    }
    const name = h ? (h.nameCn || h.nameEn) : key;
    const manualBtns = autoOrder ? '' :
      `<button class="btn-small secondary q-up" title="Move up">↑</button><button class="btn-small secondary q-down" title="Move down">↓</button><button class="btn-small danger q-del" title="Remove">✕</button>`;
    li.innerHTML = `<span class="q-num">${i + 1}</span><div class="q-info"><strong>${esc(name)}</strong><small>${autoOrder ? detailText : (h ? detailText : esc(t('pres.removed', 'no longer in honorees')))}</small></div><button class="btn-small primary q-show" title="Show now">▶</button>${manualBtns}`;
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

// ◀ FIX: queueIndex points PAST the last shown student, so the previous
// student lives at queueIndex - 2. Step the pointer back one slot and
// suppress the auto re-anchor, which used to push it forward again.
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
  // 🔢 NEW: auto order toggle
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
    const year = prompt('Enter event year/ID (e.g. 2027):');
    if (year && year.trim()) {
      switchEvent(year.trim(), true);
    }
  };
}

function switchEvent(id, isNew = false) {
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
    showToast('Scanner library missing — check the html5-qrcode script tag', 'error');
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