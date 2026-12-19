// ============================================================
// BOOTH GAMES — PUBLIC REGISTRATION FORM
// Anonymous access via short code: booth-register.html?f=CODE
// Session hardened: token keepalive, pre-submit refresh,
// per-write retry, self-healing listeners, fixed registration
// key (idempotent retries), full seat rollback.
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, push, set, onValue, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  GRADES, GRADE_CN, gradeLabel, gradeInRange, rangeLabel,
  INTERESTS, interestLabel, PALETTE, bannerCss, FIREBASE_CONFIG,
  escapeHtml, randomCode, localDateStr, calcAge, fmtDate, fmtDateShort, slotLabel, slotFullLabel,
  slotsOverlap, windowState, validPhone, normalizePhone, copyText, renderQrCanvas,
  normalizeEventConfig, normalizeGames, eventRangeLabel
} from './booth-shared.js';
import { i18nReady, t, currentLanguage, applyI18n, setLanguage } from './booth-register-i18n.js';

await i18nReady.catch(() => {});

const app = initializeApp(FIREBASE_CONFIG, 'booth-register');
const db = getDatabase(app);
const auth = getAuth(app);
const $ = id => document.getElementById(id);

const lang = () => currentLanguage();
const isZh = () => String(currentLanguage() || '').toLowerCase().startsWith('zh');
const gameTitle = g => isZh() ? (g?.nameCn || g?.name || '') : (g?.name || g?.nameCn || '');
const gameSubTitle = g => (g?.name && g?.nameCn) ? (isZh() ? g.name : g.nameCn) : '';
const selGameName = sel => {
  const g = games[sel?.gameId];
  return g ? gameTitle(g) : (sel?.gameName || '');
};

const params = new URLSearchParams(location.search);
const shortCode = (params.get('f') || '').trim().toUpperCase();
const directEvent = (params.get('e') || '').trim();

let eventId = null;
let config = {}, games = {}, counts = {};
let step = 1;
let submitting = false;
let confettiRaf = null;
let toastTimer = null;
let gameDates = {};
let activeScreen = 'screenLoading';
let uiBuilt = false;
let invalidState = null;
let beforeState = null;
let closedState = null;
let lastSubmittedReg = null;

const answers = {
  studentName: '', grade: '', school: '', birthday: '', parentPhone: '',
  apps: { wechat: false, whatsapp: false }, wechatId: '',
  current: null, currentCenter: '', currentSubjects: '',
  interests: new Set(), selections: {}, remarks: ''
};

// ---------- startup diagnostics ----------
const REQUIRED_IDS = [
  'screenLoading', 'screenInvalid', 'invalidReason', 'screenBefore', 'beforeInfo',
  'screenClosed', 'closedTitle', 'closedInfo', 'pubHeader', 'hdrTitle', 'screenMain',
  'hero', 'heroImg', 'evTitle', 'evTitleCn', 'evDesc', 'evMeta', 'evDeadline',
  'fName', 'gradeGrid', 'fSchool', 'fBirth', 'bdayPicker', 'fBirthDay', 'fBirthMonth', 'fBirthYear',
  'agePill', 'fPhone', 'appWeChat', 'appWhatsApp',
  'wechatIdWrap', 'fWeChatId', 'curYes', 'curNo', 'currentDetails', 'fCenter',
  'fCurSubjects', 'interestList', 'gradeReminder', 'gamesWrap', 'overlapWarn',
  'selSummary', 'reviewWrap', 'fRemarks', 'submitNote', 'backBtn', 'nextBtn',
  'submitBtn', 'wizForm', 'screenSuccess', 'confettiCanvas', 'successQr',
  'successSummary', 'againBtn', 'toast', 'toastMsg'
];

function fatal(msg, i18nSpec = null) {
  invalidState = i18nSpec || { raw: msg };
  const reason = $('invalidReason');
  if (reason) reason.textContent = i18nSpec ? t(i18nSpec.key, i18nSpec.params) : msg;
  $('pubHeader')?.classList.add('hidden');
  ['screenLoading', 'screenBefore', 'screenClosed', 'screenMain', 'screenSuccess']
    .forEach(id => $(id)?.classList.add('hidden'));
  $('screenInvalid')?.classList.remove('hidden');
  activeScreen = 'screenInvalid';
}

window.addEventListener('error', e => {
  const l = $('screenLoading');
  if (l && !l.classList.contains('hidden')) {
    const spec = { key: 'register.errors.pageError', params: { message: e.message || t('common.unknown') } };
    fatal(t(spec.key, spec.params), spec);
  }
});
window.addEventListener('unhandledrejection', e => {
  const l = $('screenLoading');
  if (l && !l.classList.contains('hidden')) {
    const spec = { key: 'register.errors.pageError', params: { message: e.reason?.message || e.reason || t('common.unknown') } };
    fatal(t(spec.key, spec.params), spec);
  }
});

const missingIds = REQUIRED_IDS.filter(id => !$(id));
if (missingIds.length) {
  const spec = { key: 'register.errors.missingIds', params: { ids: missingIds.join(', ') } };
  fatal(t(spec.key, spec.params), spec);
  throw new Error('booth-register.html missing IDs: ' + missingIds.join(', '));
}

