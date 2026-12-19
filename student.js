// ============================================================
// 🎓 KUMON STUDENT PORTAL — Home, Start-to-Now Progress & Audio PWA
//    Standalone public portal (separate Firebase app instance)
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  DEFAULT_AUDIO_API_URL,
  ALL_ACADEMIC_SUBJECTS,
  getAudioApiUrl,
  computeAudioLoginKey,
  normalizeEmail,
  isValidEmail,
  normalizeAudioLevel,
  parseKumonLevelAndWS,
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
    appTitle: 'My Kumon',
    loginSub: 'Track your learning journey & listen to audio exercises',
    emailLabel: 'Registered Email',
    emailPlaceholder: 'parent@example.com',
    pinLabel: 'Password (Last 4 Digits of Phone)',
    pinPlaceholder: 'e.g. 1234',
    pinHint: "Last 4 digits of Mom's phone (or Dad's if Mom has none).",
    rememberMe: 'Keep me signed in on this device',
    signInBtn: 'Sign In',
    noEmailHelp: 'No email registered yet? Please contact your Kumon centre to add your email.',
    whoPracticing: 'Who is studying today?',
    chooseProfile: 'Tap your name to open your portal',
    signOut: 'Sign Out',
    switchChild: '👥 Switch',
    navHome: 'Home',
    navProgress: 'Progress',
    navAudio: 'Audio',
    welcomeBack: 'Welcome back',
    subjectsEnrolled: 'Subjects',
    levelsClimbed: 'Levels Climbed',
    audioStreak: 'Audio Streak',
    mySubjects: 'Enrolled Subjects',
    studentDetails: 'Student Details',
    viewProgressBtn: '📈 View Progress',
    listenAudioBtn: '🎧 Listen Audio',
    levelJourney: 'Kumon Level Journey',
    progressChartTitle: 'Level-by-Level Progress',
    tapPointHint: 'Tap any level bar to see details. Swipe horizontally to see all levels.',
    adminLoginLink: 'Teacher / Staff Sign In',
    monthlyTimeline: 'Monthly Milestones',
    noProgressTitle: 'Progress history syncing soon',
    noProgressDesc: 'Your Kumon centre will sync your monthly progress records shortly.',
    startedAt: 'Started At',
    currentLevel: 'Current Level',
    levelUp: '⬆ Level Up!',
    startedBadge: '🚀 Started',
    streakLabel: 'Day Streak',
    todayLabel: 'Today',
    doneLabel: 'Completed',
    continueListening: 'CONTINUE LISTENING',
    selectLevel: 'Unlocked Audio Levels',
    searchTracks: 'Jump to track or worksheet (e.g. 01, 51-60, Story)…',
    loadingTracks: 'Loading your audio tracks…',
    errInvalidEmail: 'Please enter a valid email address.',
    errShortPin: 'Please enter your 4-digit password (last 4 digits of phone).',
    errNotFound: 'Account not found. Check your email & phone last 4 digits, or ask your Kumon centre to activate your account.',
    errDisabled: 'Your Student Portal access is currently paused. Please contact your Kumon centre.',
    errNetwork: 'Could not reach the server. Please check your internet connection.',
    noAudioYetTitle: 'Audio tracks coming soon',
    noAudioYetDesc: 'No audio files have been uploaded for Level {lvl} yet. Please check another level or ask your teacher.',
    noAudioAssignedTitle: 'Audio exercises for English & Chinese',
    noAudioAssignedDesc: 'Audio listening tracks are available for English (EFL/ERP) and Chinese students once assigned by your teacher.',
    noMatchTitle: 'No matching tracks',
    noMatchDesc: 'Try clearing your search filter.',
    levelsUpdatedToast: '🎉 Your portal was just updated in real time!',
    completedToast: '✅ Track completed!',
    repeatAuto: '➡️ Auto-Next',
    repeatOne: '🔂 Repeat 1',
    repeatOff: '⏹️ Stop After',
    abIdle: '🔁 A–B Loop',
    abSetA: '🅰️ Point A Set',
    abActive: '🔁 Looping A–B',
    abHintA: 'Point A set at {a} — tap A–B Loop again to set Point B',
    abHintLoop: 'Looping between {a} and {b} — tap again to clear',
    lblName: 'Full Name',
    lblNickname: 'Nickname',
    lblStudentNo: 'Student No.',
    lblGrade: 'Grade',
    lblSchool: 'School',
    lblCenter: 'Centre',
  },
  'zh-TW': {
    appTitle: 'My Kumon 公文學生專區',
    loginSub: '查看學習進度歷程，隨時收聽公文音頻練習',
    emailLabel: '登記電郵',
    emailPlaceholder: 'parent@example.com',
    pinLabel: '密碼（電話號碼後 4 位）',
    pinPlaceholder: '例如 1234',
    pinHint: '預設為媽媽電話後 4 位（若無則為爸爸電話後 4 位）。',
    rememberMe: '在此裝置保持登入',
    signInBtn: '登入',
    noEmailHelp: '尚未登記電郵？請聯絡您的公文中心補填電郵，暫無其他登入方式。',
    whoPracticing: '今天是哪位同學登入？',
    chooseProfile: '點擊名字進入專屬學習專區',
    signOut: '登出',
    switchChild: '👥 切換',
    navHome: '首頁',
    navProgress: '進度',
    navAudio: '音頻',
    welcomeBack: '歡迎回來',
    subjectsEnrolled: '修讀科目',
    levelsClimbed: '累計進階',
    audioStreak: '連續聽音',
    mySubjects: '修讀科目',
    studentDetails: '學生資料',
    viewProgressBtn: '📈 查看進度',
    listenAudioBtn: '🎧 收聽音頻',
    levelJourney: '公文級別歷程',
    progressChartTitle: '逐級進階圖表（每級進度）',
    tapPointHint: '點擊任何級別長條查看詳情，左右滑動可瀏覽所有級別。',
    adminLoginLink: '老師 / 職員登入',
    monthlyTimeline: '每月進度紀錄',
    noProgressTitle: '進度紀錄同步中',
    noProgressDesc: '公文中心稍後將同步您的每月學習進度。',
    startedAt: '起步級別',
    currentLevel: '現時級別',
    levelUp: '⬆ 升級！',
    startedBadge: '🚀 開始修讀',
    streakLabel: '連續天數',
    todayLabel: '今日練習',
    doneLabel: '已完成',
    continueListening: '繼續上次收聽',
    selectLevel: '已開放音頻級別',
    searchTracks: '搜尋音軌或頁數（例如 01、51-60、Story）…',
    loadingTracks: '正在載入您的音頻曲目…',
    errInvalidEmail: '請輸入有效的電郵地址。',
    errShortPin: '請輸入 4 位密碼（電話號碼後 4 位）。',
    errNotFound: '找不到帳號。請檢查電郵及電話後 4 位，或請中心協助啟用帳號。',
    errDisabled: '此學生專區帳號目前暫停使用，請聯絡公文中心。',
    errNetwork: '無法連線到伺服器，請檢查網絡連線。',
    noAudioYetTitle: '此級別音頻即將上線',
    noAudioYetDesc: '級別 {lvl} 暫未上載音頻檔案，您可先複習其他已開放級別或向老師查詢。',
    noAudioAssignedTitle: '英文及中文音頻練習',
    noAudioAssignedDesc: '音頻練習適用於英文（EFL/ERP）及中文學生，由老師設定後即可收聽。',
    noMatchTitle: '找不到相符音軌',
    noMatchDesc: '請嘗試清除搜尋關鍵字。',
    levelsUpdatedToast: '🎉 您的學習資料已即時更新！',
    completedToast: '✅ 已完成此曲目！',
    repeatAuto: '➡️ 自動下一首',
    repeatOne: '🔂 單曲循環',
    repeatOff: '⏹️ 播完停止',
    abIdle: '🔁 A–B 複讀',
    abSetA: '🅰️ 已設起點 A',
    abActive: '🔁 A–B 複讀中',
    abHintA: '已設起點 A（{a}）— 再點一次設定終點 B',
    abHintLoop: '正在循環播放 {a} 至 {b} — 再點一次取消',
    lblName: '中文姓名',
    lblNickname: '英文名 / 暱稱',
    lblStudentNo: '學生編號',
    lblGrade: '年級',
    lblSchool: '學校',
    lblCenter: '中心',
  },
  'zh-CN': {
    appTitle: 'My Kumon 公文学生专区',
    loginSub: '查看学习进度历程，随时收听公文音频练习',
    emailLabel: '登记邮箱',
    emailPlaceholder: 'parent@example.com',
    pinLabel: '密码（电话号码后 4 位）',
    pinPlaceholder: '例如 1234',
    pinHint: '默认为妈妈电话后 4 位（若无则为爸爸电话后 4 位）。',
    rememberMe: '在此设备保持登录',
    signInBtn: '登录',
    noEmailHelp: '尚未登记邮箱？请联系您的公文中心补填邮箱，暂无其他登录方式。',
    whoPracticing: '今天是哪位同学登录？',
    chooseProfile: '点击名字进入专属学习专区',
    signOut: '退出登录',
    switchChild: '👥 切换',
    navHome: '首页',
    navProgress: '进度',
    navAudio: '音频',
    welcomeBack: '欢迎回来',
    subjectsEnrolled: '修读科目',
    levelsClimbed: '累计进阶',
    audioStreak: '连续听音',
    mySubjects: '修读科目',
    studentDetails: '学生资料',
    viewProgressBtn: '📈 查看进度',
    listenAudioBtn: '🎧 收听音频',
    levelJourney: '公文级别历程',
    progressChartTitle: '逐级进阶图表（每级进度）',
    tapPointHint: '点击任何级别长条查看详情，左右滑动可浏览所有级别。',
    adminLoginLink: '老师 / 职员登录',
    monthlyTimeline: '每月进度记录',
    noProgressTitle: '进度记录同步中',
    noProgressDesc: '公文中心稍后将同步您的每月学习进度。',
    startedAt: '起步级别',
    currentLevel: '现时级别',
    levelUp: '⬆ 升级！',
    startedBadge: '🚀 开始修读',
    streakLabel: '连续天数',
    todayLabel: '今日练习',
    doneLabel: '已完成',
    continueListening: '继续上次收听',
    selectLevel: '已开放音频级别',
    searchTracks: '搜索音轨或页数（例如 01、51-60、Story）…',
    loadingTracks: '正在加载您的音频曲目…',
    errInvalidEmail: '请输入有效的邮箱地址。',
    errShortPin: '请输入 4 位密码（电话号码后 4 位）。',
    errNotFound: '找不到账号。请检查邮箱及电话后 4 位，或请中心协助启用账号。',
    errDisabled: '此学生专区账号目前暂停使用，请联系公文中心。',
    errNetwork: '无法连接到服务器，请检查网络连接。',
    noAudioYetTitle: '此级别音频即将上线',
    noAudioYetDesc: '级别 {lvl} 暂未上传音频文件，您可先复习其他已开放级别或向老师咨询。',
    noAudioAssignedTitle: '英文及中文音频练习',
    noAudioAssignedDesc: '音频练习适用于英文（EFL/ERP）及中文学生，由老师设定后即可收听。',
    noMatchTitle: '找不到相符音轨',
    noMatchDesc: '请尝试清除搜索关键词。',
    levelsUpdatedToast: '🎉 您的学习资料已实时更新！',
    completedToast: '✅ 已完成此曲目！',
    repeatAuto: '➡️ 自动下一首',
    repeatOne: '🔂 单曲循环',
    repeatOff: '⏹️ 播完停止',
    abIdle: '🔁 A–B 复读',
    abSetA: '🅰️ 已设起点 A',
    abActive: '🔁 A–B 复读中',
    abHintA: '已设起点 A（{a}）— 再点一次设置终点 B',
    abHintLoop: '正在循环播放 {a} 至 {b} — 再点一次取消',
    lblName: '中文姓名',
    lblNickname: '英文名 / 昵称',
    lblStudentNo: '学生编号',
    lblGrade: '年级',
    lblSchool: '学校',
    lblCenter: '中心',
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
  if (activeStudent) {
    renderHomeTab();
    renderProgressTab();
  }
}

