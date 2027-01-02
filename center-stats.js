// center-stats.js — Center Statistics, aligned with student-form / dropbook / reports / follow-ups data.
import { auth, requireAuth, db } from './auth.js';
import { ref, get } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { OVER_F6 } from './grade-rollover.js';
import { i18nReady, t, currentLanguage, applyI18n } from './center-stats-i18n.js';

await i18nReady.catch(() => {});

const isZh = () => String(currentLanguage() || '').toLowerCase().startsWith('zh');
const dateLocale = () => isZh() ? 'zh-TW' : 'en-US';
const subjLabel = s => t(`cs.subjects.${s}`, { defaultValue: s });
const subjShort = s => t(`cs.subjectsShort.${s}`, { defaultValue: SUBJ_SHORT[s] || s });
const modeWord = m => t(m === 'drop' ? 'cs.common.dropWord' : 'cs.common.pauseWord');
const modesWord = m => t(m === 'drop' ? 'cs.common.dropsWord' : 'cs.common.pausesWord');
const modeCap = m => t(m === 'drop' ? 'cs.common.dropCap' : 'cs.common.pauseCap');
const modesCap = m => t(m === 'drop' ? 'cs.common.dropsCap' : 'cs.common.pausesCap');

const $ = id => document.getElementById(id);
const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
const centerId = sessionStorage.getItem('selectedCenter');

const SUBJECTS = ['Math', 'English EFL', 'English ERP', 'Chinese (Trad)', 'Chinese (Simp)'];
const SUBJ_COLOR = {
  'Math': '#2563eb',
  'English EFL': '#ea580c',
  'English ERP': '#dc2626',
  'Chinese (Trad)': '#16a34a',
  'Chinese (Simp)': '#16a34a'
};
const SUBJ_SHORT = {
  'Math': 'Math',
  'English EFL': 'EFL',
  'English ERP': 'ERP',
  'Chinese (Trad)': 'Chi(T)',
  'Chinese (Simp)': 'Chi(S)'
};
const STATUS_META = [
  ['current', 'Current', '#16a34a'],
  ['inquiry', 'Inquiry', '#0284c7'],
  ['pause', 'Pause', '#d97706'],
  ['drop', 'Drop', '#dc2626'],
  ['completer', 'Completer', '#6d28d9']
];
const GRADE_ORDER = ['K0','K1','K2','K3','1','2','3','4','5','6','7','8','9','10','11','12','13', OVER_F6];
const GRADE_IDX = new Map(GRADE_ORDER.map((g, i) => [String(g), i]));

// Covers Math (6A–O), EFL (7A–O), ERP/Chinese (7A–HII, II, III, J–L)
const LEVEL_ORDER = ['7A','6A','5A','4A','3A','2A','A','AI','AII','B','BI','BII','C','CI','CII','D','DI','DII','E','EI','EII','F','FI','FII','G','GI','GII','H','HI','HII','I','II','III','J','K','L','M','N','O'];

/* ---- per-subject level views (By level at event) ---- */
const LEVEL_SUBJECTS = [
  { key: 'all',         label: 'All' },
  { key: 'Math',        label: 'Math' },
  { key: 'English EFL', label: 'EFL' },
  { key: 'English ERP', label: 'ERP' },
  { key: 'Chinese',     label: 'Chinese' }
];
const FAMILY_COLOR = {
  'Math': '#2563eb',
  'English EFL': '#ea580c',
  'English ERP': '#dc2626',
  'Chinese': '#16a34a'
};
const familyOf = name =>
  name === 'Math' ? 'Math' :
  name === 'English EFL' ? 'English EFL' :
  name === 'English ERP' ? 'English ERP' :
  (name === 'Chinese (Trad)' || name === 'Chinese (Simp)') ? 'Chinese' : null;

// Ladders: Math 6A–O · EFL 7A–O · ERP/Chinese 7A–HII, II, III, J–L
const LEVEL_LADDER = {
  'Math':        LEVEL_ORDER.filter(l => l !== '7A'),
  'English EFL': LEVEL_ORDER.slice(),
  'English ERP': LEVEL_ORDER.filter(l => !['I','M','N','O'].includes(l)),
  'Chinese':     LEVEL_ORDER.filter(l => !['I','M','N','O'].includes(l))
};

const AGE_BANDS = ['≤4','5–6','7–8','9–10','11–12','13–14','15–16','17+'];
const CYCLE = ['#2563eb','#7c3aed','#db2777','#dc2626','#ea580c','#16a34a','#0d9488','#ca8a04'];
const GENDER_COLORS = ['#2563eb','#db2777','#94a3b8'];
const TENURE_BUCKETS = ['0–3','4–6','7–12','13–24','25+'];
const TOP_LEVELS = 8;

const state = {
  range: 12,
  subject: 'all',
  dropMode: 'drop',
  scope: 'current',
  trendMode: 'lines',
  demo: false,
  convMonth: 'all',
  levelSubject: 'all',
  dropScope: 'range'
};

let RAW = [], RAW_COUNT = 0, FU = [];
let CENTER_NAME = t('cs.header.centerFallback');
let M = null, C = {};
let schoolSort = { key: 'current', dir: -1 };
let schoolQuery = '';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------- utils ---------------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const arr = v => Array.isArray(v)
  ? v.filter(Boolean)
  : (v && typeof v === 'object' ? Object.values(v).filter(Boolean) : []);
const pad2 = n => String(n).padStart(2, '0');
const isoLocal = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const shiftISO = (iso, days) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return isoLocal(d);
};
const miNow = () => { const n = new Date(); return n.getFullYear() * 12 + n.getMonth(); };
const miOf = (y, m) => y * 12 + (m - 1);
const miFromISO = s => {
  if (!s) return null;
  const p = String(s).slice(0, 10).split('-');
  const y = +p[0], m = +p[1];
  return (y && m) ? miOf(y, m) : null;
};
const miISO = mi => `${Math.floor(mi / 12)}-${pad2(mi % 12 + 1)}-01`;
const miLabel = mi => isZh()
  ? `${Math.floor(mi / 12)}/${pad2(mi % 12 + 1)}`
  : new Date(Math.floor(mi / 12), mi % 12, 1).toLocaleDateString('en-US', { month: 'short' }) + ' ’' + String(Math.floor(mi / 12)).slice(2);