// ============================================
// LIVE LANGUAGE TOGGLE (no page reload — preserves form state)
// ============================================
function syncLangButtons() {
  const zh = isZh();
  const enBtn = $('langEn');
  const zhBtn = $('langZh');
  if (enBtn) { enBtn.classList.toggle('active', !zh); enBtn.setAttribute('aria-pressed', String(!zh)); }
  if (zhBtn) { zhBtn.classList.toggle('active', zh); zhBtn.setAttribute('aria-pressed', String(zh)); }
}
function renderInvalidState() {
  if (!invalidState) return;
  $('invalidReason').textContent = invalidState.key ? t(invalidState.key, invalidState.params) : (invalidState.raw || '');
}
function renderBeforeState() {
  if (!beforeState) return;
  $('beforeInfo').textContent = t('register.screens.beforeInfo', {
    date: fmtDate(beforeState.regStart, true, lang()),
    days: beforeState.days
  });
}
function renderClosedState() {
  if (!closedState) return;
  const { reason, regEnd } = closedState;
  if (reason === 'after') {
    $('closedTitle').textContent = t('register.screens.closedTitle');
    $('closedInfo').textContent = t('register.screens.closedAfterInfo', { date: fmtDate(regEnd, true, lang()) });
  } else if (reason === 'paused') {
    $('closedTitle').textContent = t('register.screens.pausedTitle');
    $('closedInfo').textContent = t('register.screens.closedPausedInfo');
  } else if (reason === 'liveAfter') {
    $('closedTitle').textContent = t('register.screens.closedTitle');
    $('closedInfo').textContent = t('register.screens.closedLiveInfo');
  } else {
    $('closedTitle').textContent = t('register.screens.pausedTitle');
    $('closedInfo').textContent = t('register.screens.closedLiveInfo');
  }
}
function refreshLocalizedUI() {
  syncLangButtons();
  applyI18n();
  if (activeScreen === 'screenInvalid') renderInvalidState();
  if (activeScreen === 'screenBefore') renderBeforeState();
  if (activeScreen === 'screenClosed') renderClosedState();
  if (uiBuilt) {
    renderHero();
    renderGradeGrid();
    renderBirthdayOptions();
    updateAgePill();
    renderInterests();
    updateWizardNavLabels();
    if (step === 3 && activeScreen === 'screenMain') renderGames();
    if (step === 4 && activeScreen === 'screenMain') renderReview();
  }
  if (lastSubmittedReg && activeScreen === 'screenSuccess') {
    renderSuccessSummary(lastSubmittedReg);
  }
}
async function switchLanguage(nextLang) {
  if (nextLang === currentLanguage()) return;
  await setLanguage(nextLang);
  refreshLocalizedUI();
}
function bindLangToggle() {
  syncLangButtons();
  $('langEn')?.addEventListener('click', () => switchLanguage('en'));
  $('langZh')?.addEventListener('click', () => switchLanguage('zh-TW'));
}
bindLangToggle();

// ============================================
// SESSION RESILIENCE
// The anonymous ID token lasts ~1 hour. Locked phones and
// background tabs freeze the renewal timer, so the next write
// is rejected with permission_denied and live listeners are
// cancelled permanently. Keep the token warm, refresh before
// submitting, retry denied writes, and re-attach dead listeners.
// ============================================
const sleep = ms => new Promise(r => setTimeout(r, ms));

function errText(err) {
  return String((err && (err.code || err.message)) || err || '').toLowerCase();
}
function isPermissionError(err) {
  const s = errText(err);
  return s.includes('permission_denied') || s.includes('permission denied');
}
function isTransientError(err) {
  const s = errText(err);
  return isPermissionError(err) ||
    s.includes('disconnect') || s.includes('network') || s.includes('connection') ||
    s.includes('timeout') || s.includes('unavailable') || s.includes('too many retries');
}
async function ensureAuth(force = false) {
  if (!auth.currentUser) await signInAnonymously(auth);
  if (!auth.currentUser) throw new Error('Anonymous sign-in unavailable');
  await auth.currentUser.getIdToken(force);
}
async function withRetry(label, fn, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientError(err) || i === attempts - 1) throw err;
      console.warn(`${label} failed (attempt ${i + 1}/${attempts}):`, err);
      if (isPermissionError(err)) {
        try { await ensureAuth(true); } catch (e) { console.warn('Token refresh failed:', e); }
      }
      await sleep(350 * (i + 1) + Math.random() * 250);
    }
  }
  throw lastErr;
}

// ---------- self-healing listeners ----------
const liveSubs = [];
function attachSub(s) {
  const r = ref(db, `boothEvents/${eventId}/${s.path}`);
  s.unsub = onValue(r, snap => {
    s.tries = 0;
    s.onData(snap.val() || {});
  }, async err => {
    console.warn(`Listener "${s.path}" dropped:`, err);
    if (s.unsub) { try { s.unsub(); } catch {} s.unsub = null; }
    if (isPermissionError(err)) {
      try { await ensureAuth(true); } catch (e) { console.warn('Token refresh failed:', e); }
    }
    if (s.tries >= 8) return; // revived on tab focus / network return
    s.tries += 1;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => attachSub(s), Math.min(8000, 500 * s.tries));
  });
}
function subscribe(path, onData) {
  const s = { path, onData, unsub: null, timer: null, tries: 0 };
  liveSubs.push(s);
  attachSub(s);
}
function reviveSubs() {
  liveSubs.forEach(s => {
    if (!s.unsub) { s.tries = 0; clearTimeout(s.timer); attachSub(s); }
  });
}
function dropSubs() {
  liveSubs.forEach(s => {
    clearTimeout(s.timer);
    if (s.unsub) { try { s.unsub(); } catch {} s.unsub = null; }
  });
}
function startAuthKeepalive() {
  const warm = async () => {
    try { await ensureAuth(false); } catch (err) { console.warn('Token warm-up failed:', err); }
    reviveSubs();
  };
  setInterval(warm, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) warm(); });
  window.addEventListener('focus', warm);
  window.addEventListener('online', warm);
}

// ============================================
// INIT
// ============================================
init().catch(err => {
  const spec = { key: 'register.errors.initFailed', params: { message: err.message || err } };
  fatal(t(spec.key, spec.params), spec);
});

