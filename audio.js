// ============================================================
// 🎧 KUMON STUDENT AUDIO PORTAL — Mobile-First PWA
//    Standalone public portal (separate Firebase app instance)
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  DEFAULT_AUDIO_API_URL,
  getAudioApiUrl,
  computeAudioLoginKey,
  normalizeEmail,
  isValidEmail,
} from './audio-portal-shared.js';

const firebaseConfig = {
  apiKey: "AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA",
  authDomain: "kumondb-f4377.firebaseapp.com",
  databaseURL: "https://kumondb-f4377-default-rtdb.firebaseio.com",
  projectId: "kumondb-f4377",
  storageBucket: "kumondb-f4377.firebasestorage.app",
  messagingSenderId: "838725994916",
  appId: "1:838725994916:web:87326ba7bec87a0e6b5931",
};

const studentApp = initializeApp(firebaseConfig, 'kumonAudioStudent');
const db = getDatabase(studentApp);
const auth = getAuth(studentApp);

const SESSION_KEY = 'kumonAudioSession_v1';
const LANG_KEY = 'kumonAudioLang_v1';
const SPEEDS = [0.75, 0.85, 1.0, 1.15, 1.25];
const REPEAT_MODES = ['auto', 'one', 'off'];

// ------------------------------------------------------------
// Trilingual UI Strings (EN / 繁體中文 / 简体中文)
// ------------------------------------------------------------
const I18N = {
  en: {
    appTitle: 'Kumon Audio Portal',
    loginSub: 'Listen to your daily English & Chinese audio exercises',
    emailLabel: 'Registered Email',
    emailPlaceholder: 'parent@example.com',
    pinLabel: 'Password (Last 4 Digits of Phone)',
    pinPlaceholder: 'e.g. 1234',
    pinHint: "Last 4 digits of Mom's phone (or Dad's if Mom has none).",
    rememberMe: 'Keep me signed in on this device',
    signInBtn: 'Sign In & Listen',
    noEmailHelp: 'No email registered yet? Please contact your Kumon centre to add your email.',
    whoPracticing: 'Who is practicing today?',
    chooseProfile: 'Tap your name to open your audio levels',
    signOut: 'Sign Out',
    switchChild: '👥 Switch',
    streakLabel: 'Day Streak',
    todayLabel: 'Today',
    doneLabel: 'Completed',
    continueListening: 'CONTINUE LISTENING',
    selectLevel: 'Unlocked Levels',
    searchTracks: 'Jump to track or worksheet (e.g. 01, 51-60, Story)…',
    loadingTracks: 'Loading your audio tracks…',
    errInvalidEmail: 'Please enter a valid email address.',
    errShortPin: 'Please enter your 4-digit password (last 4 digits of phone).',
    errNotFound: 'Account not found. Check your email & phone last 4 digits, or ask your Kumon centre to activate your account.',
    errDisabled: 'Your Audio Portal access is currently paused. Please contact your Kumon centre.',
    errNetwork: 'Could not reach the server. Please check your internet connection.',
    noAudioYetTitle: 'Audio tracks coming soon',
    noAudioYetDesc: 'No audio files have been uploaded for Level {lvl} yet. Please check another level or ask your teacher.',
    noMatchTitle: 'No matching tracks',
    noMatchDesc: 'Try clearing your search filter.',
    levelsUpdatedToast: '🎉 Your audio levels were updated in real time!',
    completedToast: '✅ Track completed!',
    repeatAuto: '➡️ Auto-Next',
    repeatOne: '🔂 Repeat 1',
    repeatOff: '⏹️ Stop After',
    abIdle: '🔁 A–B Loop',
    abSetA: '🅰️ Point A Set',
    abActive: '🔁 Looping A–B',
    abHintA: 'Point A set at {a} — tap A–B Loop again to set Point B',
    abHintLoop: 'Looping between {a} and {b} — tap again to clear',
  },
  'zh-TW': {
    appTitle: '功文音頻練習網',
    loginSub: '隨時隨地收聽您的英文及中文功文音頻練習',
    emailLabel: '登記電郵',
    emailPlaceholder: 'parent@example.com',
    pinLabel: '密碼（電話號碼後 4 位）',
    pinPlaceholder: '例如 1234',
    pinHint: '預設為媽媽電話後 4 位（若無則為爸爸電話後 4 位）。',
    rememberMe: '在此裝置保持登入',
    signInBtn: '登入並開始聽音',
    noEmailHelp: '尚未登記電郵？請聯絡您的功文中心補填電郵，暫無其他登入方式。',
    whoPracticing: '今天是哪位同學練習？',
    chooseProfile: '點擊名字進入專屬音頻級別',
    signOut: '登出',
    switchChild: '👥 切換',
    streakLabel: '連續天數',
    todayLabel: '今日練習',
    doneLabel: '已完成',
    continueListening: '繼續上次收聽',
    selectLevel: '已開放級別',
    searchTracks: '搜尋音軌或頁數（例如 01、51-60、Story）…',
    loadingTracks: '正在載入您的音頻曲目…',
    errInvalidEmail: '請輸入有效的電郵地址。',
    errShortPin: '請輸入 4 位密碼（電話號碼後 4 位）。',
    errNotFound: '找不到帳號。請檢查電郵及電話後 4 位，或請中心協助啟用音頻帳號。',
    errDisabled: '此音頻帳號目前暫停使用，請聯絡功文中心。',
    errNetwork: '無法連線到伺服器，請檢查網絡連線。',
    noAudioYetTitle: '此級別音頻即將上線',
    noAudioYetDesc: '級別 {lvl} 暫未上載音頻檔案，您可先複習其他已開放級別或向老師查詢。',
    noMatchTitle: '找不到相符音軌',
    noMatchDesc: '請嘗試清除搜尋關鍵字。',
    levelsUpdatedToast: '🎉 老師剛剛更新了您的音頻級別！',
    completedToast: '✅ 已完成此曲目！',
    repeatAuto: '➡️ 自動下一首',
    repeatOne: '🔂 單曲循環',
    repeatOff: '⏹️ 播完停止',
    abIdle: '🔁 A–B 複讀',
    abSetA: '🅰️ 已設起點 A',
    abActive: '🔁 A–B 複讀中',
    abHintA: '已設起點 A（{a}）— 再點一次設定終點 B',
    abHintLoop: '正在循環播放 {a} 至 {b} — 再點一次取消',
  },
  'zh-CN': {
    appTitle: '公文音频练习网',
    loginSub: '随时随地收听您的英文及中文公文音频练习',
    emailLabel: '登记邮箱',
    emailPlaceholder: 'parent@example.com',
    pinLabel: '密码（电话号码后 4 位）',
    pinPlaceholder: '例如 1234',
    pinHint: '默认为妈妈电话后 4 位（若无则为爸爸电话后 4 位）。',
    rememberMe: '在此设备保持登录',
    signInBtn: '登录并开始听音',
    noEmailHelp: '尚未登记邮箱？请联系您的公文中心补填邮箱，暂无其他登录方式。',
    whoPracticing: '今天是哪位同学练习？',
    chooseProfile: '点击名字进入专属音频级别',
    signOut: '退出登录',
    switchChild: '👥 切换',
    streakLabel: '连续天数',
    todayLabel: '今日练习',
    doneLabel: '已完成',
    continueListening: '继续上次收听',
    selectLevel: '已开放级别',
    searchTracks: '搜索音轨或页数（例如 01、51-60、Story）…',
    loadingTracks: '正在加载您的音频曲目…',
    errInvalidEmail: '请输入有效的邮箱地址。',
    errShortPin: '请输入 4 位密码（电话号码后 4 位）。',
    errNotFound: '找不到账号。请检查邮箱及电话后 4 位，或请中心协助启用音频账号。',
    errDisabled: '此音频账号目前暂停使用，请联系公文中心。',
    errNetwork: '无法连接到服务器，请检查网络连接。',
    noAudioYetTitle: '此级别音频即将上线',
    noAudioYetDesc: '级别 {lvl} 暂未上传音频文件，您可先复习其他已开放级别或向老师咨询。',
    noMatchTitle: '找不到相符音轨',
    noMatchDesc: '请尝试清除搜索关键词。',
    levelsUpdatedToast: '🎉 老师刚刚更新了您的音频级别！',
    completedToast: '✅ 已完成此曲目！',
    repeatAuto: '➡️ 自动下一首',
    repeatOne: '🔂 单曲循环',
    repeatOff: '⏹️ 播完停止',
    abIdle: '🔁 A–B 复读',
    abSetA: '🅰️ 已设起点 A',
    abActive: '🔁 A–B 复读中',
    abHintA: '已设起点 A（{a}）— 再点一次设置终点 B',
    abHintLoop: '正在循环播放 {a} 至 {b} — 再点一次取消',
  },
};