const miLabelLong = mi => isZh()
  ? `${Math.floor(mi / 12)}年${mi % 12 + 1}月`
  : new Date(Math.floor(mi / 12), mi % 12, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const diffDays = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (n, d) => d > 0 ? (n / d * 100) : 0;
const hexRgba = (hex, a) => {
  const h = String(hex || '#94a3b8').replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};
const ageAt = (dob, refISO) => {
  if (!dob) return null;
  const t = (new Date(refISO + 'T00:00:00') - new Date(String(dob).slice(0, 10) + 'T00:00:00')) / 86400000 / 365.2425;
  return t >= 0 && t < 120 ? t : null;
};
const ageBand = a => a == null ? -1 : a < 5 ? 0 : a < 7 ? 1 : a < 9 ? 2 : a < 11 ? 3 : a < 13 ? 4 : a < 15 ? 5 : a < 17 ? 6 : 7;

/* ---------------- level reading (worksheet numbers stripped) ---------------- */
// Records store levels with worksheet numbers attached ("3A70", "I170",
// "AII 170", "BI150", "BI1-200"). Read only the level token so every
// worksheet of a level groups under that level, across all subjects.
const LEVEL_TOKEN_RE = /^(?:[2-7]A|[A-H](?:II?)?|I{1,3}|[J-O])/;
function readLevel(l) {
  const s = String(l ?? '').toUpperCase().replace(/\s+/g, '');
  if (!s) return '';
  const m = s.match(LEVEL_TOKEN_RE);
  return m ? m[0] : s;
}
const normLevel = l => readLevel(l);
const normKey = l => readLevel(l);

const displayName = s => s.nameCn
  ? `${s.nameCn}${s.namePinyin ? ' (' + s.namePinyin + ')' : ''}`
  : (s.namePinyin || s.nickname || t('cs.common.unknown'));
const hasCurrent = s => s.subjects.some(x => x.status === 'current');
const everEnrolled = s => s.subjects.some(x => x.enrolDate);
const hasDrop = s => s.subjects.some(x => x.status === 'drop');
const firstEnrolMi = s => {
  let m = null;
  s.subjects.forEach(x => {
    const e = miFromISO(x.enrolDate);
    if (e != null && (m == null || e < m)) m = e;
  });
  return m;
};
const dtHasResults = dt => !!(String(dt.test || '').trim() || String(dt.score || '').trim() || String(dt.time || '').trim());
const dropMiOf = sub => {
  const y = parseInt(sub.dropYear), m = parseInt(sub.dropMonth);
  return (y && m) ? miOf(y, m) : null;
};
const pauseMiOf = sub => {
  const y = parseInt(sub.pauseFromYear), m = parseInt(sub.pauseFromMonth);
  return (y && m) ? miOf(y, m) : null;
};
const completerMiOf = sub => {
  const y = parseInt(sub.completerYear), m = parseInt(sub.completerMonth);
  return (y && m) ? miOf(y, m) : null;
};

function toast(msg, isErr = false) {
  const t = $('csToast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'cs-toast' + (isErr ? ' error' : '');
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.add('hidden'), 3200);
}

function downloadCSV(name, rows) {
  const cell = v => {
    v = String(v ?? '');
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(t('cs.toast.csvDownloaded', { name }));
}

function animateNumber(el, to, { dec = 0, suffix = '' } = {}) {
  if (!el) return;
  const from = parseFloat(el.dataset.v || '0') || 0;
  el.dataset.v = to;
  if (reducedMotion || from === to) {
    el.textContent = to.toFixed(dec) + suffix;
    return;
  }
  const t0 = performance.now(), dur = 550;
  const step = ts => {
    const k = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = (from + (to - from) * e).toFixed(dec) + suffix;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setDelta(el, diff, invert = false) {
  if (!el) return;
  if (diff === 0) {
    el.className = 'kpi-delta flat';
    el.textContent = t('cs.delta.sameLastMonth');
    return;
  }
  const good = invert ? diff < 0 : diff > 0;
  el.className = 'kpi-delta ' + (good ? 'up' : 'down');
  el.textContent = diff > 0
    ? t('cs.delta.upLastMonth', { diff })
    : t('cs.delta.downLastMonth', { diff });
}

/* ---------------- permission gate ---------------- */
// Center Statistics is open to every signed-in user.
async function checkPermission() {
  return true;
}

/* ---------------- data ---------------- */
function normalizeStudents(rawObj) {
  const out = [];
  Object.entries(rawObj || {}).forEach(([id, v]) => {
    if (!v) return;
    const subjects = arr(v.subjects).filter(s => s && s.name);
    if (subjects.length === 0) return; // disregard records with no subjects
    out.push({
      ...v,
      id,
      subjects,
      diagnosticTests: arr(v.diagnosticTests).filter(d => d && d.date && d.subject)
    });
  });
  return out;
}

function normalizeFollowUps(rawObj) {
  return Object.values(rawObj || {}).filter(Boolean).map(f => ({
    studentId: String(f.studentId || ''),
    subject: f.subject || '',
    date: String(f.dateSent || f.dateCreated || '').slice(0, 10),
    type: f.type || 'message'
  })).filter(f => f.studentId && f.date);
}

async function fetchReal() {
  const [nameSnap, altSnap, stuSnap, fuSnap] = await Promise.all([
    get(ref(db, `centers/${centerId}/name`)),
    get(ref(db, `centers/${centerId}/centerName`)),
    get(ref(db, `centers/${centerId}/students`)),
    get(ref(db, `centers/${centerId}/followUps`)).catch(() => null)
  ]);
  CENTER_NAME = nameSnap.val() || altSnap.val() || t('cs.header.centerFallback');
  const raw = stuSnap.val() || {};
  RAW_COUNT = Object.keys(raw).length;
  RAW = normalizeStudents(raw);
  FU = normalizeFollowUps(fuSnap && fuSnap.exists() ? fuSnap.val() : {});
}

/* ---------------- demo data (preview only) ---------------- */
function mulberry32(a) {
  return () => {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function genDemo() {
  const r = mulberry32(20261128);
  const schools = ['Pui Ching Middle School','Sacred Heart Canossian College','St. Paul School','Hou Kong Middle School','Kwong Tai Catholic Primary','Lou Hau High School','Tong Sin School','Chan Sui Ki College'];
  const cn = ['陳大文','李小明','黃志強','張美玲','何俊傑','梁詠詩','吳家輝','鄭雅文','馮浩賢','許靜怡','鄧穎欣','蔡俊軒','盧芷晴','曾憲梓','彭嘉欣','蕭正楠','蘇恩磁','鍾嘉寶','唐文龍','袁詠儀','錢嘉樂','湯盈盈','鞏俐','龔慈恩'];
  const py = ['Chan Tai Man','Li Siu Ming','Wong Chi Keung','Cheung Mei Ling','Ho Chun Kit','Leung Wing Sze','Ng Ka Fai','Cheng Nga Man','Fung Ho Yin','Hui Ching Yi','Tang Wing Yan','Choi Chun Hin','Lo Tsz Ching','Tsang Hin Chi','Pang Ka Yan','Siu Ching Nam','So Yan Chi','Chung Ka Po','Tong Man Lung','Yuen Wing Yi','Chin Ka Lok','Tong Ying Ying','Gong Li','Kung Chi Yan'];
  const nick = ['Bobby','Kiki','Ah Bao','Mimi','Leo','Coco','Dodo','Ken'];
  const dropR = ['Moved away','School workload','Lost interest','Tuition cost','No time for homework','Transferred center','Schedule conflict','Finished program'];
  const pauseR = ['Exam period','Family travel','Health reasons','School activities','Temporary break'];
  const now = miNow();
  const today = isoLocal();
  const isoFromMi = (mi, day = 10) => `${Math.floor(mi / 12)}-${pad2(mi % 12 + 1)}-${pad2(day)}`;
  const nextLvl = i => LEVEL_ORDER[Math.min(LEVEL_ORDER.length - 1, i + 1)];
  const students = {};
  const fus = [];
  let resumeReqPlaced = false;

  for (let i = 0; i < 96; i++) {
    const gIdx = 1 + Math.floor((r() + r()) / 2 * 12);
    const grade = GRADE_ORDER[Math.min(gIdx, GRADE_ORDER.length - 1)];
    const age = 3 + gIdx + Math.floor(r() * 2);
    const by = new Date().getFullYear() - age;
    const birthday = `${by}-${pad2(1 + Math.floor(r() * 12))}-${pad2(1 + Math.floor(r() * 28))}`;
    const gender = r() < .03 ? '' : (r() < .53 ? 'Male' : 'Female');
    const school = schools[Math.floor(r() * schools.length)];
    const sid = 'demo' + i;
    const nSubs = 1 + (r() < .5 ? 1 : 0) + (r() < .2 ? 1 : 0);
    const pool = ['Math','Math','English EFL','English EFL','English ERP','Chinese (Trad)','Chinese (Simp)'];
    const picked = new Set();
    while (picked.size < nSubs) picked.add(pool[Math.floor(r() * pool.length)]);
    const subjects = [];
    const dts = [];

    picked.forEach(name => {
      const roll = r();
      const isChi = name.includes('Chinese') || name === 'English ERP';
      const startIdx = isChi ? Math.floor(r() * 7) : Math.floor(r() * 8);
      const startLevel = LEVEL_ORDER[startIdx];
      const lvlStep = isChi ? 3 : 1;
      const wsMode = r() < .3 ? 'Kumon Connect' : 'Paper';
      const mkDropBook = () => ({
        callStatus: r() < .65,
        calledBy: 'Ms Chan',
        notes: 'Discussed with parent; offered schedule change.',
        confirmed: true,
        confirmedAt: today + 'T09:00:00.000Z',
        exitFormAutopay: r() < .5,
        accounts: 'Cleared',
        updatedAt: today + 'T09:00:00.000Z'
      });
      const addProgress = (sub, enrolMi, curIdx) => {
        const prog = [];
        const months = Math.min(6, now - enrolMi);
        for (let k = months; k >= 1; k--) {
          const pIdx = Math.min(curIdx, startIdx + Math.max(0, Math.floor((months - k) / 2)) * lvlStep);
          const cIdx = Math.min(curIdx, pIdx + (k < months && r() < .4 ? lvlStep : 0));
          const mi = now - k;
          const entry = {
            month: isoFromMi(mi).slice(0, 7),
            prevLevel: LEVEL_ORDER[pIdx],
            currLevel: LEVEL_ORDER[cIdx],
            currWS: 10 + Math.floor(r() * 18) * 10,
            tests: []
          };
          if (cIdx !== pIdx && r() < .7) {
            entry.tests.push({
              date: isoFromMi(mi, 20),
              level: LEVEL_ORDER[pIdx],
              score: String(70 + Math.floor(r() * 30)),
              time: `${10 + Math.floor(r() * 10)}/20`,
              group: 'A'
            });
          }
          prog.push(entry);
        }
        sub.progress = prog;
      };

      if (roll < .60) { // current
        const ago = 1 + Math.floor(r() * 30);
        const enrolMi = now - ago;
        const enrolDate = isoFromMi(enrolMi, 1 + Math.floor(r() * 27));
        const curIdx = Math.min(LEVEL_ORDER.length - 1, startIdx + Math.min(7, Math.floor(ago / 3)) * lvlStep);
        const sub = {
          name,
          status: 'current',
          startLevel,
          currentLevel: LEVEL_ORDER[curIdx],
          enrolDate,
          inquiryDate: isoFromMi(enrolMi - (r() < .5 ? 1 : 0), 15),
          timeslots: [],
          worksheetType: wsMode
        };
        addProgress(sub, enrolMi, curIdx);
        const prRoll = r();
        if (prRoll < .07) {
          const m = now + 1 + Math.floor(r() * 2);
          sub.pendingRequest = {
            type: 'drop',
            dropMonth: pad2(m % 12 + 1),
            dropYear: String(Math.floor(m / 12)),
            reason: dropR[Math.floor(r() * dropR.length)]
          };
          sub.dropBook = {
            callStatus: r() < .5,
            calledBy: 'Ms Chan',
            notes: 'Retention call planned.',
            updatedAt: today + 'T09:00:00.000Z'
          };
        } else if (prRoll < .13) {
          const f = now + 1, t = f + 2 + Math.floor(r() * 2);
          sub.pendingRequest = {
            type: 'pause',
            pauseFromMonth: pad2(f % 12 + 1),
            pauseFromYear: String(Math.floor(f / 12)),
            pauseToMonth: pad2(t % 12 + 1),
            pauseToYear: String(Math.floor(t / 12)),
            reason: pauseR[Math.floor(r() * pauseR.length)]
          };
        } else if (prRoll < .17) {
          sub.pendingRequest = { cancelled: true, cancelledAt: today + 'T09:00:00.000Z' };
        }
        subjects.push(sub);
        if (r() < .85) {
          dts.push({
            subject: name,
            date: shiftISO(enrolDate, -(2 + Math.floor(r() * 20))),
            DTtimeslot: '16:00',
            test: 'DT',
            score: String(60 + Math.floor(r() * 40)),
            time: `${8 + Math.floor(r() * 10)}/20`,
            suggestedStart: startLevel,
            actualStart: r() < .8 ? startLevel : nextLvl(startIdx)
          });
        }
        if (r() < .5) {
          fus.push({
            studentId: sid,
            subject: name,
            type: r() < .5 ? 'message' : 'call',
            dateSent: isoFromMi(now - Math.floor(r() * 4), 12),
            dateCreated: isoFromMi(now - Math.floor(r() * 4), 12)
          });
        }
      } else if (roll < .80) { // drop
        const ago = 6 + Math.floor(r() * 30);
        const enrolMi = now - ago;
        let tenure = 2 + Math.floor((r() + r()) / 2 * 16);
        tenure = Math.max(1, Math.min(tenure, ago));
        const dropMi = enrolMi + tenure;
        const curIdx = Math.min(LEVEL_ORDER.length - 1, startIdx + Math.floor(tenure / 3) * lvlStep);
        const sub = {
          name,
          status: 'drop',
          startLevel,
          currentLevel: LEVEL_ORDER[curIdx],
          enrolDate: isoFromMi(enrolMi, 12),
          inquiryDate: isoFromMi(enrolMi, 5),
          dropYear: String(Math.floor(dropMi / 12)),
          dropMonth: pad2(dropMi % 12 + 1),
          dropReason: r() < .1 ? '' : dropR[Math.floor(r() * dropR.length)],
          timeslots: [],
          worksheetType: wsMode,
          dropBook: mkDropBook()
        };
        if (r() < .8) {
          dts.push({
            subject: name,
            date: shiftISO(isoFromMi(enrolMi, 12), -7),
            DTtimeslot: '17:00',
            test: 'DT',
            score: String(60 + Math.floor(r() * 40)),
            time: '12/20',
            suggestedStart: startLevel,
            actualStart: startLevel
          });
        }
        if (r() < .6) {
          fus.push({
            studentId: sid,
            subject: name,
            type: 'call',
            dateSent: shiftISO(miISO(dropMi), -(5 + Math.floor(r() * 60))),
            dateCreated: ''
          });
        }
        if (r() < .22 && dropMi < now - 2) {
          const backMi = Math.min(now, dropMi + 1 + Math.floor(r() * 3));
          sub.status = 'current';
          sub.resumed = true;
          sub.resumedAt = isoFromMi(backMi, 5) + 'T09:00:00.000Z';
          sub.currentLevel = LEVEL_ORDER[Math.min(LEVEL_ORDER.length - 1, curIdx + lvlStep)];
          sub.timeslots = [];
        } else if (!resumeReqPlaced && dropMi <= now) {
          resumeReqPlaced = true;
          const rm = now + 1;
          sub.resumeRequest = {
            returnMonth: pad2(rm % 12 + 1),
            returnYear: String(Math.floor(rm / 12)),
            requestedAt: today + 'T09:00:00.000Z',
            processed: false
          };
        }
        subjects.push(sub);
      } else if (roll < .90) { // pause
        const ago = 4 + Math.floor(r() * 26);
        const enrolMi = now - ago;
        const fromMi = now - (1 + Math.floor(r() * 5));
        const hasTo = r() < .6;
        const toMi = fromMi + 2 + Math.floor(r() * 3);
        subjects.push({
          name,
          status: 'pause',
          startLevel,
          currentLevel: LEVEL_ORDER[Math.min(LEVEL_ORDER.length - 1, startIdx + 2 * lvlStep)],
          enrolDate: isoFromMi(enrolMi, 8),
          inquiryDate: isoFromMi(enrolMi, 2),
          pauseFromYear: String(Math.floor(fromMi / 12)),
          pauseFromMonth: pad2(fromMi % 12 + 1),
          pauseToYear: hasTo ? String(Math.floor(toMi / 12)) : '',
          pauseToMonth: hasTo ? pad2(toMi % 12 + 1) : '',
          pauseReason: pauseR[Math.floor(r() * pauseR.length)],
          timeslots: [],
          worksheetType: wsMode,
          dropBook: mkDropBook()
        });
        dts.push({
          subject: name,
          date: shiftISO(isoFromMi(enrolMi, 8), -10),
          DTtimeslot: '15:30',
          test: 'DT',
          score: '78',
          time: '11/20',
          suggestedStart: startLevel,
          actualStart: startLevel
        });
        if (r() < .5) {
          fus.push({
            studentId: sid,
            subject: name,
            type: 'message',
            dateSent: shiftISO(miISO(fromMi), -10),
            dateCreated: ''
          });
        }
      } else if (roll < .95) { // completer
        const ago = 18 + Math.floor(r() * 20);
        const enrolMi = now - ago;
        const cMi = now - Math.floor(r() * 6);
        subjects.push({
          name,
          status: 'completer',
          startLevel,
          currentLevel: isChi ? 'L' : 'O',
          enrolDate: isoFromMi(enrolMi, 8),
          inquiryDate: isoFromMi(enrolMi, 2),
          completerYear: String(Math.floor(cMi / 12)),
          completerMonth: pad2(cMi % 12 + 1),
          completerForStudent: true,
          completerForTeacher: r() < .5,
          completerTestDate: isoFromMi(cMi, 18),
          completerTestTime: '16:00',
          timeslots: [],
          worksheetType: wsMode
        });
      } else { // inquiry
        const inqMi = now - Math.floor(r() * 3);
        const mode = r();
        subjects.push({
          name,
          status: 'inquiry',
          startLevel: '',
          currentLevel: '',
          enrolDate: '',
          inquiryDate: isoFromMi(inqMi, 14),
          timeslots: [],
          worksheetType: 'Paper'
        });
        if (mode < .45) {
          dts.push({
            subject: name,
            date: shiftISO(today, -(5 + Math.floor(r() * 50))),
            DTtimeslot: '16:30',
            test: 'DT',
            score: String(55 + Math.floor(r() * 40)),
            time: '13/20',
            suggestedStart: startLevel,
            actualStart: ''
          });
        } else if (mode < .7) {
          dts.push({
            subject: name,
            date: shiftISO(today, -(4 + Math.floor(r() * 30))),
            DTtimeslot: '16:30',
            test: '', score: '', time: '', suggestedStart: '', actualStart: ''
          });
        } else {
          dts.push({
            subject: name,
            date: shiftISO(today, 2 + Math.floor(r() * 10)),
            DTtimeslot: '16:30',
            test: '', score: '', time: '', suggestedStart: '', actualStart: ''
          });
        }
      }
    });

    const fe = subjects.map(s => s.enrolDate).filter(Boolean).sort()[0] || subjects[0].inquiryDate || today;
    students[sid] = {
      nameCn: cn[i % cn.length],
      namePinyin: py[i % py.length],
      nickname: r() < .4 ? nick[Math.floor(r() * nick.length)] : '',
      studentNumber: 'S' + (1000 + i),
      gender, grade, school, birthday,
      phone: { mom: '6' + String(60000000 + Math.floor(r() * 9999999)) },
      subjects,
      diagnosticTests: dts,
      createdAt: fe + 'T09:00:00.000Z',
      updatedAt: today + 'T09:00:00.000Z'
    };
  }

  for (let j = 0; j < 3; j++) {
    students['ghost' + j] = { nameCn: '(no subjects)', subjects: [], diagnosticTests: [] };
  }
  RAW_COUNT = Object.keys(students).length;
  RAW = normalizeStudents(students);
  FU = normalizeFollowUps(fus);
  CENTER_NAME = t('cs.header.sampleCenterName');
}

/* ---------------- subject month state ----------------
   Single source of truth: the stored subject status — the same field the
   Students page and Drop Book read/write. For the current month we report
   exactly what is stored, so every page agrees. Past months are
   reconstructed from enrol / drop / pause / completer / resume dates.
   pendingRequest / resumeRequest never change state on their own; the
   Drop Book confirmation is what flips the stored status. */
function subjectStateInMonth(sub, mi) {
  const status = String(sub.status || 'current').toLowerCase();
  const now = miNow();

  // Present month: stored status wins.
  if (mi >= now) {
    if (status === 'current')   return 'current';
    if (status === 'pause')     return 'paused';
    if (status === 'drop')      return 'dropped';
    if (status === 'completer') return 'completed';
    return 'none'; // inquiry
  }

  // Past months: reconstruct history from dates.
  const start = miFromISO(sub.enrolDate);
  if (start == null || mi < start) return 'none';
  if (status === 'inquiry') return 'none';

  const resumeMi = sub.resumedAt ? miFromISO(sub.resumedAt) : null;
  const resumedBy = m => resumeMi != null && m >= resumeMi;

  if (status === 'completer') {
    const cMi = completerMiOf(sub);
    if (cMi != null && mi >= cMi) return 'completed';
  }

  const dMi = dropMiOf(sub);
  if (dMi != null && mi >= dMi && (status === 'drop' || sub.resumed === true) && !resumedBy(mi)) {
    return 'dropped';
  }

  const pFrom = pauseMiOf(sub) ?? (status === 'pause' ? (miFromISO(sub.updatedAt) ?? now) : null);
  if (pFrom != null && mi >= pFrom) {
    const tY = parseInt(sub.pauseToYear), tM = parseInt(sub.pauseToMonth);
    const pTo = (tY && tM) ? miOf(tY, tM) : null;
    // pauseTo is the expected return, never an automatic resume.
    // Only a recorded resume (resumedAt) ends a pause early.
    const end = resumeMi != null ? resumeMi
      : status === 'pause' ? Infinity
      : (pTo != null ? pTo + 1 : now);
    if (mi < end) return 'paused';
  }

  return 'current';
}

/* ---------------- model ---------------- */
function computeModel() {
  const S = RAW, end = miNow(), start = end - state.range + 1, today = isoLocal();
  const labels = [];
  for (let mi = start; mi <= end; mi++) labels.push(miLabel(mi));
  const sf = state.subject;
  const inSubj = name => sf === 'all' || name === sf;

  const fuBy = new Map();
  FU.forEach(f => {
    if (!fuBy.has(f.studentId)) fuBy.set(f.studentId, []);
    fuBy.get(f.studentId).push(f);
  });
  const contactBefore = (st, subName, eventISO) => {
    const list = fuBy.get(st.id) || [];
    const from = shiftISO(eventISO, -90);
    return list.some(f => (!f.subject || f.subject === subName) && f.date >= from && f.date <= eventISO);
  };

  // monthly series
  const total = [], totalSubs = [], pausedArr = [], newArr = [], dropArr = [],
        pauseStartArr = [], completesArr = [], newStudentsArr = [], levelUps = [], atsArr = [];
  const perSubj = {};
  SUBJECTS.forEach(s => perSubj[s] = []);
  const firstMi = new Map(S.map(s => [s.id, firstEnrolMi(s)]));
  const enrolMis = [], dropMis = [], pauseMis = [], compMis = [];
  const progEvents = [];

  S.forEach(st => st.subjects.forEach(sub => {
    const e = miFromISO(sub.enrolDate);
    if (e != null) enrolMis.push(e);
    if (sub.status === 'drop') {
      const d = dropMiOf(sub);
      if (d != null) dropMis.push(d);
    }
    const p = pauseMiOf(sub);
    if (p != null) pauseMis.push(p);
    if (sub.status === 'completer') {
      const c = completerMiOf(sub);
      if (c != null) compMis.push(c);
    }
    arr(sub.progress).forEach(pe => {
      const mi = miFromISO((pe.month || '') + '-01');
      if (mi == null) return;
      const up = !!(pe.prevLevel && pe.currLevel && normKey(pe.prevLevel) !== normKey(pe.currLevel));
      let at = 0;
      arr(pe.tests).forEach(tst => {
        const tm = miFromISO(tst.date);
        if (tm === mi) at++;
      });
      progEvents.push({ mi, up, at });
    });
  }));

  for (let mi = start; mi <= end; mi++) {
    let act = 0, subs = 0, pau = 0;
    const cnt = Object.fromEntries(SUBJECTS.map(s => [s, 0]));
    S.forEach(st => {
      let cur = false;
      st.subjects.forEach(sub => {
        const stt = subjectStateInMonth(sub, mi);
        if (stt === 'current') {
          cnt[sub.name] = (cnt[sub.name] || 0) + 1;
          subs++;
          cur = true;
        } else if (stt === 'paused') pau++;
      });
      if (cur) act++;
    });
    total.push(act);
    totalSubs.push(subs);
    pausedArr.push(pau);
    SUBJECTS.forEach(s => perSubj[s].push(cnt[s]));
    newArr.push(enrolMis.filter(x => x === mi).length);
    dropArr.push(dropMis.filter(x => x === mi).length);
    pauseStartArr.push(pauseMis.filter(x => x === mi).length);
    completesArr.push(compMis.filter(x => x === mi).length);
    newStudentsArr.push([...firstMi.values()].filter(x => x === mi).length);
    const pe = progEvents.filter(x => x.mi === mi);
    levelUps.push(pe.filter(x => x.up).length);
    atsArr.push(pe.reduce((n, x) => n + x.at, 0));
  }

  // status + current subject mix + worksheet mode
  const statusCounts = Object.fromEntries(STATUS_META.map(([k]) => [k, 0]));
  const currentSubj = Object.fromEntries(SUBJECTS.map(s => [s, 0]));
  const modeCounts = { 'Paper': 0, 'Kumon Connect': 0 };
  S.forEach(st => st.subjects.forEach(sub => {
    statusCounts[sub.status] = (statusCounts[sub.status] || 0) + 1;
    if (sub.status === 'current') {
      currentSubj[sub.name] = (currentSubj[sub.name] || 0) + 1;
      modeCounts[sub.worksheetType === 'Kumon Connect' ? 'Kumon Connect' : 'Paper']++;
    }
  }));

  // ---- progress health (active subjects, last recorded level-up) ----
  const progressHealth = { new: 0, onPace: 0, slowing: 0, stalled: 0, noReports: 0 };
  S.forEach(st => st.subjects.forEach(sub => {
    if (sub.status !== 'current' || !inSubj(sub.name)) return;
    const eMi = miFromISO(sub.enrolDate);
    const age = eMi != null ? end - eMi : 99;
    if (age < 2) { progressHealth.new++; return; }
    const prog = arr(sub.progress).filter(pe => miFromISO((pe.month || '') + '-01') != null);
    if (!prog.length) { progressHealth.noReports++; return; }
    let lastUp = null;
    prog.forEach(pe => {
      if (pe.prevLevel && pe.currLevel && normKey(pe.prevLevel) !== normKey(pe.currLevel)) {
        const mi = miFromISO(pe.month + '-01');
        if (lastUp == null || mi > lastUp) lastUp = mi;
      }
    });
    const since = lastUp != null ? end - lastUp : age;
    if (since <= 2) progressHealth.onPace++;
    else if (since <= 5) progressHealth.slowing++;
    else progressHealth.stalled++;
  }));

  // ---- DT → enrollment ----
  const dtMonthly = labels.map(() => ({ dt: 0, enr: 0, pairs: 0, conv: 0 }));
  const idx = mi => mi - start;
  let conducted = 0, upcoming = 0, noResults = 0;
  let sugN = 0, sugMatch = 0;
  const pairs = new Map();

  S.forEach(st => {
    st.diagnosticTests.forEach(dt => {
      if (!inSubj(dt.subject)) return;
      const mi = miFromISO(dt.date);
      if (dt.date > today) { upcoming++; return; }
      const results = dtHasResults(dt);
      if (results) {
        conducted++;
        const sug = normKey(dt.suggestedStart);
        const sub = st.subjects.find(x => x.name === dt.subject);
        const basis = normKey(dt.actualStart || sub?.startLevel);
        if (sug && basis) {
          sugN++;
          if (sug === basis) sugMatch++;
        }
      } else noResults++;
      if (mi != null && mi >= start && mi <= end) dtMonthly[idx(mi)].dt++;
      const key = st.id + '|' + dt.subject;
      const p = pairs.get(key) || { student: st, subject: dt.subject, firstDT: dt.date, lastDT: dt.date, hasResults: false };
      if (dt.date < p.firstDT) p.firstDT = dt.date;
      if (dt.date > p.lastDT) p.lastDT = dt.date;
      if (results) p.hasResults = true;
      pairs.set(key, p);
    });
    st.subjects.forEach(sub => {
      if (!inSubj(sub.name)) return;
      const mi = miFromISO(sub.enrolDate);
      if (mi != null && mi >= start && mi <= end) dtMonthly[idx(mi)].enr++;
    });
  });

  let converted = 0;
  const daysList = [];
  const pending = [];
  const monthMap = new Map();
  const bySubjDT = {};
  SUBJECTS.forEach(s => bySubjDT[s] = { pairs: 0, conv: 0 });

  pairs.forEach(p => {
    const sub = p.student.subjects.find(x => x.name === p.subject);
    p.enrolDate = sub?.enrolDate || '';
    p.converted = !!p.enrolDate;
    const b = bySubjDT[p.subject];
    if (b) {
      b.pairs++;
      if (p.converted) b.conv++;
    }
    const mi = miFromISO(p.firstDT);
    if (mi != null) {
      const mm = monthMap.get(mi) || { pairs: 0, conv: 0 };
      mm.pairs++;
      if (p.converted) mm.conv++;
      monthMap.set(mi, mm);
    }
    if (mi != null && mi >= start && mi <= end) {
      dtMonthly[idx(mi)].pairs++;
      if (p.converted) dtMonthly[idx(mi)].conv++;
    }
    if (p.converted) {
      converted++;
      daysList.push(Math.max(0, diffDays(p.firstDT, p.enrolDate)));
    } else {
      const wait = diffDays(p.lastDT, today);
      if ((p.hasResults && wait >= 14) || (!p.hasResults && wait >= 3)) pending.push({ ...p, wait });
    }
  });
  pending.sort((a, b) => b.wait - a.wait);

  const inquiriesEver = S.reduce((n, st) => n + st.subjects.filter(sub =>
    inSubj(sub.name) && (sub.inquiryDate || sub.status === 'inquiry' || st.diagnosticTests.some(d => d.subject === sub.name))
  ).length, 0);

  const monthKeys = [];
  if (monthMap.size) {
    const minMi = Math.min(...monthMap.keys());
    for (let mi = end; mi >= minMi; mi--) monthKeys.push(mi);
  }

  const dt = {
    conducted, upcoming, noResults, converted,
    pairs: pairs.size, inquiriesEver,
    rate: pct(converted, pairs.size),
    medianDays: median(daysList),
    bySubj: bySubjDT,
    suggest: { n: sugN, match: sugMatch, pct: pct(sugMatch, sugN) },
    monthly: dtMonthly,
    convMonthly: dtMonthly.map(x => Math.round(pct(x.conv, x.pairs))),
    pending, monthMap, monthKeys
  };

  // ---- drop / pause events (date-gated, then scoped to the Range selector) ----
  const cleanReason = r => {
    const s = String(r || '').trim();
    const k = s.toLowerCase().replace(/[\s._\-\/]+/g, '');
    if (!k || ['na','nil','none','null','unknown','notrecorded','noreason','tbc','tbd','?'].includes(k)) return '';
    return s;
  };
  const mode = state.dropMode;
  const allEvents = [];
  let undated = 0;

  S.forEach(st => st.subjects.forEach(sub => {
    if (!inSubj(sub.name)) return;
    if (mode === 'drop') {
      const dMi = dropMiOf(sub);
      const isDrop = sub.status === 'drop';
      const isWinback = sub.resumed === true && !isDrop && dMi != null;
      if (!isDrop && !isWinback) return;
      if (dMi == null) { undated++; return; }
      allEvents.push({
        st, sub, mi: dMi,
        reason: cleanReason(sub.dropReason),
        level: normLevel(sub.currentLevel || sub.startLevel),
        winback: isWinback,
        activeExit: isDrop
      });
    } else {
      const pMi = pauseMiOf(sub);
      if (pMi == null) {
        if (sub.status === 'pause') undated++;
        return;
      }
      allEvents.push({
        st, sub, mi: pMi,
        reason: cleanReason(sub.pauseReason),
        level: normLevel(sub.currentLevel || sub.startLevel),
        winback: sub.resumed === true && sub.status !== 'pause',
        activeExit: sub.status === 'pause'
      });
    }
  }));

  const events = state.dropScope === 'all' ? allEvents : allEvents.filter(e => e.mi >= start && e.mi <= end);
  const scopeText = state.dropScope === 'all' ? t('cs.common.allTimeLower') : `${miLabelLong(start)} – ${miLabelLong(end)}`;

  const audit = allEvents.map(e => {
    const flags = [];
    if (!e.sub.enrolDate) flags.push(t('cs.drops.auditFlagNoEnrol'));
    if (!e.sub.currentLevel) flags.push(t('cs.drops.auditFlagStartOnly'));
    if (!e.reason) flags.push(t('cs.drops.auditFlagNoReason'));
    if (!e.sub.dropBook) flags.push(t('cs.drops.auditFlagNoDropBook'));
    return {
      id: e.st.id,
      name: displayName(e.st),
      subject: e.sub.name,
      level: e.level || '—',
      mi: e.mi,
      reason: e.reason,
      called: e.sub.dropBook?.callStatus === true,
      flags,
      inRange: e.mi >= start && e.mi <= end,
      winback: e.winback
    };
  }).sort((a, b) => (b.mi ?? -1) - (a.mi ?? -1));

  const everSubjects = S.reduce((n, st) => n + st.subjects.filter(s => s.enrolDate && inSubj(s.name)).length, 0);
  const evBySubj = Object.fromEntries(SUBJECTS.map(s => [s, 0]));
  const evByLevel = {};
  const evByLevelBySubj = { 'Math': {}, 'English EFL': {}, 'English ERP': {}, 'Chinese': {} };
  const evByMonth = labels.map(() => 0);
  const reasons = {};
  const tenures = [];
  let calledN = 0, confirmedN = 0, autopayN = 0, contactN = 0, datedN = 0;

  events.forEach(e => {
    evBySubj[e.sub.name] = (evBySubj[e.sub.name] || 0) + 1;
    if (e.level) evByLevel[e.level] = (evByLevel[e.level] || 0) + 1;
    const fam = familyOf(e.sub.name);
    if (e.level && fam) evByLevelBySubj[fam][e.level] = (evByLevelBySubj[fam][e.level] || 0) + 1;
    if (e.mi != null && e.mi >= start && e.mi <= end) evByMonth[e.mi - start]++;
    const rk = e.reason || t('cs.common.notRecorded');
    const key = rk.toLowerCase();
    reasons[key] = reasons[key] || { label: rk, count: 0 };
    reasons[key].count++;
    const em = miFromISO(e.sub.enrolDate);
    if (em != null && e.mi != null) tenures.push(Math.max(0, e.mi - em));
    const dbk = e.sub.dropBook || {};
    if (dbk.callStatus === true) calledN++;
    if (dbk.confirmed === true) confirmedN++;
    if (dbk.exitFormAutopay === true) autopayN++;
    if (e.mi != null) {
      datedN++;
      if (contactBefore(e.st, e.sub.name, miISO(e.mi))) contactN++;
    }
  });

  const levelView = (counts, ladder) => {
    const known = ladder.filter(l => counts[l]);
    const unknown = Object.keys(counts).filter(l => !ladder.includes(l)).sort((a, b) => counts[b] - counts[a]);
    const lbls = [...known, ...unknown.slice(0, 5)];
    const vals = lbls.map(l => counts[l]);
    const otherN = unknown.slice(5).reduce((n, l) => n + counts[l], 0);
    if (otherN > 0) {
      lbls.push(t('cs.common.other'));
      vals.push(otherN);
    }
    return { labels: lbls, vals };
  };

  const levelBySubject = {
    all: levelView(evByLevel, LEVEL_ORDER),
    'Math': levelView(evByLevelBySubj['Math'], LEVEL_LADDER['Math']),
    'English EFL': levelView(evByLevelBySubj['English EFL'], LEVEL_LADDER['English EFL']),
    'English ERP': levelView(evByLevelBySubj['English ERP'], LEVEL_LADDER['English ERP']),
    'Chinese': levelView(evByLevelBySubj['Chinese'], LEVEL_LADDER['Chinese'])
  };
  const levelLabels = levelBySubject.all.labels;
  const levelVals = levelBySubject.all.vals;

  const reasonRows = Object.values(reasons).sort((a, b) => b.count - a.count);
  const bucketVals = TENURE_BUCKETS.map(() => 0);
  tenures.forEach(t => { bucketVals[t <= 3 ? 0 : t <= 6 ? 1 : t <= 12 ? 2 : t <= 24 ? 3 : 4]++; });
  const topLevel = Object.entries(evByLevel).sort((a, b) => b[1] - a[1])[0] || null;

  let saved = 0, winbacks = 0;
  S.forEach(st => st.subjects.forEach(sub => {
    if (!inSubj(sub.name)) return;
    if (sub.pendingRequest && sub.pendingRequest.cancelled) saved++;
    if (sub.resumed === true) winbacks++;
  }));

  const cohort = S.filter(everEnrolled);
  const evStudents = new Set(events.map(e => e.st.id));
  const rateBy = (keyFn, keys) => keys.map(k => {
    const c = cohort.filter(s => keyFn(s) === k);
    const d = c.filter(s => evStudents.has(s.id));
    return { n: c.length, d: d.length, rate: pct(d.length, c.length) };
  });
  const genderRate = rateBy(s => s.gender || 'Not set', ['Male', 'Female']).slice(0, 2);
  const gradeRateKeys = GRADE_ORDER.filter(g => cohort.filter(s => String(s.grade) === g).length >= 2);
  const gradeRate = rateBy(s => String(s.grade), gradeRateKeys);
  const ageRate = AGE_BANDS.map((_, i) => {
    const c = cohort.filter(s => ageBand(ageAt(s.birthday, today)) === i);
    const d = c.filter(s => evStudents.has(s.id));
    return { n: c.length, d: d.length, rate: pct(d.length, c.length) };
  });

  const monthAgg = Array(12).fill(0);
  events.forEach(e => { if (e.mi != null && e.mi > end - 24) monthAgg[e.mi % 12]++; });
  const peakMi = monthAgg.indexOf(Math.max(...monthAgg));

  const drops = {
    mode,
    total: events.length,
    allTotal: allEvents.length,
    scopeText, audit,
    rate: pct(events.length, everSubjects),
    bySubj: evBySubj,
    levelLabels, levelVals, levelBySubject,
    monthly: evByMonth,
    reasons: reasonRows,
    tenureBuckets: bucketVals,
    medianTenure: median(tenures),
    topLevel,
    genderRate, gradeRateKeys, gradeRate, ageRate,
    exit: { called: calledN, confirmed: confirmedN, autopay: autopayN, contact: contactN, dated: datedN },
    saved, winbacks, undated,
    peakMonth: Math.max(...monthAgg) > 0
      ? new Date(2000, peakMi, 1).toLocaleDateString(dateLocale(), { month: 'long' })
      : null
  };

  // ---- demographics ----
  const scopeCohort = state.scope === 'current' ? S.filter(hasCurrent)
    : state.scope === 'dropped' ? S.filter(hasDrop)
    : S.filter(everEnrolled);
  const refFor = st => {
    if (state.scope !== 'dropped') return today;
    let best = null;
    st.subjects.forEach(sub => {
      if (sub.status === 'drop') {
        const d = dropMiOf(sub);
        if (d != null) {
          const iso = miISO(d);
          if (!best || iso < best) best = iso;
        }
      }
    });
    return best || today;
  };
  const ages = [];
  const gCounts = { Male: 0, Female: 0, 'Not set': 0 };
  const gradeCounts = GRADE_ORDER.map(() => 0);
  let gIdxSum = 0, gIdxN = 0;
  scopeCohort.forEach(st => {
    const a = ageAt(st.birthday, refFor(st));
    if (a != null) ages.push(a);
    gCounts[st.gender === 'Male' || st.gender === 'Female' ? st.gender : 'Not set']++;
    const gi = GRADE_IDX.get(String(st.grade));
    if (gi != null) {
      gradeCounts[gi]++;
      gIdxSum += gi;
      gIdxN++;
    }
  });
  const mCount = gCounts.Male, fCount = gCounts.Female, gf = mCount + fCount;
  const demo = {
    count: scopeCohort.length, ages, gCounts, gradeCounts,
    avgAge: ages.length ? ages.reduce((a, b) => a + b, 0) / ages.length : null,
    medAge: median(ages),
    avgGrade: gIdxN ? GRADE_ORDER[Math.max(0, Math.min(GRADE_ORDER.length - 1, Math.round(gIdxSum / gIdxN)))] : null,
    split: gf ? t('cs.gender.splitFmt', { male: Math.round(pct(mCount, gf)), female: Math.round(pct(fCount, gf)) }) : '—'
  };

  // ---- schools ----
  const schoolMap = new Map();
  S.forEach(st => {
    const key = String(st.school || '').trim() || t('cs.common.notRecorded');
    const row = schoolMap.get(key) || { school: key, current: 0, ever: 0, dropped: 0, rate: 0, math: 0, efl: 0, erp: 0, cht: 0, chis: 0 };
    if (hasCurrent(st)) row.current++;
    if (everEnrolled(st)) row.ever++;
    if (hasDrop(st)) row.dropped++;
    st.subjects.forEach(sub => {
      if (sub.status !== 'current') return;
      if (sub.name === 'Math') row.math++;
      else if (sub.name === 'English EFL') row.efl++;
      else if (sub.name === 'English ERP') row.erp++;
      else if (sub.name === 'Chinese (Trad)') row.cht++;
      else if (sub.name === 'Chinese (Simp)') row.chis++;
    });
    schoolMap.set(key, row);
  });
  const schools = [...schoolMap.values()];
  schools.forEach(r => r.rate = pct(r.dropped, r.ever));

  // ---- grade table ----
  const gradeEver = GRADE_ORDER.map(() => 0), gradeDrop = GRADE_ORDER.map(() => 0), gradeCur = GRADE_ORDER.map(() => 0);
  S.forEach(st => {
    const gi = GRADE_IDX.get(String(st.grade));
    if (gi == null) return;
    if (everEnrolled(st)) gradeEver[gi]++;
    if (hasDrop(st)) gradeDrop[gi]++;
    if (hasCurrent(st)) gradeCur[gi]++;
  });
  const gradeModel = { cur: gradeCur, ever: gradeEver, drop: gradeDrop, rate: gradeEver.map((n, i) => pct(gradeDrop[i], n)) };

  // ---- action lists ----
  const returning = [], stalled = [], uncalled = [], upcomingReq = [];
  S.forEach(st => st.subjects.forEach(sub => {
    if (sub.status === 'pause') {
      const ty = parseInt(sub.pauseToYear), tm = parseInt(sub.pauseToMonth);
      const pMi = pauseMiOf(sub);
      if (ty && tm) {
        const to = miOf(ty, tm);
        if (to >= end && to <= end + 2) returning.push({ st, sub, to });
      } else if (pMi != null && pMi <= end - 3) {
        stalled.push({ st, sub, months: end - pMi });
      }
    }
    if ((sub.status === 'drop' || sub.status === 'pause') && !(sub.dropBook && sub.dropBook.callStatus === true)) {
      const mi = sub.status === 'drop' ? dropMiOf(sub) : pauseMiOf(sub);
      uncalled.push({ st, sub, mi, type: sub.status, reason: sub.status === 'drop' ? sub.dropReason : sub.pauseReason });
    }
    const pr = sub.pendingRequest;
    if (pr && !pr.cancelled && pr.type) {
      const y = parseInt(pr.type === 'drop' ? pr.dropYear : pr.pauseFromYear);
      const m = parseInt(pr.type === 'drop' ? pr.dropMonth : pr.pauseFromMonth);
      if (y && m) {
        const mi = miOf(y, m);
        const due = mi <= end && (sub.status === 'current' || sub.status === 'inquiry');
        if (mi >= end || due) {
          upcomingReq.push({
            st, sub, mi, type: pr.type, reason: pr.reason || '', due,
            called: !!(sub.dropBook && sub.dropBook.callStatus === true)
          });
        }
      }
    }
  }));
  returning.sort((a, b) => a.to - b.to);
  stalled.sort((a, b) => b.months - a.months);
  uncalled.sort((a, b) => (b.mi ?? -1) - (a.mi ?? -1));
  upcomingReq.sort((a, b) => a.mi - b.mi);

  // ---- KPIs ----
  const last = a => a[a.length - 1] ?? 0, prev = a => a[a.length - 2] ?? 0;
  const kpi = {
    active: last(total), activeD: last(total) - prev(total),
    subjects: last(totalSubs), subjectsD: last(totalSubs) - prev(totalSubs),
    newM: last(newStudentsArr), newD: last(newStudentsArr) - prev(newStudentsArr),
    dropsM: last(dropArr), dropsD: last(dropArr) - prev(dropArr),
    paused: last(pausedArr), pausedD: last(pausedArr) - prev(pausedArr)
  };

  // ---- insights ----
  const insights = [];
  if (drops.topLevel && drops.total > 0) {
    const topSub = Object.entries(drops.bySubj).sort((a, b) => b[1] - a[1])[0];
    insights.push({
      ico: '🎯',
      txt: t('cs.insights.topLevelCluster', {
        events: modesWord(mode),
        scope: scopeText,
        level: drops.topLevel[0],
        count: drops.topLevel[1],
        ledBy: topSub && topSub[1] > 0 ? t('cs.insights.ledBySuffix', { subject: subjLabel(topSub[0]) }) : ''
      }),
      go: 'drops'
    });
  }
  if (state.dropScope === 'range' && drops.allTotal > drops.total) {
    const out = drops.allTotal - drops.total;
    insights.push({
      ico: '🗓',
      txt: t('cs.insights.olderOutside', { count: out, mode: modeWord(mode) }),
      go: 'drops'
    });
  }
  if (drops.undated > 0) {
    insights.push({
      ico: '🧹',
      txt: t('cs.insights.undatedExcluded', { count: drops.undated, mode: modeWord(mode) }),
      go: 'drops'
    });
  }
  if (drops.medianTenure != null) {
    const peakN = Math.max(...drops.tenureBuckets);
    const peakBand = TENURE_BUCKETS[drops.tenureBuckets.indexOf(peakN)];
    insights.push({
      ico: '⏱',
      txt: t(mode === 'drop' ? 'cs.insights.medianTenureDrop' : 'cs.insights.medianTenurePause', {
        months: drops.medianTenure,
        peakSuffix: peakN > 0 ? t('cs.insights.tenurePeakSuffix', { mode: modeWord(mode), count: peakN, band: peakBand }) : ''
      }),
      go: 'drops'
    });
  }
  if (drops.exit.dated >= 5) {
    const cp = Math.round(pct(drops.exit.contact, drops.exit.dated));
    insights.push({
      ico: cp < 50 ? '📵' : '📞',
      txt: t('cs.insights.followupRate', {
        pct: cp,
        mode: modeWord(mode),
        hint: cp < 50 ? t('cs.insights.followupHint') : ''
      }),
      go: 'drops'
    });
  }
  if (drops.exit.dated > 0 && drops.exit.called < drops.total) {
    const un = uncalled.length;
    if (un > 0) {
      insights.push({
        ico: '🗂',
        txt: t('cs.insights.uncalledDropBook', { count: un }),
        go: 'actions'
      });
    }
  }
  if (drops.peakMonth) {
    insights.push({
      ico: '📅',
      txt: t('cs.insights.peakMonth', { month: drops.peakMonth, mode: modeWord(mode) }),
      go: 'drops'
    });
  }
  if (dt.pairs > 0) {
    insights.push({
      ico: '🧪',
      txt: t('cs.insights.dtSummary', {
        rate: Math.round(dt.rate),
        medianSuffix: dt.medianDays != null ? t('cs.insights.dtMedianSuffix', { days: Math.round(dt.medianDays) }) : '',
        pending: dt.pending.length,
        noResultsSuffix: dt.noResults > 0 ? t('cs.insights.dtNoResultsSuffix', { count: dt.noResults }) : ''
      }),
      go: 'dt'
    });
  }
  if (dt.suggest.n >= 5) {
    insights.push({
      ico: '🎯',
      txt: t('cs.insights.dtSuggestMatch', { pct: Math.round(dt.suggest.pct), total: dt.suggest.n }),
      go: 'dt'
    });
  }
  if (drops.saved + drops.winbacks > 0) {
    insights.push({
      ico: '🛟',
      txt: t('cs.insights.retentionWins', { saved: drops.saved, winbacks: drops.winbacks }),
      go: 'drops'
    });
  }
  const topSchool = [...schools].sort((a, b) => b.current - a.current)[0];
  if (topSchool && kpi.active > 0) {
    insights.push({
      ico: '🏫',
      txt: t('cs.insights.topSchool', { school: topSchool.school, pct: Math.round(pct(topSchool.current, kpi.active)), count: topSchool.current }),
      go: 'schools'
    });
  }
  if (returning.length > 0) {
    insights.push({
      ico: '🔜',
      txt: t('cs.insights.returningSoon', { count: returning.length }),
      go: 'actions'
    });
  }
  const net = newArr.reduce((a, b) => a + b, 0) - dropArr.reduce((a, b) => a + b, 0);
  insights.push({
    ico: net >= 0 ? '📈' : '📉',
    txt: t('cs.insights.netChange', {
      range: state.range,
      net: `${net >= 0 ? '+' : ''}${net}`,
      enrolled: newArr.reduce((a, b) => a + b, 0),
      dropped: dropArr.reduce((a, b) => a + b, 0),
      completed: completesArr.reduce((a, b) => a + b, 0)
    }),
    go: 'growth'
  });

  return {
    labels, start, end, total, totalSubs, perSubj, pausedArr, newArr, dropArr,
    pauseStartArr, completesArr, newStudentsArr, levelUps, atsArr, statusCounts,
    currentSubj, modeCounts, progressHealth, dt, drops, demo, schools, gradeModel,
    returning, stalled, uncalled, upcomingReq, kpi, insights, recordCount: S.length
  };
}

/* ---------------- charts ---------------- */
function ensureChartLib() {
  return new Promise(res => {
    if (window.Chart) return res();
    const s = $('chartjsLib');
    if (!s) return res();
    let done = false;
    const fin = () => { if (!done) { done = true; res(); } };
    s.addEventListener('load', fin, { once: true });
    s.addEventListener('error', fin, { once: true });
    setTimeout(fin, 5000);
  });
}

const areaFill = (hex, a = .28) => ctx => {
  const ch = ctx.chart, area = ch.chartArea;
  if (!area) return hexRgba(hex, a);
  const g = ch.ctx.createLinearGradient(0, area.top, 0, area.bottom);
  g.addColorStop(0, hexRgba(hex, a));
  g.addColorStop(1, hexRgba(hex, .02));
  return g;
};

const isDarkTheme = () => document.documentElement.getAttribute('data-theme') === 'dark';

const barValuesPlugin = {
  id: 'barValues',
  afterDatasetsDraw(c) {
    const o = c.options.plugins.barValues;
    if (!o || !o.display) return;
    const ctx = c.ctx, horiz = c.options.indexAxis === 'y';
    ctx.save();
    ctx.font = '700 10px -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = isDarkTheme() ? '#cbd5e1' : '#475569';
    c.data.datasets.forEach((ds, di) => {
      const meta = c.getDatasetMeta(di);
      if (meta.type !== 'bar' || !c.isDatasetVisible(di)) return;
      meta.data.forEach((el, i) => {
        const v = ds.data[i];
        if (!v) return;
        const t = o.suffix ? Number(v).toFixed(0) + o.suffix : String(v);
        if (horiz) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(t, Math.min(el.x + 5, c.chartArea.right - ctx.measureText(t).width - 2), el.y);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(t, el.x, Math.max(el.y - 4, c.chartArea.top + 10));
        }
      });
    });
    ctx.restore();
  }
};

const centerTextPlugin = {
  id: 'centerText',
  afterDraw(c) {
    const o = c.options.plugins.centerText;
    if (!o || !o.display) return;
    const m = c.getDatasetMeta(0);
    if (!m.data.length) return;
    const { x, y } = m.data[0];
    const ctx = c.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 22px -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = isDarkTheme() ? '#f1f5f9' : '#0f2740';
    ctx.fillText(String(o.text ?? ''), x, y - 8);
    ctx.font = '600 10px -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = isDarkTheme() ? '#94a3b8' : '#64748b';
    ctx.fillText(String(o.sub ?? ''), x, y + 13);
    ctx.restore();
  }
};

function baseOpts(extra = {}) {
  const dark = isDarkTheme();
  const tickCol = dark ? '#94a3b8' : '#64748b';
  const gridCol = dark ? 'rgba(148,163,184,.14)' : 'rgba(148,163,184,.18)';
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: dark ? '#1e293b' : '#0f2740',
        titleColor: '#e2e8f0',
        bodyColor: '#cbd5e1',
        padding: 10,
        cornerRadius: 8,
        boxPadding: 4,
        callbacks: extra.afterLabel ? { afterLabel: extra.afterLabel } : {}
      }
    },
    scales: {
      x: { grid: { display: false }, ticks: { color: tickCol, font: { size: 10 } } },
      y: {
        beginAtZero: true,
        grid: { color: gridCol },
        border: { display: false },
        ticks: { color: tickCol, font: { size: 10 }, precision: 0 }
      }
    },
    animation: { duration: reducedMotion ? 0 : 500 },
    ...extra.opts
  };
}

const rateAfterLabel = ctx => {
  const e = ctx.chart.$extra?.[ctx.dataIndex];
  return e ? t('cs.drops.rateTooltip', { d: e.d, n: e.n }) : '';
};

function mkBar(id, labels, color, opts = {}) {
  const el = $(id);
  if (!el || !window.Chart) return null;
  const horiz = !!opts.horizontal;
  const o = baseOpts({ afterLabel: opts.rate ? rateAfterLabel : null });
  o.indexAxis = horiz ? 'y' : 'x';
  o.plugins.barValues = { display: true, suffix: opts.suffix || '' };
  if (opts.suffix === '%') (horiz ? o.scales.x : o.scales.y).max = 100;
  if (horiz) {
    o.scales.y.grid = { display: false };
    o.scales.x.grid = { color: 'rgba(148,163,184,.18)' };
    o.scales.x.beginAtZero = true;
  }
  return new Chart(el, {
    type: 'bar',
    data: {
      labels,
      datasets: [{ data: labels.map(() => 0), backgroundColor: color, borderRadius: 6, maxBarThickness: 34 }]
    },
    options: o
  });
}

function mkDoughnut(id, labels, colors, sub) {
  const el = $(id);
  if (!el || !window.Chart) return null;
  const dark = isDarkTheme();
  return new Chart(el, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{ data: labels.map(() => 0), backgroundColor: colors, borderWidth: 2, borderColor: dark ? '#131e32' : '#fff', hoverOffset: 8 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '68%',
      plugins: {
        legend: {
          display: true, position: 'bottom',
          labels: { usePointStyle: true, boxWidth: 8, padding: 12, font: { size: 11 }, color: dark ? '#cbd5e1' : '#475569' }
        },
        centerText: { display: true, text: '0', sub },
        tooltip: { backgroundColor: dark ? '#1e293b' : '#0f2740', padding: 10, cornerRadius: 8 }
      },
      animation: { duration: reducedMotion ? 0 : 600 }
    }
  });
}

function mkSpark(id, hex) {
  const el = $(id);
  if (!el || !window.Chart) return null;
  return new Chart(el, {
    type: 'line',
    data: {
      labels: [],
      datasets: [{ data: [], borderColor: hex, borderWidth: 2, pointRadius: 0, tension: .45, fill: true, backgroundColor: areaFill(hex, .25) }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      events: [],
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
      animation: { duration: reducedMotion ? 0 : 400 }
    }
  });
}

const legendBottom = () => ({
  display: true,
  position: 'bottom',
  labels: { usePointStyle: true, boxWidth: 8, padding: 12, font: { size: 11 } }
});

function createCharts() {
  if (!window.Chart) {
    document.querySelectorAll('.chart-box').forEach(b => {
      b.innerHTML = `<div class="chart-fallback">${esc(t('cs.empty.chartsOffline'))}</div>`;
    });
    document.querySelectorAll('.spark-box').forEach(b => b.style.display = 'none');
    return;
  }
  Chart.register(barValuesPlugin, centerTextPlugin);
  Chart.defaults.font.family = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  Chart.defaults.color = isDarkTheme() ? '#94a3b8' : '#64748b';

  function syncChartsTheme() {
    const dark = isDarkTheme();
    const tickCol = dark ? '#94a3b8' : '#64748b';
    const legendCol = dark ? '#cbd5e1' : '#475569';
    const gridCol = dark ? 'rgba(148,163,184,.14)' : 'rgba(148,163,184,.18)';
    const donutBorder = dark ? '#131e32' : '#fff';
    Chart.defaults.color = tickCol;
    Object.values(C).forEach(ch => {
      if (!ch || !ch.options) return;
      if (ch.options.scales) {
        ['x', 'y'].forEach(ax => {
          const s = ch.options.scales[ax];
          if (!s) return;
          if (s.ticks) s.ticks.color = tickCol;
          if (s.grid && s.grid.display !== false) s.grid.color = gridCol;
        });
      }
      if (ch.options.plugins?.legend?.labels) ch.options.plugins.legend.labels.color = legendCol;
      if (ch.config?.type === 'doughnut' && ch.data?.datasets?.[0]) {
        ch.data.datasets[0].borderColor = donutBorder;
      }
      if (ch === C.headcount && ch.data?.datasets?.[0]) {
        const col = dark ? '#7dd3fc' : '#0f2740';
        ch.data.datasets[0].borderColor = col;
        ch.data.datasets[0].backgroundColor = areaFill(col, .16);
      }
      ch.update('none');
    });
  }
  window.addEventListener('kumon-theme-change', syncChartsTheme);

  C.progress = mkDoughnut('statusChart',
    [t('cs.overview.phNew'), t('cs.overview.phOnPace'), t('cs.overview.phSlowing'), t('cs.overview.phStalled'), t('cs.overview.phNoReports')],
    ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#94a3b8'], t('cs.overview.phCenterOnPace'));
  if (C.progress) {
    C.progress.options.plugins.tooltip.callbacks = {
      label: ctx => {
        const tot = ctx.dataset.data.reduce((a, b) => a + (+b || 0), 0);
        return t('cs.overview.phTooltip', { label: ctx.label, count: ctx.parsed, pct: tot > 0 ? Math.round(pct(ctx.parsed, tot)) : 0 });
      }
    };
  }
  C.subject = mkDoughnut('subjectChart', SUBJECTS.map(s => subjShort(s)), SUBJECTS.map(s => SUBJ_COLOR[s]), t('cs.overview.activeNote'));
  C.mode = mkDoughnut('modeChart', [t('cs.mode.paper'), t('cs.mode.kc')], ['#4682B4', '#0d9488'], t('cs.overview.activeNote'));

  const hc = $('headcountChart');
  if (hc) {
    C.headcount = new Chart(hc, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { _key: 'Total', label: t('cs.growth.dsTotal'), data: [], borderColor: isDarkTheme() ? '#7dd3fc' : '#0f2740', borderWidth: 3, pointRadius: 2, tension: .35, fill: true, backgroundColor: areaFill(isDarkTheme() ? '#7dd3fc' : '#0f2740', .16) },
          ...SUBJECTS.map(s => ({
            _key: s, label: subjLabel(s), data: [], borderColor: SUBJ_COLOR[s], borderWidth: 2, pointRadius: 0,
            tension: .35, fill: false, backgroundColor: areaFill(SUBJ_COLOR[s], .25)
          }))
        ]
      },
      options: (() => {
        const o = baseOpts();
        o.plugins.legend = legendBottom();
        o.interaction = { mode: 'index', intersect: false };
        return o;
      })()
    });
  }

  const ik = $('intakeChart');
  if (ik) {
    C.intake = new Chart(ik, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          { label: t('cs.growth.dsNewSubjects'), data: [], backgroundColor: '#16a34a', borderRadius: 5, maxBarThickness: 18 },
          { label: t('cs.growth.dsDrops'), data: [], backgroundColor: '#dc2626', borderRadius: 5, maxBarThickness: 18 },
          { label: t('cs.growth.dsPauseStarts'), data: [], backgroundColor: '#d97706', borderRadius: 5, maxBarThickness: 18 },
          { label: t('cs.growth.dsCompletes'), data: [], backgroundColor: '#6d28d9', borderRadius: 5, maxBarThickness: 18 },
          { label: t('cs.growth.dsNet'), data: [], type: 'line', borderColor: '#0f2740', borderWidth: 2, pointRadius: 2, tension: .35 }
        ]
      },
      options: (() => {
        const o = baseOpts();
        o.plugins.legend = legendBottom();
        o.interaction = { mode: 'index', intersect: false };
        o.scales.y.beginAtZero = false;
        return o;
      })()
    });
  }

  const lu = $('levelUpChart');
  if (lu) {
    C.levelUp = new Chart(lu, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          { label: t('cs.growth.dsLevelUps'), data: [], backgroundColor: '#0d9488', borderRadius: 5, maxBarThickness: 22 },
          { label: t('cs.growth.dsAts'), data: [], type: 'line', borderColor: '#2563eb', borderWidth: 2.5, pointRadius: 2, tension: .35, fill: true, backgroundColor: areaFill('#2563eb', .15) }
        ]
      },
      options: (() => {
        const o = baseOpts();
        o.plugins.legend = legendBottom();
        o.interaction = { mode: 'index', intersect: false };
        return o;
      })()
    });
  }

  C.dtSubject = mkBar('dtSubjectChart', SUBJECTS.map(s => subjShort(s)), SUBJECTS.map(s => SUBJ_COLOR[s]), { horizontal: true, suffix: '%' });
  if (C.dtSubject) {
    C.dtSubject.options.plugins.tooltip.callbacks.afterLabel = ctx => {
      const e = C.dtSubject.$extra?.[ctx.dataIndex];
      return e ? t('cs.dt.bySubjectTooltip', { conv: e.conv, pairs: e.pairs }) : '';
    };
  }

  const dm = $('dtMonthlyChart');
  if (dm) {
    C.dtMonthly = new Chart(dm, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          { label: t('cs.dt.dsPastDts'), data: [], backgroundColor: '#2563eb', borderRadius: 5, maxBarThickness: 22 },
          { label: t('cs.dt.dsNewEnrollments'), data: [], type: 'line', borderColor: '#16a34a', borderWidth: 2.5, pointRadius: 2, tension: .35, fill: true, backgroundColor: areaFill('#16a34a', .18) }
        ]
      },
      options: (() => {
        const o = baseOpts();
        o.plugins.legend = legendBottom();
        o.interaction = { mode: 'index', intersect: false };
        return o;
      })()
    });
  }

  C.dropSubject = mkBar('dropSubjectChart', SUBJECTS.map(s => subjShort(s)), SUBJECTS.map(s => SUBJ_COLOR[s]));
  C.dropLevel = mkBar('dropLevelChart', [], '#dc2626');
  C.dropTrend = mkBar('dropTrendChart', [], '#dc2626');
  C.dropReason = mkBar('dropReasonChart', [], '#be185d', { horizontal: true });
  C.dropTenure = mkBar('dropTenureChart', TENURE_BUCKETS, '#0d9488');
  C.dropGender = mkBar('dropGenderChart', [t('cs.gender.male'), t('cs.gender.female')], GENDER_COLORS.slice(0, 2), { suffix: '%', rate: true });
  C.dropGrade = mkBar('dropGradeChart', [], '#4682B4', { suffix: '%', rate: true });
  C.dropAge = mkBar('dropAgeChart', AGE_BANDS, '#7c3aed', { suffix: '%', rate: true });
  C.gender = mkDoughnut('genderChart', [t('cs.gender.male'), t('cs.gender.female'), t('cs.gender.notSet')], GENDER_COLORS, t('cs.demo.genderCenter'));
  C.age = mkBar('ageChart', AGE_BANDS, '#0d9488');
  C.grade = mkBar('gradeChart', GRADE_ORDER, '#2563eb');
  C.school = mkBar('schoolChart', [], CYCLE[0], { horizontal: true });

  const gr = $('gradeRateChart');
  if (gr) {
    C.gradeRate = new Chart(gr, {
      type: 'bar',
      data: {
        labels: GRADE_ORDER,
        datasets: [
          { label: t('cs.schools.dsCurrentStudents'), data: [], backgroundColor: '#2563eb', borderRadius: 5, maxBarThickness: 26, yAxisID: 'y' },
          { label: t('cs.schools.dsDropRate'), data: [], type: 'line', borderColor: '#dc2626', borderWidth: 2.5, pointRadius: 3, pointBackgroundColor: '#dc2626', tension: .3, yAxisID: 'y2' }
        ]
      },
      options: (() => {
        const o = baseOpts();
        o.plugins.legend = legendBottom();
        o.interaction = { mode: 'index', intersect: false };
        o.scales.y2 = {
          position: 'right', min: 0, max: 100,
          grid: { display: false }, border: { display: false },
          ticks: { color: '#dc2626', font: { size: 10 }, callback: v => v + '%' }
        };
        return o;
      })()
    });
  }

  C.sparkActive = mkSpark('kActiveSpark', '#2563eb');
  C.sparkNew = mkSpark('kNewSpark', '#16a34a');
  C.sparkDrops = mkSpark('kDropsSpark', '#dc2626');
  C.sparkConv = mkSpark('kConvSpark', '#7c3aed');
}