async function init() {
  if (!shortCode && !directEvent) return showInvalidKey('register.errors.missingCode');
  try {
    await signInAnonymously(auth);
    if (auth.currentUser) await auth.currentUser.getIdToken();
    startAuthKeepalive();
  } catch (err) {
    const code = String(err?.code || err?.message || err);
    if (code.includes('operation-not-allowed') || code.includes('admin-restricted-operation')) {
      return showInvalidKey('register.errors.anonDisabled');
    }
    return showInvalidKey('register.errors.signInFailed', { code });
  }
  try {
    if (shortCode) {
      const snap = await withRetry('Link lookup', () => get(ref(db, `boothCodes/${shortCode}`)));
      if (!snap.exists()) return showInvalidKey('register.errors.linkNotFound');
      eventId = snap.val().eventId;
    } else eventId = directEvent;
    const [cfgSnap, gSnap, cSnap] = await withRetry('Event load', () => Promise.all([
      get(ref(db, `boothEvents/${eventId}/config`)),
      get(ref(db, `boothEvents/${eventId}/games`)),
      get(ref(db, `boothEvents/${eventId}/counts`))
    ]));
    if (!cfgSnap.exists()) return showInvalidKey('register.errors.eventNotFound');
    config = normalizeEventConfig(cfgSnap.val() || {});
    games = normalizeGames(gSnap.val() || {}, config);
    counts = cSnap.val() || {};
  } catch (err) {
    return showInvalidKey('register.errors.dbError', { code: err.code || err.message });
  }
  const ws = windowState(config);
  if (ws.state === 'before') {
    beforeState = { regStart: config.regStart, days: ws.days };
    renderBeforeState();
    return showScreen('screenBefore');
  }
  if (ws.state === 'after') {
    closedState = { reason: 'after', regEnd: config.regEnd };
    renderClosedState();
    return showScreen('screenClosed');
  }
  if (ws.state === 'paused' || ws.state === 'invalid') {
    closedState = { reason: 'paused', regEnd: config.regEnd };
    renderClosedState();
    return showScreen('screenClosed');
  }
  buildStaticUI();
  uiBuilt = true;
  renderHero();
  $('pubHeader').classList.remove('hidden');
  showScreen('screenMain');
  showStep(1, false);

  subscribe('counts', v => {
    counts = v;
    if (!submitting) {
      let dropped = false;
      Object.entries(answers.selections).forEach(([gid, sid]) => {
        const cap = Number(games[gid]?.slots?.[sid]?.capacity) || 0;
        if (cap && (Number(counts[gid]?.[sid]) || 0) >= cap) { delete answers.selections[gid]; dropped = true; }
      });
      if (dropped) showToast(t('register.validation.slotJustFilledLive'), 'error');
    }
    if (step === 3 && !$('screenMain').classList.contains('hidden')) renderGames();
    if (step === 4 && !$('screenMain').classList.contains('hidden')) renderReview();
  });

  subscribe('games', v => {
    games = normalizeGames(v, config);
    Object.keys(answers.selections).forEach(gid => {
      if (!games[gid] || !games[gid].slots?.[answers.selections[gid]]) delete answers.selections[gid];
    });
    if (step === 3 && !$('screenMain').classList.contains('hidden')) renderGames();
    if (step === 4 && !$('screenMain').classList.contains('hidden')) renderReview();
  });

  subscribe('config', v => {
    config = normalizeEventConfig(v);
    games = normalizeGames(games, config);
    const s = windowState(config).state;
    if (s !== 'open' && !submitting && !$('screenMain').classList.contains('hidden')) {
      closedState = { reason: s === 'after' ? 'liveAfter' : 'livePaused', regEnd: config.regEnd };
      renderClosedState();
      $('pubHeader').classList.add('hidden');
      showScreen('screenClosed');
      return;
    }
    if (!$('screenMain').classList.contains('hidden')) renderHero();
  });
}

// ============================================
// SCREENS / HERO
// ============================================
function showScreen(id) {
  activeScreen = id;
  ['screenLoading', 'screenInvalid', 'screenBefore', 'screenClosed', 'screenMain', 'screenSuccess'].forEach(s => $(s).classList.add('hidden'));
  $(id).classList.remove('hidden');
  window.scrollTo({ top: 0 });
}
function showInvalidKey(key, params = {}) {
  invalidState = { key, params };
  renderInvalidState();
  $('pubHeader').classList.add('hidden');
  showScreen('screenInvalid');
}
function renderHero() {
  const hero = $('hero');
  if (config.bannerDataUrl) {
    $('heroImg').src = config.bannerDataUrl;
    $('heroImg').classList.remove('hidden');
    hero.style.background = '#16233b';
  } else {
    $('heroImg').classList.add('hidden');
    hero.style.background = bannerCss(config.bannerPreset);
  }
  const zh = isZh();
  const primaryTitle = zh
    ? (config.titleCn || config.title || t('register.defaultTitle'))
    : (config.title || config.titleCn || t('register.defaultTitle'));
  const secondaryTitle = (config.title && config.titleCn)
    ? (zh ? config.title : config.titleCn)
    : '';
  $('evTitle').textContent = primaryTitle;
  $('evTitleCn').textContent = secondaryTitle;
  $('evDesc').textContent = config.description || '';
  $('hdrTitle').textContent = primaryTitle;
  const chips = [];
  const range = eventRangeLabel(config, lang());
  if (range) chips.push('📅 ' + range);
  if (config.timeText) chips.push('⏰ ' + config.timeText);
  if (config.regStart || config.regEnd) {
    chips.push(t('register.hero.regWindow', {
      start: config.regStart ? fmtDate(config.regStart, false, lang()) : '…',
      end: config.regEnd ? fmtDate(config.regEnd, false, lang()) : '…'
    }));
  }
  let meta = chips.map(c => '<span class="meta-chip">' + escapeHtml(c) + '</span>').join('');
  const vPrimary = zh ? (config.venueCn || config.venueEn) : (config.venueEn || config.venueCn);
  const vSecondary = (config.venueEn && config.venueCn) ? (zh ? config.venueEn : config.venueCn) : '';
  if (vPrimary) {
    meta += '<div class="hero-venue">' +
      '<span>📍 ' + escapeHtml(vPrimary) + '</span>' +
      (vSecondary ? '<span>' + escapeHtml(vSecondary) + '</span>' : '') +
      '</div>';
  }
  $('evMeta').innerHTML = meta;
  $('evDeadline').textContent = config.regEnd ? t('register.hero.deadline', { date: fmtDate(config.regEnd, false, lang()) }) : '';
  document.title = t('register.pageTitleWithEvent', { title: primaryTitle });
}