let lang = localStorage.getItem(LANG_KEY) || (navigator.language?.startsWith('zh') ? (navigator.language.includes('CN') ? 'zh-CN' : 'zh-TW') : 'en');
if (!I18N[lang]) lang = 'en';

const t = (key, vars = {}) => {
  let str = I18N[lang]?.[key] || I18N.en[key] || key;
  for (const [k, v] of Object.entries(vars)) str = str.replace(`{${k}}`, v);
  return str;
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function applyLanguage() {
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang-btn').forEach(b => b.classList.toggle('active', b.dataset.lang === lang));
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (I18N[lang]?.[key]) el.textContent = I18N[lang][key];
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.dataset.i18nPlaceholder;
    if (I18N[lang]?.[key]) el.placeholder = I18N[lang][key];
  });
  updatePlayerModeButtons();
}

// ------------------------------------------------------------
// App State
// ------------------------------------------------------------
let apiUrl = DEFAULT_AUDIO_API_URL;
let loginKey = '';
let bucketStudents = {}; // { [studentId]: studentObj }
let activeStudentId = '';
let activeStudent = null;
let unsubscribeStudent = null;

let catalogSubjects = []; // from Synology api.php
let selectedSubjectName = '';
let selectedLevel = '';
let selectedCdName = '';

let progressData = { completed: {}, dailySeconds: {}, streak: { current: 0, best: 0, lastDate: '' }, lastPlayed: null };
let currentQueue = []; // flat tracks in current level/CD
let currentTrackIndex = -1;
let currentTrack = null;