function setBar(chart, labels, values, colors) {
  if (!chart) return;
  chart.data.labels = labels;
  chart.data.datasets[0].data = values;
  if (colors) chart.data.datasets[0].backgroundColor = colors;
  chart.update();
}

function setDoughnut(chart, values, total) {
  if (!chart) return;
  chart.data.datasets[0].data = values;
  chart.options.plugins.centerText.text = String(total);
  chart.update();
}

function setSpark(chart, values) {
  if (!chart) return;
  chart.data.labels = values.map((_, i) => i);
  chart.data.datasets[0].data = values;
  chart.update('none');
}

/* ---------------- render ---------------- */
function renderAll() {
  if (!M) return;
  const m = M;
  $('csCenterName').textContent = CENTER_NAME;

  animateNumber($('kActive'), m.kpi.active);
  setDelta($('kActiveD'), m.kpi.activeD);
  animateNumber($('kSubjects'), m.kpi.subjects);
  setDelta($('kSubjectsD'), m.kpi.subjectsD);
  animateNumber($('kNew'), m.kpi.newM);
  setDelta($('kNewD'), m.kpi.newD);
  animateNumber($('kDrops'), m.kpi.dropsM);
  setDelta($('kDropsD'), m.kpi.dropsD, true);
  animateNumber($('kPaused'), m.kpi.paused);
  setDelta($('kPausedD'), m.kpi.pausedD, true);
  renderConvCard();

  setSpark(C.sparkActive, m.total);
  setSpark(C.sparkNew, m.newStudentsArr);
  setSpark(C.sparkDrops, m.dropArr);

  const ph = m.progressHealth;
  const phVals = [ph.new, ph.onPace, ph.slowing, ph.stalled, ph.noReports];
  const phJudged = ph.onPace + ph.slowing + ph.stalled;
  if (C.progress) {
    C.progress.options.plugins.centerText.sub = phJudged > 0 ? t('cs.overview.phCenterOnPace') : t('cs.overview.phCenterSubjects');
    setDoughnut(C.progress, phVals, phJudged > 0 ? Math.round(pct(ph.onPace, phJudged)) + '%' : String(phVals.reduce((a, b) => a + b, 0)));
  }
  const phNote = $('progressNote');
  if (phNote) {
    phNote.textContent = ph.stalled > 0
      ? t('cs.overview.phNoteStalled', { count: ph.stalled })
      : ph.slowing > 0
        ? t('cs.overview.phNoteSlowing', { count: ph.slowing })
        : phJudged > 0
          ? t('cs.overview.phNoteGood')
          : t('cs.overview.phNoteEmpty');
  }

  setDoughnut(C.subject, SUBJECTS.map(s => m.currentSubj[s]), Object.values(m.currentSubj).reduce((a, b) => a + b, 0));
  setDoughnut(C.mode, [m.modeCounts['Paper'], m.modeCounts['Kumon Connect']], m.modeCounts['Paper'] + m.modeCounts['Kumon Connect']);

  $('insightsList').innerHTML = m.insights.slice(0, 7).map(i =>
    `<li><button data-go="${i.go}"><span class="ins-ico">${i.ico}</span><span>${esc(i.txt)}</span></button></li>`
  ).join('');

  if (C.headcount) {
    const stacked = state.trendMode === 'stacked';
    C.headcount.data.labels = m.labels;
    C.headcount.data.datasets.forEach(ds => {
      const k = ds._key || ds.label;
      if (k === 'Total') {
        ds.data = m.total;
        ds.hidden = stacked;
      } else {
        ds.data = m.perSubj[k];
        ds.hidden = state.subject !== 'all' && k !== state.subject;
        ds.fill = stacked ? 'origin' : false;
        ds.backgroundColor = stacked ? hexRgba(SUBJ_COLOR[k], .55) : areaFill(SUBJ_COLOR[k], .25);
      }
    });
    C.headcount.options.scales.y.stacked = stacked;
    C.headcount.update();
  }

  if (C.intake) {
    C.intake.data.labels = m.labels;
    C.intake.data.datasets[0].data = m.newArr;
    C.intake.data.datasets[1].data = m.dropArr;
    C.intake.data.datasets[2].data = m.pauseStartArr;
    C.intake.data.datasets[3].data = m.completesArr;
    C.intake.data.datasets[4].data = m.newArr.map((v, i) => v - m.dropArr[i]);
    C.intake.update();
  }

  if (C.levelUp) {
    C.levelUp.data.labels = m.labels;
    C.levelUp.data.datasets[0].data = m.levelUps;
    C.levelUp.data.datasets[1].data = m.atsArr;
    C.levelUp.update();
  }

  renderMonthlyTable();

  // DT
  const fMax = Math.max(m.dt.inquiriesEver, 1);
  const steps = [
    ['f1', t('cs.dt.funnelInquiries'), m.dt.inquiriesEver],
    ['f2', t('cs.dt.funnelTaken'), m.dt.pairs],
    ['f3', t('cs.dt.funnelEnrolled'), m.dt.converted]
  ];
  let fh = '';
  steps.forEach(([cls, label, val], i) => {
    if (i > 0) {
      const prev = steps[i - 1][2];
      fh += `<div class="funnel-arrow">${esc(t('cs.dt.funnelProceed', { pct: prev > 0 ? Math.round(pct(val, prev)) : 0 }))}</div>`;
    }
    fh += `<div class="funnel-step ${cls}" style="width:${Math.max(22, pct(val, fMax))}%"><span>${esc(label)}</span><b>${val}</b></div>`;
  });
  $('dtFunnel').innerHTML = fh;

  animateNumber($('dtTotal'), m.dt.conducted);
  animateNumber($('dtUpcoming'), m.dt.upcoming);
  animateNumber($('dtNoResults'), m.dt.noResults);
  animateNumber($('dtConverted'), m.dt.converted);
  $('dtConvRate').textContent = Math.round(m.dt.rate) + '%';
  $('dtMedianDays').textContent = m.dt.medianDays != null ? t('cs.common.daysShort', { n: Math.round(m.dt.medianDays) }) : '—';
  $('dtSuggest').textContent = m.dt.suggest.n > 0 ? Math.round(m.dt.suggest.pct) + '%' : '—';

  if (C.dtSubject) {
    C.dtSubject.$extra = SUBJECTS.map(s => ({ pairs: m.dt.bySubj[s].pairs, conv: m.dt.bySubj[s].conv }));
    setBar(C.dtSubject, SUBJECTS.map(s => subjShort(s)), SUBJECTS.map(s => Math.round(pct(m.dt.bySubj[s].conv, m.dt.bySubj[s].pairs))));
  }
  if (C.dtMonthly) {
    C.dtMonthly.data.labels = m.labels;
    C.dtMonthly.data.datasets[0].data = m.dt.monthly.map(x => x.dt);
    C.dtMonthly.data.datasets[1].data = m.dt.monthly.map(x => x.enr);
    C.dtMonthly.update();
  }
  renderPending();

  // drops
  const d = m.drops, modeColor = d.mode === 'drop' ? '#dc2626' : '#d97706';
  syncDropScopeSeg();
  $('dTotalLbl').textContent = d.mode === 'drop' ? t('cs.drops.kpiDroppedSubjects') : t('cs.drops.kpiPauseEvents');
  animateNumber($('dTotal'), d.total);
  $('dRate').textContent = Math.round(d.rate) + '%';
  $('dTenure').textContent = d.medianTenure != null ? t('cs.common.monthsShort', { n: d.medianTenure }) : '—';
  $('dTopLevel').textContent = d.topLevel ? `${d.topLevel[0]} (${d.topLevel[1]})` : '—';
  $('dCalled').textContent = d.total > 0 ? Math.round(pct(d.exit.called, d.total)) + '%' : '—';
  $('dContact').textContent = d.exit.dated > 0 ? Math.round(pct(d.exit.contact, d.exit.dated)) + '%' : '—';

  const topReason = d.reasons[0];
  const undatedNote = d.undated > 0 ? t('cs.drops.insightUndated', { count: d.undated, mode: modeWord(d.mode) }) : '';
  const olderNote = (state.dropScope === 'range' && d.allTotal > d.total)
    ? t('cs.drops.insightOlder', { count: d.allTotal - d.total })
    : '';
  $('dropInsight').innerHTML = d.total === 0
    ? esc(t('cs.drops.insightEmpty', { mode: modeWord(d.mode), scope: d.scopeText, undated: undatedNote, older: olderNote }))
    : `📌 <span>${t('cs.drops.insightSummary', {
        total: d.total,
        mode: modeWord(d.mode),
        scope: esc(d.scopeText),
        forSubject: state.subject !== 'all' ? esc(t('cs.drops.insightForSubject', { subject: subjLabel(state.subject) })) : '',
        topLevel: d.topLevel ? t('cs.drops.insightTopLevel', { badge: `<span class="level-badge">${esc(d.topLevel[0])}</span>`, count: d.topLevel[1] }) : '',
        topReason: topReason ? esc(t('cs.drops.insightTopReason', { reason: topReason.label, count: topReason.count })) : '',
        peakMonth: d.peakMonth ? esc(t('cs.drops.insightPeakMonth', { month: d.peakMonth })) : '',
        undated: esc(undatedNote),
        older: esc(olderNote)
      })}</span>`;

  setBar(C.dropSubject, SUBJECTS.map(s => subjShort(s)), SUBJECTS.map(s => d.bySubj[s] || 0));
  renderLevelChart();
  setBar(C.dropTrend, m.labels, d.monthly, modeColor);
  const top8 = d.reasons.slice(0, 8);
  setBar(C.dropReason, top8.map(r => r.label.length > 26 ? r.label.slice(0, 25) + '…' : r.label), top8.map(r => r.count));
  setBar(C.dropTenure, TENURE_BUCKETS, d.tenureBuckets);
  if (C.dropGender) {
    C.dropGender.$extra = d.genderRate;
    setBar(C.dropGender, [t('cs.gender.male'), t('cs.gender.female')], d.genderRate.map(x => +x.rate.toFixed(1)));
  }
  if (C.dropGrade) {
    C.dropGrade.$extra = d.gradeRate;
    setBar(C.dropGrade, d.gradeRateKeys, d.gradeRate.map(x => +x.rate.toFixed(1)));
  }
  if (C.dropAge) {
    C.dropAge.$extra = d.ageRate;
    setBar(C.dropAge, AGE_BANDS, d.ageRate.map(x => +x.rate.toFixed(1)));
  }
  $('reasonList').innerHTML = d.reasons.length
    ? d.reasons.map(r => `<li><span>${esc(r.label)}</span><span>${r.count} · ${Math.round(pct(r.count, d.total))}%</span></li>`).join('')
    : `<li><span>${esc(t('cs.drops.noReasonsRecorded'))}</span><span>0</span></li>`;
  renderExitBars();
  renderDropAudit();

  // demographics
  const g = m.demo;
  $('demoNote').textContent = state.scope === 'current'
    ? t('cs.demo.subCurrent')
    : state.scope === 'dropped'
      ? t('cs.demo.subDropped')
      : t('cs.demo.subAll');
  $('gAvgAge').textContent = g.avgAge != null ? g.avgAge.toFixed(1) : '—';
  $('gMedAge').textContent = g.medAge != null ? g.medAge.toFixed(1) : '—';
  $('gAvgGrade').textContent = g.avgGrade ?? '—';
  $('gSplit').textContent = g.split;
  setDoughnut(C.gender, [g.gCounts.Male, g.gCounts.Female, g.gCounts['Not set']], g.count);
  const bandVals = AGE_BANDS.map(() => 0);
  g.ages.forEach(a => bandVals[ageBand(a)]++);
  setBar(C.age, AGE_BANDS, bandVals);
  setBar(C.grade, GRADE_ORDER, g.gradeCounts);

  // schools & grades
  if (C.school) {
    const top = [...m.schools].sort((a, b) => b.current - a.current).slice(0, 10);
    setBar(C.school,
      top.map(r => r.school.length > 30 ? r.school.slice(0, 29) + '…' : r.school),
      top.map(r => r.current),
      top.map((_, i) => CYCLE[i % CYCLE.length]));
  }
  renderHeatmap();
  renderSchoolTable();
  if (C.gradeRate) {
    C.gradeRate.data.datasets[0].data = m.gradeModel.cur;
    C.gradeRate.data.datasets[1].data = m.gradeModel.rate.map(v => +v.toFixed(1));
    C.gradeRate.update();
  }
  renderActions();

  $('dataNote').textContent = t('cs.footer.dataNote', {
    center: centerId || t('cs.common.none'),
    raw: RAW_COUNT,
    withSubj: m.recordCount,
    sample: state.demo ? t('cs.common.sampleDataTag') : ''
  });
  $('genTime').textContent = t('cs.footer.generated', { time: new Date().toLocaleString(dateLocale()) });
}