// ============================================
// STATIC UI
// ============================================
function renderGradeGrid() {
  const grid = $('gradeGrid');
  grid.innerHTML = '';
  const zh = isZh();
  ['K', 'P', 'F'].forEach(band => {
    const row = document.createElement('div');
    row.className = 'band-row';
    row.innerHTML = '<span class="band-label">' + escapeHtml(t(`register.step1.bands.${band}`)) + '</span>';
    GRADES.filter(g => g[0] === band).forEach(g => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'grade-chip-btn' + (answers.grade === g ? ' selected' : '');
      b.dataset.grade = g;
      b.innerHTML = '<span class="g">' + g + '</span>' + (zh ? '<span class="gc">' + GRADE_CN[g] + '</span>' : '');
      b.addEventListener('click', () => {
        answers.grade = g;
        grid.querySelectorAll('.grade-chip-btn').forEach(x => x.classList.toggle('selected', x.dataset.grade === g));
        Object.keys(answers.selections).forEach(gid => {
          const gm = games[gid];
          if (gm && !gradeInRange(g, gm.minGrade, gm.maxGrade)) delete answers.selections[gid];
        });
      });
      row.appendChild(b);
    });
    grid.appendChild(row);
  });
}
function updateAgePill() {
  const pill = $('agePill');
  const a = calcAge(answers.birthday);
  if (a) {
    pill.textContent = '🎂 ' + t('register.step1.ageValue', { years: a.years, months: a.months });
    pill.classList.add('has-age');
  } else {
    pill.textContent = t('register.step1.ageAuto');
    pill.classList.remove('has-age');
  }
}
function renderInterests() {
  const list = $('interestList');
  const exclusiveIds = INTERESTS.filter(o => o.exclusive).map(o => o.id);
  const zh = isZh();
  list.innerHTML = '';
  INTERESTS.forEach(o => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'interest-card' + (o.exclusive ? ' exclusive' : '') + (answers.interests.has(o.id) ? ' selected' : '');
    card.dataset.id = o.id;
    card.innerHTML = '<span class="box">✓</span><span><span class="i-cn">' + escapeHtml(zh ? o.cn : o.en) + '</span></span>';
    card.addEventListener('click', () => {
      if (o.exclusive) {
        if (answers.interests.has(o.id)) answers.interests.delete(o.id);
        else { answers.interests.clear(); answers.interests.add(o.id); }
      } else {
        exclusiveIds.forEach(id => answers.interests.delete(id));
        if (answers.interests.has(o.id)) answers.interests.delete(o.id);
        else answers.interests.add(o.id);
      }
      list.querySelectorAll('.interest-card').forEach(c => c.classList.toggle('selected', answers.interests.has(c.dataset.id)));
    });
    list.appendChild(card);
  });
}
function buildStaticUI() {
  renderGradeGrid();
  initBirthdayPicker();
  $('fBirth').addEventListener('input', e => {
    answers.birthday = e.target.value;
    $('bdayPicker').classList.remove('invalid');
    updateAgePill();
  });
  $('fName').addEventListener('input', e => { answers.studentName = e.target.value; clearInvalid(e.target); });
  $('fSchool').addEventListener('input', e => { answers.school = e.target.value; clearInvalid(e.target); });
  $('fPhone').addEventListener('input', e => { answers.parentPhone = e.target.value; clearInvalid(e.target); });
  $('fWeChatId').addEventListener('input', e => { answers.wechatId = e.target.value; });
  $('fCenter').addEventListener('input', e => { answers.currentCenter = e.target.value; clearInvalid(e.target); });
  $('fCurSubjects').addEventListener('input', e => { answers.currentSubjects = e.target.value; clearInvalid(e.target); });
  $('fRemarks').addEventListener('input', e => { answers.remarks = e.target.value; });
  const toggleApp = key => {
    answers.apps[key] = !answers.apps[key];
    $('appWeChat').classList.toggle('selected', answers.apps.wechat);
    $('appWhatsApp').classList.toggle('selected', answers.apps.whatsapp);
    $('wechatIdWrap').classList.toggle('hidden', !answers.apps.wechat);
  };
  $('appWeChat').addEventListener('click', () => toggleApp('wechat'));
  $('appWhatsApp').addEventListener('click', () => toggleApp('whatsapp'));
  const setCurrent = val => {
    answers.current = val;
    $('curYes').classList.toggle('selected', val === 'yes');
    $('curNo').classList.toggle('selected', val === 'no');
    $('currentDetails').classList.toggle('hidden', val !== 'yes');
  };
  $('curYes').addEventListener('click', () => setCurrent('yes'));
  $('curNo').addEventListener('click', () => setCurrent('no'));
  renderInterests();
  $('backBtn').addEventListener('click', () => showStep(step - 1));
  $('nextBtn').addEventListener('click', () => { if (validateStep(step)) showStep(step + 1); });
  $('submitBtn').addEventListener('click', submitRegistration);
  $('wizForm').addEventListener('submit', e => e.preventDefault());
  document.querySelectorAll('#gradeReminder [data-goto]').forEach(b =>
    b.addEventListener('click', () => showStep(Number(b.dataset.goto))));
  $('againBtn').addEventListener('click', registerAnother);
}
function clearInvalid(el) { el.classList.remove('invalid'); }
function markInvalid(el, msg) {
  el.classList.add('invalid');
  showToast(msg, 'error');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => el.focus({ preventScroll: true }), 300);
}
function renderBirthdayOptions() {
  const day = $('fBirthDay'), month = $('fBirthMonth'), year = $('fBirthYear');
  const curD = day.value, curM = month.value, curY = year.value;
  const maxYear = new Date().getFullYear();
  const minYear = maxYear - 25;
  const mVal = parseInt(curM, 10), yVal = parseInt(curY, 10);
  const daysInMonth = (mVal && yVal) ? new Date(yVal, mVal, 0).getDate() : 31;
  day.innerHTML = '<option value="">' + escapeHtml(t('register.step1.day')) + '</option>'
    + Array.from({ length: daysInMonth }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + '</option>').join('');
  month.innerHTML = '<option value="">' + escapeHtml(t('register.step1.month')) + '</option>'
    + Array.from({ length: 12 }, (_, i) => '<option value="' + (i + 1) + '">' + escapeHtml(t(`register.step1.months.m${i + 1}`)) + '</option>').join('');
  let yOpts = '<option value="">' + escapeHtml(t('register.step1.year')) + '</option>';
  for (let y = maxYear; y >= minYear; y--) yOpts += '<option value="' + y + '">' + y + '</option>';
  year.innerHTML = yOpts;
  if (curY) year.value = curY;
  if (curM) month.value = curM;
  if (curD) day.value = String(Math.min(parseInt(curD, 10), daysInMonth));
}
function initBirthdayPicker() {
  renderBirthdayOptions();
  [$('fBirthDay'), $('fBirthMonth'), $('fBirthYear')].forEach(sel => sel.addEventListener('change', () => { clampBirthdayDay(); syncBirthday(); }));
}
function clampBirthdayDay() {
  const day = $('fBirthDay'), month = $('fBirthMonth'), year = $('fBirthYear');
  const m = parseInt(month.value, 10), y = parseInt(year.value, 10);
  const daysInMonth = (m && y) ? new Date(y, m, 0).getDate() : 31;
  const cur = parseInt(day.value, 10) || 0;
  let html = '<option value="">' + escapeHtml(t('register.step1.day')) + '</option>';
  for (let d = 1; d <= daysInMonth; d++) html += '<option value="' + d + '">' + d + '</option>';
  day.innerHTML = html;
  if (cur) day.value = String(Math.min(cur, daysInMonth));
}
function syncBirthday() {
  const d = parseInt($('fBirthDay').value, 10);
  const m = parseInt($('fBirthMonth').value, 10);
  const y = parseInt($('fBirthYear').value, 10);
  const hidden = $('fBirth');
  hidden.value = (d && m && y) ? y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') : '';
  hidden.dispatchEvent(new Event('input', { bubbles: true }));
}
function resetBirthdayPicker() {
  $('fBirthDay').value = '';
  $('fBirthMonth').value = '';
  $('fBirthYear').value = '';
  clampBirthdayDay();
  $('bdayPicker').classList.remove('invalid');
  $('fBirth').value = '';
  $('fBirth').dispatchEvent(new Event('input', { bubbles: true }));
}

