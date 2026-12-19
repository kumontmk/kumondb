// ============================================================
// 🎧 KUMON STUDENT PORTAL — Shared Logic & Real-Time Firebase Sync
//    Used by student-form.js, audio-manager.js, reports.js, and student.js
// ============================================================
import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

export const DEFAULT_AUDIO_API_URL = 'https://kumon.synology.me:50195/api.php';

export const MATH_LEVELS = [
  '6A', '5A', '4A', '3A', '2A',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'
];

export const EFL_LEVELS = [
  '7A', '6A', '5A', '4A', '3A', '2A',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'
];

export const ERP_CHINESE_LEVELS = [
  '7A', '6A', '5A', '4A', '3A', '2A',
  'AI', 'AII', 'BI', 'BII', 'CI', 'CII', 'DI', 'DII',
  'EI', 'EII', 'FI', 'FII', 'GI', 'GII', 'HI', 'HII',
  'II', 'III', 'J', 'K', 'L'
];

export const AUDIO_SUBJECTS = {
  'English EFL': {
    folder: 'EFL',
    shortLabel: 'English EFL',
    labelZh: '英文 EFL',
    levels: EFL_LEVELS,
    color: '#0ea5e9',
    badgeClass: 'subj-EFL',
  },
  'English ERP': {
    folder: 'ERP',
    shortLabel: 'English ERP',
    labelZh: '英文 ERP',
    levels: ERP_CHINESE_LEVELS,
    color: '#6366f1',
    badgeClass: 'subj-ERP',
  },
  'Chinese (Trad)': {
    folder: 'Chinese',
    shortLabel: 'Chinese (Trad)',
    labelZh: '中文（繁體）',
    levels: ERP_CHINESE_LEVELS,
    color: '#ef4444',
    badgeClass: 'subj-Chinese',
  },
  'Chinese (Simp)': {
    folder: 'Chinese',
    shortLabel: 'Chinese (Simp)',
    labelZh: '中文（簡體）',
    levels: ERP_CHINESE_LEVELS,
    color: '#f97316',
    badgeClass: 'subj-Chinese',
  },
};

export const ALL_ACADEMIC_SUBJECTS = {
  'Math': {
    shortLabel: 'Math',
    labelZh: '數學',
    levels: MATH_LEVELS,
    color: '#0d9488',
    icon: '🔢',
    hasAudio: false,
  },
  'English EFL': { ...AUDIO_SUBJECTS['English EFL'], icon: '🔤', hasAudio: true },
  'English ERP': { ...AUDIO_SUBJECTS['English ERP'], icon: '📘', hasAudio: true },
  'Chinese (Trad)': { ...AUDIO_SUBJECTS['Chinese (Trad)'], icon: '🀄', hasAudio: true },
  'Chinese (Simp)': { ...AUDIO_SUBJECTS['Chinese (Simp)'], icon: '🀄', hasAudio: true },
};

export const ELIGIBLE_SUBJECT_NAMES = Object.keys(AUDIO_SUBJECTS);

export function getPortalUrl() {
  try {
    return new URL('student.html', window.location.href).href;
  } catch {
    return 'https://kumontmk.github.io/kumondb/student.html';
  }
}

export async function getAudioApiUrl(db) {
  if (!db) return DEFAULT_AUDIO_API_URL;
  try {
    const snap = await get(ref(db, 'audioPortalSettings/apiUrl'));
    if (snap.exists() && typeof snap.val() === 'string' && snap.val().trim().startsWith('https://')) {
      return snap.val().trim();
    }
  } catch {
    // fallback to default
  }
  return DEFAULT_AUDIO_API_URL;
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  const e = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
  // Reject placeholder/dummy emails used in legacy records (e.g. noemail@kumon.com.hk)
  const local = e.split('@')[0];
  if (/^(no[-_.]?email|none|n\/?a|nil|null|empty|unknown|missing|test)$/.test(local)) return false;
  return true;
}

/**
 * Extracts last 4 digits from the FIRST phone number in a string.
 * Handles multiple numbers like "6612-3456 / 6699-8877" or "853 66123456, 66112233".
 */