function renderMonthlyTable() {
  const m = M;
  if (!m) return;
  let h = `<thead><tr><th>${esc(t('cs.growth.thMonth'))}</th><th class="num">${esc(t('cs.growth.thTotal'))}</th>` +
    SUBJECTS.map(s => `<th class="num">${esc(subjShort(s))}</th>`).join('') +
    `<th class="num">${esc(t('cs.growth.thPaused'))}</th><th class="num">${esc(t('cs.growth.thNew'))}</th><th class="num">${esc(t('cs.growth.thDrops'))}</th><th class="num">${esc(t('cs.growth.thCompletes'))}</th></tr></thead><tbody>`;
  for (let i = m.labels.length - 1; i >= 0; i--) {
    h += `<tr><td>${m.labels[i]}</td><td class="num">${m.total[i]}</td>` +
      SUBJECTS.map(s => `<td class="num">${m.perSubj[s][i]}</td>`).join('') +
      `<td class="num">${m.pausedArr[i]}</td><td class="num">${m.newArr[i]}</td><td class="num">${m.dropArr[i]}</td><td class="num">${m.completesArr[i]}</td></tr>`;
  }
  $('monthlyTable').innerHTML = h + '</tbody>';
}

function renderConvCard() {
  const m = M;
  if (!m) return;
  const sel = $('convMonthSelect');
  const keys = m.dt.monthKeys;
  if (sel) {
    const html = `<option value="all">${esc(t('cs.common.allTime'))}</option>` + keys.map(mi => `<option value="${mi}">${miLabel(mi)}</option>`).join('');
    if (sel.innerHTML !== html) sel.innerHTML = html;
    if (state.convMonth !== 'all' && !keys.includes(+state.convMonth)) state.convMonth = 'all';
    sel.value = state.convMonth;
  }
  const isAll = state.convMonth === 'all';
  const mi = +state.convMonth;
  const bucket = isAll ? { pairs: m.dt.pairs, conv: m.dt.converted } : (m.dt.monthMap.get(mi) || { pairs: 0, conv: 0 });
  const valEl = $('kConv');
  if (bucket.pairs > 0) {
    animateNumber(valEl, Math.round(pct(bucket.conv, bucket.pairs)), { suffix: '%' });
  } else {
    valEl.dataset.v = '0';
    valEl.textContent = '—';
  }
  $('kConvSub').textContent = t('cs.overview.convSub', { conv: bucket.conv, pairs: bucket.pairs, period: isAll ? t('cs.common.allTimeLower') : miLabelLong(mi) });
  const order = ['all', ...keys];
  const pos = order.indexOf(isAll ? 'all' : mi);
  const prev = $('convPrevBtn'), next = $('convNextBtn');
  if (prev) prev.disabled = pos >= order.length - 1;
  if (next) next.disabled = pos <= 0;
  const chart = C.sparkConv;
  if (chart) {
    const data = m.dt.convMonthly;
    const ds = chart.data.datasets[0];
    chart.data.labels = data.map((_, i) => i);
    ds.data = data;
    const selIdx = !isAll ? (mi - m.start) : -1;
    ds.pointRadius = data.map((_, i) => i === selIdx ? 3 : 0);
    ds.pointBackgroundColor = '#7c3aed';
    chart.update('none');
  }
}

function stepConvMonth(dir) {
  if (!M) return;
  const order = ['all', ...M.dt.monthKeys];
  const cur = state.convMonth === 'all' ? 'all' : +state.convMonth;
  let pos = order.indexOf(cur);
  if (pos < 0) pos = 0;
  const np = Math.min(order.length - 1, Math.max(0, pos + dir));
  state.convMonth = String(order[np]);
  renderConvCard();
}

function renderPending() {
  const rows = M.dt.pending, body = $('dtPendingBody');
  $('dtPendingEmpty').classList.toggle('hidden', rows.length > 0);
  body.innerHTML = rows.slice(0, 12).map(p => {
    const link = state.demo ? '' : `<a class="a-link" href="student-form.html?id=${encodeURIComponent(p.student.id)}&returnUrl=center-stats.html">${esc(t('cs.common.openLink'))}</a>`;
    const chip = p.hasResults
      ? `<span class="type-chip tested">${esc(t('cs.dt.chipTested'))}</span>`
      : `<span class="type-chip noresults">${esc(t('cs.dt.chipNoResults'))}</span>`;
    return `<tr><td>${esc(displayName(p.student))}</td><td><span class="subject-chip">${esc(subjShort(p.subject))}</span></td><td>${p.lastDT}</td><td>${chip}</td><td class="num">${esc(t('cs.common.daysShort', { n: p.wait }))}</td><td>${link}</td></tr>`;
  }).join('');
  $('dtPendingMore').textContent = rows.length > 12 ? t('cs.dt.pendingMore', { count: rows.length - 12 }) : '';
}

function renderExitBars() {
  const d = M.drops, n = d.total;
  const rows = [
    [t('cs.drops.exitCalled'), d.exit.called, 'called'],
    [t('cs.drops.exitConfirmed'), d.exit.confirmed, 'confirmed'],
    [t('cs.drops.exitAutopay'), d.exit.autopay, 'autopay']
  ];
  $('exitBars').innerHTML = rows.map(([label, v, cls]) => {
    const p = n > 0 ? Math.round(pct(v, n)) : 0;
    return `<div class="exit-row"><span class="ex-label">${esc(label)}</span><span class="exit-track"><span class="exit-fill ${cls}" style="width:${p}%"></span></span><span class="ex-val">${v}/${n} · ${p}%</span></div>`;
  }).join('');
  $('retentionWins').innerHTML = t('cs.drops.retentionWinsHtml', { saved: d.saved, winbacks: d.winbacks });
}

function renderHeatmap() {
  const top = [...M.schools].sort((a, b) => b.current - a.current).slice(0, 12);
  const keys = ['math', 'efl', 'erp', 'cht', 'chis'];
  const max = Math.max(1, ...top.flatMap(r => keys.map(k => r[k])));
  let h = `<table class="heat"><thead><tr><th>${esc(t('cs.schools.th_school'))}</th>` + SUBJECTS.map(s => `<th>${esc(subjShort(s))}</th>`).join('') + '</tr></thead><tbody>';
  top.forEach(r => {
    h += `<tr><td title="${esc(r.school)}">${esc(r.school)}</td>` + keys.map((k, i) => {
      const v = r[k], a = v / max;
      const bg = hexRgba(SUBJ_COLOR[SUBJECTS[i]], .06 + .8 * a);
      const col = a > .55 ? '#fff' : '#0f2740';
      return `<td style="background:${bg};color:${col}" title="${esc(r.school)} — ${esc(subjLabel(SUBJECTS[i]))}: ${v}">${v || '·'}</td>`;
    }).join('') + '</tr>';
  });
  $('schoolHeatmap').innerHTML = h + '</tbody></table>';
}

function renderSchoolTable() {
  const q = schoolQuery.toLowerCase();
  let rows = M.schools.filter(r => !q || r.school.toLowerCase().includes(q));
  const { key, dir } = schoolSort;
  rows.sort((a, b) => key === 'school' ? dir * a.school.localeCompare(b.school) : dir * ((a[key] || 0) - (b[key] || 0)));
  $('schoolTableBody').innerHTML = rows.map(r =>
    `<tr><td>${esc(r.school)}</td><td class="num">${r.current}</td><td class="num">${r.ever}</td><td class="num">${r.dropped}</td>` +
    `<td class="num"><span class="rate-cell"><span class="rate-bar"><i style="width:${Math.min(100, r.rate)}%"></i></span>${Math.round(r.rate)}%</span></td>` +
    `<td class="num">${r.math}</td><td class="num">${r.efl}</td><td class="num">${r.erp}</td><td class="num">${r.cht}</td><td class="num">${r.chis}</td></tr>`
  ).join('') || `<tr><td colspan="10" style="text-align:center;color:#64748b;padding:1rem">${esc(t('cs.schools.tableEmpty'))}</td></tr>`;
  document.querySelectorAll('#schoolTable th[data-key]').forEach(th => {
    const base = t(`cs.schools.th_${th.dataset.key}`, { defaultValue: th.textContent.replace(/ [▲▼]$/, '') });
    th.textContent = base + (th.dataset.key === key ? (dir < 0 ? ' ▼' : ' ▲') : '');
  });
}

function renderActions() {
  const linkFor = st => state.demo ? '' : `<a class="a-link" href="student-form.html?id=${encodeURIComponent(st.id)}&returnUrl=center-stats.html">${esc(t('cs.common.openLink'))}</a>`;
  const chip = sub => `<span class="subject-chip">${esc(subjShort(sub.name))}</span><span class="level-badge">${esc(sub.currentLevel || sub.startLevel || '—')}</span>`;
  const mk = (items, whenFn) => items.slice(0, 12).map(x =>
    `<li><span class="a-name">${esc(displayName(x.st))}</span>${chip(x.sub)}<span class="a-when">${esc(whenFn(x))}</span>${linkFor(x.st)}</li>`
  ).join('');

  $('returningList').innerHTML = mk(M.returning, x => miLabelLong(x.to));
  $('returningEmpty').classList.toggle('hidden', M.returning.length > 0);
  $('stalledList').innerHTML = mk(M.stalled, x => t('cs.actions.stalledMonths', { months: x.months }));
  $('stalledEmpty').classList.toggle('hidden', M.stalled.length > 0);

  $('uncalledList').innerHTML = M.uncalled.slice(0, 12).map(x =>
    `<li><span class="a-name">${esc(displayName(x.st))}</span>${chip(x.sub)}
      <span class="type-chip ${x.type}">${esc(modeCap(x.type))}</span>
      <span class="a-reason" title="${esc(x.reason || '')}">${esc(x.reason || t('cs.common.noReason'))}</span>
      <span class="a-when bad">${x.mi != null ? miLabelLong(x.mi) : esc(t('cs.common.undated'))}</span>${linkFor(x.st)}</li>`
  ).join('');
  $('uncalledEmpty').classList.toggle('hidden', M.uncalled.length > 0);

  $('upcomingList').innerHTML = M.upcomingReq.slice(0, 12).map(x =>
    `<li><span class="a-name">${esc(displayName(x.st))}</span>${chip(x.sub)}
      <span class="type-chip ${x.due ? 'due' : x.type}">${esc(x.due ? t('cs.actions.chipDueNow') : modeCap(x.type))}</span>
      <span class="a-reason" title="${esc(x.reason)}">${esc(x.reason || t('cs.common.noReason'))}</span>
      <span class="a-when ${x.called ? 'ok' : ''}">${miLabelLong(x.mi)} · ${esc(x.called ? t('cs.actions.calledTag') : t('cs.actions.notCalledTag'))}</span>${linkFor(x.st)}</li>`
  ).join('');
  $('upcomingEmpty').classList.toggle('hidden', M.upcomingReq.length > 0);
}

/* ---------------- By level at event: per-subject control ---------------- */
function effectiveLevelSubject() {
  if (state.subject !== 'all') {
    const fam = familyOf(state.subject);
    if (fam) return fam;
  }
  return state.levelSubject || 'all';
}

function syncLevelSubjectSeg() {
  const segEl = $('levelSubjectSeg');
  if (!segEl) return;
  const locked = state.subject !== 'all' ? familyOf(state.subject) : null;
  const eff = effectiveLevelSubject();
  segEl.title = locked ? t('cs.drops.levelLockTitle') : '';
  segEl.querySelectorAll('button').forEach(b => {
    const k = b.dataset.subj;
    b.classList.toggle('active', k === eff);
    b.disabled = !!locked && k !== locked;
    b.style.opacity = b.disabled ? '.45' : '';
    b.style.cursor = b.disabled ? 'not-allowed' : '';
  });
}

// All view: only the TOP_LEVELS biggest levels, each split into subject bars.
function buildLevelSplit(d) {
  const fams = ['Math', 'English EFL', 'English ERP', 'Chinese'];
  const letter = { 'Math': 'M', 'English EFL': 'F', 'English ERP': 'E', 'Chinese': 'C' };
  const tot = o => Object.values(o).reduce((a, b) => a + b, 0);
  const counts = new Map();
  const otherLabel = t('cs.common.other');

  fams.forEach(f => {
    const v = d.levelBySubject[f];
    if (!v) return;
    v.labels.forEach((l, i) => {
      const n = v.vals[i] || 0;
      if (!n || l === 'Other' || l === otherLabel) return;
      if (!counts.has(l)) counts.set(l, {});
      counts.get(l)[f] = n;
    });
  });

  const ranked = [...counts.entries()]
    .map(([level, byFam]) => ({ level, byFam, total: tot(byFam) }))
    .sort((a, b) => b.total - a.total || LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level))
    .slice(0, TOP_LEVELS);

  const labels = [], vals = [], colors = [], meta = [];
  const push = (l, f, n) => {
    labels.push([l, letter[f]]);
    vals.push(n);
    colors.push(FAMILY_COLOR[f]);
    meta.push({ level: l, fam: f });
  };
  ranked.forEach(r => {
    [...fams]
      .sort((a, b) => (r.byFam[b] || 0) - (r.byFam[a] || 0))
      .forEach(f => {
        const n = r.byFam[f];
        if (n) push(r.level, f, n);
      });
  });

  return { labels, vals, colors, meta, levelCount: ranked.length, totalLevels: counts.size };
}

function renderLevelChart() {
  syncLevelSubjectSeg();
  if (!M) return;
  const d = M.drops;
  const key = effectiveLevelSubject();
  const isAll = key === 'all';
  const view = isAll ? buildLevelSplit(d) : (d.levelBySubject[key] || d.levelBySubject.all);
  const famLabel = isAll ? '' : subjShort(key);
  const famName = f => subjShort(f);
  const labels = view.labels, vals = view.vals, meta = view.meta || null;
  const colors = isAll ? view.colors : (FAMILY_COLOR[key] || '#dc2626');

  const canvas = $('dropLevelChart');
  const box = canvas ? (canvas.closest('.chart-box') || canvas.parentElement) : null;
  const inner = $('dropLevelInner');
  const note = $('levelSubjectNote');
  const legend = $('levelSubjectLegend');
  const topNote = $('levelTopNote');
  const empty = !vals.length;

  if (box) box.style.display = empty ? 'none' : '';
  if (note) {
    note.textContent = empty ? t('cs.drops.levelEmpty', { subject: famLabel ? famLabel + ' ' : '', mode: modeWord(d.mode) }) : '';
    note.classList.toggle('hidden', !empty);
  }
  if (legend) legend.classList.toggle('hidden', !isAll || empty);
  if (topNote) {
    topNote.textContent = isAll && view.levelCount
      ? t('cs.drops.levelTopNote', { shown: view.levelCount, total: view.totalLevels })
      : '';
  }

  if (C.dropLevel) {
    if (box && inner) {
      const avail = box.clientWidth || 600;
      const needed = isAll ? vals.length * 32 + 40 : 0;
      inner.style.width = (isAll && needed > avail) ? needed + 'px' : '100%';
    }
    const xt = C.dropLevel.options.scales.x.ticks;
    xt.autoSkip = false;
    xt.maxRotation = isAll ? 60 : 60;
    xt.minRotation = 0;
    xt.font = { size: isAll ? 9 : 10, weight: isAll ? '700' : '400' };
    xt.color = isAll ? (ctx => colors[ctx.index] || '#64748b') : '#64748b';

    const shown = vals.reduce((a, b) => a + b, 0);
    const tot = isAll ? (d.total || shown) : shown;
    const cb = C.dropLevel.options.plugins.tooltip.callbacks;
    cb.title = items => {
      const i = items[0].dataIndex;
      const m = meta ? meta[i] : null;
      if (m) return `${m.level} · ${famName(m.fam)}`;
      const l = labels[i];
      return Array.isArray(l) ? l.join(' ') : String(l);
    };
    cb.afterLabel = ctx => {
      const v = vals[ctx.dataIndex] || 0;
      if (tot <= 0) return '';
      const m = meta ? meta[ctx.dataIndex] : null;
      if (m) return t('cs.drops.levelTooltipAll', { subject: famName(m.fam), pct: Math.round(pct(v, tot)), mode: modeWord(d.mode) });
      return t('cs.drops.levelTooltipSingle', { pct: Math.round(pct(v, tot)), subject: famLabel || subjShort('all'), mode: modeWord(d.mode) });
    };
    setBar(C.dropLevel, labels, vals, colors);
    C.dropLevel.resize();
  }
}

function initLevelSubjectControl() {
  const canvas = $('dropLevelChart');
  if (!canvas || $('levelSubjectSeg')) return;
  const box = canvas.closest('.chart-box') || canvas.parentElement;
  const host = box.parentElement;

  if (!document.getElementById('lvScrollStyles')) {
    const st = document.createElement('style');
    st.id = 'lvScrollStyles';
    st.textContent = `
.chart-box.lv-scroll{overflow-x:auto;overflow-y:hidden;min-width:0;max-width:100%;scrollbar-width:thin;scrollbar-color:#2563eb #eef2f7;}
.chart-box.lv-scroll::-webkit-scrollbar{height:10px;}
.chart-box.lv-scroll::-webkit-scrollbar-track{background:#eef2f7;border-radius:999px;}
.chart-box.lv-scroll::-webkit-scrollbar-thumb{background:linear-gradient(90deg,#2563eb,#0d9488);border-radius:999px;border:2px solid #eef2f7;}
.chart-box.lv-scroll::-webkit-scrollbar-thumb:hover{background:linear-gradient(90deg,#1d4ed8,#0f766e);}
#dropLevelInner{position:relative;height:100%;width:100%;min-width:0;}`;
    document.head.appendChild(st);
  }

  // Grid children default to min-width:auto — a wide canvas would push the card
  // past the grid. Pin both the card and the chart box so they can never overflow.
  if (host) {
    host.style.minWidth = '0';
    host.style.maxWidth = '100%';
  }
  box.classList.add('lv-scroll');
  const inner = document.createElement('div');
  inner.id = 'dropLevelInner';
  box.appendChild(inner);
  inner.appendChild(canvas);

  const template = $('dropModeSeg') || $('trendModeSeg') || $('scopeSeg');
  const segEl = document.createElement('div');
  segEl.id = 'levelSubjectSeg';
  if (template) {
    segEl.className = template.className;
  } else {
    segEl.style.cssText = 'display:inline-flex; gap:.25rem; background:#f1f5f9; border-radius:10px; padding:.2rem;';
  }
  const btnClass = template ? String(template.querySelector('button')?.className || '').replace(/\bactive\b/g, '').trim() : '';
  LEVEL_SUBJECTS.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = btnClass;
    b.dataset.subj = s.key;
    b.textContent = subjShort(s.key);
    if (s.key === 'Chinese') b.title = t('cs.drops.levelChineseTitle');
    if (s.key === 'all') b.title = t('cs.drops.levelAllTitle', { count: TOP_LEVELS });
    b.addEventListener('click', () => {
      if (b.disabled) return;
      state.levelSubject = s.key;
      renderLevelChart();
    });
    segEl.appendChild(b);
  });

  const wrap = document.createElement('div');
  wrap.id = 'levelSubjectWrap';
  wrap.style.cssText = 'display:flex; flex-wrap:wrap; align-items:center; gap:.5rem; margin:0 0 .6rem;';
  wrap.appendChild(segEl);

  const legend = document.createElement('div');
  legend.id = 'levelSubjectLegend';
  legend.style.cssText = 'display:flex; flex-wrap:wrap; gap:.9rem; align-items:center; font-size:.75rem; font-weight:700; color:#475569; margin:0 0 .5rem;';
  legend.innerHTML = [['M', 'Math', '#2563eb'], ['F', 'English EFL', '#ea580c'], ['E', 'English ERP', '#dc2626'], ['C', 'Chinese', '#16a34a']]
    .map(([L, key, c]) => `<span style="display:inline-flex;align-items:center;gap:.35rem;"><i style="width:10px;height:10px;border-radius:3px;background:${c};display:inline-block;"></i>${L} · ${esc(subjShort(key))}</span>`)
    .join('');
  const topNote = document.createElement('span');
  topNote.id = 'levelTopNote';
  topNote.style.cssText = 'font-weight:600;color:#64748b;';
  legend.appendChild(topNote);

  const note = document.createElement('div');
  note.id = 'levelSubjectNote';
  note.className = 'hidden';
  note.style.cssText = 'font-size:.85rem; color:#64748b; padding:.5rem 0;';

  host.insertBefore(wrap, box);
  host.insertBefore(legend, box);
  host.insertBefore(note, box);
  syncLevelSubjectSeg();
}