// ============================================
// STEP NAVIGATION
// ============================================
function updateWizardNavLabels() {
  $('backBtn').textContent = t('register.nav.back');
  $('nextBtn').textContent = step === 3 ? t('register.nav.review') : t('register.nav.next');
  $('submitBtn').textContent = submitting ? t('register.nav.submitting') : t('register.nav.submit');
}
function showStep(n, scroll = true) {
  step = Math.min(4, Math.max(1, n));
  document.querySelectorAll('.step-panel').forEach(p => p.classList.toggle('active', Number(p.dataset.step) === step));
  document.querySelectorAll('.step-dot').forEach(d => {
    const s = Number(d.dataset.s);
    d.classList.toggle('active', s === step);
    d.classList.toggle('done', s < step);
    d.querySelector('.dot').textContent = s < step ? '✓' : s;
  });
  $('backBtn').classList.toggle('hidden', step === 1);
  $('nextBtn').classList.toggle('hidden', step === 4);
  $('submitBtn').classList.toggle('hidden', step !== 4);
  updateWizardNavLabels();
  if (step === 3) renderGames();
  if (step === 4) renderReview();
  const h = document.querySelector(`.step-panel[data-step="${step}"] h2`);
  if (h) h.focus({ preventScroll: true });
  if (scroll) document.querySelector('.wizard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function validateStep(n) {
  if (n === 1) {
    if (!answers.studentName.trim()) { markInvalid($('fName'), t('register.validation.nameRequired')); return false; }
    if (!answers.grade) { showToast(t('register.validation.gradeRequired'), 'error'); $('gradeGrid').scrollIntoView({ behavior: 'smooth', block: 'center' }); return false; }
    const a = calcAge(answers.birthday);
    if (!a || a.years > 25) {
      $('bdayPicker').classList.add('invalid');
      showToast(t('register.validation.birthdayInvalid'), 'error');
      $('bdayPicker').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    if (!validPhone(answers.parentPhone)) { markInvalid($('fPhone'), t('register.validation.phoneInvalid')); return false; }
    if (!answers.apps.wechat && !answers.apps.whatsapp) { showToast(t('register.validation.appRequired'), 'error'); return false; }
    return true;
  }
  if (n === 2) {
    if (!answers.current) { showToast(t('register.validation.currentRequired'), 'error'); return false; }
    if (answers.current === 'yes') {
      if (!answers.currentCenter.trim()) { markInvalid($('fCenter'), t('register.validation.centerRequired')); return false; }
      if (!answers.currentSubjects.trim()) { markInvalid($('fCurSubjects'), t('register.validation.subjectsRequired')); return false; }
    }
    if (!answers.interests.size) { showToast(t('register.validation.interestRequired'), 'error'); return false; }
    return true;
  }
  if (n === 3) {
    const list = selectedSlotsList();
    if (!list.length) { showToast(t('register.validation.gameRequired'), 'error'); return false; }
    for (const { gid, sid, g, s } of list) {
      if (!gradeInRange(answers.grade, g.minGrade, g.maxGrade)) {
        showToast(t('register.validation.gradeNotEligible', { game: gameTitle(g), grade: gradeLabel(answers.grade, lang()) }), 'error');
        return false;
      }
      const cap = Number(s.capacity) || 0;
      if (cap && (Number(counts[gid]?.[sid]) || 0) >= cap) {
        showToast(t('register.validation.slotFull'), 'error');
        renderGames();
        return false;
      }
    }
    if (findOverlaps().length) { showToast(t('register.validation.slotOverlap'), 'error'); return false; }
    return true;
  }
  return true;
}

// ============================================
// GAMES & SLOTS
// ============================================
function selectedSlotsList() {
  return Object.entries(answers.selections).map(([gid, sid]) => {
    const g = games[gid]; const s = g?.slots?.[sid];
    return s ? { gid, sid, g, s } : null;
  }).filter(Boolean);
}
function findOverlaps() {
  const list = selectedSlotsList();
  const out = [];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      if (slotsOverlap(list[i].s, list[j].s)) out.push([list[i], list[j]]);
  return out;
}
function renderGames() {
  const wrap = $('gamesWrap');
  wrap.innerHTML = '';
  const hasGrade = !!answers.grade;
  const curLang = lang();
  $('gradeReminder').classList.toggle('hidden', hasGrade);
  Object.entries(games).forEach(function (entry) {
    const gid = entry[0];
    const g = entry[1];
    const eligible = hasGrade && gradeInRange(answers.grade, g.minGrade, g.maxGrade);
    const card = document.createElement('div');
    card.className = 'game-card' + (eligible ? '' : ' locked') + (answers.selections[gid] ? ' has-selection' : '');
    card.style.setProperty('--gc', g.color || PALETTE[0]);
    card.dataset.gid = gid;
    let body = '';
    if (!eligible) {
      const msg = !hasGrade
        ? t('register.step3.lockNoGrade')
        : t('register.step3.lockRange', { range: rangeLabel(g.minGrade, g.maxGrade, curLang) });
      body = '<div class="lock-reason">' + escapeHtml(msg) + '</div>';
    } else {
      const slots = Object.entries(g.slots || {}).sort(function (a, b) {
        return String(a[1].date || '').localeCompare(String(b[1].date || '')) ||
               String(a[1].start).localeCompare(String(b[1].start));
      });
      if (!slots.length) {
        body = '<div class="game-slots"><p class="f-hint">' + escapeHtml(t('register.step3.noSlots')) + '</p></div>';
      } else {
        const byDate = {};
        slots.forEach(function (se) {
          const d = se[1].date || '';
          (byDate[d] = byDate[d] || []).push(se);
        });
        const dates = Object.keys(byDate).sort();
        const selSid = answers.selections[gid];
        const selDate = (selSid && g.slots && g.slots[selSid]) ? (g.slots[selSid].date || '') : null;
        let activeDate = (gid in gameDates) ? gameDates[gid] : null;
        if (activeDate === null || !byDate[activeDate]) {
          if (selDate !== null) activeDate = selDate;
          else if (dates.length === 1) activeDate = dates[0];
          else activeDate = null;
        }
        if (activeDate !== null) gameDates[gid] = activeDate; else delete gameDates[gid];
        let datesHtml = '<div class="game-dates" role="tablist" aria-label="' + escapeHtml(t('register.step3.chooseDateAria')) + '">';
        dates.forEach(function (d) {
          const isSel = d === activeDate;
          const isBooked = selDate === d;
          datesHtml += '<button type="button" class="date-chip' + (isSel ? ' selected' : '') + '" data-date="' + escapeHtml(d) + '" role="tab" aria-selected="' + (isSel ? 'true' : 'false') + '">'
            + '<span class="dc-cal">📅</span><span>' + escapeHtml(d ? fmtDate(d, true, curLang) : t('register.step3.dateTbd')) + '</span>'
            + (isBooked ? '<span class="dc-check" title="' + escapeHtml(t('register.step3.selectedTitle')) + '">✓</span>' : '')
            + '</button>';
        });
        datesHtml += '</div>';
        let inner = '';
        if (activeDate === null) {
          inner = '<div class="pick-date-hint">' + escapeHtml(t('register.step3.pickDateHint')) + '</div>';
        } else {
          inner = '<div class="slot-date-head">📅 ' + escapeHtml(activeDate ? fmtDate(activeDate, true, curLang) : t('register.step3.dateTbd')) + '</div>';
          byDate[activeDate].forEach(function (se) {
            const sid = se[0];
            const s = se[1];
            const cap = Number(s.capacity) || 0;
            const booked = Number((counts[gid] || {})[sid]) || 0;
            const left = Math.max(0, cap - booked);
            const selected = answers.selections[gid] === sid;
            const full = left <= 0 && !selected;
            let seats;
            if (full) seats = '<span class="full-badge">' + escapeHtml(t('register.step3.fullBadge')) + '</span>';
            else if (left <= 3) seats = '<span style="color:#b45309">' + escapeHtml(t('register.step3.seatsLeft', { count: left })) + '</span>';
            else seats = '<span>' + escapeHtml(t('register.step3.seatsLeft', { count: left })) + '</span>';
            let cls = 'slot-ticket';
            if (selected) cls += ' selected';
            const dis = full ? ' disabled' : '';
            const tick = selected ? '✓' : '';
            inner += '<button type="button" class="' + cls + '" data-gid="' + escapeHtml(gid) + '" data-sid="' + escapeHtml(sid) + '"' + dis + '>'
              + '<span class="s-time">🎟 ' + escapeHtml(slotLabel(s)) + '</span>'
              + '<span class="s-seats">' + seats + '</span>'
              + '<span class="s-radio">' + tick + '</span>'
              + '</button>';
          });
        }
        body = datesHtml + '<div class="game-slots" role="tabpanel">' + inner + '</div>';
      }
    }
    const gPrimary = gameTitle(g);
    const gSub = gameSubTitle(g);
    card.innerHTML =
      '<div class="game-head"><div class="game-emoji">' + (g.emoji || '🎮') + '</div>'
      + '<div class="game-names"><div class="g-en">' + escapeHtml(gPrimary) + '</div>'
      + (gSub ? '<div class="g-cn">' + escapeHtml(gSub) + '</div>' : '') + '</div>'
      + '<span class="game-range">' + escapeHtml(rangeLabel(g.minGrade, g.maxGrade, curLang)) + '</span></div>'
      + body;
    wrap.appendChild(card);
    card.querySelectorAll('.date-chip').forEach(function (btn) {
      btn.addEventListener('click', function () {
        gameDates[gid] = btn.dataset.date;
        renderGames();
      });
    });
  });
  if (!Object.keys(games).length) {
    wrap.innerHTML = '<p class="f-hint">' + escapeHtml(t('register.step3.noGames')) + '</p>';
  }
  wrap.querySelectorAll('.slot-ticket').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const gid = btn.dataset.gid;
      const sid = btn.dataset.sid;
      if (answers.selections[gid] === sid) delete answers.selections[gid];
      else answers.selections[gid] = sid;
      renderGames();
    });
  });
  renderSelectionSummary();
  renderOverlapWarn();
}
function renderSelectionSummary() {
  const wrap = $('selSummary');
  const curLang = lang();
  let html = '';
  selectedSlotsList().forEach(function (item) {
    const gid = item.gid, g = item.g, s = item.s;
    html += '<span class="sel-chip" style="--gc:' + (g.color || PALETTE[0]) + '">'
      + (g.emoji || '🎮') + ' ' + escapeHtml(gameTitle(g)) + ' · '
      + escapeHtml(fmtDateShort(s.date, curLang)) + ' ' + escapeHtml(s.start) + '–' + escapeHtml(s.end)
      + ' <button type="button" data-clear="' + escapeHtml(gid) + '" aria-label="' + escapeHtml(t('register.step3.removeAria')) + '">×</button></span>';
  });
  wrap.innerHTML = html;
  wrap.querySelectorAll('[data-clear]').forEach(function (b) {
    b.addEventListener('click', function () {
      delete answers.selections[b.dataset.clear];
      renderGames();
    });
  });
}
function renderOverlapWarn() {
  const overlaps = findOverlaps();
  const el = $('overlapWarn');
  el.classList.toggle('hidden', !overlaps.length);
  if (!overlaps.length) { el.innerHTML = ''; return; }
  const curLang = lang();
  let html = escapeHtml(t('register.step3.overlapHeading')) + '<br>';
  html += overlaps.map(function (pair) {
    const a = pair[0], b = pair[1];
    return (a.g.emoji || '🎮') + ' ' + escapeHtml(gameTitle(a.g)) + ' ' + escapeHtml(fmtDateShort(a.s.date, curLang)) + ' ' + escapeHtml(a.s.start) + '–' + escapeHtml(a.s.end)
      + ' ↔ ' + (b.g.emoji || '🎮') + ' ' + escapeHtml(gameTitle(b.g)) + ' ' + escapeHtml(fmtDateShort(b.s.date, curLang)) + ' ' + escapeHtml(b.s.start) + '–' + escapeHtml(b.s.end);
  }).join('<br>');
  html += '<br>' + escapeHtml(t('register.step3.overlapHint'));
  el.innerHTML = html;
}