// ------------------------------------------------------------
// App State
// ------------------------------------------------------------
let apiUrl = DEFAULT_AUDIO_API_URL;
let loginKey = '';
let bucketStudents = {};
let activeStudentId = '';
let activeStudent = null;
let isAdminMode = false;
let adminUser = null;
let unsubscribeStudent = null;
let activePortalTab = 'home'; // 'home' | 'progress' | 'audio'

let selectedProgSubject = '';

let catalogSubjects = [];
let selectedSubjectName = '';
let selectedLevel = '';
let selectedCdName = '';

let progressData = { completed: {}, dailySeconds: {}, streak: { current: 0, best: 0, lastDate: '' }, lastPlayed: null };
let currentQueue = [];
let currentTrackIndex = -1;
let currentTrack = null;

let speedIdx = 2;
let repeatIdx = 0;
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

function fmtGrade(g) {
  if (!g) return '—';
  const s = String(g).trim().toUpperCase();
  if (/^K\d+$/.test(s)) return s;
  const n = parseInt(s, 10);
  if (!Number.isNaN(n) && n >= 1 && n <= 6) return `P${n} (Grade ${n})`;
  if (!Number.isNaN(n) && n >= 7 && n <= 12) return `F${n - 6} (Grade ${n})`;
  return g;
}

function fmtMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}/.test(ym)) return ym || '—';
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = parseInt(m, 10) - 1;
  return names[idx] ? `${names[idx]} ${y}` : ym;
}

function fmtDurationSince(startDate) {
  if (!startDate) return '';
  const ts = Date.parse(startDate.length === 7 ? `${startDate}-01` : startDate);
  if (Number.isNaN(ts)) return '';
  const months = Math.max(0, Math.floor((Date.now() - ts) / (30.44 * 86400000)));
  if (months < 1) return '< 1 mo';
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  if (yrs && rem) return `${yrs}y ${rem}m`;
  if (yrs) return `${yrs} yr${yrs > 1 ? 's' : ''}`;
  return `${rem} mo${rem > 1 ? 's' : ''}`;
}

function getAcademicSubjectsForStudent(stu) {
  let list = [];
  if (Array.isArray(stu?.academicSubjects) && stu.academicSubjects.length) {
    list = stu.academicSubjects;
  } else {
    const audioSubs = stu?.subjects || {};
    list = Object.entries(audioSubs).map(([name, info]) => ({
      name,
      status: 'current',
      startDate: '',
      startLevel: info?.level || '',
      startWS: 0,
      currentLevel: info?.level || '',
      currentWS: 0,
      timeslots: [],
      progress: [],
    }));
  }

  // Re-parse any embedded WS strings (e.g. "M200", "M180", "3A150") cleanly on the fly
  // so even previously synced records immediately display the true Level & WS!
  return list.map(sub => {
    const cleanProg = (Array.isArray(sub.progress) ? sub.progress : Object.values(sub.progress || {}))
      .filter(p => p && p.month && p.currLevel)
      .map(p => {
        const parsed = parseKumonLevelAndWS(sub.name, p.currLevel, p.currWS);
        return { month: String(p.month).trim(), currLevel: parsed.level, currWS: parsed.ws };
      })
      .sort((a, b) => a.month.localeCompare(b.month));

    const latestProg = cleanProg.length ? cleanProg[cleanProg.length - 1] : null;
    const firstProg = cleanProg.length ? cleanProg[0] : null;
    const parsedStart = parseKumonLevelAndWS(sub.name, sub.startLevel || firstProg?.currLevel || sub.currentLevel || '', sub.startWS);
    const parsedCurr = parseKumonLevelAndWS(sub.name, sub.currentLevel || latestProg?.currLevel || sub.startLevel || '', sub.currentWS);

    // If latest monthly milestone is ahead of stored currentLevel (or same level with newer WS), use latest!
    let finalCurrLevel = parsedCurr.level || latestProg?.currLevel || parsedStart.level;
    let finalCurrWS = parsedCurr.ws;
    if (latestProg?.currLevel) {
      const cIdx = levelIndexFor(sub.name, finalCurrLevel);
      const lIdx = levelIndexFor(sub.name, latestProg.currLevel);
      if (lIdx > cIdx || (lIdx === cIdx && latestProg.currWS > 0)) {
        finalCurrLevel = latestProg.currLevel;
        finalCurrWS = latestProg.currWS || finalCurrWS;
      }
    }

    return {
      ...sub,
      startLevel: parsedStart.level,
      startWS: parsedStart.ws,
      currentLevel: finalCurrLevel,
      currentWS: finalCurrWS,
      progress: cleanProg,
    };
  });
}

function levelIndexFor(subjectName, level) {
  const cfg = ALL_ACADEMIC_SUBJECTS[subjectName];
  if (!cfg || !level) return -1;
  const norm = normalizeAudioLevel(subjectName, level);
  return cfg.levels.findIndex(l => l.toLowerCase() === norm.toLowerCase());
}

function levelsGained(sub) {
  const sIdx = levelIndexFor(sub.name, sub.startLevel);
  const cIdx = levelIndexFor(sub.name, sub.currentLevel);
  if (sIdx < 0 || cIdx < 0) return 0;
  return Math.max(0, cIdx - sIdx);
}

function showView(id) {
  ['loginView', 'pickerView', 'appView'].forEach(v => {
    document.getElementById(v)?.classList.toggle('hidden', v !== id);
  });
}