/* ---------------- Excel export (one worksheet per tab) ---------------- */
const XL = {
  navy: 'FF0F2740', ink: 'FF0F2740', sub: 'FF64748B', line: 'FFE2E8F0',
  paper: 'FFF8FAFC', zebra: 'FFF1F5F9', white: 'FFFFFFFF',
  blue: 'FF2563EB', green: 'FF16A34A', amber: 'FFD97706', red: 'FFDC2626',
  violet: 'FF7C3AED', teal: 'FF0D9488', pink: 'FFDB2777', steel: 'FF4682B4'
};
const xlSlug = s => String(s || 'center').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'center';

function ensureExcelLib() {
  if (window.ExcelJS) return Promise.resolve();
  if (ensureExcelLib._p) return ensureExcelLib._p;
  ensureExcelLib._p = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.onload = () => res();
    s.onerror = () => {
      ensureExcelLib._p = null;
      rej(new Error(t('cs.toast.excelLibOffline')));
    };
    document.head.appendChild(s);
    setTimeout(() => {
      if (!window.ExcelJS) {
        ensureExcelLib._p = null;
        rej(new Error(t('cs.toast.excelLibTimeout')));
      }
    }, 15000);
  });
  return ensureExcelLib._p;
}

function chartImage(chart, w, h) {
  if (!chart || !window.Chart) return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const src = chart.config;
    const opts = {
      ...(src.options || {}),
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      devicePixelRatio: 2
    };
    opts.plugins = { ...(src.options?.plugins || {}) };
    opts.scales = {};
    Object.entries(src.options?.scales || {}).forEach(([k, v]) => { opts.scales[k] = { ...v }; });
    const tmp = new Chart(cv, { type: src.type, data: src.data, options: opts });
    const url = tmp.toBase64Image('image/png', 1);
    tmp.destroy();
    return url;
  } catch (err) {
    console.warn('Chart snapshot failed:', err);
    return null;
  }
}

function xlSheet(wb, name, title, sub) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = Array.from({ length: 12 }, () => ({ width: 11 }));
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };

  ws.mergeCells(1, 1, 1, 12);
  const b = ws.getCell(1, 1);
  b.value = `${CENTER_NAME} — ${title}`;
  b.font = { bold: true, size: 16, color: { argb: XL.white } };
  b.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.navy } };
  b.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, 12);
  const s2 = ws.getCell(2, 1);
  s2.value = sub;
  s2.font = { size: 10, color: { argb: XL.sub } };
  s2.alignment = { indent: 1, vertical: 'middle' };
  ws.getRow(2).height = 18;

  ws.mergeCells(3, 1, 3, 12);
  const s3 = ws.getCell(3, 1);
  s3.value = t('cs.excel.metaLine', {
    time: new Date().toLocaleString(dateLocale()),
    range: state.range,
    subject: state.subject === 'all' ? t('cs.toolbar.allSubjects') : subjLabel(state.subject),
    sample: state.demo ? t('cs.common.sampleDataTag') : ''
  });
  s3.font = { size: 9, italic: true, color: { argb: XL.sub } };
  s3.alignment = { indent: 1 };
  return ws;
}

function xlSection(ws, row, text, color) {
  ws.mergeCells(row, 1, row, 12);
  const c = ws.getCell(row, 1);
  c.value = text;
  c.font = { bold: true, size: 11, color: { argb: XL.white } };
  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color || XL.steel } };
  c.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(row).height = 20;
  return row + 1;
}

function xlKpis(ws, row, items) {
  items.forEach((k, i) => {
    const c0 = i * 2 + 1;
    ws.mergeCells(row, c0, row, c0 + 1);
    ws.mergeCells(row + 1, c0, row + 1, c0 + 1);
    const lc = ws.getCell(row, c0), vc = ws.getCell(row + 1, c0);
    lc.value = k.label;
    lc.font = { size: 9, bold: true, color: { argb: XL.sub } };
    lc.alignment = { indent: 1, vertical: 'middle' };
    vc.value = k.value;
    vc.font = { size: 18, bold: true, color: { argb: k.color || XL.navy } };
    vc.alignment = { indent: 1, vertical: 'middle' };
    for (let rr = row; rr <= row + 1; rr++) {
      for (let cc = c0; cc <= c0 + 1; cc++) {
        const cell = ws.getCell(rr, cc);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.paper } };
        cell.border = {
          top: { style: 'thin', color: { argb: XL.line } },
          bottom: { style: 'thin', color: { argb: XL.line } },
          left: { style: 'thin', color: { argb: XL.line } },
          right: { style: 'thin', color: { argb: XL.line } }
        };
      }
    }
  });
  ws.getRow(row).height = 16;
  ws.getRow(row + 1).height = 28;
  return row + 3;
}

function xlTable(ws, row, headers, rows, opts = {}) {
  const c0 = opts.col || 0;
  const spans = opts.spans || headers.map(() => 1);
  const starts = [];
  let acc = c0;
  spans.forEach(sp => { starts.push(acc + 1); acc += sp; });
  const lastCol = acc;
  const hasMerge = spans.some(s => s > 1);

  headers.forEach((h, i) => {
    const s = starts[i], e = s + spans[i] - 1;
    if (e > s) ws.mergeCells(row, s, row, e);
    const c = ws.getCell(row, s);
    c.value = h;
    c.font = { bold: true, size: 10, color: { argb: XL.white } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.navy } };
    c.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? 1 : 0, wrapText: true };
  });
  ws.getRow(row).height = 20;

  let r = row + 1;
  rows.forEach((vals, ri) => {
    let maxLines = 1;
    vals.forEach((v, i) => {
      const spec = (v && typeof v === 'object' && 'value' in v) ? v : { value: v };
      const s = starts[i], e = s + spans[i] - 1;
      if (e > s) ws.mergeCells(r, s, r, e);
      const c = ws.getCell(r, s);
      c.value = spec.value;
      c.font = { size: 10, bold: !!spec.bold, color: { argb: spec.color || XL.ink } };
      const isNum = typeof spec.value === 'number';
      c.alignment = { vertical: 'middle', horizontal: isNum ? 'center' : 'left', indent: isNum ? 0 : 1, wrapText: !isNum };
      if (spec.numFmt) c.numFmt = spec.numFmt;
      if (spec.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.fill } };
      else if (ri % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.zebra } };
      c.border = { bottom: { style: 'hair', color: { argb: XL.line } } };
      if (!isNum) {
        const charsPerLine = Math.max(8, spans[i] * 11);
        const lines = Math.max(1, Math.ceil(String(spec.value ?? '').length / charsPerLine));
        maxLines = Math.max(maxLines, lines);
      }
    });
    ws.getRow(r).height = Math.max(opts.rowHeight || 18, maxLines * 13 + 6);
    r++;
  });

  if (opts.filter && rows.length && !hasMerge) {
    ws.autoFilter = { from: { row, column: 1 + c0 }, to: { row: row + rows.length, column: lastCol } };
  }
  return r + 1;
}

function xlChartRow(ws, row, specs) {
  let maxH = 0;
  specs.forEach(s => {
    const img = chartImage(s.chart, s.w, s.h);
    if (img) {
      const id = ws.workbook.addImage({ base64: img, extension: 'png' });
      ws.addImage(id, { tl: { col: s.col, row: row - 1 }, ext: { width: s.w, height: s.h } });
    }
    maxH = Math.max(maxH, s.h);
  });
  const n = Math.ceil(maxH / 20) + 1;
  for (let r = row; r < row + n; r++) ws.getRow(r).height = 15;
  return row + n;
}

function xlHeatmap(ws, row, schools) {
  const keys = ['math', 'efl', 'erp', 'cht', 'chis'];
  const max = Math.max(1, ...schools.flatMap(r => keys.map(k => r[k])));
  xlTable(ws, row, [t('cs.schools.th_school'), ...SUBJECTS.map(s => subjShort(s))], []);
  let r = row + 1;
  schools.forEach((rec, ri) => {
    const sc = ws.getCell(r, 1);
    sc.value = rec.school;
    sc.font = { size: 10, color: { argb: XL.ink } };
    sc.alignment = { indent: 1, vertical: 'middle' };
    if (ri % 2 === 1) sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.zebra } };
    keys.forEach((k, i) => {
      const v = rec[k], a = .06 + .8 * (v / max);
      const hex = SUBJ_COLOR[SUBJECTS[i]].replace('#', '');
      const ch = off => Math.round(255 + (parseInt(hex.slice(off, off + 2), 16) - 255) * a);
      const argb = 'FF' + [ch(0), ch(2), ch(4)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      const c = ws.getCell(r, i + 2);
      c.value = v || null;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      c.font = { size: 10, bold: a > .55, color: { argb: a > .55 ? XL.white : XL.ink } };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
    });
    ws.getRow(r).height = 18;
    r++;
  });
  return r + 1;
}

function initExcelExport() {
  if ($('excelBtn')) return;
  const anchor = $('printBtn') || $('refreshBtn');
  const b = document.createElement('button');
  b.id = 'excelBtn';
  b.type = 'button';
  b.className = anchor ? anchor.className : 'btn';
  b.textContent = t('cs.header.excelBtn');
  b.title = t('cs.header.excelBtnTitle');
  if (anchor) anchor.parentElement.insertBefore(b, anchor.nextSibling);
  else $('csToolbar')?.appendChild(b);
  b.addEventListener('click', exportExcel);
}