export function extractLast4FromPhone(rawPhone) {
  const str = String(rawPhone || '').trim();
  if (!str) return '';
  const parts = str.split(/[/,;|\n]+/);
  for (const part of parts) {
    const digits = part.replace(/\D/g, '');
    if (digits.length >= 4) {
      return digits.slice(-4);
    }
  }
  const allDigits = str.replace(/\D/g, '');
  return allDigits.length >= 4 ? allDigits.slice(-4) : '';
}

export function resolveAutoPhonePin(phoneObj = {}) {
  const mom = extractLast4FromPhone(phoneObj?.mom);
  if (mom) return { pin: mom, source: 'mom' };
  const dad = extractLast4FromPhone(phoneObj?.dad);
  if (dad) return { pin: dad, source: 'dad' };
  return { pin: '', source: 'none' };
}

/**
 * Resolves the student's effective password/PIN:
 * 1. Custom PIN override if set by admin in the Student Portal / Audio tab.
 * 2. Last 4 digits of Mom's phone (first number if multiple).
 * 3. Last 4 digits of Dad's phone (first number if multiple).
 */
export function resolveStudentPin(phoneObj = {}, customPin = '') {
  const custom = String(customPin || '').trim();
  if (custom.length >= 4) {
    return { pin: custom, source: 'custom', autoPin: resolveAutoPhonePin(phoneObj).pin };
  }
  const auto = resolveAutoPhonePin(phoneObj);
  return { pin: auto.pin, source: auto.source, autoPin: auto.pin };
}

/**
 * Parses Kumon level strings that may include an embedded worksheet number
 * (e.g. "M200", "M180", "3A150", "AII120", "A 100", "A2", "Level 7A")
 * into canonical `{ level, ws }`.
 */