function switchPortalTab(tab) {
  activePortalTab = tab;
  document.querySelectorAll('.bnav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('tabHome')?.classList.toggle('active', tab === 'home');
  document.getElementById('tabProgress')?.classList.toggle('active', tab === 'progress');
  document.getElementById('tabAudio')?.classList.toggle('active', tab === 'audio');
  window.scrollTo({ top: 0, behavior: 'instant' });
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

  saveSession(key, '', remember);
  renderSiblingPicker(remember);
}

function renderSiblingPicker(remember = true) {
  showView('pickerView');
  const grid = document.getElementById('pickerGrid');
  grid.innerHTML = Object.entries(bucketStudents).map(([sid, stu]) => {
    const initial = (stu.nickname || stu.nameCn || stu.displayName || 'S').trim().charAt(0).toUpperCase();
    const subs = getAcademicSubjectsForStudent(stu).filter(s => s.status === 'current');
    const badges = subs.map(s =>
      `<span class="picker-badge">${esc(s.name)}${s.currentLevel ? ' · ' + esc(s.currentLevel) : ''}</span>`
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
  document.getElementById('studentCenterDisplay').textContent = activeStudent.centerName || t('appTitle');
  document.getElementById('studentAvatar').textContent = (activeStudent.nickname || name).trim().charAt(0).toUpperCase();
  document.getElementById('switchProfileBtn').classList.toggle('hidden', Object.keys(bucketStudents).length <= 1);

  selectedProgSubject = '';
  switchPortalTab('home');

  await loadProgress(sid);
  touchLoginTimestamp(sid);

  renderHomeTab();
  renderProgressTab();
  await fetchCatalog(false);

  // Live real-time listener for both academic progress AND audio level updates!
  let prevAudioSig = JSON.stringify(activeStudent.subjects || {});
  let prevAcademicSig = JSON.stringify({ p: activeStudent.profile || {}, a: activeStudent.academicSubjects || [] });
  unsubscribeStudent = onValue(ref(db, `publicAudioLogin/${loginKey}/students/${sid}`), async (snap) => {
    if (!snap.exists() || !snap.val()?.enabled) {
      showToast(t('errDisabled'));
      logoutStudent();
      return;
    }
    const updated = snap.val();
    const nextAudioSig = JSON.stringify(updated.subjects || {});
    const nextAcademicSig = JSON.stringify({ p: updated.profile || {}, a: updated.academicSubjects || [] });
    activeStudent = updated;
    bucketStudents[sid] = updated;

    if (nextAcademicSig !== prevAcademicSig) {
      prevAcademicSig = nextAcademicSig;
      renderHomeTab();
      renderProgressTab();
      showToast(t('levelsUpdatedToast'));
    }
    if (nextAudioSig !== prevAudioSig) {
      prevAudioSig = nextAudioSig;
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
  if (isAdminMode) {
    signOut(auth).catch(() => {});
  }
  isAdminMode = false;
  adminUser = null;
  loginKey = '';
  bucketStudents = {};
  activeStudentId = '';
  activeStudent = null;
  catalogSubjects = [];
  currentTrack = null;
  document.getElementById('adminAudioBanner')?.classList.add('hidden');
  document.getElementById('audioStatsStrip')?.classList.remove('hidden');
  document.getElementById('bottomNav')?.classList.remove('hidden');
  document.getElementById('miniPlayer')?.classList.add('hidden');
  document.getElementById('playerSheet')?.classList.add('hidden');
  showView('loginView');
}

// ------------------------------------------------------------
// Teacher / Staff Mode (Any Verified Firebase User → All Audio + AT/DT)
// ------------------------------------------------------------
async function verifyAdminFirebaseUser(user) {
  if (!user || user.isAnonymous) return false;
  if (normalizeEmail(user.email) === 'kumonchamps@gmail.com') return true;
  try {
    const snap = await get(ref(db, `users/${user.uid}`));
    if (snap.exists()) {
      const u = snap.val() || {};
      // Allow any verified teacher/staff user present in Firebase `users`
      if (u.isVerified !== false) return true;
    }
  } catch (err) {
    console.warn('Staff user check:', err);
  }
  return false;
}

async function enterAdminMode(user) {
  if (unsubscribeStudent) { unsubscribeStudent(); unsubscribeStudent = null; }
  isAdminMode = true;
  adminUser = user;
  activeStudentId = '';
  activeStudent = null;
  apiUrl = await getAudioApiUrl(db);

  let staffDisplay = user.displayName || user.email || 'Kumon Staff';
  try {
    const snap = await get(ref(db, `users/${user.uid}`));
    if (snap.exists()) {
      const u = snap.val() || {};
      staffDisplay = u.englishName || u.chineseName || staffDisplay;
    }
  } catch {}

  showView('appView');
  document.getElementById('studentNameDisplay').textContent = staffDisplay;
  document.getElementById('studentCenterDisplay').textContent = user.email || 'Teacher / Staff Audio';
  document.getElementById('studentAvatar').textContent = staffDisplay.trim().charAt(0).toUpperCase() || 'T';
  document.getElementById('switchProfileBtn')?.classList.add('hidden');

  // Show Full Audio Library directly
  document.getElementById('bottomNav')?.classList.add('hidden');
  document.getElementById('audioStatsStrip')?.classList.add('hidden');
  document.getElementById('resumeCard')?.classList.add('hidden');
  document.getElementById('adminAudioBanner')?.classList.remove('hidden');
  switchPortalTab('audio');

  await fetchAdminCatalog();
}

async function fetchAdminCatalog() {
  const loader = document.getElementById('tracksLoading');
  const errBox = document.getElementById('tracksError');
  const audioHeader = document.getElementById('audioLevelHeader');
  const searchWrap = document.getElementById('audioSearchWrap');
  audioHeader?.classList.remove('hidden');
  searchWrap?.classList.remove('hidden');
  loader?.classList.remove('hidden');
  errBox?.classList.add('hidden');

  try {
    if (!adminUser) throw new Error('Admin session expired');
    const idToken = await adminUser.getIdToken(true);
    const res = await fetch(`${apiUrl}?action=admin_catalog`, {
      headers: { Authorization: `Bearer ${idToken}` },
      cache: 'no-store',
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);

    // Convert Synology folders into the exact same subject/level format used by the player!
    // Put AT-DT right at the front or clearly marked with 🔒
    const folderLabelMap = {
      'EFL': 'English EFL',
      'ERP': 'English ERP',
      'Chinese': 'Chinese',
      'AT-DT': 'AT / DT (Staff Only)',
    };
    const folders = (json.folders || []).slice().sort((a, b) => {
      if (a.adminOnly && !b.adminOnly) return -1;
      if (!a.adminOnly && b.adminOnly) return 1;
      return String(a.folder).localeCompare(String(b.folder));
    });

    catalogSubjects = folders.map(f => ({
      name: folderLabelMap[f.folder] || f.folder,
      folder: f.folder,
      adminOnly: !!f.adminOnly,
      assignedLevel: f.levels?.length ? `${f.levels.length} ${f.adminOnly ? 'section(s)' : 'level(s)'}` : 'Empty',
      levels: (f.levels || []).map(lv => ({
        level: lv.level,
        isAssigned: false,
        available: (lv.trackCount || 0) > 0,
        trackCount: lv.trackCount || 0,
        groups: lv.groups || [],
      })),
    }));

    if (!catalogSubjects.length) {
      document.getElementById('subjectTabs').innerHTML = '';
      document.getElementById('levelChips').innerHTML = '';
      document.getElementById('tracksContainer').innerHTML = `
        <div class="empty-state"><span>📂</span><strong>No audio folders found on Synology</strong></div>`;
      return;
    }

    if (!catalogSubjects.some(s => s.name === selectedSubjectName)) {
      selectedSubjectName = catalogSubjects[0].name;
    }
    const activeSub = catalogSubjects.find(s => s.name === selectedSubjectName) || catalogSubjects[0];
    if (!activeSub.levels.some(l => l.level === selectedLevel)) {
      selectedLevel = activeSub.levels[0]?.level || '';
    }

    renderSubjectTabs();
    renderLevelChips();
    renderTracks();
  } catch (err) {
    console.error('Admin catalog error:', err);
    if (errBox) {
      errBox.textContent = `Could not load Synology admin library (${err.message})`;
      errBox.classList.remove('hidden');
    }
  } finally {
    loader?.classList.add('hidden');
  }
}

// ------------------------------------------------------------
// TAB 1: HOME (Profile Details & Enrolled Subjects)
// ------------------------------------------------------------
function renderHomeTab() {
  if (!activeStudent) return;
  const stu = activeStudent;
  const profile = stu.profile || {};
  const allSubs = getAcademicSubjectsForStudent(stu);
  const currentSubs = allSubs.filter(s => s.status === 'current');
  const displaySubs = currentSubs.length ? allSubs : allSubs;
  const totalClimbed = allSubs.reduce((acc, s) => acc + levelsGained(s), 0);
  const audioMap = stu.subjects || {};

  document.getElementById('homeGreeting').textContent = `${t('welcomeBack')} 👋`;
  document.getElementById('homeStudentName').textContent = stu.displayName || stu.nickname || stu.nameCn || 'Student';
  const metaParts = [
    profile.studentNumber ? `#${profile.studentNumber}` : '',
    profile.grade ? fmtGrade(profile.grade) : '',
    profile.centerName || stu.centerName || '',
  ].filter(Boolean);
  document.getElementById('homeStudentMeta').textContent = metaParts.join(' · ') || 'Kumon Student';
  document.getElementById('homeStatusPill').textContent = profile.overallStatus || 'Current';

  document.getElementById('homeSubjectCount').textContent = currentSubs.length || allSubs.length;
  document.getElementById('homeLevelsClimbed').textContent = totalClimbed > 0 ? `+${totalClimbed}` : '0';
  document.getElementById('homeStreakMini').textContent = `🔥 ${Number(progressData.streak?.current || 0)}`;

  // Enrolled Subjects Cards
  const grid = document.getElementById('homeSubjectsGrid');
  if (!displaySubs.length) {
    grid.innerHTML = `<div class="empty-state"><span>📚</span><strong>No subjects synced yet</strong></div>`;
  } else {
    grid.innerHTML = displaySubs.map(sub => {
      const cfg = ALL_ACADEMIC_SUBJECTS[sub.name] || { color: '#0284c7', icon: '📘', hasAudio: false };
      const gained = levelsGained(sub);
      const dur = fmtDurationSince(sub.startDate);
      const slotsText = (sub.timeslots || [])
        .map(ts => `${ts.day.slice(0, 3)} ${ts.time}`.trim())
        .filter(Boolean)
        .join(' · ');
      const hasAudio = !!audioMap[sub.name]?.level;

      return `
        <div class="subj-ov-card" style="border-left-color:${cfg.color};">
          <div class="subj-ov-head">
            <div class="subj-ov-name"><span>${cfg.icon}</span><span>${esc(sub.name)}</span></div>
            <span class="subj-ov-status ${esc(sub.status)}">${esc(sub.status)}</span>
          </div>

          <div class="subj-ov-journey">
            <span class="j-lvl">${esc(sub.startLevel || '—')}</span>
            <span class="j-arrow">→</span>
            <span class="j-lvl now">${esc(sub.currentLevel || '—')}${sub.currentWS ? ` · ${sub.currentWS}` : ''}</span>
            ${gained > 0 ? `<span class="j-gain">+${gained} level${gained > 1 ? 's' : ''}</span>` : ''}
          </div>

          <div class="subj-ov-meta">
            ${sub.startDate ? `<span>📅 Started ${esc(sub.startDate.slice(0, 10))}${dur ? ` (${esc(dur)})` : ''}</span>` : ''}
            ${slotsText ? `<span>🗓️ ${esc(slotsText)}</span>` : ''}
            ${hasAudio ? `<span>🎧 Audio: <strong>Level ${esc(audioMap[sub.name].level)}</strong></span>` : ''}
          </div>

          <div class="subj-ov-actions">
            <button type="button" class="ov-btn ov-btn-prog" data-go-prog="${esc(sub.name)}">${esc(t('viewProgressBtn'))}</button>
            ${hasAudio ? `<button type="button" class="ov-btn ov-btn-audio" data-go-audio="${esc(sub.name)}">${esc(t('listenAudioBtn'))}</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('[data-go-prog]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedProgSubject = btn.dataset.goProg;
        renderProgressTab();
        switchPortalTab('progress');
      });
    });
    grid.querySelectorAll('[data-go-audio]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sName = btn.dataset.goAudio;
        if (catalogSubjects.some(s => s.name === sName)) {
          selectedSubjectName = sName;
          const sObj = catalogSubjects.find(s => s.name === sName);
          selectedLevel = (sObj?.levels.find(l => l.isAssigned) || sObj?.levels[0])?.level || '';
          selectedCdName = '';
          renderSubjectTabs();
          renderLevelChips();
          renderTracks();
        }
        switchPortalTab('audio');
      });
    });
  }

  // Student Details Grid
  const detailsEl = document.getElementById('homeDetailsCard');
  const detailRows = [
    { lbl: t('lblName'), val: stu.nameCn || stu.namePinyin || stu.displayName || '—' },
    { lbl: t('lblNickname'), val: stu.nickname || '—' },
    { lbl: t('lblStudentNo'), val: profile.studentNumber || '—' },
    { lbl: t('lblGrade'), val: fmtGrade(profile.grade) },
    { lbl: t('lblSchool'), val: profile.school || '—' },
    { lbl: t('lblCenter'), val: profile.centerName || stu.centerName || '—' },
  ];
  detailsEl.innerHTML = detailRows.map(r => `
    <div class="detail-item">
      <span class="detail-lbl">${esc(r.lbl)}</span>
      <span class="detail-val">${esc(r.val)}</span>
    </div>
  `).join('');
}

// ------------------------------------------------------------
// TAB 2: PROGRESS (Start → Now Chart, Level Ladder & Timeline)
// ------------------------------------------------------------
function buildMilestonesForSubject(sub) {
  const milestones = [];
  const startMonth = sub.startDate ? sub.startDate.slice(0, 7) : '';
  const prog = Array.isArray(sub.progress) ? [...sub.progress].sort((a, b) => (a.month || '').localeCompare(b.month || '')) : [];

  if (sub.startLevel) {
    const firstProg = prog[0];
    // Prepend Start milestone if there is no progress entry on the same start month/level
    if (!firstProg || (startMonth && firstProg.month > startMonth) || firstProg.currLevel !== sub.startLevel) {
      milestones.push({
        label: startMonth ? fmtMonthLabel(startMonth) : t('startedAt'),
        shortLabel: startMonth ? startMonth.slice(2) : 'Start',
        level: sub.startLevel,
        ws: sub.startWS || 1,
        isStart: true,
      });
    }
  }

  for (const p of prog) {
    if (!p?.currLevel) continue;
    milestones.push({
      label: fmtMonthLabel(p.month),
      shortLabel: p.month ? p.month.slice(2) : '',
      level: p.currLevel,
      ws: p.currWS || 0,
      isStart: false,
    });
  }

  // Ensure current level is represented at the end if newer than last recorded monthly report
  if (sub.currentLevel) {
    const last = milestones[milestones.length - 1];
    if (!last || last.level !== sub.currentLevel || (sub.currentWS && last.ws !== sub.currentWS && !last.isStart && prog.length === 0)) {
      milestones.push({
        label: 'Now',
        shortLabel: 'Now',
        level: sub.currentLevel,
        ws: sub.currentWS || 0,
        isCurrent: true,
      });
    }
  }

  return milestones;
}

function renderProgressTab() {
  if (!activeStudent) return;
  const subs = getAcademicSubjectsForStudent(activeStudent);
  const tabsWrap = document.getElementById('progSubjectTabs');
  const heroEl = document.getElementById('progHeroCard');
  const chartCard = document.getElementById('progChartCard');
  const tlCard = document.getElementById('progTimelineCard');
  const emptyEl = document.getElementById('progEmptyState');

  if (!subs.length) {
    tabsWrap.innerHTML = '';
    [heroEl, chartCard, tlCard].forEach(el => el?.classList.add('hidden'));
    emptyEl?.classList.remove('hidden');
    return;
  }
  emptyEl?.classList.add('hidden');

  if (!subs.some(s => s.name === selectedProgSubject)) {
    selectedProgSubject = subs[0].name;
  }

  tabsWrap.innerHTML = subs.map(s => {
    const cfg = ALL_ACADEMIC_SUBJECTS[s.name] || { icon: '📘' };
    return `
      <button type="button" class="subj-tab ${s.name === selectedProgSubject ? 'active' : ''}" data-psub="${esc(s.name)}">
        <span>${cfg.icon}</span>
        <span>${esc(s.name)}</span>
      </button>
    `;
  }).join('');

  tabsWrap.querySelectorAll('.subj-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedProgSubject = btn.dataset.psub;
      renderProgressTab();
    });
  });

  const sub = subs.find(s => s.name === selectedProgSubject) || subs[0];
  const cfg = ALL_ACADEMIC_SUBJECTS[sub.name] || { levels: [], color: '#0284c7' };
  const gained = levelsGained(sub);
  const dur = fmtDurationSince(sub.startDate);

  // 1. Journey Hero
  heroEl.classList.remove('hidden');
  heroEl.innerHTML = `
    <div class="prog-hero-row">
      <div class="ph-box">
        <span class="ph-kicker">${esc(t('startedAt'))}</span>
        <span class="ph-lvl">${esc(sub.startLevel || '—')}</span>
        <span class="ph-sub">${sub.startDate ? esc(sub.startDate.slice(0, 10)) : (sub.startWS ? `WS ${sub.startWS}` : '—')}</span>
      </div>
      <div class="ph-mid">
        <span class="ph-badge">${gained > 0 ? `+${gained} Level${gained > 1 ? 's' : ''}` : 'Active'}</span>
        <span class="ph-duration">${dur ? esc(dur) : '→'}</span>
      </div>
      <div class="ph-box">
        <span class="ph-kicker">${esc(t('currentLevel'))}</span>
        <span class="ph-lvl now">${esc(sub.currentLevel || '—')}</span>
        <span class="ph-sub">${sub.currentWS ? `WS ${sub.currentWS} / 200` : 'Now'}</span>
      </div>
    </div>
  `;

  // 2. Level-by-Level Staircase Progress Chart (shows EVERY single level from Start → Current + Next!)
  const milestones = buildMilestonesForSubject(sub);
  const sIdx = levelIndexFor(sub.name, sub.startLevel);
  const cIdx = levelIndexFor(sub.name, sub.currentLevel);
  if (cfg.levels.length && (sIdx >= 0 || cIdx >= 0)) {
    chartCard.classList.remove('hidden');
    renderLevelByLevelChart(sub, cfg, milestones, sIdx, cIdx);
  } else {
    chartCard.classList.add('hidden');
  }

  // 3. Monthly Milestones Timeline (newest first, with worksheet progress bar & +WS badges!)
  if (milestones.length) {
    tlCard.classList.remove('hidden');
    document.getElementById('progTimelineCount').textContent = `${milestones.length} milestone${milestones.length > 1 ? 's' : ''}`;
    const enriched = milestones.map((m, i) => {
      const prev = i > 0 ? milestones[i - 1] : null;
      const prevIdx = prev ? levelIndexFor(sub.name, prev.level) : -1;
      const curIdx = levelIndexFor(sub.name, m.level);
      const isLevelUp = !m.isStart && prevIdx >= 0 && curIdx > prevIdx;
      const wsDelta = (!m.isStart && prev && curIdx === prevIdx && m.ws > (prev.ws || 0))
        ? (m.ws - (prev.ws || 0))
        : 0;
      return { ...m, isLevelUp, wsDelta };
    }).reverse();

    document.getElementById('progTimelineList').innerHTML = enriched.map(m => {
      const wsPct = m.ws ? Math.min(100, Math.max(4, Math.round((m.ws / 200) * 100))) : 0;
      return `
        <div class="tl-item ${m.isLevelUp ? 'levelup' : ''} ${m.isStart ? 'start-row' : ''}">
          <span class="tl-month">${esc(m.label)}</span>
          <div class="tl-body">
            <div>
              <span class="tl-lvl">Level ${esc(m.level)}</span>
              ${m.ws ? `<span class="tl-ws">WS ${esc(m.ws)} / 200</span>` : ''}
            </div>
            ${m.ws ? `<div class="tl-ws-bar"><div class="tl-ws-fill" style="width:${wsPct}%;background:${cfg.color || '#0284c7'};"></div></div>` : ''}
          </div>
          ${m.isStart ? `<span class="tl-badge start">${esc(t('startedBadge'))}</span>` : ''}
          ${m.isLevelUp ? `<span class="tl-badge">${esc(t('levelUp'))}</span>` : ''}
          ${!m.isLevelUp && m.wsDelta > 0 ? `<span class="tl-badge wsup">+${m.wsDelta} ws ⬆</span>` : ''}
        </div>
      `;
    }).join('');
  } else {
    tlCard.classList.add('hidden');
  }
}

function renderLevelByLevelChart(sub, cfg, milestones, sIdx, cIdx) {
  const wrap = document.getElementById('progChartWrap');
  const selectedEl = document.getElementById('progChartSelected');
  const color = cfg.color || '#0284c7';

  const startPos = sIdx >= 0 ? sIdx : cIdx;
  const curPos = cIdx >= 0 ? cIdx : sIdx;
  const lowPos = Math.min(startPos, curPos);
  const highPos = Math.max(startPos, curPos);
  const endPos = Math.min(cfg.levels.length - 1, highPos + 1); // include 1 next target level ahead!

  // Map any recorded monthly milestone per level (keep latest month + WS for that level)
  const levelMonthMap = new Map();
  for (const m of milestones) {
    const key = normalizeAudioLevel(sub.name, m.level);
    levelMonthMap.set(key, m);
  }

  const levelsSlice = [];
  for (let i = lowPos; i <= endPos; i++) {
    const lv = cfg.levels[i];
    const isStart = i === startPos;
    const isCurrent = i === curPos;
    const isNext = i > curPos;
    const isCompleted = i < curPos;
    const recorded = levelMonthMap.get(lv) || null;
    const curWs = isCurrent ? (Number(sub.currentWS || recorded?.ws || 0)) : 0;
    const wsPct = isCurrent ? (curWs > 0 ? Math.min(100, Math.max(12, Math.round((curWs / 200) * 100))) : 55) : 100;

    let monthTag = '';
    if (isStart && sub.startDate) monthTag = sub.startDate.slice(2, 7);
    else if (recorded && recorded.shortLabel && recorded.shortLabel !== 'Now' && recorded.shortLabel !== 'Start') {
      monthTag = recorded.shortLabel;
    }

    levelsSlice.push({ lv, stepIdx: i - lowPos, isStart, isCurrent, isNext, isCompleted, curWs, wsPct, monthTag, recorded });
  }

  const totalSteps = Math.max(1, levelsSlice.length - 1);
  const minH = 44;
  const maxH = 152;

  wrap.innerHTML = `
    <div class="lvl-chart-bars" style="--bar-color:${color};">
      ${levelsSlice.map((item, idx) => {
        const barH = Math.round(minH + (item.stepIdx / totalSteps) * (maxH - minH));
        const cls = [
          'lvl-bar-col',
          item.isStart ? 'is-start' : '',
          item.isCurrent ? 'is-current selected' : '',
          item.isCompleted ? 'is-completed' : '',
          item.isNext ? 'is-next' : '',
        ].filter(Boolean).join(' ');
        const topTag = item.isCurrent
          ? '★ Now'
          : (item.isStart ? '🚀 Start' : (item.isNext ? 'Next' : ''));
        const innerTxt = item.isCurrent
          ? (item.curWs ? `${item.curWs}` : 'NOW')
          : (item.isCompleted ? '✓' : '…');

        return `
          <button type="button" class="${cls}" data-bar-idx="${idx}">
            <span class="lvl-bar-top-tag">${esc(topTag)}</span>
            <div class="lvl-bar-body" style="height:${barH}px;">
              ${item.isCurrent ? `<div class="lvl-bar-fill" style="height:${item.wsPct}%;"></div>` : ''}
              <span class="lvl-bar-inner-txt">${esc(innerTxt)}</span>
            </div>
            <span class="lvl-bar-label">${esc(item.lv)}</span>
            <span class="lvl-bar-month">${esc(item.monthTag)}</span>
          </button>
        `;
      }).join('')}
    </div>
  `;

  const describeItem = (item) => {
    if (!item || !selectedEl) return;
    if (item.isCurrent) {
      const wsInfo = item.curWs ? ` · WS ${item.curWs}/200 (${Math.round((item.curWs / 200) * 100)}%)` : '';
      const mInfo = item.recorded?.label && item.recorded.label !== 'Now' ? ` · ${item.recorded.label}` : '';
      selectedEl.textContent = `Level ${item.lv} (Current)${wsInfo}${mInfo}`;
    } else if (item.isStart) {
      selectedEl.textContent = `Level ${item.lv} (Started${sub.startDate ? ' ' + sub.startDate.slice(0, 7) : ''})`;
    } else if (item.isNext) {
      selectedEl.textContent = `Level ${item.lv} (Next Goal)`;
    } else {
      const mInfo = item.recorded?.label ? ` · ${item.recorded.label}` : '';
      selectedEl.textContent = `Level ${item.lv} · Completed ✓${mInfo}`;
    }
  };

  const curItem = levelsSlice.find(x => x.isCurrent) || levelsSlice[levelsSlice.length - 1];
  describeItem(curItem);

  wrap.querySelectorAll('.lvl-bar-col').forEach(btn => {
    btn.addEventListener('click', () => {
      wrap.querySelectorAll('.lvl-bar-col').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      describeItem(levelsSlice[Number(btn.dataset.barIdx)]);
    });
  });

  // Auto-scroll horizontally to bring Current Level comfortably into view on mobile
  requestAnimationFrame(() => {
    wrap.scrollLeft = wrap.scrollWidth;
  });
}

// ------------------------------------------------------------
// TAB 3: AUDIO CATALOG & TRACK RENDERING
// ------------------------------------------------------------
async function fetchCatalog(nocache = false) {
  const loader = document.getElementById('tracksLoading');
  const errBox = document.getElementById('tracksError');
  const audioHeader = document.getElementById('audioLevelHeader');
  const searchWrap = document.getElementById('audioSearchWrap');

  const assignedAudioSubjects = activeStudent?.subjects || {};
  if (!Object.keys(assignedAudioSubjects).length) {
    catalogSubjects = [];
    document.getElementById('subjectTabs').innerHTML = '';
    document.getElementById('levelChips').innerHTML = '';
    document.getElementById('cdTabs').classList.add('hidden');
    audioHeader?.classList.add('hidden');
    searchWrap?.classList.add('hidden');
    loader?.classList.add('hidden');
    errBox?.classList.add('hidden');
    document.getElementById('tracksContainer').innerHTML = `
      <div class="empty-state">
        <span>🎧</span>
        <strong>${esc(t('noAudioAssignedTitle'))}</strong>
        <p>${esc(t('noAudioAssignedDesc'))}</p>
      </div>`;
    renderResumeCard();
    return;
  }

  audioHeader?.classList.remove('hidden');
  searchWrap?.classList.remove('hidden');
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
        <div class="empty-state"><span>🎧</span><strong>${esc(t('noAudioAssignedTitle'))}</strong><p>${esc(t('noAudioAssignedDesc'))}</p></div>`;
      return;
    }

    if (!catalogSubjects.some(s => s.name === selectedSubjectName)) {
      selectedSubjectName = catalogSubjects[0].name;
    }
    const activeSub = catalogSubjects.find(s => s.name === selectedSubjectName) || catalogSubjects[0];
    if (!activeSub.levels.some(l => l.level === selectedLevel)) {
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
    <button type="button" class="subj-tab ${s.adminOnly ? 'admin-only-tab' : ''} ${s.name === selectedSubjectName ? 'active' : ''}" data-subj="${esc(s.name)}">
      <span>${s.adminOnly ? '🔒' : (s.name.includes('Chinese') ? '🀄' : '🔤')}</span>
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

  if (hint) hint.textContent = isAdminMode ? sub.assignedLevel : `7A → ${sub.assignedLevel}`;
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
    if (isAdminMode && sub?.adminOnly) {
      listWrap.innerHTML = `
        <div class="empty-state">
          <span>🔒</span>
          <strong>No AT / DT tracks uploaded yet</strong>
          <p>Upload audio files into Synology File Station → <code>KumonAudio / AT-DT / ${esc(selectedLevel || 'AT')}</code> and tap <strong>Refresh</strong>.</p>
        </div>`;
      return;
    }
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

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: displayTitle,
        artist: `${currentTrack.subject} — Level ${currentTrack.level}`,
        album: 'My Kumon',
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
  const miniStreak = document.getElementById('homeStreakMini');
  if (miniStreak) miniStreak.textContent = `🔥 ${streak}`;
}

function renderResumeCard() {
  const card = document.getElementById('resumeCard');
  const lp = progressData.lastPlayed;
  if (!lp || !lp.trackId || !catalogSubjects.length) {
    card?.classList.add('hidden');
    return;
  }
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
document.querySelectorAll('.bnav-btn').forEach(btn => {
  btn.addEventListener('click', () => switchPortalTab(btn.dataset.tab));
});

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

// Admin Login toggle & handlers
const showAdminPanel = (show) => {
  document.getElementById('loginForm')?.classList.toggle('hidden', show);
  document.querySelector('.login-help')?.classList.toggle('hidden', show);
  document.querySelector('.admin-switch-wrap')?.classList.toggle('hidden', show);
  document.getElementById('adminLoginPanel')?.classList.toggle('hidden', !show);
};

document.getElementById('showAdminLoginBtn')?.addEventListener('click', () => showAdminPanel(true));
document.getElementById('backToStudentLoginBtn')?.addEventListener('click', () => showAdminPanel(false));

async function completeAdminSignIn(user) {
  const errEl = document.getElementById('adminLoginError');
  const ok = await verifyAdminFirebaseUser(user);
  if (!ok) {
    await signOut(auth).catch(() => {});
    if (errEl) {
      errEl.textContent = 'Access denied: Account must be a verified teacher/staff user in Kumon DB.';
      errEl.classList.remove('hidden');
    }
    return;
  }
  clearSession();
  await enterAdminMode(user);
}

document.getElementById('adminGoogleBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('adminGoogleBtn');
  const errEl = document.getElementById('adminLoginError');
  errEl?.classList.add('hidden');
  btn.disabled = true;
  try {
    const cred = await signInWithPopup(auth, new GoogleAuthProvider());
    await completeAdminSignIn(cred.user);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Google sign-in failed.';
      errEl.classList.remove('hidden');
    }
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('adminLoginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('adminSubmitBtn');
  const errEl = document.getElementById('adminLoginError');
  errEl?.classList.add('hidden');
  const email = normalizeEmail(document.getElementById('adminEmail')?.value);
  const pw = document.getElementById('adminPassword')?.value || '';
  if (!email || !pw) {
    errEl.textContent = 'Please enter your admin email and password.';
    errEl.classList.remove('hidden');
    return;
  }
  btn.disabled = true;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, pw);
    await completeAdminSignIn(cred.user);
  } catch (err) {
    if (errEl) {
      errEl.textContent = 'Invalid admin email or password.';
      errEl.classList.remove('hidden');
    }
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('adminRefreshAudioBtn')?.addEventListener('click', () => {
  if (isAdminMode) fetchAdminCatalog();
});

// ------------------------------------------------------------
// Boot — restore Admin Firebase session OR saved Student session
// ------------------------------------------------------------
applyLanguage();
(async function boot() {
  // Check if an Admin user is already signed in on this device
  const existingUser = await new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (u) => {
      unsub();
      resolve(u);
    });
  });
  if (existingUser && !existingUser.isAnonymous) {
    const isAdmin = await verifyAdminFirebaseUser(existingUser);
    if (isAdmin) {
      await enterAdminMode(existingUser);
      return;
    }
  }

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