async function exportExcel() {
  if (!M) { toast(t('cs.toast.loadBeforeExport'), true); return; }
  const b = $('excelBtn');
  const orig = b ? b.textContent : '';
  if (b) { b.disabled = true; b.textContent = t('cs.header.excelExporting'); }
  try {
    await ensureExcelLib();
    const m = M;
    const wb = new ExcelJS.Workbook();
    wb.creator = t('cs.excel.creator');
    wb.created = new Date();
    const pctSpec = v => ({ value: +(+v).toFixed(1), numFmt: '0.0"%"', bold: true });

    // ---- Overview ----
    let ws = xlSheet(wb, t('cs.excel.shOverview'), t('cs.overview.title'), t('cs.excel.shOverviewSub'));
    let r = 5;
    r = xlKpis(ws, r, [
      { label: t('cs.excel.kpiActiveStudents'), value: m.kpi.active },
      { label: t('cs.excel.kpiActiveSubjects'), value: m.kpi.subjects },
      { label: t('cs.excel.kpiNewMonth'), value: m.kpi.newM, color: XL.green },
      { label: t('cs.excel.kpiDropsMonth'), value: m.kpi.dropsM, color: XL.red },
      { label: t('cs.excel.kpiPausedSubjects'), value: m.kpi.paused, color: XL.amber },
      { label: t('cs.excel.kpiDtRate'), value: Math.round(m.dt.rate) + '%', color: XL.violet }
    ]);
    r = xlSection(ws, r, t('cs.excel.secProgressHealth'), XL.teal);
    r = xlChartRow(ws, r, [{ chart: C.progress, col: 0, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.overview.progressHealth'), t('cs.excel.colSubjects')], [
      [t('cs.overview.phNew'), m.progressHealth.new],
      [t('cs.overview.phOnPace'), m.progressHealth.onPace],
      [t('cs.overview.phSlowing'), m.progressHealth.slowing],
      [t('cs.overview.phStalled'), m.progressHealth.stalled],
      [t('cs.overview.phNoReports'), m.progressHealth.noReports]
    ], { spans: [8, 4] });
    r = xlSection(ws, r, t('cs.excel.secMixMode'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.subject, col: 0, w: 470, h: 300 }, { chart: C.mode, col: 6, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.toolbar.subjectLabel'), t('cs.excel.colActive')], SUBJECTS.map(s => [subjLabel(s), m.currentSubj[s]]), { spans: [8, 4] });
    r = xlTable(ws, r, [t('cs.overview.worksheetMode'), t('cs.excel.colActive')], [[t('cs.mode.paper'), m.modeCounts['Paper']], [t('cs.mode.kc'), m.modeCounts['Kumon Connect']]], { spans: [8, 4] });
    r = xlSection(ws, r, t('cs.excel.secInsights'), XL.violet);
    r = xlTable(ws, r, ['', t('cs.excel.colInsight')], m.insights.map(i => [i.ico, i.txt]), { spans: [1, 11] });

    // ---- Growth ----
    ws = xlSheet(wb, t('cs.excel.shGrowth'), t('cs.growth.title'), t('cs.excel.shGrowthSub'));
    r = 5;
    r = xlSection(ws, r, t('cs.growth.headcountTitle'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.headcount, col: 0, w: 960, h: 340 }]);
    r = xlSection(ws, r, t('cs.growth.intakeTitle'), XL.green);
    r = xlChartRow(ws, r, [{ chart: C.intake, col: 0, w: 960, h: 340 }]);
    r = xlSection(ws, r, t('cs.growth.levelUpTitle'), XL.teal);
    r = xlChartRow(ws, r, [{ chart: C.levelUp, col: 0, w: 960, h: 340 }]);
    r = xlSection(ws, r, t('cs.excel.secBreakdown'), XL.navy);
    r = xlTable(ws, r,
      [t('cs.growth.thMonth'), t('cs.growth.thTotal'), ...SUBJECTS.map(s => subjShort(s)), t('cs.growth.thPaused'), t('cs.growth.thNew'), t('cs.growth.thDrops'), t('cs.growth.thCompletes')],
      m.labels.map((l, i) => [l, m.total[i], ...SUBJECTS.map(s => m.perSubj[s][i]), m.pausedArr[i], m.newArr[i], m.dropArr[i], m.completesArr[i]]).reverse(),
      { filter: true });

    // ---- DT ----
    ws = xlSheet(wb, t('cs.excel.shDt'), t('cs.dt.title'), t('cs.excel.shDtSub'));
    r = 5;
    r = xlKpis(ws, r, [
      { label: t('cs.excel.kpiDtsConducted'), value: m.dt.conducted },
      { label: t('cs.excel.kpiUpcomingDts'), value: m.dt.upcoming, color: XL.blue },
      { label: t('cs.excel.kpiPastNoResults'), value: m.dt.noResults, color: XL.amber },
      { label: t('cs.excel.kpiEnrolledAfterDt'), value: m.dt.converted, color: XL.green },
      { label: t('cs.excel.kpiConversion'), value: Math.round(m.dt.rate) + '%', color: XL.violet },
      { label: t('cs.excel.kpiMedianDays'), value: m.dt.medianDays != null ? t('cs.common.daysShort', { n: Math.round(m.dt.medianDays) }) : '—' }
    ]);
    r = xlSection(ws, r, t('cs.excel.secFunnel'), XL.violet);
    r = xlTable(ws, r, [t('cs.excel.colStage'), t('cs.drops.csvCount'), t('cs.excel.colProceedPct')], [
      [t('cs.dt.funnelInquiries'), m.dt.inquiriesEver, ''],
      [t('cs.dt.funnelTaken'), m.dt.pairs, pctSpec(pct(m.dt.pairs, m.dt.inquiriesEver))],
      [t('cs.dt.funnelEnrolled'), m.dt.converted, pctSpec(pct(m.dt.converted, m.dt.pairs))]
    ], { spans: [7, 3, 2] });
    r = xlSection(ws, r, t('cs.dt.bySubjectTitle'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.dtSubject, col: 0, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.toolbar.subjectLabel'), t('cs.excel.colTested'), t('cs.excel.colEnrolled'), t('cs.excel.colRatePct')],
      SUBJECTS.map(s => [subjLabel(s), m.dt.bySubj[s].pairs, m.dt.bySubj[s].conv, pctSpec(pct(m.dt.bySubj[s].conv, m.dt.bySubj[s].pairs))]),
      { spans: [5, 3, 2, 2] });
    r = xlSection(ws, r, t('cs.dt.monthlyTitle'), XL.green);
    r = xlChartRow(ws, r, [{ chart: C.dtMonthly, col: 0, w: 960, h: 340 }]);
    r = xlSection(ws, r, t('cs.dt.followupTitle'), XL.amber);
    r = xlTable(ws, r, [t('cs.dt.thStudent'), t('cs.dt.thSubject'), t('cs.dt.thLastDt'), t('cs.dt.thType'), t('cs.excel.colWaitingDays')],
      m.dt.pending.map(p => [displayName(p.student), subjShort(p.subject), p.lastDT, p.hasResults ? t('cs.dt.plainTested') : t('cs.dt.plainNoResults'), p.wait]),
      { spans: [4, 2, 2, 2, 2], filter: true });

    // ---- Drop & Pause ----
    const d = m.drops;
    const lvKey = effectiveLevelSubject();
    const lvView = lvKey === 'all' ? buildLevelSplit(d) : (d.levelBySubject[lvKey] || d.levelBySubject.all);
    const lvLabel = lvKey === 'all' ? t('cs.excel.topLevelsLabel', { count: TOP_LEVELS }) : subjShort(lvKey);
    const lvRows = lvView.labels.map((l, i) => [
      Array.isArray(l) ? `${l[0]} · ${l[1]}` : l,
      lvView.vals[i],
      pctSpec(pct(lvView.vals[i], d.total))
    ]);
    ws = xlSheet(wb, t('cs.excel.shDrops'), t('cs.excel.shDropsTitle', { mode: modesCap(d.mode) }),
      t('cs.excel.shDropsSub', { scope: d.scopeText }));
    r = 5;
    r = xlKpis(ws, r, [
      { label: d.mode === 'drop' ? t('cs.excel.kpiDroppedSubjects') : t('cs.excel.kpiPauseEvents'), value: d.total, color: XL.red },
      { label: t('cs.excel.kpiOfEnrolled'), value: Math.round(d.rate) + '%' },
      { label: t('cs.excel.kpiMedianMonthsBefore'), value: d.medianTenure != null ? t('cs.common.monthsShort', { n: d.medianTenure }) : '—' },
      { label: t('cs.excel.kpiMostCommonLevel'), value: d.topLevel ? `${d.topLevel[0]} (${d.topLevel[1]})` : '—' },
      { label: t('cs.excel.kpiParentsCalled'), value: d.total > 0 ? Math.round(pct(d.exit.called, d.total)) + '%' : '—', color: XL.green },
      { label: t('cs.excel.kpiContact90'), value: d.exit.dated > 0 ? Math.round(pct(d.exit.contact, d.exit.dated)) + '%' : '—', color: XL.teal }
    ]);
    r = xlSection(ws, r, t('cs.excel.secBySubjLevel'), XL.red);
    r = xlChartRow(ws, r, [{ chart: C.dropSubject, col: 0, w: 470, h: 300 }, { chart: C.dropLevel, col: 6, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.excel.colLevelAtEvent', { label: lvLabel }), t('cs.excel.colEvents'), t('cs.drops.csvSharePct')], lvRows, { spans: [6, 3, 3] });
    r = xlSection(ws, r, t('cs.drops.eventsPerMonthTitle'), XL.red);
    r = xlChartRow(ws, r, [{ chart: C.dropTrend, col: 0, w: 960, h: 320 }]);
    r = xlSection(ws, r, t('cs.drops.reasonsTitle'), XL.pink);
    r = xlChartRow(ws, r, [{ chart: C.dropReason, col: 0, w: 470, h: 320 }]);
    r = xlTable(ws, r, [t('cs.drops.auditThReason'), t('cs.drops.csvCount'), t('cs.drops.csvSharePct')],
      d.reasons.map(x => [x.label, x.count, pctSpec(pct(x.count, d.total))]),
      { spans: [8, 2, 2], filter: true });
    r = xlSection(ws, r, t('cs.excel.secTenureExit'), XL.teal);
    r = xlChartRow(ws, r, [{ chart: C.dropTenure, col: 0, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.excel.colExitProcess'), t('cs.drops.csvCount'), t('cs.excel.colOfEvents'), t('cs.drops.csvSharePct')], [
      [t('cs.drops.exitCalled'), d.exit.called, d.total, pctSpec(pct(d.exit.called, d.total))],
      [t('cs.drops.exitConfirmed'), d.exit.confirmed, d.total, pctSpec(pct(d.exit.confirmed, d.total))],
      [t('cs.drops.exitAutopay'), d.exit.autopay, d.total, pctSpec(pct(d.exit.autopay, d.total))],
      [t('cs.drops.exitContact90'), d.exit.contact, d.exit.dated, pctSpec(pct(d.exit.contact, d.exit.dated))]
    ], { spans: [6, 2, 2, 2] });
    r = xlTable(ws, r, [t('cs.excel.colRetentionWins'), t('cs.drops.csvCount')],
      [[t('cs.excel.rowSaved'), d.saved], [t('cs.excel.rowWinbacks'), d.winbacks]],
      { spans: [8, 4] });
    r = xlSection(ws, r, t('cs.excel.secRateDemographics'), XL.violet);
    r = xlChartRow(ws, r, [
      { chart: C.dropGender, col: 0, w: 310, h: 260 },
      { chart: C.dropGrade, col: 4, w: 310, h: 260 },
      { chart: C.dropAge, col: 8, w: 310, h: 260 }
    ]);
    r = xlTable(ws, r, [t('cs.demo.genderTitle'), t('cs.excel.colCohort'), t('cs.excel.colEvents'), t('cs.excel.colRatePct')],
      d.genderRate.map((x, i) => [[t('cs.gender.male'), t('cs.gender.female')][i], x.n, x.d, pctSpec(x.rate)]),
      { spans: [4, 3, 3, 2] });
    r = xlTable(ws, r, [t('cs.excel.colAgeBand'), t('cs.excel.colCohort'), t('cs.excel.colEvents'), t('cs.excel.colRatePct')],
      d.ageRate.map((x, i) => [AGE_BANDS[i], x.n, x.d, pctSpec(x.rate)]),
      { spans: [4, 3, 3, 2] });
    r = xlTable(ws, r, [t('cs.schools.csvGrade'), t('cs.excel.colCohort'), t('cs.excel.colEvents'), t('cs.excel.colRatePct')],
      d.gradeRate.map((x, i) => [d.gradeRateKeys[i], x.n, x.d, pctSpec(x.rate)]),
      { spans: [4, 3, 3, 2], filter: true });

    // ---- Demographics ----
    const g = m.demo;
    ws = xlSheet(wb, t('cs.excel.shDemo'), t('cs.demo.title'),
      state.scope === 'current' ? t('cs.excel.shDemoCurrent') : state.scope === 'dropped' ? t('cs.excel.shDemoDropped') : t('cs.excel.shDemoAll'));
    r = 5;
    r = xlKpis(ws, r, [
      { label: t('cs.excel.kpiStudentsInScope'), value: g.count },
      { label: t('cs.excel.kpiAvgAge'), value: g.avgAge != null ? +g.avgAge.toFixed(1) : '—' },
      { label: t('cs.excel.kpiMedAge'), value: g.medAge != null ? +g.medAge.toFixed(1) : '—' },
      { label: t('cs.excel.kpiAvgGrade'), value: g.avgGrade ?? '—' },
      { label: t('cs.excel.kpiGenderSplit'), value: g.split }
    ]);
    r = xlSection(ws, r, t('cs.demo.genderTitle'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.gender, col: 0, w: 470, h: 300 }]);
    r = xlTable(ws, r, [t('cs.demo.genderTitle'), t('cs.excel.colStudents')],
      [[t('cs.gender.male'), g.gCounts.Male], [t('cs.gender.female'), g.gCounts.Female], [t('cs.gender.notSet'), g.gCounts['Not set']]],
      { spans: [8, 4] });
    r = xlSection(ws, r, t('cs.demo.ageTitle'), XL.teal);
    r = xlChartRow(ws, r, [{ chart: C.age, col: 0, w: 470, h: 300 }]);
    const bandVals = AGE_BANDS.map(() => 0);
    g.ages.forEach(a => bandVals[ageBand(a)]++);
    r = xlTable(ws, r, [t('cs.excel.colAgeBand'), t('cs.excel.colStudents')], AGE_BANDS.map((b, i) => [b, bandVals[i]]), { spans: [8, 4] });
    r = xlSection(ws, r, t('cs.demo.gradeTitle'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.grade, col: 0, w: 960, h: 320 }]);
    r = xlTable(ws, r, [t('cs.schools.csvGrade'), t('cs.excel.colStudents')], GRADE_ORDER.map((gr, i) => [gr, g.gradeCounts[i]]), { spans: [6, 6], filter: true });

    // ---- Schools & Grades ----
    ws = xlSheet(wb, t('cs.excel.shSchools'), t('cs.schools.title'), t('cs.schools.sub'));
    r = 5;
    r = xlSection(ws, r, t('cs.schools.topSchoolsTitle'), XL.blue);
    r = xlChartRow(ws, r, [{ chart: C.school, col: 0, w: 960, h: 340 }]);
    r = xlSection(ws, r, t('cs.excel.secHeatmapCurrent'), XL.teal);
    r = xlHeatmap(ws, r, [...m.schools].sort((a, b) => b.current - a.current).slice(0, 12));
    r = xlSection(ws, r, t('cs.schools.tableTitle'), XL.navy);
    const q = schoolQuery.toLowerCase();
    let srows = m.schools.filter(x => !q || x.school.toLowerCase().includes(q));
    const { key: sKey, dir: sDir } = schoolSort;
    srows.sort((a, b) => sKey === 'school' ? sDir * a.school.localeCompare(b.school) : sDir * ((a[sKey] || 0) - (b[sKey] || 0)));
    r = xlTable(ws, r,
      [t('cs.schools.th_school'), t('cs.schools.th_current'), t('cs.schools.th_ever'), t('cs.schools.th_dropped'), t('cs.schools.csvDropRatePct'),
        t('cs.schools.th_math'), t('cs.schools.th_efl'), t('cs.schools.th_erp'), t('cs.schools.th_cht'), t('cs.schools.th_chis')],
      srows.map(x => [x.school, x.current, x.ever, x.dropped, pctSpec(x.rate), x.math, x.efl, x.erp, x.cht, x.chis]),
      { spans: [3, 1, 1, 1, 1, 1, 1, 1, 1, 1], filter: true });
    r = xlSection(ws, r, t('cs.schools.gradeRateTitle'), XL.red);
    r = xlChartRow(ws, r, [{ chart: C.gradeRate, col: 0, w: 960, h: 320 }]);
    r = xlTable(ws, r, [t('cs.schools.csvGrade'), t('cs.schools.th_current'), t('cs.schools.th_ever'), t('cs.schools.th_dropped'), t('cs.schools.csvDropRatePct')],
      GRADE_ORDER.map((gr, i) => [gr, m.gradeModel.cur[i], m.gradeModel.ever[i], m.gradeModel.drop[i], pctSpec(m.gradeModel.rate[i])]),
      { spans: [4, 2, 2, 2, 2] });

    // ---- Action List ----
    ws = xlSheet(wb, t('cs.excel.shActions'), t('cs.actions.title'), t('cs.excel.shActionsSub'));
    r = 5;
    const nameOf = x => displayName(x.st);
    const lvlOf = x => x.sub.currentLevel || x.sub.startLevel || '—';
    r = xlSection(ws, r, t('cs.actions.returningTitle'), XL.green);
    r = xlTable(ws, r, [t('cs.dt.thStudent'), t('cs.dt.thSubject'), t('cs.drops.auditThLevel'), t('cs.excel.colReturns')],
      m.returning.length
        ? m.returning.map(x => [nameOf(x), subjShort(x.sub.name), lvlOf(x), miLabelLong(x.to)])
        : [[t('cs.excel.noneScheduled'), '—', '—', '—']],
      { spans: [4, 3, 2, 3] });
    r = xlSection(ws, r, t('cs.actions.stalledTitle'), XL.amber);
    r = xlTable(ws, r, [t('cs.dt.thStudent'), t('cs.dt.thSubject'), t('cs.drops.auditThLevel'), t('cs.excel.colMonthsPaused')],
      m.stalled.length
        ? m.stalled.map(x => [nameOf(x), subjShort(x.sub.name), lvlOf(x), x.months])
        : [[t('cs.excel.noneOpenPauses'), '—', '—', '—']],
      { spans: [4, 3, 2, 3] });
    r = xlSection(ws, r, t('cs.excel.secUncalled'), XL.red);
    r = xlTable(ws, r, [t('cs.dt.thStudent'), t('cs.dt.thSubject'), t('cs.drops.auditThLevel'), t('cs.dt.thType'), t('cs.drops.auditThReason'), t('cs.excel.colEventMonth')],
      m.uncalled.length
        ? m.uncalled.map(x => [nameOf(x), subjShort(x.sub.name), lvlOf(x), modeCap(x.type), x.reason || t('cs.common.noReason'), x.mi != null ? miLabelLong(x.mi) : t('cs.common.undated')])
        : [[t('cs.excel.allExitsCalled'), '—', '—', '—', '—', '—']],
      { spans: [3, 2, 1, 2, 3, 1], filter: true });
    r = xlSection(ws, r, t('cs.actions.upcomingTitle'), XL.violet);
    r = xlTable(ws, r, [t('cs.dt.thStudent'), t('cs.dt.thSubject'), t('cs.drops.auditThLevel'), t('cs.dt.thType'), t('cs.drops.auditThReason'), t('cs.excel.colScheduled'), t('cs.excel.colStatus')],
      m.upcomingReq.length
        ? m.upcomingReq.map(x => [nameOf(x), subjShort(x.sub.name), lvlOf(x), x.due ? t('cs.actions.chipDueNow') : modeCap(x.type), x.reason || t('cs.common.noReason'), miLabelLong(x.mi), x.called ? t('cs.actions.plainCalled') : t('cs.actions.plainNotCalled')])
        : [[t('cs.excel.noPendingReq'), '—', '—', '—', '—', '—', '—']],
      { spans: [3, 2, 1, 2, 2, 1, 1] });

    // ---- download ----
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `center-stats-${xlSlug(CENTER_NAME)}-${isoLocal()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(t('cs.toast.excelDownloaded'));
  } catch (err) {
    console.error('Excel export failed:', err);
    toast(t('cs.toast.excelFailed', { message: err.message || err }), true);
  } finally {
    if (b) { b.disabled = false; b.textContent = orig; }
  }
}

/* ---------------- Drop & Pause: scope control + records audit ---------------- */
let dropAuditQuery = '';

function syncDropScopeSeg() {
  const segEl = $('dropScopeSeg');
  if (!segEl) return;
  segEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.scope === state.dropScope));
}

function initDropScopeControl() {
  if ($('dropScopeSeg')) return;
  const anchor = $('dropModeSeg');
  if (!anchor) return;
  const segEl = document.createElement('div');
  segEl.id = 'dropScopeSeg';
  segEl.className = anchor.className;
  segEl.title = t('cs.drops.scopeTitle');
  [['range', t('cs.drops.scopeRange')], ['all', t('cs.drops.scopeAll')]].forEach(([val, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = String(anchor.querySelector('button')?.className || '').replace(/\bactive\b/g, '').trim();
    b.dataset.scope = val;
    b.textContent = label;
    b.addEventListener('click', () => { state.dropScope = val; rerender(); });
    segEl.appendChild(b);
  });
  anchor.insertAdjacentElement('afterend', segEl);
  syncDropScopeSeg();
}

function initDropAuditCard() {
  if ($('dropAuditCard')) return;
  const sec = $('drops');
  if (!sec) return;
  const card = document.createElement('div');
  card.id = 'dropAuditCard';
  card.style.cssText = 'background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:1.1rem 1.2rem;margin-top:1rem;box-shadow:0 6px 18px rgba(15,39,64,.06);min-width:0;';
  card.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;margin-bottom:.4rem;">
      <h3 style="margin:0;font-size:1.05rem;font-weight:800;color:#0f2740;">${esc(t('cs.drops.auditTitle'))}</h3>
      <span id="dropAuditCount" style="font-size:.78rem;font-weight:700;color:#475569;background:#f1f5f9;border-radius:999px;padding:.2rem .6rem;"></span>
      <span style="flex:1;"></span>
      <input id="dropAuditSearch" type="search" placeholder="${esc(t('cs.drops.auditSearchPh'))}" style="padding:.4rem .7rem;border:1px solid #e2e8f0;border-radius:8px;font-size:.85rem;min-width:200px;">
      <button id="dropAuditCsv" type="button" class="secondary" style="width:auto;padding:.4rem .8rem;font-size:.85rem;">${esc(t('cs.common.csvBtn'))}</button>
    </div>
    <p style="margin:.2rem 0 .7rem;font-size:.8rem;color:#64748b;">${esc(t('cs.drops.auditSub'))}</p>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:.84rem;">
        <thead><tr>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThStudent'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThSubject'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThLevel'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThMonth'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThReason'))}</th>
          <th style="text-align:center;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThCall'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThScope'))}</th>
          <th style="text-align:left;padding:.5rem;background:#f1f5f9;color:#475569;">${esc(t('cs.drops.auditThFlags'))}</th>
        </tr></thead>
        <tbody id="dropAuditBody"></tbody>
      </table>
    </div>
    <div id="dropAuditMore" style="margin-top:.5rem;font-size:.8rem;color:#64748b;"></div>`;
  sec.appendChild(card);

  $('dropAuditSearch').addEventListener('input', e => {
    dropAuditQuery = e.target.value.trim().toLowerCase();
    renderDropAudit();
  });
  $('dropAuditCsv').addEventListener('click', () => {
    if (!M) return;
    const rows = [[t('cs.drops.auditThStudent'), t('cs.drops.auditThSubject'), t('cs.drops.auditThLevel'), t('cs.drops.auditThMonth'), t('cs.drops.auditThReason'), t('cs.drops.auditCsvCalled'), t('cs.drops.auditCsvInRange'), t('cs.drops.auditThFlags'), t('cs.drops.auditCsvStudentId')]];
    M.drops.audit.forEach(r => rows.push([
      r.name, subjLabel(r.subject), r.level, r.mi != null ? miLabelLong(r.mi) : '', r.reason || '',
      r.called ? t('cs.common.yes') : t('cs.common.no'), r.inRange ? t('cs.common.yes') : t('cs.common.no'), r.flags.join('; '), r.id
    ]));
    downloadCSV(`center-${state.dropMode}-audit.csv`, rows);
  });
}

function renderDropAudit() {
  const body = $('dropAuditBody');
  if (!body || !M) return;
  const all = M.drops.audit || [];
  const rows = dropAuditQuery
    ? all.filter(r => [r.name, r.subject, subjLabel(r.subject), r.level, r.reason, r.flags.join(' ')].join(' ').toLowerCase().includes(dropAuditQuery))
    : all;
  const inRange = all.filter(r => r.inRange).length;
  const count = $('dropAuditCount');
  if (count) count.textContent = t('cs.drops.auditCount', { shown: rows.length, total: all.length, inRange });
  const chip = (txt, bg, col) => `<span style="display:inline-block;background:${bg};color:${col};border-radius:999px;padding:.1rem .5rem;font-size:.72rem;font-weight:700;margin:.1rem .15rem .1rem 0;">${esc(txt)}</span>`;
  const shown = rows.slice(0, 150);
  body.innerHTML = shown.map(r => {
    const link = state.demo
      ? esc(r.name)
      : `<a class="a-link" href="student-form.html?id=${encodeURIComponent(r.id)}&returnUrl=center-stats.html">${esc(r.name)} ↗</a>`;
    return `<tr style="${r.inRange ? '' : 'opacity:.55;'}">
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;font-weight:600;">${link}</td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;"><span class="subject-chip">${esc(subjShort(r.subject))}</span></td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;"><span class="level-badge">${esc(r.level)}</span></td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;white-space:nowrap;">${r.mi != null ? miLabelLong(r.mi) : '—'}</td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;">${esc(r.reason || '—')}</td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;text-align:center;font-weight:800;color:${r.called ? '#16a34a' : '#dc2626'};">${r.called ? '✔' : '✖'}</td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;">${r.inRange ? chip(t('cs.drops.auditChipInRange'), '#dcfce7', '#166534') : chip(t('cs.drops.auditChipOlder'), '#f1f5f9', '#64748b')}${r.winback ? chip(t('cs.drops.auditChipWinback'), '#ede9fe', '#6d28d9') : ''}</td>
      <td style="padding:.45rem .5rem;border-top:1px solid #eef2f7;">${r.flags.length ? r.flags.map(f => chip(f, '#fef3c7', '#92400e')).join('') : '—'}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" style="padding:1rem;text-align:center;color:#64748b;">${esc(t('cs.drops.auditEmpty'))}</td></tr>`;
  const more = $('dropAuditMore');
  if (more) {
    more.textContent = rows.length > 150
      ? t('cs.drops.auditMore', { count: rows.length })
      : '';
  }
}

/* ---------------- PDF export (matches the on-screen report) ---------------- */
const PDF_SECTIONS = [
  { id: 'overview', titleKey: 'cs.nav.overview', icon: '📊' },
  { id: 'growth', titleKey: 'cs.growth.title', icon: '📈' },
  { id: 'dt', titleKey: 'cs.nav.dt', icon: '🧪' },
  { id: 'drops', titleKey: 'cs.nav.drops', icon: '📉' },
  { id: 'demographics', titleKey: 'cs.nav.demographics', icon: '👥' },
  { id: 'schools', titleKey: 'cs.nav.schools', icon: '🏫' },
  { id: 'actions', titleKey: 'cs.nav.actions', icon: '✅' }
];
let pdfSectionPick = Object.fromEntries(PDF_SECTIONS.map(s => [s.id, true]));
let pdfModalPrevFocus = null;

function ensurePdfLibs() {
  if (window.htmlToImage && window.jspdf) return Promise.resolve();
  if (ensurePdfLibs._p) return ensurePdfLibs._p;
  const load = src => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error(t('cs.toast.pdfLibOffline')));
    document.head.appendChild(s);
  });
  ensurePdfLibs._p = (async () => {
    if (!window.htmlToImage) {
      try {
        await load('https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js');
      } catch (e) {
        await load('https://unpkg.com/html-to-image@1.11.11/dist/html-to-image.js');
      }
    }
    if (!window.jspdf) await load('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
  })().catch(e => { ensurePdfLibs._p = null; throw e; });
  return ensurePdfLibs._p;
}

function initPdfExport() {
  if (!document.getElementById('csFavicon')) {
    const icon = document.createElement('link');
    icon.id = 'csFavicon';
    icon.rel = 'icon';
    icon.href = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f2740"/><path d="M14 40l10-12 8 7 12-16" stroke="#38bdf8" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="46" cy="19" r="5" fill="#f59e0b"/></svg>');
    document.head.appendChild(icon);
  }
  if ($('pdfBtn')) return;
  const anchor = $('excelBtn') || $('printBtn') || $('refreshBtn');
  const b = document.createElement('button');
  b.id = 'pdfBtn';
  b.type = 'button';
  b.className = anchor ? anchor.className : 'btn';
  b.textContent = t('cs.header.pdfBtn');
  b.title = t('cs.header.pdfBtnTitle');
  if (anchor) anchor.parentElement.insertBefore(b, anchor.nextSibling);
  else $('csToolbar')?.appendChild(b);
  b.addEventListener('click', openPdfExportModal);
}

async function exportPDF(sectionIds) {
  if (!M) { toast(t('cs.toast.loadBeforeExport'), true); return; }
  const b = $('pdfBtn');
  const orig = b ? b.textContent : '';
  if (b) { b.disabled = true; b.textContent = t('cs.header.pdfExporting'); }
  const style = document.createElement('style');
  style.textContent = '.pdf-capturing *{transition:none!important;animation:none!important;scroll-behavior:auto!important;}';
  document.head.appendChild(style);
  document.body.classList.add('pdf-capturing');
  document.querySelectorAll('.reveal').forEach(e => e.classList.add('in'));
  try {
    await ensurePdfLibs();
    await new Promise(r => setTimeout(r, reducedMotion ? 0 : 600));
    const { jsPDF } = window.jspdf;
    const margin = 10, top = 18, bottom = 10, gapPx = 16;
    const dims = o => o === 'landscape' ? { W: 297, H: 210 } : { W: 210, H: 297 };
    const area = o => {
      const d = dims(o);
      return { W: d.W, H: d.H, Aw: d.W - margin * 2, Ah: d.H - top - bottom };
    };
    const capture = node => htmlToImage.toCanvas(node, {
      pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true, skipFonts: true
    });
    let pdf = null, curTitle = '';

    const startPage = o => {
      if (!pdf) pdf = new jsPDF({ orientation: o, unit: 'mm', format: 'a4' });
      else pdf.addPage('a4', o);
      const { W } = dims(o);
      pdf.setFillColor(15, 39, 64);
      pdf.rect(0, 0, W, 14, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFontSize(11);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`${CENTER_NAME} — ${curTitle}`, margin, 9);
      pdf.setFontSize(8);
      pdf.setFont('helvetica', 'normal');
      pdf.text(new Date().toLocaleString(), W - margin, 9, { align: 'right' });
    };

    const planSingle = (blocks, o, Wsec, Hsec) => {
      const { Aw, Ah } = area(o);
      const scale = Math.min(Aw / Wsec, Ah / Hsec);
      const rw = Wsec * scale, rh = Hsec * scale;
      const x0 = margin + (Aw - rw) / 2;
      let y = top + (Ah - rh) / 2;
      const items = [];
      blocks.forEach(bl => {
        const w = bl.canvas.width * scale, h = bl.canvas.height * scale;
        items.push({ bl, x: x0, y, w, h });
        y += h + gapPx * scale;
      });
      return { o, pages: [items], scale };
    };

    const planFlow = (blocks, o, Wsec) => {
      const { Aw, Ah } = area(o);
      const contentW = Aw, maxY = top + Ah, scale = contentW / Wsec;
      const pages = [];
      let cur = [], y = top, totalH = 0;
      const flush = () => {
        if (cur.length) { pages.push(cur); cur = []; }
        y = top;
      };
      blocks.forEach(bl => {
        const w = bl.canvas.width * scale, h = bl.canvas.height * scale;
        totalH += h;
        if (h <= Ah) {
          if (y + h > maxY) flush();
          cur.push({ bl, x: margin, y, w, h });
          y += h + 4;
        } else {
          let rendered = 0;
          while (rendered < h) {
            if (maxY - y < 20) flush();
            const sliceH = Math.min(maxY - y, h - rendered);
            cur.push({ bl, x: margin, y, w, h: sliceH, srcFrac: rendered / h, srcHfrac: sliceH / h });
            y += sliceH;
            rendered += sliceH;
            if (rendered < h) flush();
          }
          y += 4;
        }
      });
      flush();
      const fill = pages.length ? totalH / (pages.length * Ah) : 0;
      return { o, pages, fill, count: pages.length };
    };

    const wanted = Array.isArray(sectionIds) && sectionIds.length ? new Set(sectionIds) : null;
    const sections = PDF_SECTIONS.filter(s => !wanted || wanted.has(s.id));

    for (const sec of sections) {
      const el = document.getElementById(sec.id);
      if (!el) continue;
      const nodes = [...el.children].filter(bl => bl.offsetHeight > 0 && !bl.classList.contains('hidden'));
      if (!nodes.length) continue;
      curTitle = t(sec.titleKey);
      const blocks = [];
      for (const node of nodes) {
        const canvas = await capture(node);
        if (canvas && canvas.width > 0) blocks.push({ canvas });
      }
      if (!blocks.length) continue;

      const Wsec = Math.max(...blocks.map(b => b.canvas.width));
      const Hsec = blocks.reduce((s, b) => s + b.canvas.height * (Wsec / b.canvas.width), 0) + gapPx * (blocks.length - 1);
      const singleP = planSingle(blocks, 'portrait', Wsec, Hsec);
      const singleL = planSingle(blocks, 'landscape', Wsec, Hsec);
      const best = singleL.scale > singleP.scale ? singleL : singleP;
      const widthScale = area(best.o).Aw / Wsec;
      let plan;
      if (best.scale >= 0.75 * widthScale) {
        plan = best;
      } else {
        const fp = planFlow(blocks, 'portrait', Wsec);
        const fl = planFlow(blocks, 'landscape', Wsec);
        plan = (fl.count < fp.count || (fl.count === fp.count && fl.fill > fp.fill + 0.03)) ? fl : fp;
      }

      for (const page of plan.pages) {
        startPage(plan.o);
        for (const p of page) {
          let img = p.bl.canvas;
          if (p.srcFrac !== undefined) {
            const sy = Math.round(p.srcFrac * p.bl.canvas.height);
            const sh = Math.max(1, Math.round(p.srcHfrac * p.bl.canvas.height));
            const sc = document.createElement('canvas');
            sc.width = p.bl.canvas.width;
            sc.height = sh;
            sc.getContext('2d', { willReadFrequently: true })
              .drawImage(p.bl.canvas, 0, sy, sc.width, sh, 0, 0, sc.width, sh);
            img = sc;
          }
          pdf.addImage(img.toDataURL('image/jpeg', 0.92), 'JPEG', p.x, p.y, p.w, p.h);
        }
      }
    }

    if (!pdf) throw new Error(t('cs.toast.pdfNothing'));
    const n = pdf.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      pdf.setPage(i);
      const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight();
      pdf.setTextColor(120, 130, 145);
      pdf.setFontSize(8);
      pdf.text(`Page ${i} / ${n}`, pw - margin, ph - 4, { align: 'right' });
    }
    pdf.save(`center-stats-${xlSlug(CENTER_NAME)}-${isoLocal()}.pdf`);
    toast(t('cs.toast.pdfDownloaded'));
  } catch (err) {
    console.error('PDF export failed:', err);
    toast(t('cs.toast.pdfFailed', { message: err.message || err }), true);
  } finally {
    document.body.classList.remove('pdf-capturing');
    style.remove();
    if (b) { b.disabled = false; b.textContent = orig; }
  }
}

/* ---------------- PDF export confirmation modal ---------------- */
function ensurePdfModalStyles() {
  if (document.getElementById('csxPdfModalStyles')) return;
  const s = document.createElement('style');
  s.id = 'csxPdfModalStyles';
  s.textContent = `
.csx-hidden{display:none!important}
.csx-scrim{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;background:radial-gradient(1200px 600px at 20% -10%,rgba(37,99,235,.28),transparent 60%),radial-gradient(900px 500px at 110% 110%,rgba(13,148,136,.26),transparent 55%),rgba(15,39,64,.62);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);animation:csxFade .18s ease}
.csx-modal{width:min(760px,100%);max-height:88vh;display:flex;flex-direction:column;background:#fff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;box-shadow:0 30px 70px rgba(15,39,64,.35);animation:csxPop .22s cubic-bezier(.2,.9,.3,1)}
@keyframes csxFade{from{opacity:0}to{opacity:1}}
@keyframes csxPop{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}
.csx-head{display:flex;align-items:flex-start;gap:1rem;padding:.9rem 1.15rem;background:linear-gradient(120deg,#0f2740 0%,#173d5e 55%,#0d9488 130%);color:#fff}
.csx-head h3{margin:0;font-size:1.02rem;font-weight:800}
.csx-head p{margin:.2rem 0 0;font-size:.78rem;color:#cbd5e1}
.csx-x{margin-left:auto;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);color:#fff;width:30px;height:30px;border-radius:9px;font-size:1.1rem;line-height:1;cursor:pointer}
.csx-x:hover{background:rgba(255,255,255,.22)}
.csx-body{padding:.9rem 1.15rem;overflow:auto;scrollbar-width:thin;scrollbar-color:#2563eb #eef2f7}
.csx-body::-webkit-scrollbar{width:10px}
.csx-body::-webkit-scrollbar-track{background:#eef2f7;border-radius:999px}
.csx-body::-webkit-scrollbar-thumb{background:linear-gradient(#2563eb,#0d9488);border-radius:999px;border:2px solid #eef2f7}
.csx-body::-webkit-scrollbar-thumb:hover{background:linear-gradient(#1d4ed8,#0f766e)}
.csx-warn{background:#fef3c7;color:#92400e;border:1px solid #fcd34d;border-radius:10px;padding:.5rem .7rem;font-size:.8rem;font-weight:700;margin-bottom:.7rem}
.csx-group{border:1px solid #e2e8f0;border-left-width:4px;border-radius:12px;margin-bottom:.7rem;overflow:hidden;background:#fff}
.csx-group-head{display:flex;align-items:center;gap:.5rem;padding:.5rem .8rem;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:800;font-size:.86rem;color:#0f2740}
.csx-row{display:flex;align-items:center;justify-content:space-between;gap:.9rem;padding:.5rem .8rem;border-top:1px dashed #eef2f7}
.csx-row:first-of-type{border-top:none}
.csx-lbl{display:flex;flex-direction:column;font-size:.84rem;color:#475569;font-weight:600}
.csx-lbl em{font-style:normal;font-size:.72rem;color:#94a3b8;font-weight:500;margin-top:.1rem}
.csx-val{font-size:.82rem;font-weight:700;color:#0f2740;background:#f1f5f9;border-radius:999px;padding:.2rem .65rem;white-space:nowrap}
.csx-select,.csx-input{font:inherit;font-size:.84rem;padding:.35rem .6rem;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#0f2740;min-width:170px}
.csx-select:focus,.csx-input:focus{outline:2px solid #2563eb;outline-offset:1px;border-color:#2563eb}
.csx-select:disabled{background:#f1f5f9;color:#94a3b8;cursor:not-allowed}
.csx-seg{display:inline-flex;background:#f1f5f9;border-radius:999px;padding:.18rem;gap:.15rem}
.csx-seg button{border:none;background:transparent;color:#475569;font:inherit;font-size:.8rem;font-weight:700;padding:.3rem .7rem;border-radius:999px;cursor:pointer}
.csx-seg button.is-on{background:#fff;color:#0f2740;box-shadow:0 1px 4px rgba(15,39,64,.16)}
.csx-secs{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:.5rem;padding:.7rem .8rem}
.csx-sec{display:flex;align-items:center;gap:.5rem;border:1px solid #e2e8f0;border-radius:10px;padding:.5rem .65rem;font-size:.84rem;font-weight:600;color:#0f2740;cursor:pointer;background:#fff}
.csx-sec.is-on{border-color:#2563eb;background:#eff6ff}
.csx-sec input{accent-color:#2563eb;width:16px;height:16px}
.csx-foot{display:flex;align-items:center;gap:.6rem;padding:.75rem 1.15rem;border-top:1px solid #e2e8f0;background:#f8fafc}
.csx-note{font-size:.76rem;color:#64748b}
.csx-btn{font:inherit;font-weight:800;font-size:.86rem;padding:.55rem 1.05rem;border-radius:10px;border:1px solid transparent;cursor:pointer}
.csx-btn.ghost{background:#fff;border-color:#cbd5e1;color:#475569}
.csx-btn.ghost:hover{background:#f1f5f9}
.csx-btn.primary{background:linear-gradient(120deg,#2563eb,#0d9488);color:#fff;box-shadow:0 8px 20px rgba(37,99,235,.28)}
.csx-btn.primary:hover{filter:brightness(1.06)}
@media (max-width:640px){.csx-row{flex-direction:column;align-items:stretch}.csx-select,.csx-input{min-width:0;width:100%}.csx-seg{justify-content:space-between}.csx-val{align-self:flex-start}}
@media (prefers-reduced-motion:reduce){.csx-scrim,.csx-modal{animation:none}}`;
  document.head.appendChild(s);
}

function csxPdfKey(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closePdfExportModal();
  }
}

function syncCsxPageSeg(id, attr, val) {
  const el = $(id);
  if (!el) return;
  el.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset[attr] === val));
}

function buildPdfExportModal() {
  if ($('csxPdfModal')) return $('csxPdfModal');
  ensurePdfModalStyles();
  const scrim = document.createElement('div');
  scrim.id = 'csxPdfModal';
  scrim.className = 'csx-scrim csx-hidden';
  scrim.innerHTML = `
    <div class="csx-modal" role="dialog" aria-modal="true" aria-labelledby="csxPdfTitle">
      <div class="csx-head">
        <div>
          <h3 id="csxPdfTitle">${esc(t('cs.pdfModal.title'))}</h3>
          <p id="csxPdfSub"></p>
        </div>
        <button type="button" class="csx-x" id="csxPdfClose" aria-label="${esc(t('cs.pdfModal.closeAria'))}">×</button>
      </div>
      <div class="csx-body" id="csxPdfBody"></div>
      <div class="csx-foot">
        <span class="csx-note" id="csxPdfCount"></span>
        <span style="flex:1"></span>
        <button type="button" class="csx-btn ghost" id="csxPdfCancel">${esc(t('cs.pdfModal.cancelBtn'))}</button>
        <button type="button" class="csx-btn primary" id="csxPdfGo">${esc(t('cs.pdfModal.goBtn'))}</button>
      </div>
    </div>`;
  document.body.appendChild(scrim);
  scrim.addEventListener('click', e => { if (e.target === scrim) closePdfExportModal(); });
  $('csxPdfClose').addEventListener('click', closePdfExportModal);
  $('csxPdfCancel').addEventListener('click', closePdfExportModal);
  $('csxPdfGo').addEventListener('click', async () => {
    const picked = PDF_SECTIONS.filter(s => pdfSectionPick[s.id]).map(s => s.id);
    if (!picked.length) return;
    closePdfExportModal();
    await exportPDF(picked);
  });
  return scrim;
}

function renderPdfExportBody() {
  const body = $('csxPdfBody');
  if (!body || !M) return;
  const m = M, d = m.drops;
  const row = (label, control, note) => `<div class="csx-row"><span class="csx-lbl">${esc(label)}${note ? `<em>${esc(note)}</em>` : ''}</span>${control}</div>`;
  const val = (id, text) => `<span class="csx-val" id="${id}">${esc(text)}</span>`;
  const select = (key, opts, cur, disabled) => `<select class="csx-select" data-csx="${key}" ${disabled ? 'disabled' : ''}>${opts.map(([v, l]) => `<option value="${esc(String(v))}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const seg = (key, opts, cur) => `<span class="csx-seg">${opts.map(([v, l]) => `<button type="button" data-csx-seg="${key}" data-val="${esc(String(v))}" class="${v === cur ? 'is-on' : ''}">${esc(l)}</button>`).join('')}</span>`;
  const group = (icon, title, color, rows) => `<div class="csx-group" style="border-left-color:${color}"><div class="csx-group-head"><span>${icon}</span><span>${esc(title)}</span></div>${rows}</div>`;
  const input = (key, value, ph) => `<input type="search" class="csx-input" data-csx="${key}" value="${esc(value)}" placeholder="${esc(ph)}">`;
  const locked = state.subject !== 'all';
  const sortLabels = {
    school: t('cs.schools.th_school'), current: t('cs.schools.th_current'), ever: t('cs.schools.csvEverEnrolled'),
    dropped: t('cs.schools.th_dropped'), rate: t('cs.schools.th_rate'), math: t('cs.schools.th_math'),
    efl: t('cs.schools.th_efl'), erp: t('cs.schools.th_erp'), cht: t('cs.schools.th_cht'), chis: t('cs.schools.th_chis')
  };
  const convOpts = [['all', t('cs.common.allTime')], ...m.dt.monthKeys.map(mi => [String(mi), miLabelLong(mi)])];

  let html = '';
  if (state.demo) {
    html += `<div class="csx-warn">${esc(t('cs.pdfModal.demoWarn'))}</div>`;
  }
  html += group('🧭', t('cs.pdfModal.grpWholeReport'), '#0f2740',
    row(t('cs.pdfModal.lblCenter'), val('csxCenter', CENTER_NAME)) +
    row(t('cs.pdfModal.lblDataSource'), val('csxSource', state.demo ? t('cs.pdfModal.srcSample') : t('cs.pdfModal.srcLive'))) +
    row(t('cs.pdfModal.lblStudentRecords'), val('csxRecords', '')) +
    row(t('cs.pdfModal.lblRange'), select('range', [[6, t('cs.toolbar.months6')], [12, t('cs.toolbar.months12')], [24, t('cs.toolbar.months24')], [36, t('cs.toolbar.months36')]], state.range), t('cs.pdfModal.noteRange')) +
    row(t('cs.pdfModal.lblSubject'), select('subject', [['all', t('cs.toolbar.allSubjects')], ...SUBJECTS.map(s => [s, subjLabel(s)])], state.subject), t('cs.pdfModal.noteSubject')) +
    row(t('cs.pdfModal.lblWindow'), val('csxWindow', ''))
  );
  html += group('📊', t('cs.overview.title'), '#7c3aed',
    row(t('cs.pdfModal.lblConvMonth'), select('convMonth', convOpts, state.convMonth), t('cs.pdfModal.noteConvMonth')) +
    row(t('cs.pdfModal.lblConversion'), val('csxConvSummary', ''))
  );
  html += group('📈', t('cs.growth.title'), '#2563eb',
    row(t('cs.pdfModal.lblHeadcountTrend'), seg('trendMode', [['lines', t('cs.growth.modeLines')], ['stacked', t('cs.growth.modeStacked')]], state.trendMode))
  );
  html += group('📉', t('cs.nav.drops'), '#dc2626',
    row(t('cs.pdfModal.lblEventType'), seg('dropMode', [['drop', t('cs.drops.btnDrops')], ['pause', t('cs.drops.btnPauses')]], state.dropMode)) +
    row(t('cs.pdfModal.lblCountWindow'), seg('dropScope', [['range', t('cs.drops.scopeRange')], ['all', t('cs.drops.scopeAll')]], state.dropScope)) +
    row(t('cs.pdfModal.lblCounting'), val('csxDropWindow', '')) +
    row(t('cs.pdfModal.lblRecords'), val('csxDropTotal', '')) +
    row(t('cs.pdfModal.lblLevelSubject'), select('levelSubject', LEVEL_SUBJECTS.map(s => [s.key, subjShort(s.key)]), effectiveLevelSubject(), locked), locked ? t('cs.pdfModal.noteLevelLocked') : t('cs.pdfModal.noteLevelAll', { count: TOP_LEVELS })) +
    row(t('cs.pdfModal.lblAuditSearch'), input('auditQuery', $('dropAuditSearch')?.value || '', t('cs.pdfModal.phAuditSearch'))) +
    row(t('cs.pdfModal.lblAuditRows'), val('csxAuditCount', ''))
  );
  html += group('👥', t('cs.demo.title'), '#0d9488',
    row(t('cs.pdfModal.lblCohort'), seg('scope', [['current', t('cs.demo.scopeCurrent')], ['all', t('cs.demo.scopeAll')], ['dropped', t('cs.demo.scopeDropped')]], state.scope))
  );
  html += group('🏫', t('cs.nav.schools'), '#d97706',
    row(t('cs.pdfModal.lblSchoolSearch'), input('schoolQuery', $('schoolSearch')?.value || schoolQuery, t('cs.pdfModal.phSchoolSearch'))) +
    row(t('cs.pdfModal.lblMatching'), val('csxSchoolCount', '')) +
    row(t('cs.pdfModal.lblSort'), val('csxSort', `${sortLabels[schoolSort.key] || schoolSort.key} ${schoolSort.dir < 0 ? t('cs.pdfModal.sortHighLow') : t('cs.pdfModal.sortLowHigh')}`))
  );
  html += group('🗂', t('cs.pdfModal.grpSections'), '#16a34a',
    `<div class="csx-secs">${PDF_SECTIONS.map(s => `<label class="csx-sec${pdfSectionPick[s.id] ? ' is-on' : ''}"><input type="checkbox" data-csx-sec="${s.id}" ${pdfSectionPick[s.id] ? 'checked' : ''}><span>${s.icon} ${esc(t(s.titleKey))}</span></label>`).join('')}</div>`
  );

  body.innerHTML = html;
  body.querySelectorAll('select[data-csx]').forEach(el => el.addEventListener('change', () => applyCsxChange(el.dataset.csx, el.value)));
  body.querySelectorAll('input[data-csx]').forEach(el => el.addEventListener('input', () => applyCsxChange(el.dataset.csx, el.value)));
  body.querySelectorAll('[data-csx-seg]').forEach(b => b.addEventListener('click', () => applyCsxChange(b.dataset.csxSeg, b.dataset.val)));
  body.querySelectorAll('[data-csx-sec]').forEach(cb => cb.addEventListener('change', () => {
    pdfSectionPick[cb.dataset.csxSec] = cb.checked;
    cb.closest('.csx-sec')?.classList.toggle('is-on', cb.checked);
    updateCsxFoot();
  }));
  refreshCsxDynamic();
}

function applyCsxChange(key, value) {
  if (key === 'range') {
    state.range = +value;
    const el = $('rangeSelect');
    if (el) el.value = String(value);
    rerender();
  } else if (key === 'subject') {
    state.subject = value;
    const el = $('subjectSelect');
    if (el) el.value = value;
    rerender();
  } else if (key === 'convMonth') {
    state.convMonth = value;
    renderConvCard();
  } else if (key === 'trendMode') {
    state.trendMode = value;
    syncCsxPageSeg('trendModeSeg', 'mode', value);
    rerender();
  } else if (key === 'dropMode') {
    state.dropMode = value;
    syncCsxPageSeg('dropModeSeg', 'mode', value);
    rerender();
  } else if (key === 'dropScope') {
    state.dropScope = value;
    rerender();
  } else if (key === 'levelSubject') {
    state.levelSubject = value;
    renderLevelChart();
  } else if (key === 'scope') {
    state.scope = value;
    syncCsxPageSeg('scopeSeg', 'scope', value);
    rerender();
  } else if (key === 'schoolQuery') {
    schoolQuery = String(value).trim();
    const el = $('schoolSearch');
    if (el) el.value = value;
    if (M) renderSchoolTable();
  } else if (key === 'auditQuery') {
    dropAuditQuery = String(value).trim().toLowerCase();
    const el = $('dropAuditSearch');
    if (el) el.value = value;
    renderDropAudit();
  }
  refreshCsxDynamic();
}

function refreshCsxDynamic() {
  const body = $('csxPdfBody');
  if (!body || !M) return;
  const m = M, d = m.drops;
  const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  set('csxCenter', CENTER_NAME);
  set('csxSource', state.demo ? t('cs.pdfModal.srcSample') : t('cs.pdfModal.srcLive'));
  set('csxRecords', t('cs.pdfModal.valRecords', { withSubj: m.recordCount, raw: RAW_COUNT }));
  set('csxWindow', `${miLabelLong(m.start)} – ${miLabelLong(m.end)}`);
  set('csxConvSummary', t('cs.pdfModal.valConvSummary', { conv: m.dt.converted, pairs: m.dt.pairs, rate: Math.round(m.dt.rate) }));
  set('csxDropWindow', d.scopeText);
  set('csxDropTotal', t('cs.pdfModal.valDropTotal', {
    total: d.total,
    mode: modeWord(d.mode),
    excluded: d.allTotal > d.total ? t('cs.pdfModal.valOlderExcluded', { count: d.allTotal - d.total }) : ''
  }));
  const q = schoolQuery.toLowerCase();
  set('csxSchoolCount', t('cs.pdfModal.valSchoolCount', { shown: m.schools.filter(r => !q || r.school.toLowerCase().includes(q)).length, total: m.schools.length }));
  const audit = d.audit || [];
  set('csxAuditCount', t('cs.pdfModal.valAuditCount', { shown: audit.filter(r => !dropAuditQuery || [r.name, r.subject, subjLabel(r.subject), r.level, r.reason, r.flags.join(' ')].join(' ').toLowerCase().includes(dropAuditQuery)).length, total: audit.length }));

  const convSel = body.querySelector('[data-csx="convMonth"]');
  if (convSel) {
    const opts = [['all', t('cs.common.allTime')], ...m.dt.monthKeys.map(mi => [String(mi), miLabelLong(mi)])];
    const sig = opts.map(o => o[0]).join('|');
    if (convSel.dataset.sig !== sig) {
      convSel.innerHTML = opts.map(([v, l]) => `<option value="${esc(String(v))}">${esc(l)}</option>`).join('');
      convSel.dataset.sig = sig;
    }
    convSel.value = String(state.convMonth);
  }
  const setSel = (k, v) => {
    const el = body.querySelector(`[data-csx="${k}"]`);
    if (el && el.value !== String(v)) el.value = String(v);
  };
  setSel('range', state.range);
  setSel('subject', state.subject);
  setSel('levelSubject', effectiveLevelSubject());
  const lv = body.querySelector('[data-csx="levelSubject"]');
  if (lv) lv.disabled = state.subject !== 'all';
  body.querySelectorAll('[data-csx-seg]').forEach(b => {
    const k = b.dataset.csxSeg;
    const cur = k === 'trendMode' ? state.trendMode
      : k === 'dropMode' ? state.dropMode
      : k === 'dropScope' ? state.dropScope
      : state.scope;
    b.classList.toggle('is-on', b.dataset.val === cur);
  });
  updateCsxFoot();
}

function updateCsxFoot() {
  const n = PDF_SECTIONS.filter(s => pdfSectionPick[s.id]).length;
  const c = $('csxPdfCount');
  if (c) c.textContent = t('cs.pdfModal.sectionsSelected', { selected: n, total: PDF_SECTIONS.length });
  const go = $('csxPdfGo');
  if (go) {
    go.disabled = n === 0;
    go.style.opacity = n === 0 ? '.5' : '';
    go.style.cursor = n === 0 ? 'not-allowed' : '';
  }
}

function openPdfExportModal() {
  if (!M) { toast(t('cs.toast.loadBeforeExport'), true); return; }
  const scrim = buildPdfExportModal();
  pdfModalPrevFocus = document.activeElement;
  const sub = $('csxPdfSub');
  if (sub) sub.textContent = `${CENTER_NAME} · ${new Date().toLocaleString(dateLocale())}`;
  renderPdfExportBody();
  scrim.classList.remove('csx-hidden');
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', csxPdfKey);
  setTimeout(() => { scrim.querySelector('.csx-select, .csx-input')?.focus(); }, 40);
}

function closePdfExportModal() {
  const scrim = $('csxPdfModal');
  if (!scrim || scrim.classList.contains('csx-hidden')) return;
  scrim.classList.add('csx-hidden');
  document.body.style.overflow = '';
  document.removeEventListener('keydown', csxPdfKey);
  if (pdfModalPrevFocus && document.contains(pdfModalPrevFocus)) pdfModalPrevFocus.focus();
  pdfModalPrevFocus = null;
}

/* ---------------- load / refresh ---------------- */
async function loadAndRender() {
  try {
    if (state.demo) {
      genDemo();
    } else {
      if (!centerId) {
        showEmpty(t('cs.empty.noCenterTitle'), t('cs.empty.noCenterText'));
        return;
      }
      await fetchReal();
    }
    if (RAW.length === 0) {
      showEmpty(t('cs.empty.noStudentsTitle'), t('cs.empty.noStudentsText'));
      return;
    }
    $('emptyState').classList.add('hidden');
    $('csMain').classList.remove('hidden');
    $('csToolbar').classList.remove('hidden');
    $('demoBanner').classList.toggle('hidden', !state.demo);
    M = computeModel();
    renderAll();
    measureStack();
    $('lastUpdated').textContent = t('cs.toolbar.updatedAt', { time: new Date().toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) });
    const first = $('overview');
    if (first) first.classList.add('in');
  } catch (err) {
    console.error('Center Statistics load failed:', err);
    toast(t('cs.toast.loadFailed', { message: err.message || err }), true);
    showEmpty(t('cs.empty.loadErrTitle'), t('cs.empty.loadErrText'));
  }
}

function showEmpty(title, text) {
  $('csMain').classList.add('hidden');
  $('csToolbar').classList.add('hidden');
  $('emptyTitle').textContent = title;
  $('emptyText').textContent = text;
  $('emptyState').classList.remove('hidden');
  $('demoBanner').classList.toggle('hidden', !state.demo);
}

function rerender() {
  if (RAW.length) {
    M = computeModel();
    renderAll();
  }
}

/* ---------------- layout helpers ---------------- */
function measureStack() {
  const h = $('csHeader'), t = $('csToolbar');
  const hh = h ? h.offsetHeight : 64;
  const th = t && !t.classList.contains('hidden') ? t.offsetHeight : 0;
  document.documentElement.style.setProperty('--header-h', hh + 'px');
  document.documentElement.style.setProperty('--stack-h', (hh + th) + 'px');
}

function initScrollSpy() {
  const pills = [...document.querySelectorAll('#navPills .pill')];
  const setActive = id => pills.forEach(p => p.classList.toggle('active', p.dataset.target === id));
  pills.forEach(p => p.addEventListener('click', () => {
    setActive(p.dataset.target);
    document.getElementById(p.dataset.target)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  }));
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) setActive(e.target.id); });
  }, { rootMargin: '-40% 0px -55% 0px' });
  document.querySelectorAll('#csMain section[id]').forEach(s => io.observe(s));
}