let speedIdx = 2; // 1.0x
let repeatIdx = 0; // auto
let abPointA = null;
let abPointB = null;
let pendingListenSec = 0;
let lastTimeUpdateSec = 0;
let markedCompletedForTrackId = '';

const audioEl = document.getElementById('audioEl');

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function showView(id) {
  ['loginView', 'pickerView', 'appView'].forEach(v => {
    document.getElementById(v)?.classList.toggle('hidden', v !== id);
  });
}

async function ensureAnonAuth() {
  if (!auth.currentUser) {
    await signInAnonymously(auth);
  }
  return auth.currentUser;
}

function saveSession(key, sid, remember) {
  if (!remember) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ key, sid }));
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify({ key, sid }));
  sessionStorage.removeItem(SESSION_KEY);
}

function loadSavedSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}

// ------------------------------------------------------------
// Login & Sibling Profile Picker
// ------------------------------------------------------------
async function loginWithKey(key, preferredSid = '', remember = true) {
  await ensureAnonAuth();
  apiUrl = await getAudioApiUrl(db);
  const snap = await get(ref(db, `publicAudioLogin/${key}/students`));
  if (!snap.exists()) {
    throw new Error(t('errNotFound'));
  }
  const all = snap.val() || {};
  const enabledMap = {};
  for (const [sid, stu] of Object.entries(all)) {
    if (stu && stu.enabled) enabledMap[sid] = stu;
  }
  const ids = Object.keys(enabledMap);
  if (!ids.length) {
    throw new Error(t('errDisabled'));
  }

  loginKey = key;
  bucketStudents = enabledMap;

  if (preferredSid && enabledMap[preferredSid]) {
    saveSession(key, preferredSid, remember);
    await enterStudentProfile(preferredSid);
    return;
  }

  if (ids.length === 1) {
    saveSession(key, ids[0], remember);
    await enterStudentProfile(ids[0]);
    return;
  }

  // Multiple siblings under same email+PIN → Profile Picker!
  saveSession(key, '', remember);
  renderSiblingPicker(remember);
}

function renderSiblingPicker(remember = true) {
  showView('pickerView');
  const grid = document.getElementById('pickerGrid');
  grid.innerHTML = Object.entries(bucketStudents).map(([sid, stu]) => {
    const initial = (stu.nickname || stu.nameCn || stu.displayName || 'S').trim().charAt(0).toUpperCase();
    const badges = Object.entries(stu.subjects || {}).map(([sub, info]) =>
      `<span class="picker-badge">${esc(sub)} · ${esc(info.level)}</span>`
    ).join('');
    return `
      <button type="button" class="picker-tile" data-sid="${esc(sid)}">
        <div class="picker-avatar">${esc(initial)}</div>
        <div class="picker-name">${esc(stu.displayName || stu.nickname || stu.nameCn)}</div>
        <div class="picker-badges">${badges}</div>
      </button>
    `;
  }).join('');

  grid.querySelectorAll('.picker-tile').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.sid;
      saveSession(loginKey, sid, remember);
      await enterStudentProfile(sid);
    });
  });
}

async function enterStudentProfile(sid) {
  if (unsubscribeStudent) { unsubscribeStudent(); unsubscribeStudent = null; }
  activeStudentId = sid;
  activeStudent = bucketStudents[sid];
  if (!activeStudent) return logoutStudent();

  showView('appView');
  const name = activeStudent.displayName || activeStudent.nickname || activeStudent.nameCn || 'Student';
  document.getElementById('studentNameDisplay').textContent = name;
  document.getElementById('studentCenterDisplay').textContent = activeStudent.centerName || 'Kumon Audio';
  document.getElementById('studentAvatar').textContent = (activeStudent.nickname || name).trim().charAt(0).toUpperCase();
  document.getElementById('switchProfileBtn').classList.toggle('hidden', Object.keys(bucketStudents).length <= 1);

  // Load listening progress + record login
  await loadProgress(sid);
  touchLoginTimestamp(sid);

  // Initial Synology catalog fetch
  await fetchCatalog(false);

  // Live real-time listener: instant update when admin clicks Save in student-form!
  let prevSig = JSON.stringify(activeStudent.subjects || {});
  unsubscribeStudent = onValue(ref(db, `publicAudioLogin/${loginKey}/students/${sid}`), async (snap) => {
    if (!snap.exists() || !snap.val()?.enabled) {
      showToast(t('errDisabled'));
      logoutStudent();
      return;
    }
    const updated = snap.val();
    const nextSig = JSON.stringify(updated.subjects || {});
    activeStudent = updated;
    bucketStudents[sid] = updated;
    if (nextSig !== prevSig) {
      prevSig = nextSig;
      showToast(t('levelsUpdatedToast'));
      await fetchCatalog(true);
    }
  });
}

function logoutStudent() {
  if (unsubscribeStudent) { unsubscribeStudent(); unsubscribeStudent = null; }
  flushListenSeconds();
  audioEl.pause();
  audioEl.src = '';
  clearSession();
  loginKey = '';
  bucketStudents = {};
  activeStudentId = '';
  activeStudent = null;
  catalogSubjects = [];
  currentTrack = null;
  document.getElementById('miniPlayer')?.classList.add('hidden');
  document.getElementById('playerSheet')?.classList.add('hidden');
  showView('loginView');
}