// ============================================
// REVIEW
// ============================================
function renderReview() {
  const curLang = lang();
  const zh = isZh();
  const a = calcAge(answers.birthday);
  const apps = [
    answers.apps.wechat ? '💬 ' + t('register.step1.wechat') : '',
    answers.apps.whatsapp ? '📱 ' + t('register.step1.whatsapp') : ''
  ].filter(Boolean).join(' · ');
  function rv(label, value) {
    return '<div class="rv-row"><span class="rv-l">' + escapeHtml(label) + '</span><span class="rv-v">' + (value || '—') + '</span></div>';
  }
  let gamesHtml = '';
  selectedSlotsList()
    .sort(function (x, y) {
      return String(x.s.date || '').localeCompare(String(y.s.date || '')) || String(x.s.start).localeCompare(String(y.s.start));
    })
    .forEach(function (item) {
      const g = item.g, s = item.s;
      gamesHtml += '<div class="rv-row"><span class="rv-l">' + (g.emoji || '🎮') + ' ' + escapeHtml(gameTitle(g)) + '</span><span class="rv-v">' + escapeHtml(slotFullLabel(s, curLang)) + '</span></div>';
    });
  const editTxt = escapeHtml(t('register.step4.edit'));
  let html = '';
  html += '<div class="rv-section"><div class="rv-head"><h4>' + escapeHtml(t('register.step4.sectionChild')) + '</h4><button type="button" class="rv-edit" data-goto="1">' + editTxt + '</button></div>';
  html += rv(t('register.step4.name'), escapeHtml(answers.studentName));
  html += rv(t('register.step4.grade'), escapeHtml(gradeLabel(answers.grade, curLang)));
  html += rv(t('register.step4.school'), escapeHtml(answers.school));
  html += rv(t('register.step4.birthday'), answers.birthday ? escapeHtml(fmtDate(answers.birthday, false, curLang)) : '');
  html += rv(t('register.step4.age'), a ? escapeHtml(t('register.step1.ageValue', { years: a.years, months: a.months })) : '');
  html += rv(t('register.step4.phone'), escapeHtml(answers.parentPhone));
  html += rv(t('register.step4.contact'), escapeHtml(apps) + (answers.apps.wechat && answers.wechatId ? ' · ' + escapeHtml(t('register.step4.wechatIdPrefix', { id: answers.wechatId })) : ''));
  html += '</div>';
  html += '<div class="rv-section"><div class="rv-head"><h4>' + escapeHtml(t('register.step4.sectionKumon')) + '</h4><button type="button" class="rv-edit" data-goto="2">' + editTxt + '</button></div>';
  html += rv(t('register.step4.currentStudent'), escapeHtml(answers.current === 'yes' ? t('register.step4.yesValue') : t('register.step4.noValue')));
  if (answers.current === 'yes') {
    html += rv(t('register.step4.center'), escapeHtml(answers.currentCenter));
    html += rv(t('register.step4.subjects'), escapeHtml(answers.currentSubjects));
  }
  html += rv(t('register.step4.interested'), Array.from(answers.interests).map(function (i) { return escapeHtml(interestLabel(i, curLang)); }).join('<br>'));
  html += '</div>';
  html += '<div class="rv-section"><div class="rv-head"><h4>' + escapeHtml(t('register.step4.sectionGames')) + '</h4><button type="button" class="rv-edit" data-goto="3">' + editTxt + '</button></div>';
  html += gamesHtml || rv(t('register.step4.games'), '—');
  html += '</div>';
  $('reviewWrap').innerHTML = html;
  $('reviewWrap').querySelectorAll('[data-goto]').forEach(function (b) {
    b.addEventListener('click', function () { showStep(Number(b.dataset.goto)); });
  });
  const venue = zh ? (config.venueCn || config.venueEn) : (config.venueEn || config.venueCn);
  let note = '📅 ' + eventRangeLabel(config, curLang);
  if (config.timeText) note += ' · ⏰ ' + config.timeText;
  if (venue) note += ' · 📍 ' + venue;
  note += ' · ' + t('register.step4.gamesCount', { count: selectedSlotsList().length });
  if (config.regEnd) note += ' · ' + t('register.step4.deadlineNote', { date: fmtDate(config.regEnd, false, curLang) });
  $('submitNote').textContent = note;
}