function initReveal() {
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('in');
        io.unobserve(e.target);
      }
    });
  }, { threshold: .08 });
  document.querySelectorAll('.reveal').forEach(s => io.observe(s));
}

/* ---------------- events ---------------- */
function wireEvents() {
  initLevelSubjectControl();
  initExcelExport();
  initPdfExport();
  initDropScopeControl();
  initDropAuditCard();

  on('rangeSelect', 'change', e => { state.range = +e.target.value; rerender(); });
  on('subjectSelect', 'change', e => { state.subject = e.target.value; rerender(); });
  on('convMonthSelect', 'change', e => { state.convMonth = e.target.value; renderConvCard(); });
  on('convPrevBtn', 'click', () => stepConvMonth(1));
  on('convNextBtn', 'click', () => stepConvMonth(-1));

  const seg = (id, attr, fn) => {
    const el = $(id);
    if (!el) return;
    el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      el.querySelectorAll('button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      fn(b.dataset[attr]);
    }));
  };
  seg('trendModeSeg', 'mode', v => { state.trendMode = v; rerender(); });
  seg('dropModeSeg', 'mode', v => { state.dropMode = v; rerender(); });
  seg('scopeSeg', 'scope', v => { state.scope = v; rerender(); });

  on('schoolSearch', 'input', e => {
    schoolQuery = e.target.value.trim();
    if (M) renderSchoolTable();
  });
  document.querySelectorAll('#schoolTable th[data-key]').forEach(th => th.addEventListener('click', () => {
    const k = th.dataset.key;
    if (schoolSort.key === k) schoolSort.dir *= -1;
    else schoolSort = { key: k, dir: k === 'school' ? 1 : -1 };
    if (M) renderSchoolTable();
  }));

  const flipDemo = () => {
    state.demo = !state.demo;
    $('demoToggle').setAttribute('aria-pressed', String(state.demo));
    loadAndRender();
    toast(state.demo ? t('cs.toast.demoOn') : t('cs.toast.demoOff'));
  };
  on('demoToggle', 'click', flipDemo);
  on('emptyDemoBtn', 'click', () => { if (!state.demo) flipDemo(); });

  on('refreshBtn', 'click', async () => {
    const b = $('refreshBtn');
    b.classList.add('spinning');
    await loadAndRender();
    setTimeout(() => b.classList.remove('spinning'), 700);
    toast(t('cs.toast.refreshed'));
  });
  on('printBtn', 'click', () => window.print());

  document.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go) document.getElementById(go.dataset.go)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  });

  on('growthCsv', 'click', () => {
    if (!M) return;
    const rows = [[t('cs.growth.thMonth'), t('cs.growth.csvTotalStudents'), ...SUBJECTS.map(s => subjLabel(s)), t('cs.growth.csvPausedSubjects'), t('cs.growth.csvNewSubjects'), t('cs.growth.thDrops'), t('cs.growth.thCompletes'), t('cs.growth.csvLevelUps'), t('cs.growth.csvAts')]];
    M.labels.forEach((l, i) => rows.push([
      l, M.total[i], ...SUBJECTS.map(s => M.perSubj[s][i]),
      M.pausedArr[i], M.newArr[i], M.dropArr[i], M.completesArr[i], M.levelUps[i], M.atsArr[i]
    ]));
    downloadCSV('center-monthly-headcount.csv', rows);
  });
  on('schoolCsv', 'click', () => {
    if (!M) return;
    const rows = [[t('cs.schools.th_school'), t('cs.schools.th_current'), t('cs.schools.csvEverEnrolled'), t('cs.schools.th_dropped'), t('cs.schools.csvDropRatePct'), ...SUBJECTS.map(s => subjLabel(s))]];
    [...M.schools].sort((a, b) => b.current - a.current).forEach(r =>
      rows.push([r.school, r.current, r.ever, r.dropped, r.rate.toFixed(1), r.math, r.efl, r.erp, r.cht, r.chis]));
    downloadCSV('center-schools.csv', rows);
  });
  on('gradeCsv', 'click', () => {
    if (!M) return;
    const rows = [[t('cs.schools.csvGrade'), t('cs.schools.th_current'), t('cs.schools.csvEverEnrolled'), t('cs.schools.th_dropped'), t('cs.schools.csvDropRatePct')]];
    GRADE_ORDER.forEach((g, i) => rows.push([
      g, M.gradeModel.cur[i], M.gradeModel.ever[i], M.gradeModel.drop[i], M.gradeModel.rate[i].toFixed(1)
    ]));
    downloadCSV('center-grades.csv', rows);
  });
  on('reasonCsv', 'click', () => {
    if (!M) return;
    const rows = [[state.dropMode === 'drop' ? t('cs.drops.csvDropReason') : t('cs.drops.csvPauseReason'), t('cs.drops.csvCount'), t('cs.drops.csvSharePct')]];
    M.drops.reasons.forEach(r => rows.push([r.label, r.count, pct(r.count, M.drops.total).toFixed(1)]));
    downloadCSV(`center-${state.dropMode}-reasons.csv`, rows);
  });

  window.addEventListener('resize', measureStack);
}

/* ---------------- boot ---------------- */
document.addEventListener('DOMContentLoaded', async () => {
  const authed = requireAuth();
  if (!authed) return;
  wireEvents();
  const allowed = await checkPermission();
  if (!allowed) {
    $('page-loader').classList.add('hidden');
    $('accessDenied').classList.remove('hidden');
    return;
  }
  await ensureChartLib();
  createCharts();
  await loadAndRender();
  measureStack();
  initScrollSpy();
  initReveal();
  $('page-loader').classList.add('hidden');
});

/* =========================================
⏸ PAUSES — dual-month stat card
Self-contained override · keep at end of file
Counts exact pause-start events per month (pauseFromMonth / pauseFromYear),
the same series as “Pause starts” in the intake chart — never the running
total of paused subjects and never a sum over the selected Range.
Row 1: this month's pauses, ± vs last month.
Row 2: last month's pauses, ± vs the month before.
Only the card that held #kPaused is rebuilt; every other KPI, chart,
export and the navbar are untouched.
========================================= */
function initPauseDualCard() {
const anchor = $('kPaused') || $('pdNowVal');
const card = anchor ? anchor.closest('.kpi') : null;
if (!card || card.dataset.pdDual) return;
card.dataset.pdDual = '1';
card.classList.add('kpi-pause-dual');
card.title = t('cs.overview.kpiPausesDualTitle');
card.innerHTML = `
<span class="kpi-label">${esc(t('cs.overview.kpiPausesDual'))}</span>
<div class="pd-block">
<span class="pd-month"><i class="pd-dot now"></i>${esc(t('cs.overview.thisMonth'))} <em id="pdNowMi"></em></span>
<span class="pd-line"><span class="kpi-value" id="pdNowVal">0</span><span class="kpi-delta flat" id="pdNowD"></span></span>
</div>
<div class="pd-sep"></div>
<div class="pd-block pd-prev">
<span class="pd-month"><i class="pd-dot prev"></i>${esc(t('cs.overview.lastMonth'))} <em id="pdPrevMi"></em></span>
<span class="pd-line"><span class="pd-prev-val" id="pdPrevVal">0</span><span class="kpi-delta flat pd-sm" id="pdPrevD"></span></span>
</div>`;
}
function pdSetDelta(el, diff, refLabel, small) {
if (!el) return;
const base = 'kpi-delta' + (small ? ' pd-sm' : '');
if (diff == null) {
el.className = base + ' flat';
el.textContent = t('cs.delta.noEarlierMonth');
return;
}
if (diff === 0) {
el.className = base + ' flat';
el.textContent = t('cs.delta.sameRef', { ref: refLabel });
return;
}
const good = diff < 0; // fewer pauses is good, mirrors the drops card
el.className = base + ' ' + (good ? 'up' : 'down');
el.textContent = diff > 0
  ? t('cs.delta.upRef', { diff, ref: refLabel })
  : t('cs.delta.downRef', { diff, ref: refLabel });
}
function renderPauseDual() {
if (!M) return;
const anchor = $('pdNowVal');
const card = anchor ? anchor.closest('.kpi') : null;
if (!card || !card.classList.contains('kpi-pause-dual')) return;
const a = M.pauseStartArr, n = a.length;
const nowV = n >= 1 ? a[n - 1] : 0;
const prevV = n >= 2 ? a[n - 2] : 0;
const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
setTxt('pdNowMi', miLabel(M.end));
setTxt('pdPrevMi', miLabel(M.end - 1));
animateNumber($('pdNowVal'), nowV);
animateNumber($('pdPrevVal'), prevV);
pdSetDelta($('pdNowD'), n >= 2 ? nowV - prevV : null, t('cs.delta.lastMonthRef'), false);
pdSetDelta($('pdPrevD'), n >= 3 ? prevV - a[n - 3] : null, miLabel(M.end - 2), true);
}
// Wrap the existing render pass. The rebuilt card no longer contains
// #kPaused / #kPausedD, so the original renderAll skips those two lines
// (both helpers guard on a missing element) and this card is driven
// entirely by the exact pause-event series above.
const csRenderAllBase = renderAll;
renderAll = function () {
initPauseDualCard();
csRenderAllBase();
renderPauseDual();
};

/* ============================================================
   CENTER STATS - PLAIN TEXT EXPORT  v2  (add-on, self-contained)
   Sources: data hook > Chart.js / ECharts > stat tiles > tables >
   div grids > saved records (localStorage + globals) > visible text.
   Nothing existing is renamed, removed or restyled.
   ============================================================ */