// ------------------------------------------------------------
// Synology Catalog & Track Rendering
// ------------------------------------------------------------
async function fetchCatalog(nocache = false) {
  const loader = document.getElementById('tracksLoading');
  const errBox = document.getElementById('tracksError');
  loader?.classList.remove('hidden');
  errBox?.classList.add('hidden');

  try {
    const user = await ensureAnonAuth();
    const idToken = await user.getIdToken();
    const url = `${apiUrl}?action=catalog&key=${encodeURIComponent(loginKey)}&sid=${encodeURIComponent(activeStudentId)}${nocache ? '&nocache=1' : ''}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      cache: 'no-store',
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);

    catalogSubjects = json.subjects || [];
    if (!catalogSubjects.length) {
      document.getElementById('subjectTabs').innerHTML = '';
      document.getElementById('levelChips').innerHTML = '';
      document.getElementById('tracksContainer').innerHTML = `
        <div class="empty-state"><span>📚</span><strong>No audio levels assigned yet</strong><p>Please ask your Kumon teacher to set your audio level.</p></div>`;
      return;
    }

    if (!catalogSubjects.some(s => s.name === selectedSubjectName)) {
      selectedSubjectName = catalogSubjects[0].name;
    }
    const activeSub = catalogSubjects.find(s => s.name === selectedSubjectName) || catalogSubjects[0];
    if (!activeSub.levels.some(l => l.level === selectedLevel)) {
      // Pick assigned level first; if assigned has no files yet but another unlocked level does, still show assigned first
      const assigned = activeSub.levels.find(l => l.isAssigned) || activeSub.levels[0];
      selectedLevel = assigned?.level || '';
    }

    renderSubjectTabs();
    renderLevelChips();
    renderTracks();
    renderResumeCard();
  } catch (err) {
    console.error('Catalog error:', err);
    if (errBox) {
      errBox.textContent = `${t('errNetwork')} (${err.message})`;
      errBox.classList.remove('hidden');
    }
  } finally {
    loader?.classList.add('hidden');
  }
}

function renderSubjectTabs() {
  const wrap = document.getElementById('subjectTabs');
  wrap.innerHTML = catalogSubjects.map(s => `
    <button type="button" class="subj-tab ${s.name === selectedSubjectName ? 'active' : ''}" data-subj="${esc(s.name)}">
      <span>${s.name.includes('Chinese') ? '🀄' : '🔤'}</span>
      <span>${esc(s.name)}</span>
    </button>
  `).join('');

  wrap.querySelectorAll('.subj-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedSubjectName = btn.dataset.subj;
      const sub = catalogSubjects.find(s => s.name === selectedSubjectName);
      selectedLevel = (sub?.levels.find(l => l.isAssigned) || sub?.levels[0])?.level || '';
      selectedCdName = '';
      renderSubjectTabs();
      renderLevelChips();
      renderTracks();
    });
  });
}

function renderLevelChips() {
  const wrap = document.getElementById('levelChips');
  const hint = document.getElementById('levelSummaryHint');
  const sub = catalogSubjects.find(s => s.name === selectedSubjectName);
  if (!sub) return;

  if (hint) hint.textContent = `7A → ${sub.assignedLevel}`;
  wrap.innerHTML = sub.levels.map(lv => `
    <button type="button" class="lvl-chip ${lv.level === selectedLevel ? 'active' : ''} ${lv.available ? '' : 'unavailable'}" data-lvl="${esc(lv.level)}">
      ${lv.isAssigned ? '<span class="lvl-star">★</span>' : ''}
      <span>${esc(lv.level)}</span>
      ${lv.trackCount ? `<span class="lvl-count">${lv.trackCount}</span>` : ''}
    </button>
  `).join('');

  wrap.querySelectorAll('.lvl-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedLevel = btn.dataset.lvl;
      selectedCdName = '';
      renderLevelChips();
      renderTracks();
    });
  });
}

function prettifyTrack(tr) {
  // Detect worksheet range like "(A 1-50)" or "A 11-20" or "CHI7ACD101"
  const raw = tr.title || tr.filename || '';
  let badge = '';
  const wsMatch = raw.match(/\b([1-9]\d{0,2}\s*[-–]\s*[1-9]\d{0,2})\b/);
  if (wsMatch) badge = `WS ${wsMatch[1].replace(/\s+/g, '')}`;
  const cleanTitle = raw.replace(/^\d+\s*[-_.\s]+/, '').trim() || raw;
  return { displayTitle: cleanTitle, badge };
}

function renderTracks() {
  const sub = catalogSubjects.find(s => s.name === selectedSubjectName);
  const lvlObj = sub?.levels.find(l => l.level === selectedLevel);
  const cdWrap = document.getElementById('cdTabs');
  const listWrap = document.getElementById('tracksContainer');
  const q = (document.getElementById('trackSearchInput')?.value || '').trim().toLowerCase();

  if (!lvlObj || !lvlObj.available || !lvlObj.groups?.length) {
    cdWrap.classList.add('hidden');
    listWrap.innerHTML = `
      <div class="empty-state">
        <span>🎧</span>
        <strong>${esc(t('noAudioYetTitle'))}</strong>
        <p>${esc(t('noAudioYetDesc', { lvl: selectedLevel || '—' }))}</p>
      </div>`;
    return;
  }

  const namedGroups = lvlObj.groups.filter(g => g.name);
  if (namedGroups.length > 0) {
    cdWrap.classList.remove('hidden');
    if (!selectedCdName || !lvlObj.groups.some(g => g.name === selectedCdName)) {
      selectedCdName = lvlObj.groups[0].name;
    }
    cdWrap.innerHTML = lvlObj.groups.map(g => `
      <button type="button" class="cd-pill ${g.name === selectedCdName ? 'active' : ''}" data-cd="${esc(g.name)}">
        💿 ${esc(g.name || 'All')} (${g.tracks.length})
      </button>
    `).join('');
    cdWrap.querySelectorAll('.cd-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedCdName = btn.dataset.cd;
        renderTracks();
      });
    });
  } else {
    cdWrap.classList.add('hidden');
    selectedCdName = '';
  }

  const activeGroup = lvlObj.groups.find(g => g.name === selectedCdName) || lvlObj.groups[0];
  let tracks = (activeGroup?.tracks || []).map(tr => ({
    ...tr,
    subject: sub.name,
    level: lvlObj.level,
    groupName: activeGroup.name || '',
  }));

  if (q) {
    tracks = tracks.filter(tr => (tr.title + ' ' + tr.filename).toLowerCase().includes(q));
  }

  if (!tracks.length) {
    listWrap.innerHTML = `
      <div class="empty-state">
        <span>🔍</span>
        <strong>${esc(t('noMatchTitle'))}</strong>
        <p>${esc(t('noMatchDesc'))}</p>
      </div>`;
    return;
  }

  listWrap.innerHTML = tracks.map((tr, idx) => {
    const isPlaying = currentTrack && currentTrack.id === tr.id;
    const isDone = !!progressData.completed?.[tr.id];
    const { displayTitle, badge } = prettifyTrack(tr);
    return `
      <button type="button" class="track-card ${isPlaying ? 'playing' : ''} ${isDone ? 'done' : ''}" data-idx="${idx}">
        <div class="track-num">
          ${isPlaying
            ? '<span class="eq-bars"><i></i><i></i><i></i></span>'
            : (isDone ? '✓' : String(tr.index).padStart(2, '0'))}
        </div>
        <div class="track-info">
          <div class="track-title">${esc(displayTitle)}</div>
          <div class="track-sub">
            ${badge ? `<span class="ws-badge">${esc(badge)}</span>` : ''}
            ${tr.groupName ? `<span>${esc(tr.groupName)}</span>` : ''}
            <span>#${String(tr.index).padStart(2, '0')}</span>
            ${isDone ? `<span class="done-badge">✓ Done</span>` : ''}
          </div>
        </div>
      </button>
    `;
  }).join('');

  listWrap.querySelectorAll('.track-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      currentQueue = tracks;
      playTrackAt(idx, 0, true);
    });
  });
}

// ------------------------------------------------------------
// Audio Player, Speed, Repeat, A-B Loop & Media Session
// ------------------------------------------------------------
function clearABLoop() {
  abPointA = null;
  abPointB = null;
  updatePlayerModeButtons();
}

function updatePlayerModeButtons() {
  const speedBtn = document.getElementById('speedBtn');
  const repeatBtn = document.getElementById('repeatBtn');
  const abBtn = document.getElementById('abLoopBtn');
  const abStat = document.getElementById('abStatusText');

  if (speedBtn) {
    const sp = SPEEDS[speedIdx];
    speedBtn.textContent = `⚡ ${sp.toFixed(sp % 1 === 0 ? 1 : 2)}×`;
    speedBtn.classList.toggle('active', sp !== 1.0);
  }
  if (repeatBtn) {
    const mode = REPEAT_MODES[repeatIdx];
    repeatBtn.textContent = mode === 'one' ? t('repeatOne') : (mode === 'off' ? t('repeatOff') : t('repeatAuto'));
    repeatBtn.classList.toggle('active', mode === 'one');
  }
  if (abBtn) {
    if (abPointA !== null && abPointB !== null) {
      abBtn.textContent = t('abActive');
      abBtn.classList.add('active');
      if (abStat) {
        abStat.textContent = t('abHintLoop', { a: fmtTime(abPointA), b: fmtTime(abPointB) });
        abStat.classList.remove('hidden');
      }
    } else if (abPointA !== null) {
      abBtn.textContent = t('abSetA');
      abBtn.classList.add('active');
      if (abStat) {
        abStat.textContent = t('abHintA', { a: fmtTime(abPointA) });
        abStat.classList.remove('hidden');
      }
    } else {
      abBtn.textContent = t('abIdle');
      abBtn.classList.remove('active');
      abStat?.classList.add('hidden');
    }
  }
}

function syncPlayPauseUI() {
  const playing = !audioEl.paused && !audioEl.ended;
  const icon = playing ? '⏸' : '▶';
  const miniBtn = document.getElementById('miniPlayBtn');
  const mainBtn = document.getElementById('playPauseBtn');
  const ring = document.getElementById('artRing');
  if (miniBtn) miniBtn.textContent = icon;
  if (mainBtn) mainBtn.textContent = icon;
  ring?.classList.toggle('spinning', playing);
}

function playTrackAt(idx, startSec = 0, autoPlay = true) {
  if (idx < 0 || idx >= currentQueue.length) return;
  flushListenSeconds();
  clearABLoop();
  currentTrackIndex = idx;
  currentTrack = currentQueue[idx];
  markedCompletedForTrackId = '';

  const { displayTitle } = prettifyTrack(currentTrack);
  const subMeta = `${currentTrack.subject} · Level ${currentTrack.level}${currentTrack.groupName ? ' · ' + currentTrack.groupName : ''}`;

  document.getElementById('miniTitle').textContent = displayTitle;
  document.getElementById('miniSub').textContent = subMeta;
  document.getElementById('sheetTitle').textContent = displayTitle;
  document.getElementById('sheetSub').textContent = currentTrack.groupName || `Track ${currentTrack.index}`;
  document.getElementById('sheetSubjectBadge').textContent = currentTrack.subject;
  document.getElementById('sheetLevelBadge').textContent = `Level ${currentTrack.level}`;
  document.getElementById('miniPlayer').classList.remove('hidden');

  audioEl.src = currentTrack.url;
  audioEl.playbackRate = SPEEDS[speedIdx];
  lastTimeUpdateSec = startSec;

  const onLoaded = () => {
    if (startSec > 0 && Number.isFinite(audioEl.duration) && startSec < audioEl.duration - 2) {
      audioEl.currentTime = startSec;
    }
    audioEl.removeEventListener('loadedmetadata', onLoaded);
  };
  audioEl.addEventListener('loadedmetadata', onLoaded);

  if (autoPlay) {
    audioEl.play().catch(err => console.warn('Autoplay note:', err));
  }

  // Update lock-screen Media Session controls
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: displayTitle,
        artist: `${currentTrack.subject} — Level ${currentTrack.level}`,
        album: 'Kumon Audio Portal',
      });
      navigator.mediaSession.setActionHandler('play', () => audioEl.play());
      navigator.mediaSession.setActionHandler('pause', () => audioEl.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => playTrackAt(currentTrackIndex - 1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playTrackAt(currentTrackIndex + 1));
      navigator.mediaSession.setActionHandler('seekbackward', () => { audioEl.currentTime = Math.max(0, audioEl.currentTime - 5); });
      navigator.mediaSession.setActionHandler('seekforward', () => { audioEl.currentTime = Math.min(audioEl.duration || 0, audioEl.currentTime + 5); });
    } catch {}
  }

  renderTracks();
  saveLastPlayed(currentTrack, startSec);
}

// ------------------------------------------------------------
// Progress, Streaks & Resume Persistence (Firebase RTDB)
// ------------------------------------------------------------
async function loadProgress(sid) {
  try {
    const snap = await get(ref(db, `publicAudioProgress/${sid}`));
    progressData = snap.exists()
      ? { completed: {}, dailySeconds: {}, streak: { current: 0, best: 0, lastDate: '' }, lastPlayed: null, ...snap.val() }
      : { completed: {}, dailySeconds: {}, streak: { current: 0, best: 0, lastDate: '' }, lastPlayed: null };
  } catch (err) {
    console.warn('Progress load skipped:', err);
  }
  renderStatsUI();
}

function renderStatsUI() {
  const streak = Number(progressData.streak?.current || 0);
  const todaySec = Number(progressData.dailySeconds?.[todayStr()] || 0);
  const doneCount = Object.keys(progressData.completed || {}).length;
  document.getElementById('statStreak').textContent = `🔥 ${streak}`;
  document.getElementById('statTodayMin').textContent = `${Math.round(todaySec / 60)}m`;
  document.getElementById('statCompleted').textContent = doneCount;
}

function renderResumeCard() {
  const card = document.getElementById('resumeCard');
  const lp = progressData.lastPlayed;
  if (!lp || !lp.trackId || !catalogSubjects.length) {
    card?.classList.add('hidden');
    return;
  }
  // Find matching track in live catalog (so URL has fresh signed ticket!)
  let foundQueue = null;
  let foundIdx = -1;
  for (const s of catalogSubjects) {
    for (const lv of s.levels) {
      for (const g of (lv.groups || [])) {
        const i = (g.tracks || []).findIndex(tr => tr.id === lp.trackId);
        if (i >= 0) {
          foundQueue = g.tracks.map(tr => ({ ...tr, subject: s.name, level: lv.level, groupName: g.name || '' }));
          foundIdx = i;
          break;
        }
      }
      if (foundIdx >= 0) break;
    }
    if (foundIdx >= 0) break;
  }
  if (foundIdx < 0) {
    card?.classList.add('hidden');
    return;
  }

  const tr = foundQueue[foundIdx];
  const { displayTitle } = prettifyTrack(tr);
  document.getElementById('resumeTitle').textContent = displayTitle;
  document.getElementById('resumeMeta').textContent = `${tr.subject} · Level ${tr.level}${lp.positionSec > 3 ? ' · ' + fmtTime(lp.positionSec) : ''}`;
  card.classList.remove('hidden');

  const btn = document.getElementById('resumePlayBtn');
  btn.onclick = () => {
    selectedSubjectName = tr.subject;
    selectedLevel = tr.level;
    selectedCdName = tr.groupName || '';
    renderSubjectTabs();
    renderLevelChips();
    currentQueue = foundQueue;
    playTrackAt(foundIdx, Number(lp.positionSec || 0), true);
  };
}

function touchLoginTimestamp(sid) {
  update(ref(db, `publicAudioProgress/${sid}`), {
    lastLoginAt: new Date().toISOString(),
  }).catch(() => {});
}

function saveLastPlayed(tr, posSec) {
  if (!activeStudentId || !tr) return;
  const payload = {
    trackId: tr.id,
    subject: tr.subject,
    level: tr.level,
    groupName: tr.groupName || '',
    title: tr.title,
    positionSec: Math.floor(posSec || 0),
    at: new Date().toISOString(),
  };
  progressData.lastPlayed = payload;
  update(ref(db, `publicAudioProgress/${activeStudentId}`), { lastPlayed: payload }).catch(() => {});
}

function flushListenSeconds() {
  if (!activeStudentId || pendingListenSec < 5) return;
  const add = Math.round(pendingListenSec);
  pendingListenSec = 0;
  const day = todayStr();
  const prev = Number(progressData.dailySeconds?.[day] || 0);
  const nextSec = prev + add;
  if (!progressData.dailySeconds) progressData.dailySeconds = {};
  progressData.dailySeconds[day] = nextSec;

  // Update streak
  const st = progressData.streak || { current: 0, best: 0, lastDate: '' };
  if (st.lastDate !== day) {
    const yest = new Date(Date.now() - 86400000);
    const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
    st.current = (st.lastDate === yestStr) ? (Number(st.current || 0) + 1) : 1;
    st.best = Math.max(Number(st.best || 0), st.current);
    st.lastDate = day;
    progressData.streak = st;
  }

  renderStatsUI();
  const updates = {};
  updates[`publicAudioProgress/${activeStudentId}/dailySeconds/${day}`] = nextSec;
  updates[`publicAudioProgress/${activeStudentId}/streak`] = st;
  if (currentTrack) {
    updates[`publicAudioProgress/${activeStudentId}/lastPlayed/positionSec`] = Math.floor(audioEl.currentTime || 0);
    updates[`publicAudioProgress/${activeStudentId}/lastPlayed/at`] = new Date().toISOString();
  }
  update(ref(db), updates).catch(() => {});
}

function markTrackCompleted(tr) {
  if (!activeStudentId || !tr || markedCompletedForTrackId === tr.id) return;
  markedCompletedForTrackId = tr.id;
  if (!progressData.completed) progressData.completed = {};
  const prevCount = Number(progressData.completed[tr.id]?.count || 0);
  const entry = {
    subject: tr.subject,
    level: tr.level,
    title: tr.title,
    count: prevCount + 1,
    lastAt: new Date().toISOString(),
  };
  progressData.completed[tr.id] = entry;
  renderStatsUI();
  renderTracks();
  if (prevCount === 0) showToast(t('completedToast'));
  update(ref(db, `publicAudioProgress/${activeStudentId}/completed/${tr.id}`), entry).catch(() => {});
}

// ------------------------------------------------------------
// Audio Element Events
// ------------------------------------------------------------
audioEl.addEventListener('play', () => {
  lastTimeUpdateSec = audioEl.currentTime || 0;
  syncPlayPauseUI();
});
audioEl.addEventListener('pause', () => {
  syncPlayPauseUI();
  flushListenSeconds();
});
audioEl.addEventListener('timeupdate', () => {
  const cur = audioEl.currentTime || 0;
  const dur = audioEl.duration || 0;

  // Enforce A-B loop!
  if (abPointA !== null && abPointB !== null && cur >= abPointB) {
    audioEl.currentTime = abPointA;
    return;
  }

  if (!audioEl.paused) {
    const delta = cur - lastTimeUpdateSec;
    if (delta > 0 && delta < 3) pendingListenSec += delta;
    lastTimeUpdateSec = cur;
    if (pendingListenSec >= 15) flushListenSeconds();
  }

  if (dur > 0) {
    const pct = Math.min(100, (cur / dur) * 100);
    document.getElementById('miniProgressBar').style.width = `${pct}%`;
    const slider = document.getElementById('seekSlider');
    if (slider && !slider._dragging) {
      slider.max = dur;
      slider.value = cur;
    }
    document.getElementById('curTimeText').textContent = fmtTime(cur);
    document.getElementById('durTimeText').textContent = fmtTime(dur);

    if (pct >= 85 && currentTrack) {
      markTrackCompleted(currentTrack);
    }
  }
});

audioEl.addEventListener('ended', () => {
  if (currentTrack) markTrackCompleted(currentTrack);
  flushListenSeconds();
  const mode = REPEAT_MODES[repeatIdx];
  if (mode === 'one') {
    audioEl.currentTime = 0;
    audioEl.play().catch(() => {});
  } else if (mode === 'auto' && currentTrackIndex + 1 < currentQueue.length) {
    playTrackAt(currentTrackIndex + 1, 0, true);
  } else {
    syncPlayPauseUI();
  }
});

// ------------------------------------------------------------
// Wire UI Events
// ------------------------------------------------------------
document.querySelectorAll('.lang-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    lang = btn.dataset.lang;
    localStorage.setItem(LANG_KEY, lang);
    applyLanguage();
  });
});

document.getElementById('togglePinVis')?.addEventListener('click', () => {
  const input = document.getElementById('loginPin');
  const btn = document.getElementById('togglePinVis');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.textContent = show ? '🙈' : '👁️';
});

document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('loginSubmitBtn');
  errEl.classList.add('hidden');

  const email = normalizeEmail(document.getElementById('loginEmail').value);
  const pin = document.getElementById('loginPin').value.trim();
  const remember = !!document.getElementById('rememberMe').checked;

  if (!isValidEmail(email)) {
    errEl.textContent = t('errInvalidEmail');
    errEl.classList.remove('hidden');
    return;
  }
  if (pin.length < 4) {
    errEl.textContent = t('errShortPin');
    errEl.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  try {
    const key = await computeAudioLoginKey(email, pin);
    await loginWithKey(key, '', remember);
  } catch (err) {
    const rawMsg = String(err?.message || '');
    if (/permission.?denied/i.test(rawMsg)) {
      errEl.textContent = 'Database access not enabled yet (Permission denied on publicAudioLogin). Admin: please publish the publicAudioLogin rules in Firebase Console → Realtime Database → Rules.';
    } else {
      errEl.textContent = rawMsg || t('errNetwork');
    }
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('logoutBtn')?.addEventListener('click', logoutStudent);
document.getElementById('pickerLogoutBtn')?.addEventListener('click', logoutStudent);
document.getElementById('switchProfileBtn')?.addEventListener('click', () => {
  flushListenSeconds();
  audioEl.pause();
  renderSiblingPicker(!!localStorage.getItem(SESSION_KEY));
});

const searchInput = document.getElementById('trackSearchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
searchInput?.addEventListener('input', () => {
  clearSearchBtn?.classList.toggle('hidden', !searchInput.value);
  renderTracks();
});
clearSearchBtn?.addEventListener('click', () => {
  searchInput.value = '';
  clearSearchBtn.classList.add('hidden');
  renderTracks();
});

// Mini & Full Player controls
const togglePlay = () => {
  if (!audioEl.src) return;
  if (audioEl.paused) audioEl.play().catch(() => {});
  else audioEl.pause();
};
document.getElementById('miniPlayBtn')?.addEventListener('click', togglePlay);
document.getElementById('playPauseBtn')?.addEventListener('click', togglePlay);
document.getElementById('miniRewBtn')?.addEventListener('click', () => { audioEl.currentTime = Math.max(0, (audioEl.currentTime || 0) - 5); });
document.getElementById('rew5Btn')?.addEventListener('click', () => { audioEl.currentTime = Math.max(0, (audioEl.currentTime || 0) - 5); });
document.getElementById('fwd5Btn')?.addEventListener('click', () => { audioEl.currentTime = Math.min(audioEl.duration || 0, (audioEl.currentTime || 0) + 5); });
document.getElementById('prevTrackBtn')?.addEventListener('click', () => playTrackAt(currentTrackIndex - 1));
document.getElementById('nextTrackBtn')?.addEventListener('click', () => playTrackAt(currentTrackIndex + 1));

const openSheet = () => document.getElementById('playerSheet')?.classList.remove('hidden');
const closeSheet = () => document.getElementById('playerSheet')?.classList.add('hidden');
document.getElementById('miniExpandArea')?.addEventListener('click', openSheet);
document.getElementById('miniExpandBtn')?.addEventListener('click', openSheet);
document.getElementById('sheetCloseBtn')?.addEventListener('click', closeSheet);

const seekSlider = document.getElementById('seekSlider');
seekSlider?.addEventListener('pointerdown', () => { seekSlider._dragging = true; });
seekSlider?.addEventListener('pointerup', () => { seekSlider._dragging = false; });
seekSlider?.addEventListener('input', () => {
  audioEl.currentTime = Number(seekSlider.value);
  document.getElementById('curTimeText').textContent = fmtTime(audioEl.currentTime);
});

document.getElementById('speedBtn')?.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  audioEl.playbackRate = SPEEDS[speedIdx];
  updatePlayerModeButtons();
});

document.getElementById('repeatBtn')?.addEventListener('click', () => {
  repeatIdx = (repeatIdx + 1) % REPEAT_MODES.length;
  updatePlayerModeButtons();
});

document.getElementById('abLoopBtn')?.addEventListener('click', () => {
  const cur = audioEl.currentTime || 0;
  if (abPointA === null) {
    abPointA = cur;
    abPointB = null;
  } else if (abPointB === null) {
    if (cur > abPointA + 0.5) {
      abPointB = cur;
      audioEl.currentTime = abPointA;
    } else {
      abPointA = null;
    }
  } else {
    abPointA = null;
    abPointB = null;
  }
  updatePlayerModeButtons();
});

window.addEventListener('pagehide', flushListenSeconds);

// ------------------------------------------------------------
// Boot — restore saved session if available
// ------------------------------------------------------------
applyLanguage();
(async function boot() {
  const saved = loadSavedSession();
  if (saved?.key) {
    try {
      await loginWithKey(saved.key, saved.sid || '', !!localStorage.getItem(SESSION_KEY));
      return;
    } catch {
      clearSession();
    }
  }
  showView('loginView');
})();