// ============================================
// SUBMIT — capacity-safe transactions + rollback
// Every write retries with a refreshed token on permission or
// connection errors. The registration key is generated once per
// submit, so retries overwrite the same record, never duplicate.
// ============================================
async function bumpCount(gid, sid, delta, cap) {
  const res = await withRetry('Seat count', () => runTransaction(
    ref(db, `boothEvents/${eventId}/counts/${gid}/${sid}`),
    cur => {
      const n = Number(cur) || 0;
      if (delta > 0 && cap && n >= cap) return;
      return Math.max(0, n + delta);
    },
    { applyLocally: false }
  ));
  return res.committed;
}
async function rollback(done) {
  for (const { gid, sid } of done) {
    try { await bumpCount(gid, sid, -1, 0); }
    catch (err) { console.error('Count rollback failed:', err); }
  }
}
async function claimSeq() {
  const res = await withRetry('ID number', () => runTransaction(
    ref(db, `boothEvents/${eventId}/seq`),
    cur => {
      const n = Number(cur) || 0;
      if (n >= 999) return;
      return n + 1;
    },
    { applyLocally: false }
  ));
  return res.committed ? Number(res.snapshot.val()) : null;
}
// One full attempt: claim seats → claim ID → write registration.
// Any throw releases every seat claimed in this attempt.
async function attemptSubmit(regRef) {
  const done = [];
  try {
    for (const { gid, sid, g, s } of selectedSlotsList()) {
      const ok = await bumpCount(gid, sid, +1, Number(s.capacity) || 0);
      if (!ok) {
        await rollback(done);
        showToast(t('register.validation.slotJustFilledSubmit', { game: gameTitle(g), slot: slotFullLabel(s, lang()) }), 'error');
        showStep(3);
        return null;
      }
      done.push({ gid, sid });
    }
    const seq = await claimSeq();
    if (!seq) {
      await rollback(done);
      showToast(t('register.validation.limitReached'), 'error');
      return null;
    }
    const a = calcAge(answers.birthday) || { years: 0, months: 0 };
    const reg = {
      seq,
      code: 'BG-' + randomCode(6),
      studentName: answers.studentName.trim(),
      grade: answers.grade,
      school: answers.school.trim(),
      birthday: answers.birthday,
      ageYears: a.years,
      ageMonths: a.months,
      parentPhone: normalizePhone(answers.parentPhone),
      contactApps: { wechat: !!answers.apps.wechat, whatsapp: !!answers.apps.whatsapp },
      wechatId: answers.wechatId.trim(),
      isCurrentStudent: answers.current,
      currentCenter: answers.current === 'yes' ? answers.currentCenter.trim() : '',
      currentSubjects: answers.current === 'yes' ? answers.currentSubjects.trim() : '',
      interests: [...answers.interests],
      selections: selectedSlotsList().map(({ gid, sid, g, s }) => ({
        gameId: gid, slotId: sid, gameName: g.name || g.nameCn || '',
        date: s.date || '', start: s.start, end: s.end
      })),
      remarks: answers.remarks.trim(),
      status: 'registered',
      submittedAt: new Date().toISOString()
    };
    await withRetry('Registration write', () => set(regRef, reg));
    return reg;
  } catch (err) {
    await rollback(done);
    throw err;
  }
}
async function submitRegistration() {
  if (submitting) return;
  if (!validateStep(1)) { showStep(1); return; }
  if (!validateStep(2)) { showStep(2); return; }
  if (!validateStep(3)) { showStep(3); return; }
  const ws = windowState(config);
  if (ws.state !== 'open') {
    closedState = { reason: ws.state === 'after' ? 'liveAfter' : 'livePaused', regEnd: config.regEnd };
    renderClosedState();
    $('pubHeader').classList.add('hidden');
    showScreen('screenClosed');
    return;
  }
  if (navigator.onLine === false) {
    showToast(t('register.validation.offline'), 'error');
    return;
  }
  submitting = true;
  const btn = $('submitBtn');
  btn.disabled = true;
  btn.textContent = t('register.nav.submitting');
  try {
    // Force a fresh token right before writing, so a form that sat
    // open for an hour never submits on a stale session.
    try { await ensureAuth(true); }
    catch (err) { console.warn('Pre-submit token refresh failed:', err); }
    reviveSubs();
    const regRef = push(ref(db, `boothEvents/${eventId}/registrations`));
    const reg = await attemptSubmit(regRef);
    if (reg) showSuccess(reg);
  } catch (err) {
    console.error('Submit failed:', err);
    if (isPermissionError(err)) {
      showToast(t('register.validation.sessionExpired'), 'error');
    } else if (isTransientError(err)) {
      showToast(t('register.validation.connectionInterrupted'), 'error');
    } else {
      showToast(t('register.validation.submitFailed', { error: err.code || err.message }), 'error');
    }
  } finally {
    submitting = false;
    btn.disabled = false;
    btn.textContent = t('register.nav.submit');
  }
}