export function parseKumonLevelAndWS(subjectName, rawLevel, fallbackWS = 0) {
  const raw = String(rawLevel || '').trim();
  const fbWS = (fallbackWS !== undefined && fallbackWS !== '' && fallbackWS !== null) ? (Number(fallbackWS) || 0) : 0;
  if (!raw) return { level: '', ws: fbWS };

  const cfg = ALL_ACADEMIC_SUBJECTS[subjectName] || AUDIO_SUBJECTS[subjectName];
  let cleaned = raw.replace(/^(level|lvl)\s*/i, '').trim();
  // Drop parenthetical notes like "(1-20)" only after checking standalone token
  cleaned = cleaned.replace(/\s*\([^)]*\)\s*/g, ' ').trim();

  if (!cfg) return { level: cleaned, ws: fbWS };

  // 1. Standalone A1/A2..I1/I2 alias for ERP/Chinese (e.g. "A2" -> "AII", "A2 120" -> "AII" + 120)
  const aliasMatch = cleaned.match(/^([A-I])([12])(?:\s+[-–/:]?\s*(\d{1,3}))?$/i);
  if (aliasMatch) {
    const letter = aliasMatch[1].toUpperCase();
    const mapped = aliasMatch[2] === '1' ? `${letter}I` : `${letter}II`;
    const ws = aliasMatch[3] ? (parseInt(aliasMatch[3], 10) || 0) : fbWS;
    if (cfg.levels.includes(mapped)) return { level: mapped, ws };
    if (cfg.levels.includes(letter)) return { level: letter, ws };
  }

  // 2. Match canonical levels longest-first (so AII/III/7A match before AI/II/A) + optional attached WS digits (e.g. M200, 3A150, AII120)
  const sortedLevels = [...cfg.levels].sort((a, b) => b.length - a.length);
  for (const lv of sortedLevels) {
    const escaped = lv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}(?:[\\s\\-–/:]*?(\\d{1,3}))?$`, 'i');
    const m = cleaned.match(re);
    if (m) {
      const embeddedWS = m[1] !== undefined ? parseInt(m[1], 10) : null;
      return {
        level: lv,
        ws: (embeddedWS !== null && !Number.isNaN(embeddedWS) && embeddedWS > 0) ? embeddedWS : fbWS,
      };
    }
  }

  // 3. Fallback: plain A..H on ERP/Chinese -> AI..HI (with optional WS)
  const plainERP = cleaned.match(/^([A-H])(?:[\s\-–/:]*?(\d{1,3}))?$/i);
  if (plainERP) {
    const mapped = `${plainERP[1].toUpperCase()}I`;
    if (cfg.levels.includes(mapped)) {
      const embeddedWS = plainERP[2] !== undefined ? parseInt(plainERP[2], 10) : null;
      return { level: mapped, ws: (embeddedWS && embeddedWS > 0) ? embeddedWS : fbWS };
    }
  }

  // 4. Fallback: AI/AII on Math/EFL -> A (with optional WS)
  const romanBase = cleaned.match(/^([A-O])I{1,2}(?:[\s\-–/:]*?(\d{1,3}))?$/i);
  if (romanBase) {
    const base = romanBase[1].toUpperCase();
    if (cfg.levels.includes(base)) {
      const embeddedWS = romanBase[2] !== undefined ? parseInt(romanBase[2], 10) : null;
      return { level: base, ws: (embeddedWS && embeddedWS > 0) ? embeddedWS : fbWS };
    }
  }

  return { level: cleaned.split(/[\s,/]+/)[0] || cleaned, ws: fbWS };
}

/**
 * Normalizes stored level strings (e.g. "3a", "M200", "A 100", "A1", "A2", "Level 2A")
 * into canonical Kumon level codes for the given subject.
 */
export function normalizeAudioLevel(subjectName, rawLevel) {
  return parseKumonLevelAndWS(subjectName, rawLevel, 0).level;
}

/**
 * Returns all levels unlocked for an assigned level (assigned level + all lower levels).
 */
export function getUnlockedLevels(subjectName, assignedLevel) {
  const cfg = AUDIO_SUBJECTS[subjectName];
  if (!cfg || !assignedLevel) return [];
  const norm = normalizeAudioLevel(subjectName, assignedLevel);
  const idx = cfg.levels.findIndex(l => l.toLowerCase() === norm.toLowerCase());
  if (idx < 0) return [norm];
  return cfg.levels.slice(0, idx + 1);
}

/**
 * Extracts ALL CURRENT subjects from a student record (including Math).
 */
export function getAllCurrentSubjects(studentData) {
  const raw = studentData?.subjects;
  const list = Array.isArray(raw) ? raw : Object.values(raw || {});
  const out = [];
  const seen = new Set();
  for (const sub of list) {
    if (!sub || !sub.name) continue;
    if (String(sub.status || '').toLowerCase() !== 'current') continue;
    if (seen.has(sub.name)) continue;
    seen.add(sub.name);
    out.push({
      name: sub.name,
      currentLevel: String(sub.currentLevel || '').trim(),
      startLevel: String(sub.startLevel || '').trim(),
      fallbackLevel: String(sub.currentLevel || sub.startLevel || '').trim(),
    });
  }
  return out;
}

/**
 * Extracts eligible CURRENT audio subjects (English EFL/ERP & Chinese Trad/Simp).
 */
export function getEligibleCurrentSubjects(studentData) {
  return getAllCurrentSubjects(studentData).filter(sub => !!AUDIO_SUBJECTS[sub.name]);
}

/**
 * Computes the deterministic SHA-256 login bucket key:
 * sha256("kumon-audio-v1:" + normalizedEmail + ":" + pin)
 */
export async function computeAudioLoginKey(email, pin) {
  const cleanEmail = normalizeEmail(email);
  const cleanPin = String(pin || '').trim();
  if (!cleanEmail || !cleanPin) return '';
  const text = `kumon-audio-v1:${cleanEmail}:${cleanPin}`;
  const bytes = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildDisplayName(studentData) {
  const nick = String(studentData?.nickname || '').trim();
  const cn = String(studentData?.nameCn || '').trim();
  const py = String(studentData?.namePinyin || '').trim();
  if (nick && cn) return `${nick} (${cn})`;
  return nick || cn || py || 'Student';
}

/**
 * Builds the student's safe public profile + Start-to-Now academic progress snapshot
 * for the Student Portal (excludes private phone/address/birthday/internal notes).
 */
export function buildStudentAcademicSnapshot(studentData, centerName = '', centerNameMap = {}) {
  const raw = studentData?.subjects;
  const list = Array.isArray(raw) ? raw : Object.values(raw || {});
  const statusRank = { current: 0, completer: 1, pause: 2, drop: 3 };

  const academicSubjects = list
    .filter(s => s && s.name && String(s.status || '').toLowerCase() !== 'inquiry')
    .map(s => {
      const progRaw = Array.isArray(s.progress) ? s.progress : Object.values(s.progress || {});
      const byMonth = new Map();
      for (const p of progRaw) {
        if (!p || !p.month) continue;
        const m = String(p.month).trim();
        const parsed = parseKumonLevelAndWS(s.name, p.currLevel || '', p.currWS);
        if (!parsed.level) continue;
        byMonth.set(m, {
          month: m,
          currLevel: parsed.level,
          currWS: parsed.ws,
        });
      }
      const progress = Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month));
      const latestProg = progress.length ? progress[progress.length - 1] : null;
      const firstProg = progress.length ? progress[0] : null;

      const parsedStart = parseKumonLevelAndWS(s.name, s.startLevel || firstProg?.currLevel || s.currentLevel || '', s.startWS);
      const parsedCurr = parseKumonLevelAndWS(s.name, s.currentLevel || latestProg?.currLevel || s.startLevel || '', s.currentWS);

      const startLevel = parsedStart.level;
      const startWS = parsedStart.ws;
      const currentLevel = parsedCurr.level || latestProg?.currLevel || startLevel;
      const currentWS = parsedCurr.ws || latestProg?.currWS || 0;

      const slotsRaw = Array.isArray(s.timeslots) ? s.timeslots : Object.values(s.timeslots || {});
      const timeslots = slotsRaw
        .filter(ts => ts && (ts.day || ts.time))
        .map(ts => ({
          day: String(ts.day || '').trim(),
          time: String(ts.time || '').trim(),
          centerName: centerNameMap[ts.center] || centerName || '',
        }));

      const item = {
        name: String(s.name).trim(),
        status: String(s.status || 'current').toLowerCase(),
        startDate: String(s.enrolDate || s.startDate || '').trim(),
        startLevel,
        startWS,
        currentLevel,
        currentWS,
        timeslots,
        progress,
      };
      if (s.pencilSkill && (s.pencilSkill.level || s.pencilSkill.ws)) {
        item.pencilSkill = {
          level: String(s.pencilSkill.level || '').trim(),
          ws: String(s.pencilSkill.ws || '').trim(),
        };
      }
      return item;
    })
    .sort((a, b) => (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9));

  const profile = {
    studentNumber: String(studentData?.studentNumber || '').trim(),
    grade: String(studentData?.grade || '').trim(),
    school: String(studentData?.school || '').trim(),
    overallStatus: String(studentData?.overallStatus || 'Current').trim(),
    centerName: centerName || '',
  };

  return { profile, academicSubjects };
}

/**
 * Evaluates a student's complete Student Portal & Audio access status.
 *
 * STRICT AUDIO LEVEL LOCK:
 * - Once `audioPortal.levelsInitialized` is true (or `audioPortal.levels` already has entries),
 *   a student's Audio Exercise Level is read ONLY from `audioPortal.levels` and is NEVER
 *   overwritten by `currentLevel` changes from Student Form or Monthly Reports.
 * - Only before first-time initialization (initial bulk sync) does it pre-fill once from
 *   `currentLevel` / `startLevel`.
 */
export function evaluateStudentAudioStatus(studentData) {
  const email = normalizeEmail(studentData?.email);
  const hasEmail = isValidEmail(email);
  const ap = (studentData?.audioPortal && typeof studentData.audioPortal === 'object') ? studentData.audioPortal : {};
  const enabled = ap.enabled !== false; // default enabled when current
  const customPin = String(ap.customPin || '').trim();
  const pinInfo = resolveStudentPin(studentData?.phone || {}, customPin);

  const allCurrentSubjects = getAllCurrentSubjects(studentData);
  const eligibleSubjects = getEligibleCurrentSubjects(studentData);
  const savedLevels = (ap.levels && typeof ap.levels === 'object') ? ap.levels : {};
  const levelsInitialized = Boolean(ap.levelsInitialized) || Object.keys(savedLevels).length > 0;

  const activeSubjects = {};
  const missingLevelSubjects = [];
  for (const sub of eligibleSubjects) {
    let rawLevel = '';
    if (levelsInitialized) {
      // Strictly locked to Audio Manager / Audio Portal tab — NEVER pull from currentLevel!
      rawLevel = String(savedLevels[sub.name] ?? '').trim();
    } else {
      // First-time pre-fill only (before initial sync)
      rawLevel = String(savedLevels[sub.name] || sub.fallbackLevel || '').trim();
    }
    const level = normalizeAudioLevel(sub.name, rawLevel);
    if (level) {
      activeSubjects[sub.name] = {
        level,
        folder: AUDIO_SUBJECTS[sub.name].folder,
        unlockedLevels: getUnlockedLevels(sub.name, level),
      };
    } else {
      missingLevelSubjects.push(sub.name);
    }
  }

  const hasAnyCurrentSubject = allCurrentSubjects.length > 0;
  const hasEligibleSubjects = eligibleSubjects.length > 0;
  const hasAnyAudioLevel = Object.keys(activeSubjects).length > 0;
  const hasPin = pinInfo.pin.length >= 4;

  let status = 'active';
  let reason = '';
  if (!hasAnyCurrentSubject) {
    status = 'ineligible';
    reason = 'No current enrolled subject';
  } else if (!enabled) {
    status = 'disabled';
    reason = 'Disabled by admin';
  } else if (!hasEmail) {
    status = 'missing_email';
    reason = 'Missing email — must ask parent for email';
  } else if (!hasPin) {
    status = 'missing_pin';
    reason = 'Missing Mom/Dad phone number (need 4 digits)';
  }

  return {
    status,
    reason,
    canActivate: status === 'active',
    enabled,
    email,
    hasEmail,
    pin: pinInfo.pin,
    pinSource: pinInfo.source,
    autoPin: pinInfo.autoPin,
    customPin,
    allCurrentSubjects,
    eligibleSubjects,
    hasEligibleSubjects,
    hasAnyAudioLevel,
    portalOnly: hasAnyCurrentSubject && !hasEligibleSubjects,
    levelsInitialized,
    activeSubjects,
    missingLevelSubjects,
    lastLoginKey: String(ap.lastLoginKey || '').trim(),
  };
}

/**
 * Real-time atomic sync of a student's Student Portal & Audio account in Firebase RTDB.
 * - Syncs Profile, Enrolled Subjects, Start-to-Now Progress, AND Audio Levels.
 * - Locks `audioPortal.levelsInitialized = true` so subsequent `currentLevel` edits
 *   in Student Form or Monthly Reports NEVER overwrite the student's Audio Level.
 */
export async function syncStudentAudioPortal(
  db,
  studentId,
  centerId,
  centerName,
  studentData,
  explicitPrevLoginKey = null,
  centerNameMap = {}
) {
  if (!db || !studentId || !centerId || !studentData) return { synced: false, status: 'invalid' };

  const evalRes = evaluateStudentAudioStatus(studentData);
  const prevKey = String(explicitPrevLoginKey ?? evalRes.lastLoginKey ?? '').trim();
  const updates = {};
  const nowIso = new Date().toISOString();

  if (!evalRes.canActivate) {
    if (prevKey) {
      updates[`publicAudioLogin/${prevKey}/students/${studentId}`] = null;
    }
    updates[`centers/${centerId}/students/${studentId}/audioPortal/lastLoginKey`] = '';
    updates[`centers/${centerId}/students/${studentId}/audioPortal/syncedAt`] = nowIso;
    await update(ref(db), updates);
    return { synced: true, active: false, status: evalRes.status, reason: evalRes.reason, loginKey: '' };
  }

  const newKey = await computeAudioLoginKey(evalRes.email, evalRes.pin);
  if (prevKey && prevKey !== newKey) {
    updates[`publicAudioLogin/${prevKey}/students/${studentId}`] = null;
  }

  const { profile, academicSubjects } = buildStudentAcademicSnapshot(studentData, centerName, centerNameMap);

  const payload = {
    studentId,
    centerId,
    centerName: centerName || '',
    displayName: buildDisplayName(studentData),
    nickname: String(studentData.nickname || '').trim(),
    nameCn: String(studentData.nameCn || '').trim(),
    namePinyin: String(studentData.namePinyin || '').trim(),
    enabled: true,
    profile,
    academicSubjects,
    subjects: evalRes.activeSubjects, // audio-only map (used by Synology api.php)
    updatedAt: nowIso,
  };

  // Persist explicit locked audio levels map (including '' for cleared subjects)
  const persistedLevels = {};
  for (const sub of evalRes.eligibleSubjects) {
    persistedLevels[sub.name] = evalRes.activeSubjects[sub.name]?.level || '';
  }

  updates[`publicAudioLogin/${newKey}/students/${studentId}`] = payload;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/enabled`] = true;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/customPin`] = evalRes.customPin;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/levels`] = persistedLevels;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/levelsInitialized`] = true;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/lastLoginKey`] = newKey;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/syncedAt`] = nowIso;

  await update(ref(db), updates);
  return { synced: true, active: true, status: 'active', loginKey: newKey, payload, persistedLevels };
}

/**
 * Updates ONLY a student's academic progress & profile on the Student Portal
 * (called by reports.js after saving Monthly Reports).
 * GUARANTEED NEVER to touch `audioPortal.levels` or Audio Exercise levels!
 */
export async function syncAcademicProgressOnly(db, studentId, centerName, studentData, centerNameMap = {}) {
  const loginKey = String(studentData?.audioPortal?.lastLoginKey || '').trim();
  if (!db || !studentId || !loginKey || studentData?.audioPortal?.enabled === false) return false;
  const { profile, academicSubjects } = buildStudentAcademicSnapshot(studentData, centerName, centerNameMap);
  const nowIso = new Date().toISOString();
  const base = `publicAudioLogin/${loginKey}/students/${studentId}`;
  const updates = {};
  updates[`${base}/profile`] = profile;
  updates[`${base}/academicSubjects`] = academicSubjects;
  updates[`${base}/updatedAt`] = nowIso;
  await update(ref(db), updates);
  return true;
}

/**
 * Revokes a student's Student Portal login entry (used on delete or center transfer).
 */
export async function removeStudentAudioPortal(db, studentId, prevLoginKey) {
  const key = String(prevLoginKey || '').trim();
  if (!db || !studentId || !key) return;
  const updates = {};
  updates[`publicAudioLogin/${key}/students/${studentId}`] = null;
  await update(ref(db), updates);
}

/**
 * Generates a bilingual WhatsApp/WeChat-friendly My Kumon login instructions message for parents.
 */
export function buildParentShareMessage(studentData, evalRes) {
  const portalUrl = getPortalUrl();
  const name = buildDisplayName(studentData);
  const allSubj = (evalRes.allCurrentSubjects || []).map(s => s.name).join(', ');
  const hasAudio = Object.keys(evalRes.activeSubjects || {}).length > 0;
  const audioSummary = Object.entries(evalRes.activeSubjects || {})
    .map(([subName, info]) => `• ${subName}: Level ${info.level} (7A–${info.level})`)
    .join('\n');

  const tipEn = hasAudio
    ? `💡 Track progress from start to now & listen to audio exercises anytime! Tap Share → "Add to Home Screen" to install the My Kumon app.`
    : `💡 View student details, enrolled subjects & progress from start to now! Tap Share → "Add to Home Screen" to install the My Kumon app.`;
  const tipZh = hasAudio
    ? `💡 可隨時查看由起步至今的學習進度及收聽音頻練習！在手機瀏覽器點擊「加入主畫面」即可安裝「My Kumon」應用程式。`
    : `💡 可隨時查看學生資料、修讀科目及由起步至今的學習進度！在手機瀏覽器點擊「加入主畫面」即可安裝「My Kumon」應用程式。`;

  return [
    `🎓 My Kumon — Student Portal 公文學生專區`,
    `Student 學生: ${name}`,
    allSubj ? `Subjects 修讀科目: ${allSubj}` : '',
    ``,
    `🔗 Website 網址: ${portalUrl}`,
    `📧 Login Email 登入電郵: ${evalRes.email}`,
    `🔑 Password 密碼: ${evalRes.pin}`,
    audioSummary ? `\n🎧 Audio Levels 已開放音頻級別:\n${audioSummary}` : '',
    ``,
    tipEn,
    tipZh,
  ].filter(Boolean).join('\n');
}
