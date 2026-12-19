// ============================================================
// 🎧 KUMON AUDIO PORTAL — Shared Logic & Real-Time Firebase Sync
//    Used by student-form.js, audio-manager.js, and audio.js
// ============================================================
import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

export const DEFAULT_AUDIO_API_URL = 'https://kumon.synology.me:50195/api.php';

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

export const ELIGIBLE_SUBJECT_NAMES = Object.keys(AUDIO_SUBJECTS);

export function getPortalUrl() {
  try {
    return new URL('audio.html', window.location.href).href;
  } catch {
    return 'https://kumontmk.github.io/kumondb/audio.html';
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
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

/**
 * Extracts last 4 digits from the FIRST phone number in a string.
 * Handles multiple numbers like "6612-3456 / 6699-8877" or "853 66123456, 66112233".
 */
export function extractLast4FromPhone(rawPhone) {
  const str = String(rawPhone || '').trim();
  if (!str) return '';
  // Split on common multi-number delimiters first so we take the FIRST phone number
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

/**
 * Resolves the student's effective password/PIN:
 * 1. Custom PIN override if set by admin in the Audio Portal tab.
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

export function resolveAutoPhonePin(phoneObj = {}) {
  const mom = extractLast4FromPhone(phoneObj?.mom);
  if (mom) return { pin: mom, source: 'mom' };
  const dad = extractLast4FromPhone(phoneObj?.dad);
  if (dad) return { pin: dad, source: 'dad' };
  return { pin: '', source: 'none' };
}

/**
 * Normalizes stored level strings (e.g. "3a", "A 100", "A1", "A2", "Level 2A")
 * into canonical Kumon level codes for the given subject.
 */
export function normalizeAudioLevel(subjectName, rawLevel) {
  const raw = String(rawLevel || '').trim();
  if (!raw) return '';
  const cfg = AUDIO_SUBJECTS[subjectName];
  if (!cfg) return raw;

  // Strip optional leading "Level " and trailing worksheet numbers like "3A 150" or "A-50"
  let token = raw.replace(/^(level|lvl)\s*/i, '').trim();
  token = token.split(/[\s(,/]+/)[0].replace(/-\d+$/, '').trim();
  if (!token) token = raw;

  const exact = cfg.levels.find(l => l.toLowerCase() === token.toLowerCase());
  if (exact) return exact;

  // Map A1/A2..I1/I2 aliases for ERP & Chinese (AI/AII..II/III)
  const numRoman = token.match(/^([A-I])([12])$/i);
  if (numRoman) {
    const letter = numRoman[1].toUpperCase();
    const num = numRoman[2];
    const mapped = num === '1' ? `${letter}I` : `${letter}II`;
    const hit = cfg.levels.find(l => l === mapped);
    if (hit) return hit;
    const baseHit = cfg.levels.find(l => l === letter);
    if (baseHit) return baseHit;
  }

  // If ERP/Chinese has plain "A".."H" without I/II, map to AI..HI
  if (/^[A-H]$/i.test(token)) {
    const mapped = `${token.toUpperCase()}I`;
    if (cfg.levels.includes(mapped)) return mapped;
  }

  // If EFL has "AI"/"AII", map to "A"
  const romanMatch = token.match(/^([A-O])I{1,2}$/i);
  if (romanMatch) {
    const base = romanMatch[1].toUpperCase();
    if (cfg.levels.includes(base)) return base;
  }

  return token;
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
 * Extracts eligible CURRENT subjects from a student record.
 */
export function getEligibleCurrentSubjects(studentData) {
  const raw = studentData?.subjects;
  const list = Array.isArray(raw) ? raw : Object.values(raw || {});
  const out = [];
  const seen = new Set();
  for (const sub of list) {
    if (!sub || !sub.name) continue;
    if (String(sub.status || '').toLowerCase() !== 'current') continue;
    if (!AUDIO_SUBJECTS[sub.name] || seen.has(sub.name)) continue;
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
 * Evaluates a student's complete Audio Portal status & credentials.
 */
export function evaluateStudentAudioStatus(studentData) {
  const email = normalizeEmail(studentData?.email);
  const hasEmail = isValidEmail(email);
  const ap = studentData?.audioPortal || {};
  const enabled = ap.enabled !== false; // default enabled when eligible
  const customPin = String(ap.customPin || '').trim();
  const pinInfo = resolveStudentPin(studentData?.phone || {}, customPin);
  const eligibleSubjects = getEligibleCurrentSubjects(studentData);
  const savedLevels = (ap.levels && typeof ap.levels === 'object') ? ap.levels : {};

  const activeSubjects = {};
  const missingLevelSubjects = [];
  for (const sub of eligibleSubjects) {
    const rawLevel = String(savedLevels[sub.name] || sub.fallbackLevel || '').trim();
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

  const hasEligibleSubjects = eligibleSubjects.length > 0;
  const hasAnyLevel = Object.keys(activeSubjects).length > 0;
  const hasPin = pinInfo.pin.length >= 4;

  let status = 'active';
  let reason = '';
  if (!hasEligibleSubjects) {
    status = 'ineligible';
    reason = 'No current EFL / ERP / Chinese subject';
  } else if (!enabled) {
    status = 'disabled';
    reason = 'Disabled by admin';
  } else if (!hasEmail) {
    status = 'missing_email';
    reason = 'Missing email — must ask parent for email';
  } else if (!hasPin) {
    status = 'missing_pin';
    reason = 'Missing Mom/Dad phone number (need 4 digits)';
  } else if (!hasAnyLevel) {
    status = 'missing_level';
    reason = 'Audio level not set yet';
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
    eligibleSubjects,
    activeSubjects,
    missingLevelSubjects,
    lastLoginKey: String(ap.lastLoginKey || '').trim(),
  };
}

/**
 * Real-time atomic sync of a student's Audio Portal login record in Firebase RTDB.
 * Safely handles sibling shared emails/PINs (writes only under `/students/{studentId}`)
 * and cleans up any previous loginKey if email/PIN changed or access was revoked.
 */
export async function syncStudentAudioPortal(db, studentId, centerId, centerName, studentData, explicitPrevLoginKey = null) {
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

  const payload = {
    studentId,
    centerId,
    centerName: centerName || '',
    displayName: buildDisplayName(studentData),
    nickname: String(studentData.nickname || '').trim(),
    nameCn: String(studentData.nameCn || '').trim(),
    namePinyin: String(studentData.namePinyin || '').trim(),
    enabled: true,
    subjects: evalRes.activeSubjects,
    updatedAt: nowIso,
  };

  updates[`publicAudioLogin/${newKey}/students/${studentId}`] = payload;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/enabled`] = true;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/customPin`] = evalRes.customPin;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/levels`] = Object.fromEntries(
    Object.entries(evalRes.activeSubjects).map(([k, v]) => [k, v.level])
  );
  updates[`centers/${centerId}/students/${studentId}/audioPortal/lastLoginKey`] = newKey;
  updates[`centers/${centerId}/students/${studentId}/audioPortal/syncedAt`] = nowIso;

  await update(ref(db), updates);
  return { synced: true, active: true, status: 'active', loginKey: newKey, payload };
}

/**
 * Revokes a student's Audio Portal login entry (used on delete or center transfer).
 */
export async function removeStudentAudioPortal(db, studentId, prevLoginKey) {
  const key = String(prevLoginKey || '').trim();
  if (!db || !studentId || !key) return;
  const updates = {};
  updates[`publicAudioLogin/${key}/students/${studentId}`] = null;
  await update(ref(db), updates);
}

/**
 * Generates a bilingual WhatsApp/WeChat-friendly login instructions message for parents.
 */
export function buildParentShareMessage(studentData, evalRes) {
  const portalUrl = getPortalUrl();
  const name = buildDisplayName(studentData);
  const subjSummary = Object.entries(evalRes.activeSubjects || {})
    .map(([name, info]) => `• ${name}: Level ${info.level} (7A–${info.level})`)
    .join('\n');

  return [
    `🎧 Kumon Audio Portal 功文音頻練習網`,
    `Student 學生: ${name}`,
    ``,
    `🔗 Website 網址: ${portalUrl}`,
    `📧 Login Email 登入電郵: ${evalRes.email}`,
    `🔑 Password 密碼: ${evalRes.pin}`,
    subjSummary ? `\n📚 Audio Levels 已開放級別:\n${subjSummary}` : '',
    ``,
    `💡 Tip: On iPhone/Android, tap Share → "Add to Home Screen" for quick access!`,
    `💡 提示：在手機瀏覽器點擊「加入主畫面」即可像 App 一樣快速開啟！`
  ].filter(Boolean).join('\n');
}