// ============================================
// SUCCESS
// ============================================
function renderSuccessSummary(reg) {
  const curLang = lang();
  const zh = isZh();
  let html = '';
  html += '<div class="ss-row">🧒 ' + escapeHtml(reg.studentName) + ' · ' + escapeHtml(gradeLabel(reg.grade, curLang)) + '</div>';
  if (reg.school) html += '<div class="ss-row">🏫 ' + escapeHtml(reg.school) + '</div>';
  reg.selections.forEach(function (s) {
    const emoji = (games[s.gameId] || {}).emoji || '🎟';
    html += '<div class="ss-row">' + emoji + ' ' + escapeHtml(selGameName(s)) + ' · ' + escapeHtml(slotFullLabel(s, curLang)) + '</div>';
  });
  html += '<div class="ss-row">📅 ' + escapeHtml(eventRangeLabel(config, curLang)) + (config.timeText ? ' · ' + escapeHtml(config.timeText) : '') + '</div>';
  const vPrimary = zh ? (config.venueCn || config.venueEn) : (config.venueEn || config.venueCn);
  const vSecondary = (config.venueEn && config.venueCn) ? (zh ? config.venueEn : config.venueCn) : '';
  if (vPrimary) html += '<div class="ss-row">📍 ' + escapeHtml(vPrimary) + '</div>';
  if (vSecondary) html += '<div class="ss-row">📍 ' + escapeHtml(vSecondary) + '</div>';
  $('successSummary').innerHTML = html;
}
function showSuccess(reg) {
  lastSubmittedReg = reg;
  $('pubHeader').classList.add('hidden');
  const qrWrap = $('successQr');
  qrWrap.innerHTML = '';
  const c = renderQrCanvas(reg.code, 320);
  if (c) qrWrap.appendChild(c);
  renderSuccessSummary(reg);
  // Screenshot instruction on top (right under the heading), compact party emoji.
  const card = document.querySelector('#screenSuccess .success-card') || $('screenSuccess');
  if (card) {
    const h2 = card.querySelector('h2');
    const hint = $('screenshotHint') || Array.from(card.querySelectorAll('p, .state-hint, .hint')).find(el =>
      /screen\s*shot|截圖/i.test(el.textContent || ''));
    if (hint && h2) {
      hint.classList.add('screenshot-top-hint');
      h2.insertAdjacentElement('afterend', hint);
    }
    const emo = h2 && h2.previousElementSibling;
    if (emo && (emo.textContent || '').includes('🎉')) emo.classList.add('success-emoji-small');
  }
  showScreen('screenSuccess');
  burstConfetti();
  showToast(t('register.success.submittedToast'), 'success');
}
function registerAnother() {
  lastSubmittedReg = null;
  answers.studentName = ''; answers.grade = ''; answers.school = ''; answers.birthday = '';
  answers.interests = new Set(); answers.selections = {}; answers.remarks = '';
  $('fName').value = ''; $('fSchool').value = ''; resetBirthdayPicker(); $('fRemarks').value = '';
  updateAgePill();
  document.querySelectorAll('.grade-chip-btn').forEach(x => x.classList.remove('selected'));
  document.querySelectorAll('.interest-card').forEach(x => x.classList.remove('selected'));
  $('pubHeader').classList.remove('hidden');
  showScreen('screenMain');
  showStep(1, false);
  showToast(t('register.success.anotherToast'), 'success');
}
function burstConfetti() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = $('confettiCanvas');
  const card = canvas.parentElement;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = card.clientWidth, H = card.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  if (confettiRaf) cancelAnimationFrame(confettiRaf);
  const parts = Array.from({ length: 140 }, (_, i) => ({
    x: W / 2 + (Math.random() - 0.5) * 60, y: H * 0.3,
    vx: (Math.random() - 0.5) * 10, vy: -Math.random() * 9 - 3,
    size: 5 + Math.random() * 6, color: PALETTE[i % PALETTE.length],
    rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    circle: Math.random() < 0.3
  }));
  const t0 = performance.now();
  const tick = now => {
    const t = now - t0;
    ctx.clearRect(0, 0, W, H);
    parts.forEach(p => {
      p.vy += 0.22; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - t / 2600);
      if (p.circle) { ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      ctx.restore();
    });
    if (t < 2600) confettiRaf = requestAnimationFrame(tick);
    else { ctx.clearRect(0, 0, W, H); confettiRaf = null; }
  };
  confettiRaf = requestAnimationFrame(tick);
}

// ============================================
// TOAST
// ============================================
function showToast(msg, type = 'success') {
  const toast = $('toast');
  $('toastMsg').textContent = msg;
  toast.className = `invite-toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3600);
}
window.addEventListener('beforeunload', () => {
  if (confettiRaf) cancelAnimationFrame(confettiRaf);
  dropSubs();
});