(function () {
  'use strict';

  const CFG = {
    buttonId:     'cs-copy-text',
    buttonLabel:  t('cs.textExport.buttonLabel'),
    title:        t('cs.textExport.title'),
    previewFirst: false,
    maxColWidth:  28,
    gutter:       '  ',
    roots:        ['#center-stats', '#centerStats', '.center-stats', '#stats', '.stats', 'main', '.container', 'body'],
    cardSel:      '.stat-card, .stats-card, .kpi-card, .metric-card, .summary-card, .stat-box, .stat-item, .stat',
    ignoreSel:    '[data-no-export], .no-export'
  };

  let dataHook = null;
  const extraSections = [];

  /* ---------------- helpers ---------------- */
  const clean = s => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
  const shown = el => !!(el && el.getClientRects && el.getClientRects().length && !el.closest(CFG.ignoreSel + ', .cs-txt-overlay'));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const pad   = (s, w, right) => (right ? s.padStart(w) : s.padEnd(w));
  const numLike = s => {
    const t = clean(s);
    if (!t || !/\d/.test(t)) return false;
    return /^[-+(]?[\s$€£₱¥]*\d[\d.,]*\s*%?\)?$/.test(t);
  };
  const humanize = k => clean(String(k).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'))
    .replace(/\b\w/g, c => c.toUpperCase());
  const fmtVal = v => {
    if (v == null) return '-';
    if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '-';
    if (Array.isArray(v)) return fmtVal(v[1] != null ? v[1] : v[0]);
    if (typeof v === 'object') {
      if ('y' in v) return fmtVal(v.y);
      if ('value' in v) return fmtVal(v.value);
      return clean(JSON.stringify(v)).slice(0, 40);
    }
    let s = String(v);
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) s = s.slice(0, 10);
    return clean(s);
  };

  function wrapCell(text, width) {
    const words = clean(text).split(' ');
    const lines = [];
    let line = '';
    words.forEach(word => {
      let w = word;
      while (w.length > width) {
        if (line) { lines.push(line); line = ''; }
        lines.push(w.slice(0, width));
        w = w.slice(width);
      }
      if (!w) return;
      if (!line) line = w;
      else if ((line + ' ' + w).length <= width) line += ' ' + w;
      else { lines.push(line); line = w; }
    });
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  function pickRoot() {
    for (const sel of CFG.roots) {
      const el = document.querySelector(sel);
      if (el && el.querySelector('table, canvas, [role="grid"], ' + CFG.cardSel)) return el;
    }
    return document.querySelector('main') || document.body;
  }

  function headingFor(el, root) {
    let node = el;
    while (node && node !== root) {
      let p = node.previousElementSibling;
      while (p) {
        if (/^H[1-6]$/.test(p.tagName) && clean(p.textContent)) return clean(p.textContent);
        const h = p.querySelector && p.querySelector('h2, h3, h4, .card-title, .section-title');
        if (h && clean(h.textContent)) return clean(h.textContent);
        p = p.previousElementSibling;
      }
      node = node.parentElement;
    }
    return '';
  }

  /* ---------------- aligned-column renderer ---------------- */
  function renderMatrix(header, rows, foot) {
    rows = rows || []; foot = foot || [];
    const grid = [...rows, ...foot].filter(Array.isArray);
    const cols = Math.max(header ? header.length : 0, ...grid.map(r => r.length), 0);
    if (!cols) return null;

    const widths = [], right = [];
    for (let c = 0; c < cols; c++) {
      const cells  = grid.map(r => clean(r[c]));
      const filled = cells.filter(v => v && v !== '-');
      right[c] = filled.length > 0 && filled.filter(numLike).length / filled.length >= 0.6;
      let w = 3;
      [...(header ? [header[c]] : []), ...cells].forEach(v => { w = Math.max(w, clean(v).length); });
      widths[c] = clamp(w, 3, CFG.maxColWidth);
    }
    const total = widths.reduce((a, b) => a + b, 0) + CFG.gutter.length * (cols - 1);
    const rule  = '-'.repeat(total);

    const renderRow = vals => {
      const cellLines = widths.map((w, c) => wrapCell(vals[c] || '', w));
      const depth = Math.max(...cellLines.map(l => l.length));
      const out = [];
      for (let i = 0; i < depth; i++) {
        out.push(widths.map((w, c) => pad(cellLines[c][i] || '', w, right[c]))
          .join(CFG.gutter).replace(/\s+$/, ''));
      }
      return out;
    };
    const asLines = r => (Array.isArray(r) ? renderRow(r) : [clean(r.text)]);

    const out = [];
    if (header) out.push(...renderRow(header), rule);
    rows.forEach(r => out.push(...asLines(r)));
    if (foot.length) { out.push(rule); foot.forEach(r => out.push(...asLines(r))); }
    return { text: out.join('\n'), width: total };
  }

  function renderPairs(pairs) {
    const lw = Math.max(...pairs.map(p => p[0].length));
    const vw = Math.max(...pairs.map(p => p[1].length));
    return {
      text: pairs.map(([l, v]) => (l.padEnd(lw) + CFG.gutter + v.padStart(vw)).replace(/\s+$/, '')).join('\n'),
      width: lw + CFG.gutter.length + vw
    };
  }

  /* ---------------- stat tiles (class-name independent) ---------------- */
  function readTiles(root) {
    const els = [...root.querySelectorAll('div, li, article, section, span, p, dl')].filter(el =>
      shown(el) && !el.closest('nav, header, footer, button, a, table, canvas, select, label, ' + CFG.ignoreSel));
    const rich = els.filter(el => {
      const txt = clean(el.textContent);
      return txt.length > 1 && txt.length <= 80 && /\d/.test(txt) && /[A-Za-z]{3,}|[\u4e00-\u9fff]{2,}/.test(txt);
    });
    const tiles = rich.filter(el => !rich.some(o => o !== el && el.contains(o)));
    const pairs = [], seen = new Set();
    tiles.forEach(el => {
      const lines = (el.innerText || el.textContent || '').split('\n').map(clean).filter(Boolean);
      let label = '', value = '';
      if (lines.length >= 2) {
        const vi = lines.findIndex(l => numLike(l));
        if (vi >= 0) { value = lines[vi]; label = lines.filter((_, i) => i !== vi).join(' '); }
      } else if (lines.length === 1) {
        const txt = lines[0];
        const colon = txt.match(/^(.+?)\s*[:\-]\s*(.+)$/);
        const lead  = txt.match(/^([\d.,]+%?)\s+(.{3,})$/);
        const trail = txt.match(/^(.{3,}?)\s+([\d.,]+%?)$/);
        if (colon && numLike(colon[2])) { label = colon[1]; value = colon[2]; }
        else if (lead && numLike(lead[1])) { value = lead[1]; label = lead[2]; }
        else if (trail && numLike(trail[2])) { label = trail[1]; value = trail[2]; }
      }
      label = clean(label); value = clean(value);
      if (!label || !numLike(value) || !/[A-Za-z]{3,}|[\u4e00-\u9fff]{2,}/.test(label) || label.length > 48) return;
      const k = label.toLowerCase() + '|' + value;
      if (seen.has(k)) return;
      seen.add(k);
      pairs.push([label, value]);
    });
    return pairs.slice(0, 40);
  }

  /* ---------------- charts ---------------- */
  function readCharts(root) {
    const blocks = [];
    const push = (el, labels, datasets) => {
      if (!datasets.length) return;
      const n = Math.max(labels.length, ...datasets.map(d => d.data.length), 0);
      if (!n) return;
      const header = [t('cs.textExport.colLabel'), ...datasets.map((d, i) =>
        d.label || (datasets.length === 1 ? t('cs.textExport.colValue') : t('cs.textExport.seriesN', { n: i + 1 })))];
      const rows = [];
      const lim = Math.min(n, 300);
      for (let i = 0; i < lim; i++) {
        const lab = labels[i] != null ? labels[i]
          : (datasets[0].data[i] && typeof datasets[0].data[i] === 'object' ? datasets[0].data[i].x : i + 1);
        rows.push([fmtVal(lab), ...datasets.map(d => fmtVal(d.data[i]))]);
      }
      if (n > lim) rows.push({ span: true, text: t('cs.textExport.pointsTruncated', { shown: lim, total: n }) });
      const m = renderMatrix(header, rows);
      if (m) blocks.push({ title: headingFor(el, root) || t('cs.textExport.chartFallback'), text: m.text, width: m.width });
    };

    const C = window.Chart;
    if (C) {
      const list = [];
      if (typeof C.getChart === 'function') {
        document.querySelectorAll('canvas').forEach(cv => { const ch = C.getChart(cv); if (ch) list.push([cv, ch]); });
      } else if (C.instances) {
        Object.values(C.instances).forEach(ch => { if (ch && ch.canvas) list.push([ch.canvas, ch]); });
      }
      list.forEach(([el, ch]) => {
        if (!shown(el)) return;
        const d = ch.data || {};
        push(el, (d.labels || []).map(fmtVal),
          (d.datasets || []).map(ds => ({ label: clean(ds.label), data: ds.data || [] })));
      });
    }
    if (window.echarts && typeof window.echarts.getInstanceByDom === 'function') {
      document.querySelectorAll('[_echarts_instance_]').forEach(el => {
        if (!shown(el)) return;
        const inst = window.echarts.getInstanceByDom(el);
        if (!inst) return;
        const opt = inst.getOption() || {};
        const axis = (opt.xAxis && opt.xAxis[0]) || (opt.yAxis && opt.yAxis[0]) || {};
        push(el, (axis.data || []).map(fmtVal),
          (opt.series || []).filter(s => Array.isArray(s.data)).map(s => ({ label: clean(s.name), data: s.data })));
      });
    }
    return blocks;
  }

  /* ---------------- tables ---------------- */
  function readTable(table) {
    const trs = [...table.querySelectorAll('tr')].filter(shown);
    if (!trs.length) return null;
    const head = [], body = [], foot = [];
    trs.forEach(tr => {
      const cells = [...tr.cells];
      if (!cells.length) return;
      const vals = cells.map(c => clean(c.textContent));
      const rec = { vals, span: cells.length === 1 && (cells[0].colSpan || 1) > 1 };
      if (tr.closest('thead')) head.push(rec);
      else if (tr.closest('tfoot')) foot.push(rec);
      else if (!body.length && cells.every(c => c.tagName === 'TH')) head.push(rec);
      else body.push(rec);
    });
    let header = null;
    if (head.length) {
      const n = Math.max(...head.map(r => r.vals.length));
      header = Array.from({ length: n }, (_, c) => head.map(r => r.vals[c] || '').filter(Boolean).join(' / '));
    }
    const toRow = r => (r.span ? { span: true, text: r.vals.join(' ') } : r.vals);
    let rows = body.map(toRow), footer = foot.map(toRow);
    const grid = [...rows, ...footer].filter(Array.isArray);
    const cols = Math.max(header ? header.length : 0, ...grid.map(r => r.length), 0);
    if (!cols) return null;
    const keep = [];
    for (let c = 0; c < cols; c++) {
      const h = header ? clean(header[c]) : '';
      if (/^(actions?|options?|manage|tools|edit|delete)$/i.test(h)) continue;
      if (!h && !grid.map(r => clean(r[c])).filter(Boolean).length) continue;
      keep.push(c);
    }
    if (!keep.length) return null;
    const pick = r => (Array.isArray(r) ? keep.map(c => (r[c] == null ? '' : r[c])) : r);
    header = header ? keep.map(c => header[c] || '') : null;
    rows = rows.map(pick); footer = footer.map(pick);
    if (!rows.length && !footer.length) return null;
    return { header, rows, foot: footer };
  }

  function readTables(root) {
    const blocks = [];
    [...root.querySelectorAll('table')].filter(tbl => shown(tbl) && !tbl.closest('table')).forEach(tbl => {
      const data = readTable(tbl);
      if (!data) return;
      const m = renderMatrix(data.header, data.rows, data.foot);
      if (m) blocks.push({ title: clean(tbl.dataset.title) || headingFor(tbl, root) || t('cs.textExport.tableFallback'), text: m.text, width: m.width });
    });
    return blocks;
  }

  /* ---------------- div grids ---------------- */
  function readGrids(root) {
    const blocks = [];
    root.querySelectorAll('[role="grid"], [role="table"]').forEach(g => {
      if (!shown(g) || g.tagName === 'TABLE') return;
      const rows = [...g.querySelectorAll('[role="row"]')].filter(shown).map(r =>
        [...r.querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]')]
          .map(c => clean(c.textContent)));
      if (rows.length < 2) return;
      const m = renderMatrix(rows[0], rows.slice(1));
      if (m) blocks.push({ title: headingFor(g, root) || t('cs.textExport.gridFallback'), text: m.text, width: m.width });
    });
    return blocks;
  }

  /* ---------------- saved records ---------------- */
  function readSavedData() {
    const blocks = [], seen = new Set();
    const consider = (name, val) => {
      if (val == null || typeof val !== 'object') return;
      if (Array.isArray(val)) {
        const objs = val.filter(v => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Node));
        if (objs.length < 2) return;
        const sig = objs.length + '|' + JSON.stringify(objs[0]).slice(0, 120);
        if (seen.has(sig)) return;
        seen.add(sig);
        const keys = [];
        objs.slice(0, 8).forEach(o => Object.keys(o).forEach(k => {
          if (keys.length < 9 && !keys.includes(k) && objs.some(x => x[k] == null || typeof x[k] !== 'object')) keys.push(k);
        }));
        if (keys.length < 2) return;
        const rows = objs.slice(0, 400).map(o => keys.map(k => fmtVal(o[k])));
        if (objs.length > 400) rows.push({ span: true, text: t('cs.textExport.recordsTruncated', { shown: 400, total: objs.length }) });
        const m = renderMatrix(keys.map(humanize), rows);
        if (m) blocks.push({ title: humanize(name).toUpperCase() + t('cs.textExport.recordsSuffix', { count: objs.length }), text: m.text, width: m.width });
      } else {
        if (val instanceof Node || val instanceof Window) return;
        const entries = Object.entries(val).filter(([, v]) => v != null && typeof v !== 'object');
        if (entries.length < 2 || entries.filter(([, v]) => numLike(fmtVal(v))).length < 2) return;
        const sig = 'o|' + JSON.stringify(val).slice(0, 120);
        if (seen.has(sig)) return;
        seen.add(sig);
        const p = renderPairs(entries.map(([k, v]) => [humanize(k), fmtVal(v)]));
        blocks.push({ title: humanize(name).toUpperCase(), text: p.text, width: p.width });
      }
    };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (/token|auth|session|password|csrf/i.test(key)) continue;
        let val;
        try { val = JSON.parse(localStorage.getItem(key)); } catch (e) { continue; }
        consider(key, val);
      }
    } catch (e) { /* storage unavailable */ }
    const skip = /^(window|self|top|parent|frames|document|location|navigator|history|screen|localStorage|sessionStorage|console|performance|caches|crypto|customElements|indexedDB|visualViewport|external|clientInformation|styleMedia|trustedTypes|scheduler|cookieStore|chrome|Chart|echarts|csTextExport|on\w+|webkit\w+)$/;
    let found = 0;
    for (const key of Object.getOwnPropertyNames(window)) {
      if (found >= 4) break;
      if (skip.test(key) || /^[A-Z_0-9]+$/.test(key)) continue;
      let val;
      try { val = window[key]; } catch (e) { continue; }
      if (!val || typeof val !== 'object' || val.nodeType) continue;
      const before = blocks.length;
      try { consider(key, val); } catch (e) { /* ignore */ }
      if (blocks.length > before) found++;
    }
    return blocks;
  }

  /* ---------------- filters ---------------- */
  function fieldLabel(f) {
    if (f.dataset.label) return clean(f.dataset.label);
    if (f.getAttribute('aria-label')) return clean(f.getAttribute('aria-label'));
    if (f.id) {
      const l = document.querySelector('label[for="' + f.id.replace(/"/g, '\\"') + '"]');
      if (l && clean(l.textContent)) return clean(l.textContent);
    }
    const wrap = f.closest('label');
    if (wrap) {
      const c = wrap.cloneNode(true);
      c.querySelectorAll('input, select, textarea, option').forEach(n => n.remove());
      if (clean(c.textContent)) return clean(c.textContent);
    }
    let p = f.previousElementSibling;
    while (p && !clean(p.textContent)) p = p.previousElementSibling;
    if (p && clean(p.textContent).length <= 40) return clean(p.textContent);
    return humanize(f.name || f.id || t('cs.textExport.filterFallback'));
  }

  function readFilters(root) {
    const out = [];
    [...root.querySelectorAll('select, input[type="date"], input[type="month"]')].filter(shown).forEach(f => {
      const value = f.tagName === 'SELECT'
        ? [...f.selectedOptions].map(o => clean(o.textContent)).join(', ')
        : clean(f.value);
      if (!value) return;
      let label = fieldLabel(f);
      if (label.length > 44) label = label.slice(0, 41) + '...';
      out.push([label, value]);
    });
    const tab = root.querySelector('[role="tab"][aria-selected="true"]');
    if (tab && clean(tab.textContent)) out.push([t('cs.textExport.viewLabel'), clean(tab.textContent)]);
    return out;
  }

  /* ---------------- guaranteed fallback: visible page text ---------------- */
  function visibleFallback(root) {
    const drop = /^(export|copy|add|edit|delete|save|cancel|close|search|print|download|pdf|excel|csv|back|next|prev|previous|menu|home|logout|sign|submit|update|refresh|reset|clear|select all|actions?|options?|yes|no|ok)\b/i;
    const raw = (root.innerText || '').split('\n').map(clean).filter(Boolean);
    const lines = [];
    raw.forEach(l => {
      if (l.length > 160) l = l.slice(0, 157) + '...';
      if (drop.test(l) && l.length < 24) return;
      if (l === lines[lines.length - 1]) return;
      lines.push(l);
    });
    const merged = [];
    for (let i = 0; i < lines.length; i++) {
      const a = lines[i], b = lines[i + 1];
      if (b && numLike(b) && /[A-Za-z]{3,}|[\u4e00-\u9fff]{2,}/.test(a) && !numLike(a) && a.length <= 40) { merged.push([a, b]); i++; }
      else merged.push(a);
    }
    const pairs = merged.filter(Array.isArray);
    const texts = merged.filter(x => !Array.isArray(x));
    const blocks = [];
    if (pairs.length) { const p = renderPairs(pairs); blocks.push({ title: t('cs.textExport.summaryTitle'), text: p.text, width: p.width }); }
    if (texts.length) blocks.push({
      title: t('cs.textExport.pageContentTitle'),
      text: texts.map(txt => wrapCell(txt, 72).join('\n')).join('\n'),
      width: Math.min(72, Math.max(...texts.map(txt => Math.min(txt.length, 72)), 10))
    });
    return blocks;
  }

  /* ---------------- report ---------------- */
  function buildReport() {
    const root = pickRoot();
    const blocks = [];
    const counts = [];

    if (dataHook) {
      try {
        const d = dataHook();
        const secs = Array.isArray(d) ? d : (d && d.sections) || [];
        secs.forEach(s => {
          if (typeof s === 'string') blocks.push({ title: '', text: s, width: Math.max(...s.split('\n').map(l => l.length), 10) });
          else if (s && s.rows) { const m = renderMatrix(s.header || null, s.rows, s.foot); if (m) blocks.push({ title: s.title || '', text: m.text, width: m.width }); }
          else if (s && s.pairs) { const p = renderPairs(s.pairs); blocks.push({ title: s.title || '', text: p.text, width: p.width }); }
        });
        if (secs.length) counts.push(t('cs.textExport.srcDataSections', { count: secs.length }));
      } catch (e) { console.warn('Text export data hook failed:', e); }
    }

    const tiles = readTiles(root);
    if (tiles.length) {
      const p = renderPairs(tiles);
      blocks.push({ title: t('cs.textExport.summaryTitle'), text: p.text, width: p.width });
      counts.push(t('cs.textExport.srcStats', { count: tiles.length }));
    }
    const charts = readCharts(root);
    charts.forEach(b => blocks.push(b));
    if (charts.length) counts.push(t('cs.textExport.srcCharts', { count: charts.length }));
    const tables = readTables(root);
    tables.forEach(b => blocks.push(b));
    if (tables.length) counts.push(t('cs.textExport.srcTables', { count: tables.length }));
    const grids = readGrids(root);
    grids.forEach(b => blocks.push(b));
    if (grids.length) counts.push(t('cs.textExport.srcGrids', { count: grids.length }));
    const saved = readSavedData();
    saved.forEach(b => blocks.push(b));
    if (saved.length) counts.push(t('cs.textExport.srcSavedLists', { count: saved.length }));

    extraSections.forEach(fn => {
      try {
        const s = fn();
        if (!s) return;
        if (typeof s === 'string') blocks.push({ title: '', text: s, width: Math.max(...s.split('\n').map(l => l.length), 10) });
        else if (s.rows) { const m = renderMatrix(s.header || null, s.rows, s.foot); if (m) blocks.push({ title: s.title || '', text: m.text, width: m.width }); }
      } catch (e) { console.warn('Text export section skipped:', e); }
    });

    if (!blocks.length) {
      visibleFallback(root).forEach(b => blocks.push(b));
      counts.push(t('cs.textExport.srcVisibleText'));
    }

    let width = 44;
    blocks.forEach(b => { width = Math.max(width, b.width); });
    width = clamp(width, 44, 140);

    const out = [CFG.title, '='.repeat(width)];
    out.push(t('cs.textExport.generatedPrefix') + new Date().toLocaleString(dateLocale(),
      { year: 'numeric', month: 'short', day: '2-digit', hour: 'numeric', minute: '2-digit' }));
    readFilters(root).forEach(([k, v]) => out.push(k + ': ' + v));

    blocks.forEach(b => {
      out.push('');
      if (b.title) out.push(b.title.toUpperCase(), '-'.repeat(width));
      out.push(b.text);
    });
    if (!blocks.length) out.push('', t('cs.textExport.nothingVisible'));

    out.push('', '-'.repeat(width), t('cs.textExport.sourcesPrefix') + (counts.join(', ') || t('cs.textExport.sourcesNone')));
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /* ---------------- clipboard ---------------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  function flash(btn, msg) {
    if (typeof window.showToast === 'function') { window.showToast(msg); return; }
    const html = btn.innerHTML;
    btn.style.minWidth = btn.offsetWidth + 'px';
    btn.textContent = msg;
    btn.disabled = true;
    setTimeout(() => { btn.innerHTML = html; btn.disabled = false; btn.style.minWidth = ''; }, 1600);
  }

  /* ---------------- preview / fallback dialog ---------------- */
  let dlg = null;
  function dialog() {
    if (dlg) return dlg;
    const wrap = document.createElement('div');
    wrap.className = 'cs-txt-overlay';
    wrap.hidden = true;
    wrap.innerHTML =
      `<div class="cs-txt-dialog" role="dialog" aria-modal="true" aria-label="${esc(t('cs.textExport.dialogTitle'))}">` +
        `<div class="cs-txt-head"><span>${esc(t('cs.textExport.dialogTitle'))}</span>` +
          `<button type="button" class="cs-txt-x" data-cs-close aria-label="${esc(t('cs.textExport.btnClose'))}">&times;</button></div>` +
        '<textarea class="cs-txt-area" readonly spellcheck="false"></textarea>' +
        `<div class="cs-txt-foot"><span class="cs-txt-hint">${esc(t('cs.textExport.dialogHint'))}</span>` +
          '<span class="cs-txt-btns">' +
            `<button type="button" class="cs-txt-btn" data-cs-select>${esc(t('cs.textExport.btnSelectAll'))}</button>` +
            `<button type="button" class="cs-txt-btn cs-txt-primary" data-cs-copy>${esc(t('cs.textExport.btnCopy'))}</button>` +
            `<button type="button" class="cs-txt-btn" data-cs-close>${esc(t('cs.textExport.btnClose'))}</button>` +
          '</span></div>' +
      '</div>';
    document.body.appendChild(wrap);
    const area = wrap.querySelector('.cs-txt-area');
    const onKey = ev => { if (ev.key === 'Escape') close(); };
    const close = () => { wrap.hidden = true; document.removeEventListener('keydown', onKey); };
    wrap.addEventListener('click', ev => {
      if (ev.target === wrap || ev.target.closest('[data-cs-close]')) close();
    });
    wrap.querySelector('[data-cs-select]').addEventListener('click', () => {
      area.focus(); area.select(); area.setSelectionRange(0, area.value.length);
    });
    wrap.querySelector('[data-cs-copy]').addEventListener('click', async ev => {
      const b = ev.currentTarget, was = b.textContent;
      area.focus(); area.select();
      const ok = await copyText(area.value);
      b.textContent = ok ? t('cs.textExport.copied') : t('cs.textExport.pressCtrlC');
      setTimeout(() => { b.textContent = was; }, 1600);
    });
    dlg = {
      open(text) {
        wrap.hidden = false;
        area.value = text;
        area.scrollTop = 0;
        document.addEventListener('keydown', onKey);
        setTimeout(() => { area.focus(); area.select(); }, 30);
      },
      close
    };
    return dlg;
  }

  /* ---------------- button ---------------- */
  function findAnchor() {
    const cand = [...document.querySelectorAll('button, a')].filter(shown);
    const hit = re => cand.find(el =>
      re.test(clean(el.textContent)) || re.test(el.id + ' ' + el.className + ' ' + (el.title || '')));
    return hit(/excel|xlsx|csv/i) || hit(/pdf/i) || null;
  }

  function mount() {
    if (document.getElementById(CFG.buttonId)) return;
    let btn = document.querySelector('[data-cs-copy-text]');
    if (!btn) {
      const anchor = findAnchor();
      if (!anchor) return;
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = anchor.className;
      btn.textContent = CFG.buttonLabel;
      anchor.parentNode.insertBefore(btn, anchor.nextSibling);
    }
    if (!btn.id) btn.id = CFG.buttonId;
    if (btn.dataset.csBound) return;
    btn.dataset.csBound = '1';
    btn.addEventListener('click', async ev => {
      const b = ev.currentTarget;
      const text = buildReport();
      if (CFG.previewFirst) { dialog().open(text); return; }
      const ok = await copyText(text);
      if (ok) flash(b, t('cs.textExport.copied'));
      else dialog().open(text);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  let mountTimer;
  new MutationObserver(() => { clearTimeout(mountTimer); mountTimer = setTimeout(mount, 250); })
    .observe(document.documentElement, { childList: true, subtree: true });

  window.csTextExport = {
    config: CFG,
    build: buildReport,
    copy: () => copyText(buildReport()),
    preview: () => dialog().open(buildReport()),
    mount,
    addSection: fn => extraSections.push(fn),
    setData: fn => { dataHook = fn; }
  };
})();