// all-center-students.js
// Manager-only All Center Student Data view with cross-center loading,
// multi-level smart sorting, rich filtering, student detail view, and
// customizable Excel (.xlsx) export modal.

import { auth, db, getCentersMeta, getEmployeeDisplayName } from './auth.js';
import { ref, get } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { OVER_F6 } from './grade-rollover.js';
import { i18nReady, t, applyI18n } from './all-center-students-i18n.js';

const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';

const GRADE_ORDER = [
  'K0', 'K1', 'K2', 'K3',
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13',
  OVER_F6
];
const GRADE_INDEX_MAP = new Map(GRADE_ORDER.map((g, idx) => [g.toLowerCase(), idx]));

const LEVEL_ORDER = [
  '7A', '6A', '5A', '4A', '3A', '2A',
  'A', 'AI', 'AII', 'B', 'BI', 'BII', 'C', 'CI', 'CII',
  'D', 'DI', 'DII', 'E', 'EI', 'EII', 'F', 'FI', 'FII',
  'G', 'GI', 'GII', 'H', 'HI', 'HII', 'I', 'II', 'III',
  'J', 'K', 'L', 'M', 'N', 'O'
];
const LEVEL_INDEX_MAP = new Map(LEVEL_ORDER.map((lvl, idx) => [lvl.toLowerCase(), idx]));

const STATUS_ORDER = {
  current: 0,
  inquiry: 1,
  pause: 2,
  completer: 3,
  drop: 4
};

const ALL_STATUSES = ['current', 'inquiry', 'pause', 'drop', 'completer'];
const ALL_SUBJECTS = ['Math', 'English ERP', 'English EFL', 'Chinese (Trad)', 'Chinese (Simp)'];

const SUBJECT_SHORT = {
  'Math': 'Math',
  'English ERP': 'ERP',
  'English EFL': 'EFL',
  'Chinese (Trad)': 'Chi(T)',
  'Chinese (Simp)': 'Chi(S)'
};

const SORT_FIELDS = [
  { value: '', key: 'acs.sortNone' },
  { value: 'centerName', key: 'acs.sortCenter' },
  { value: 'status', key: 'acs.sortStatus' },
  { value: 'grade', key: 'acs.sortGrade' },
  { value: 'school', key: 'acs.sortSchool' },
  { value: 'namePinyin', key: 'acs.sortNamePinyin' },
  { value: 'nameCn', key: 'acs.sortNameCn' },
  { value: 'nickname', key: 'acs.sortNickname' },
  { value: 'studentNumber', key: 'acs.sortStudentNumber' },
  { value: 'subjectName', key: 'acs.sortSubject' },
  { value: 'level', key: 'acs.sortLevel' },
  { value: 'birthday', key: 'acs.sortDob' },
  { value: 'age', key: 'acs.sortAge' },
  { value: 'enrolDate', key: 'acs.sortEnrolDate' },
  { value: 'nationality', key: 'acs.sortNationality' },
  { value: 'gender', key: 'acs.sortGender' },
  { value: 'parentOrientation', key: 'acs.sortParentOrientation' },
  { value: 'worksheetType', key: 'acs.sortWorksheetType' }
];

const EXPORT_COLUMNS_STUDENT = [
  { id: 'centerName', labelKey: 'acs.colCenter', defaultOn: true },
  { id: 'studentNumber', labelKey: 'acs.colStudentNumber', defaultOn: true },
  { id: 'kcNo', labelKey: 'acs.colKcNo', defaultOn: false },
  { id: 'namePinyin', labelKey: 'acs.colNamePinyin', defaultOn: true },
  { id: 'nameCn', labelKey: 'acs.colNameCn', defaultOn: true },
  { id: 'nickname', labelKey: 'acs.colNickname', defaultOn: false },
  { id: 'overallStatus', labelKey: 'acs.colOverallStatus', defaultOn: true },
  { id: 'grade', labelKey: 'acs.colGrade', defaultOn: true },
  { id: 'school', labelKey: 'acs.colSchool', defaultOn: true },
  { id: 'subjectsSummary', labelKey: 'acs.colSubjectsSummary', defaultOn: true },
  { id: 'worksheetTypes', labelKey: 'acs.colWorksheetType', defaultOn: false },
  { id: 'earliestEnrolDate', labelKey: 'acs.colEnrolDate', defaultOn: true },
  { id: 'teachers', labelKey: 'acs.colTeachers', defaultOn: false },
  { id: 'birthday', labelKey: 'acs.colBirthday', defaultOn: true },
  { id: 'age', labelKey: 'acs.colAge', defaultOn: false },
  { id: 'gender', labelKey: 'acs.colGender', defaultOn: false },
  { id: 'nationality', labelKey: 'acs.colNationality', defaultOn: false },
  { id: 'parentOrientation', labelKey: 'acs.colParentOrientation', defaultOn: false },
  { id: 'poDate', labelKey: 'acs.colPoDate', defaultOn: false },
  { id: 'email', labelKey: 'acs.colEmail', defaultOn: false },
  { id: 'phoneMom', labelKey: 'acs.colPhoneMom', defaultOn: false },
  { id: 'phoneDad', labelKey: 'acs.colPhoneDad', defaultOn: false },
  { id: 'phoneOwn', labelKey: 'acs.colPhoneOwn', defaultOn: false },
  { id: 'address', labelKey: 'acs.colAddress', defaultOn: false }
];

const EXPORT_COLUMNS_SUBJECT = [
  { id: 'centerName', labelKey: 'acs.colCenter', defaultOn: true },
  { id: 'studentNumber', labelKey: 'acs.colStudentNumber', defaultOn: true },
  { id: 'kcNo', labelKey: 'acs.colKcNo', defaultOn: false },
  { id: 'namePinyin', labelKey: 'acs.colNamePinyin', defaultOn: true },
  { id: 'nameCn', labelKey: 'acs.colNameCn', defaultOn: true },
  { id: 'nickname', labelKey: 'acs.colNickname', defaultOn: false },
  { id: 'overallStatus', labelKey: 'acs.colOverallStatus', defaultOn: false },
  { id: 'subjectName', labelKey: 'acs.colSubject', defaultOn: true },
  { id: 'subjectStatus', labelKey: 'acs.colSubjectStatus', defaultOn: true },
  { id: 'startLevel', labelKey: 'acs.colStartLevel', defaultOn: false },
  { id: 'currentLevel', labelKey: 'acs.colCurrentLevel', defaultOn: true },
  { id: 'enrolDate', labelKey: 'acs.colEnrolDate', defaultOn: true },
  { id: 'classSchedule', labelKey: 'acs.colClassSchedule', defaultOn: false },
  { id: 'worksheetType', labelKey: 'acs.colWorksheetType', defaultOn: true },
  { id: 'grade', labelKey: 'acs.colGrade', defaultOn: true },
  { id: 'school', labelKey: 'acs.colSchool', defaultOn: true },
  { id: 'teachers', labelKey: 'acs.colTeachers', defaultOn: false },
  { id: 'birthday', labelKey: 'acs.colBirthday', defaultOn: true },
  { id: 'age', labelKey: 'acs.colAge', defaultOn: false },
  { id: 'gender', labelKey: 'acs.colGender', defaultOn: false },
  { id: 'nationality', labelKey: 'acs.colNationality', defaultOn: false },
  { id: 'parentOrientation', labelKey: 'acs.colParentOrientation', defaultOn: false },
  { id: 'poDate', labelKey: 'acs.colPoDate', defaultOn: false },
  { id: 'email', labelKey: 'acs.colEmail', defaultOn: false },
  { id: 'phoneMom', labelKey: 'acs.colPhoneMom', defaultOn: false },
  { id: 'phoneDad', labelKey: 'acs.colPhoneDad', defaultOn: false },
  { id: 'phoneOwn', labelKey: 'acs.colPhoneOwn', defaultOn: false },
  { id: 'address', labelKey: 'acs.colAddress', defaultOn: false }
];

const COL_PRESETS = {
  student: {
    standard: ['centerName', 'studentNumber', 'namePinyin', 'nameCn', 'overallStatus', 'grade', 'school', 'subjectsSummary', 'earliestEnrolDate', 'birthday'],
    contact: ['centerName', 'studentNumber', 'namePinyin', 'nameCn', 'nickname', 'overallStatus', 'grade', 'school', 'phoneMom', 'phoneDad', 'phoneOwn', 'email', 'address'],
    academic: ['centerName', 'studentNumber', 'kcNo', 'namePinyin', 'nameCn', 'overallStatus', 'grade', 'school', 'subjectsSummary', 'worksheetTypes', 'earliestEnrolDate', 'teachers', 'parentOrientation']
  },
  subject: {
    standard: ['centerName', 'studentNumber', 'namePinyin', 'nameCn', 'subjectName', 'subjectStatus', 'currentLevel', 'grade', 'school', 'enrolDate', 'worksheetType'],
    contact: ['centerName', 'studentNumber', 'namePinyin', 'nameCn', 'subjectName', 'subjectStatus', 'grade', 'school', 'phoneMom', 'phoneDad', 'phoneOwn', 'email', 'address'],
    academic: ['centerName', 'studentNumber', 'kcNo', 'namePinyin', 'nameCn', 'subjectName', 'subjectStatus', 'startLevel', 'currentLevel', 'enrolDate', 'classSchedule', 'worksheetType', 'grade', 'teachers']
  }
};

const $ = (id) => document.getElementById(id);

const state = {
  authorized: false,
  initialized: false,
  centers: [],            // [{ id, name, isDisabled, colorClass, studentCount }]
  centersById: new Map(),
  teachersMap: {},        // { uid: displayName }
  teachersList: [],       // [{ uid, name }]
  students: [],           // Normalized unique student objects across all centers
  subjectRows: [],        // Normalized per-subject rows across all centers
  schools: [],            // [{ name, count }]
  nationalities: [],      // [string]
  filteredRows: [],       // Currently displayed rows (students or subjectRows)
  viewMode: 'students',   // 'students' | 'subjects'
  currentPage: 1,
  pageSize: 100,
  filters: {
    search: '',
    center: 'all',
    status: 'all',
    subject: 'all',
    gradeFrom: '',
    gradeTo: '',
    school: 'all',
    worksheet: 'all'
  },
  sort: [
    { field: 'centerName', dir: 'asc' },
    { field: 'grade', dir: 'asc' },
    { field: 'namePinyin', dir: 'asc' }
  ],
  detailStudentKey: null,
  exportModalOpenedOnce: false,
  exportFilenameEdited: false,
  exportSelectedSchools: null, // null = all schools selected; Set<string> = explicit selection
  exportSelectedCols: {
    student: new Set(EXPORT_COLUMNS_STUDENT.filter((c) => c.defaultOn).map((c) => c.id)),
    subject: new Set(EXPORT_COLUMNS_SUBJECT.filter((c) => c.defaultOn).map((c) => c.id))
  }
};

/* ============================================================
   HELPERS
   ============================================================ */
function escapeHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);
}

function getEmpPositions(obj) {
  if (!obj) return [];
  if (Array.isArray(obj.positions)) return obj.positions.filter(Boolean);
  if (obj.position) return [obj.position];
  return [];
}

function hasManagementPosition(positions) {
  const lower = positions.map((p) => String(p).trim().toLowerCase());
  return lower.includes('manager') || lower.includes('master admin');
}

function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((v) => v !== null && v !== undefined);
  if (typeof val === 'object') return Object.values(val).filter((v) => v !== null && v !== undefined);
  return [];
}

function normalizeStatusKey(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'active') return 'current';
  return s;
}

function computeOverallStatus(student) {
  const subjects = toArray(student?.subjects);
  if (subjects.length === 0) {
    const raw = normalizeStatusKey(student?.overallStatus || 'drop');
    if (raw === 'current') return 'Current';
    if (raw === 'inquiry') return 'Inquiry';
    if (raw === 'pause') return 'Pause';
    if (raw === 'completer') return 'Completer';
    return 'Drop';
  }
  const statuses = subjects.map((sub) => normalizeStatusKey(sub?.status));
  if (statuses.includes('current')) return 'Current';
  if (statuses.includes('inquiry')) return 'Inquiry';
  if (statuses.every((st) => st === 'drop')) return 'Drop';
  if (statuses.includes('completer') && statuses.every((st) => st === 'drop' || st === 'completer')) return 'Completer';
  return 'Pause';
}

function normalizeDateStr(val) {
  const raw = String(val || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function calcAge(birthdayStr) {
  if (!birthdayStr) return null;
  const d = new Date(birthdayStr);
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const mDiff = now.getMonth() - d.getMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < d.getDate())) age--;
  return age >= 0 && age < 120 ? age : null;
}

function gradeRank(grade) {
  const g = String(grade ?? '').trim().toLowerCase();
  if (!g) return -1;
  return GRADE_INDEX_MAP.has(g) ? GRADE_INDEX_MAP.get(g) : -1;
}

function levelRank(level) {
  const l = String(level ?? '').trim().toLowerCase();
  if (!l) return -1;
  return LEVEL_INDEX_MAP.has(l) ? LEVEL_INDEX_MAP.get(l) : -1;
}

function statusLabel(st) {
  const key = String(st || '').trim().toLowerCase();
  const map = {
    current: 'acs.statusCurrent',
    inquiry: 'acs.statusInquiry',
    pause: 'acs.statusPause',
    drop: 'acs.statusDrop',
    completer: 'acs.statusCompleter'
  };
  return map[key] ? t(map[key]) : (st || '-');
}

function subjectLabel(name) {
  const map = {
    'Math': 'acs.subjMath',
    'English ERP': 'acs.subjEnglishErp',
    'English EFL': 'acs.subjEnglishEfl',
    'Chinese (Trad)': 'acs.subjChineseTrad',
    'Chinese (Simp)': 'acs.subjChineseSimp'
  };
  return map[name] ? t(map[name]) : (name || '-');
}

function formatTimeslots(timeslots) {
  const slots = toArray(timeslots);
  return slots
    .map((s) => [s?.day, s?.time].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(', ');
}

function formatTodayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function showToast(msg, type = 'info') {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `acs-toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 0.2s, transform 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

/* ============================================================
   1. MANAGER-ONLY AUTHORIZATION
   ============================================================ */
async function checkManagerAuthorization(user) {
  if (!user || user.isAnonymous) {
    window.location.replace('index.html');
    return false;
  }

  const emailLower = String(user.email || '').trim().toLowerCase();
  if (emailLower === MASTER_ADMIN_EMAIL) {
    return true;
  }

  try {
    const [userSnap, empDirectSnap] = await Promise.all([
      get(ref(db, `users/${user.uid}`)).catch(() => null),
      get(ref(db, `employees/${user.uid}`)).catch(() => null)
    ]);

    const userData = userSnap?.exists() ? userSnap.val() : null;
    if (userData && userData.isDisabled !== true && hasManagementPosition(getEmpPositions(userData))) {
      return true;
    }

    const empDirect = empDirectSnap?.exists() ? empDirectSnap.val() : null;
    if (
      empDirect &&
      empDirect.isDisabled !== true &&
      (!empDirect.email || String(empDirect.email).trim().toLowerCase() === emailLower) &&
      hasManagementPosition(getEmpPositions(empDirect))
    ) {
      return true;
    }

    const allEmpSnap = await get(ref(db, 'employees')).catch(() => null);
    if (allEmpSnap?.exists()) {
      const emps = allEmpSnap.val() || {};
      const matched = Object.values(emps).find(
        (e) => e && String(e.email || '').trim().toLowerCase() === emailLower
      );
      if (matched && matched.isDisabled !== true && hasManagementPosition(getEmpPositions(matched))) {
        return true;
      }
    }
  } catch (err) {
    console.error('Authorization check failed:', err);
  }

  return false;
}

function showAccessDenied(email) {
  $('mainContent')?.classList.add('hidden');
  $('page-loader')?.classList.add('hidden');
  const denied = $('accessDenied');
  if (!denied) return;
  denied.classList.remove('hidden');
  const content = denied.querySelector('.access-denied-content');
  if (content) {
    content.innerHTML = `
      <div class="denied-icon">🔐</div>
      <h2>${escapeHtml(t('acs.accessRestrictedTitle'))}</h2>
      <p>${escapeHtml(t('acs.accessRestrictedBody'))}</p>
      ${email ? `<p style="font-size:0.84rem; opacity:0.85;">${escapeHtml(t('acs.notAuthorizedEmail', { email }))}</p>` : ''}
      <a href="centers.html" class="btn primary">${escapeHtml(t('acs.backToCentersBtn'))}</a>
    `;
  }
}

/* ============================================================
   2. DATA LOADING ACROSS ALL CENTERS
   ============================================================ */
function normalizeStudentRecord(centerInfo, studentId, raw) {
  const s = raw || {};
  const rawSubjects = toArray(s.subjects);
  const overallStatus = computeOverallStatus(s);
  const overallStatusKey = String(overallStatus).trim().toLowerCase();

  const subjects = rawSubjects.map((sub) => {
    const subStatus = normalizeStatusKey(sub?.status || overallStatus || 'current') || 'current';
    const enrolDate = normalizeDateStr(sub?.enrolDate);
    const currentLevel = String(sub?.currentLevel || '').trim();
    const startLevel = String(sub?.startLevel || '').trim();
    const worksheetType = String(sub?.worksheetType || s.worksheetType || 'Paper').trim() || 'Paper';
    const timeslots = toArray(sub?.timeslots);
    return {
      ...sub,
      name: String(sub?.name || '').trim(),
      status: subStatus,
      startLevel,
      startWS: sub?.startWS ?? '',
      currentLevel,
      currentWS: sub?.currentWS ?? '',
      level: currentLevel || startLevel || '',
      enrolDate,
      worksheetType,
      timeslots,
      classSchedule: formatTimeslots(timeslots)
    };
  });

  // Resolve assigned teachers
  const teacherUids = new Set();
  const teacherNames = new Set();
  if (s.assignedTeachers && typeof s.assignedTeachers === 'object') {
    Object.values(s.assignedTeachers).forEach((uids) => {
      toArray(uids).forEach((uid) => {
        const cleanUid = String(uid || '').trim();
        if (!cleanUid) return;
        teacherUids.add(cleanUid);
        if (state.teachersMap[cleanUid]) {
          teacherNames.add(state.teachersMap[cleanUid]);
        }
      });
    });
  }

  const birthday = normalizeDateStr(s.birthday);
  const age = calcAge(birthday);
  const grade = String(s.grade ?? '').trim();
  const school = String(s.school ?? '').trim();
  const namePinyin = String(s.namePinyin ?? '').trim();
  const nameCn = String(s.nameCn ?? '').trim();
  const nickname = String(s.nickname ?? '').trim();
  const studentNumber = String(s.studentNumber ?? '').trim();
  const kcNo = String(s.kcNo ?? '').trim();
  const nationality = String(s.nationality ?? '').trim();
  const gender = String(s.gender ?? '').trim();
  const parentOrientation = String(s.parentOrientation ?? '').trim();
  const poDate = normalizeDateStr(s.poDate);
  const email = String(s.email ?? '').trim();
  const phoneMom = String(s.phone?.mom ?? '').trim();
  const phoneDad = String(s.phone?.dad ?? '').trim();
  const phoneOwn = String(s.phone?.own ?? '').trim();
  const address = String(s.address ?? '').trim();

  const activeSubjects = subjects.filter((sub) => sub.status === 'current');
  const displaySubjects = activeSubjects.length ? activeSubjects : subjects;
  const subjectsSummary = subjects
    .map((sub) => {
      const short = SUBJECT_SHORT[sub.name] || sub.name || '?';
      const lvl = sub.level ? ` (${sub.level})` : '';
      const st = sub.status !== 'current' ? ` [${sub.status}]` : '';
      return `${short}${lvl}${st}`;
    })
    .join(', ');

  const enrolDates = subjects.map((sub) => sub.enrolDate).filter(Boolean).sort();
  const earliestEnrolDate = enrolDates[0] || '';
  const worksheetSet = new Set(subjects.map((sub) => sub.worksheetType));
  if (!worksheetSet.size) worksheetSet.add(String(s.worksheetType || 'Paper').trim() || 'Paper');
  const worksheetTypesStr = Array.from(worksheetSet).join(', ');

  const teachersStr = Array.from(teacherNames).sort((a, b) => a.localeCompare(b)).join(', ');
  const primarySubj = displaySubjects[0] || null;

  const searchBlob = [
    centerInfo.name,
    studentNumber,
    kcNo,
    namePinyin,
    nameCn,
    nickname,
    grade,
    school,
    nationality,
    gender,
    overallStatus,
    email,
    phoneMom,
    phoneDad,
    phoneOwn,
    address,
    teachersStr,
    subjects.map((sub) => `${sub.name} ${sub.level} ${sub.status} ${sub.worksheetType}`).join(' ')
  ].join(' ').toLowerCase();

  return {
    uniqueKey: `${centerInfo.id}::${studentId}`,
    id: studentId,
    centerId: centerInfo.id,
    centerName: centerInfo.name,
    centerIsDisabled: centerInfo.isDisabled,
    centerColorClass: centerInfo.colorClass,
    raw: s,
    studentNumber,
    kcNo,
    namePinyin,
    nameCn,
    nickname,
    overallStatus,
    status: overallStatusKey,
    grade,
    school,
    birthday,
    age,
    gender,
    nationality,
    parentOrientation,
    poDate,
    poReason: String(s.poReason ?? '').trim(),
    email,
    phoneMom,
    phoneDad,
    phoneOwn,
    address,
    subjects,
    subjectsSummary,
    subjectName: primarySubj?.name || '',
    level: primarySubj?.level || '',
    enrolDate: earliestEnrolDate,
    earliestEnrolDate,
    worksheetSet,
    worksheetType: primarySubj?.worksheetType || Array.from(worksheetSet)[0] || 'Paper',
    worksheetTypesStr,
    teacherUids,
    teachersStr,
    searchBlob
  };
}

function buildSubjectRowsFromStudents(students) {
  const rows = [];
  students.forEach((st) => {
    if (st.subjects.length > 0) {
      st.subjects.forEach((sub, idx) => {
        rows.push({
          ...st,
          rowKey: `${st.uniqueKey}::sub${idx}`,
          subjectName: sub.name || '-',
          subjectStatus: sub.status || st.status,
          status: sub.status || st.status,
          startLevel: sub.startLevel || '',
          currentLevel: sub.currentLevel || '',
          level: sub.level || '',
          enrolDate: sub.enrolDate || '',
          classSchedule: sub.classSchedule || '',
          worksheetType: sub.worksheetType || 'Paper',
          subjectObj: sub
        });
      });
    } else {
      rows.push({
        ...st,
        rowKey: `${st.uniqueKey}::none`,
        subjectName: '',
        subjectStatus: st.status,
        status: st.status,
        startLevel: '',
        currentLevel: '',
        level: '',
        enrolDate: '',
        classSchedule: '',
        worksheetType: st.worksheetType || 'Paper',
        subjectObj: null
      });
    }
  });
  return rows;
}

async function loadAllCentersStudentData(isManualRefresh = false) {
  const loader = $('page-loader');
  const loaderMsg = $('loaderMessage');
  if (loaderMsg) loaderMsg.textContent = t('acs.loadingAllCenters');
  loader?.classList.remove('hidden');

  try {
    const [centersMeta, empSnap] = await Promise.all([
      getCentersMeta(),
      get(ref(db, 'employees')).catch(() => null)
    ]);

    // Build teacher lookup map
    const teachersMap = {};
    const teachersList = [];
    if (empSnap?.exists()) {
      const emps = empSnap.val() || {};
      Object.entries(emps).forEach(([uid, emp]) => {
        if (!emp || typeof emp !== 'object') return;
        const name = getEmployeeDisplayName(emp, null, emp.email || uid);
        teachersMap[uid] = name;
        const positions = getEmpPositions(emp);
        const isTeacher = positions.some((p) => String(p).toLowerCase().includes('teacher'));
        if (isTeacher && !emp.isDisabled) {
          teachersList.push({ uid, name });
        }
      });
      teachersList.sort((a, b) => a.name.localeCompare(b.name));
    }
    state.teachersMap = teachersMap;
    state.teachersList = teachersList;

    // Build ordered centers list (active centers alphabetically first, then disabled centers)
    const rawMeta = centersMeta || {};
    const centersList = Object.entries(rawMeta)
      .map(([id, meta]) => ({
        id,
        name: String(meta?.name || meta?.centerName || id).trim(),
        isDisabled: meta?.isDisabled === true,
        studentCount: 0,
        colorClass: ''
      }))
      .sort((a, b) => {
        if (a.isDisabled !== b.isDisabled) return a.isDisabled ? 1 : -1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });

    centersList.forEach((c, idx) => {
      c.colorClass = `center-color-${idx % 8}`;
    });

    // Fetch each center's students subtree in parallel (avoids downloading attendance/reports/etc.)
    const studentSnaps = await Promise.all(
      centersList.map((c) =>
        get(ref(db, `centers/${c.id}/students`)).catch((err) => {
          console.warn(`Could not read students for center ${c.id}:`, err);
          return null;
        })
      )
    );

    const allStudents = [];
    const schoolCounts = new Map();
    const natSet = new Set();

    centersList.forEach((centerInfo, idx) => {
      const snap = studentSnaps[idx];
      if (!snap || !snap.exists()) return;
      const studentsObj = snap.val() || {};
      let count = 0;
      Object.entries(studentsObj).forEach(([studentId, studentRaw]) => {
        if (!studentRaw || typeof studentRaw !== 'object') return;
        const normalized = normalizeStudentRecord(centerInfo, studentId, studentRaw);
        allStudents.push(normalized);
        count++;
        if (normalized.school) {
          schoolCounts.set(normalized.school, (schoolCounts.get(normalized.school) || 0) + 1);
        }
        if (normalized.nationality) {
          natSet.add(normalized.nationality);
        }
      });
      centerInfo.studentCount = count;
    });

    state.centers = centersList;
    state.centersById = new Map(centersList.map((c) => [c.id, c]));
    state.students = allStudents;
    state.subjectRows = buildSubjectRowsFromStudents(allStudents);
    state.schools = Array.from(schoolCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    state.nationalities = Array.from(natSet).sort((a, b) => a.localeCompare(b));

    populateDynamicFilterControls();
    applyFiltersAndRender();

    if (isManualRefresh) {
      showToast(
        t('acs.loadedToast', { students: allStudents.length, centers: centersList.length }),
        'success'
      );
    }
  } catch (err) {
    console.error('Error loading all-center students:', err);
    showToast(t('acs.loadFailed', { message: err?.message || 'Unknown error' }), 'error');
    const tbody = $('tableBody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="11" class="acs-empty-cell" style="color:#dc2626;">${escapeHtml(t('acs.loadFailed', { message: err?.message || '' }))}</td></tr>`;
    }
  } finally {
    loader?.classList.add('hidden');
  }
}

/* ============================================================
   3. POPULATE CONTROLS (GRADE, CENTER, SCHOOL, SORT)
   ============================================================ */
function populateGradeSelect(selectEl, placeholderKey, preserveValue = true) {
  if (!selectEl) return;
  const prev = preserveValue ? selectEl.value : '';
  const opts = [`<option value="">${escapeHtml(t(placeholderKey))}</option>`];
  GRADE_ORDER.forEach((g) => {
    opts.push(`<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`);
  });
  selectEl.innerHTML = opts.join('');
  if (prev && GRADE_ORDER.includes(prev)) selectEl.value = prev;
}

function populateSortSelect(selectEl, defaultVal) {
  if (!selectEl) return;
  const prev = selectEl.value;
  selectEl.innerHTML = SORT_FIELDS
    .map((f) => `<option value="${escapeHtml(f.value)}">${escapeHtml(t(f.key))}</option>`)
    .join('');
  if (prev !== '' && SORT_FIELDS.some((f) => f.value === prev)) {
    selectEl.value = prev;
  } else if (defaultVal !== undefined) {
    selectEl.value = defaultVal;
  }
}

function populateDynamicFilterControls() {
  // Center dropdown on main toolbar
  const centerSel = $('filterCenter');
  if (centerSel) {
    const prev = state.filters.center;
    const opts = [`<option value="all">${escapeHtml(t('acs.allCenters'))} (${state.students.length})</option>`];
    state.centers.forEach((c) => {
      const dis = c.isDisabled ? ` [${t('acs.disabledCenterTag')}]` : '';
      opts.push(`<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${escapeHtml(dis)} (${c.studentCount})</option>`);
    });
    centerSel.innerHTML = opts.join('');
    centerSel.value = state.centersById.has(prev) ? prev : 'all';
    state.filters.center = centerSel.value;
  }

  // School dropdown on main toolbar
  const schoolSel = $('filterSchool');
  if (schoolSel) {
    const prev = state.filters.school;
    const opts = [`<option value="all">${escapeHtml(t('acs.allSchools'))} (${state.schools.length})</option>`];
    state.schools.forEach((sc) => {
      opts.push(`<option value="${escapeHtml(sc.name)}">${escapeHtml(sc.name)} (${sc.count})</option>`);
    });
    schoolSel.innerHTML = opts.join('');
    schoolSel.value = state.schools.some((s) => s.name === prev) ? prev : 'all';
    state.filters.school = schoolSel.value;
  }

  // Grade From/To on main toolbar
  populateGradeSelect($('filterGradeFrom'), 'acs.gradeAnyFrom');
  populateGradeSelect($('filterGradeTo'), 'acs.gradeAnyTo');
  if ($('filterGradeFrom')) $('filterGradeFrom').value = state.filters.gradeFrom;
  if ($('filterGradeTo')) $('filterGradeTo').value = state.filters.gradeTo;

  // Main sort dropdowns
  populateSortSelect($('sort1Field'), state.sort[0].field);
  populateSortSelect($('sort2Field'), state.sort[1].field);
  populateSortSelect($('sort3Field'), state.sort[2].field);
  if ($('sort1Dir')) $('sort1Dir').value = state.sort[0].dir;
  if ($('sort2Dir')) $('sort2Dir').value = state.sort[1].dir;
  if ($('sort3Dir')) $('sort3Dir').value = state.sort[2].dir;

  // Export modal dropdowns & dynamic lists
  populateExportModalStaticControls();
}

/* ============================================================
   4. FILTERING & MULTI-LEVEL SMART SORTING
   ============================================================ */
function matchesGradeRange(gradeStr, fromVal, toVal, includeOtherWhenRanged = false) {
  if (!fromVal && !toVal) return true;
  let minIdx = fromVal ? gradeRank(fromVal) : 0;
  let maxIdx = toVal ? gradeRank(toVal) : GRADE_ORDER.length - 1;
  if (minIdx === -1) minIdx = 0;
  if (maxIdx === -1) maxIdx = GRADE_ORDER.length - 1;
  if (minIdx > maxIdx) [minIdx, maxIdx] = [maxIdx, minIdx];

  const r = gradeRank(gradeStr);
  if (r === -1) return includeOtherWhenRanged;
  return r >= minIdx && r <= maxIdx;
}

function compareFieldValues(a, b, field) {
  let valA = a[field];
  let valB = b[field];

  if (field === 'status') {
    valA = a.status || a.overallStatus || '';
    valB = b.status || b.overallStatus || '';
  }

  const emptyA = valA === null || valA === undefined || String(valA).trim() === '';
  const emptyB = valB === null || valB === undefined || String(valB).trim() === '';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;  // always put empty values last
  if (emptyB) return -1;

  if (field === 'grade') {
    const rA = gradeRank(valA);
    const rB = gradeRank(valB);
    if (rA !== -1 && rB !== -1) return rA - rB;
    if (rA !== -1) return -1;
    if (rB !== -1) return 1;
    return String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
  }

  if (field === 'level') {
    const rA = levelRank(valA);
    const rB = levelRank(valB);
    if (rA !== -1 && rB !== -1) return rA - rB;
    if (rA !== -1) return -1;
    if (rB !== -1) return 1;
    return String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
  }

  if (field === 'status') {
    const kA = String(valA).trim().toLowerCase();
    const kB = String(valB).trim().toLowerCase();
    const oA = STATUS_ORDER[kA] ?? 99;
    const oB = STATUS_ORDER[kB] ?? 99;
    if (oA !== oB) return oA - oB;
    return kA.localeCompare(kB);
  }

  if (field === 'age') {
    return Number(valA) - Number(valB);
  }

  if (field === 'birthday' || field === 'enrolDate' || field === 'earliestEnrolDate') {
    return String(valA).localeCompare(String(valB));
  }

  return String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
}

function applyMultiSort(rows, rules) {
  const activeRules = (rules || []).filter((r) => r && r.field);
  if (!activeRules.length) return rows;

  return rows.slice().sort((a, b) => {
    for (const rule of activeRules) {
      const cmp = compareFieldValues(a, b, rule.field);
      if (cmp !== 0) {
        // Keep empty values at the bottom even in descending sort
        const valA = rule.field === 'status' ? (a.status || a.overallStatus) : a[rule.field];
        const valB = rule.field === 'status' ? (b.status || b.overallStatus) : b[rule.field];
        const emptyA = valA === null || valA === undefined || String(valA).trim() === '';
        const emptyB = valB === null || valB === undefined || String(valB).trim() === '';
        if (emptyA || emptyB) return cmp;
        return rule.dir === 'desc' ? -cmp : cmp;
      }
    }
    // Stable tie-breaker: centerName -> namePinyin -> studentNumber
    const tieCenter = String(a.centerName || '').localeCompare(String(b.centerName || ''));
    if (tieCenter !== 0) return tieCenter;
    return String(a.namePinyin || a.nameCn || '').localeCompare(String(b.namePinyin || b.nameCn || ''));
  });
}

function filterMainRows() {
  const f = state.filters;
  const term = f.search.trim().toLowerCase();
  const isSubjectMode = state.viewMode === 'subjects';
  const source = isSubjectMode ? state.subjectRows : state.students;

  return source.filter((row) => {
    if (f.center !== 'all' && row.centerId !== f.center) return false;
    if (f.status !== 'all') {
      if (isSubjectMode) {
        if (row.subjectStatus !== f.status) return false;
      } else {
        if (row.status !== f.status) return false;
      }
    }
    if (f.subject !== 'all') {
      if (isSubjectMode) {
        if (row.subjectName !== f.subject) return false;
      } else {
        const hasSubj = row.subjects.some((sub) => sub.name === f.subject);
        if (!hasSubj) return false;
      }
    }
    if (!matchesGradeRange(row.grade, f.gradeFrom, f.gradeTo, false)) return false;
    if (f.school !== 'all' && row.school !== f.school) return false;
    if (f.worksheet !== 'all') {
      if (isSubjectMode) {
        if (row.worksheetType !== f.worksheet) return false;
      } else {
        if (!row.worksheetSet.has(f.worksheet)) return false;
      }
    }
    if (term && !row.searchBlob.includes(term)) return false;
    return true;
  });
}

function updateActiveFiltersBadge() {
  const f = state.filters;
  let count = 0;
  if (f.center !== 'all') count++;
  if (f.status !== 'all') count++;
  if (f.subject !== 'all') count++;
  if (f.gradeFrom || f.gradeTo) count++;
  if (f.school !== 'all') count++;
  if (f.worksheet !== 'all') count++;

  const badge = $('activeFiltersBadge');
  if (badge) {
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }
}

function updateKpis(filteredRows) {
  // Always compute unique student KPIs for the currently filtered dataset
  const uniqueMap = new Map();
  let enrollmentCount = 0;
  const shownCenters = new Set();

  filteredRows.forEach((row) => {
    shownCenters.add(row.centerId);
    if (!uniqueMap.has(row.uniqueKey)) {
      uniqueMap.set(row.uniqueKey, row);
      if (state.viewMode === 'students') {
        enrollmentCount += row.subjects.length;
      }
    }
    if (state.viewMode === 'subjects' && row.subjectName) {
      enrollmentCount++;
    }
  });

  let current = 0, inquiry = 0, pause = 0, drop = 0, completer = 0;
  uniqueMap.forEach((st) => {
    const k = String(st.overallStatus || '').toLowerCase();
    if (k === 'current') current++;
    else if (k === 'inquiry') inquiry++;
    else if (k === 'pause') pause++;
    else if (k === 'drop') drop++;
    else if (k === 'completer') completer++;
  });

  $('kpiTotalStudents').textContent = uniqueMap.size.toLocaleString();
  $('kpiTotalSub').textContent = t('acs.kpiTotalSub', { enrollments: enrollmentCount.toLocaleString() });
  $('kpiCurrentCount').textContent = current.toLocaleString();
  $('kpiPauseInquiryCount').textContent = (pause + inquiry).toLocaleString();
  $('kpiPauseInquirySub').textContent = t('acs.kpiPauseInquirySub', { pause, inquiry });
  $('kpiDropCompleterCount').textContent = (drop + completer).toLocaleString();
  $('kpiDropCompleterSub').textContent = t('acs.kpiDropCompleterSub', { drop, completer });
  $('kpiCentersCount').textContent = String(shownCenters.size);
  $('kpiCentersSub').textContent = t('acs.kpiCentersSub', { shown: shownCenters.size, total: state.centers.length });

  // Highlight active KPI status filter
  document.querySelectorAll('.acs-kpi[data-kpi-status]').forEach((btn) => {
    const st = btn.dataset.kpiStatus;
    btn.classList.toggle('is-active', state.filters.status === st && st !== 'all');
  });
}

function applyFiltersAndRender() {
  const filtered = filterMainRows();
  state.filteredRows = applyMultiSort(filtered, state.sort);
  state.currentPage = 1;
  updateActiveFiltersBadge();
  updateKpis(state.filteredRows);
  renderTableHead();
  renderTableBody();
  renderPagination();
}

/* ============================================================
   5. TABLE & PAGINATION RENDERING
   ============================================================ */
function getTableColumns() {
  if (state.viewMode === 'subjects') {
    return [
      { key: 'centerName', labelKey: 'acs.thCenter', sortField: 'centerName' },
      { key: 'namePinyin', labelKey: 'acs.thNameAlpha', sortField: 'namePinyin' },
      { key: 'nameCn', labelKey: 'acs.thNameCn', sortField: 'nameCn' },
      { key: 'subjectStatus', labelKey: 'acs.thStatus', sortField: 'status' },
      { key: 'subjectName', labelKey: 'acs.thSubject', sortField: 'subjectName' },
      { key: 'level', labelKey: 'acs.thLevel', sortField: 'level' },
      { key: 'grade', labelKey: 'acs.thGrade', sortField: 'grade' },
      { key: 'school', labelKey: 'acs.thSchool', sortField: 'school' },
      { key: 'studentNumber', labelKey: 'acs.thStudentId', sortField: 'studentNumber' },
      { key: 'enrolDate', labelKey: 'acs.thEnrolDate', sortField: 'enrolDate' },
      { key: 'actions', labelKey: 'acs.thActions', sortField: null }
    ];
  }
  return [
    { key: 'centerName', labelKey: 'acs.thCenter', sortField: 'centerName' },
    { key: 'namePinyin', labelKey: 'acs.thNameAlpha', sortField: 'namePinyin' },
    { key: 'nameCn', labelKey: 'acs.thNameCn', sortField: 'nameCn' },
    { key: 'status', labelKey: 'acs.thStatus', sortField: 'status' },
    { key: 'grade', labelKey: 'acs.thGrade', sortField: 'grade' },
    { key: 'school', labelKey: 'acs.thSchool', sortField: 'school' },
    { key: 'subjects', labelKey: 'acs.thSubjects', sortField: 'subjectName' },
    { key: 'studentNumber', labelKey: 'acs.thStudentId', sortField: 'studentNumber' },
    { key: 'birthday', labelKey: 'acs.thDob', sortField: 'birthday' },
    { key: 'enrolDate', labelKey: 'acs.thEnrolDate', sortField: 'enrolDate' },
    { key: 'actions', labelKey: 'acs.thActions', sortField: null }
  ];
}

function renderTableHead() {
  const thead = $('tableHead');
  if (!thead) return;
  const cols = getTableColumns();
  const primarySort = state.sort[0];

  const ths = cols.map((col) => {
    if (!col.sortField) {
      return `<th>${escapeHtml(t(col.labelKey))}</th>`;
    }
    const isSorted = primarySort.field === col.sortField;
    const arrow = isSorted ? (primarySort.dir === 'desc' ? '▼' : '▲') : '⇅';
    return `
      <th class="is-sortable ${isSorted ? 'is-sorted' : ''}" data-sort-col="${escapeHtml(col.sortField)}">
        <span class="th-inner">
          <span>${escapeHtml(t(col.labelKey))}</span>
          <span class="sort-ind">${arrow}</span>
        </span>
      </th>
    `;
  });
  thead.innerHTML = `<tr>${ths.join('')}</tr>`;
}

function renderSubjectBadgesHtml(subjects) {
  if (!subjects || !subjects.length) return '<span style="color:var(--muted);">-</span>';
  const chips = subjects.map((sub) => {
    const short = SUBJECT_SHORT[sub.name] || sub.name || '?';
    const lvl = sub.level ? ` ${sub.level}` : '';
    const inactive = sub.status !== 'current' ? 'is-inactive' : '';
    const kc = sub.worksheetType === 'Kumon Connect' ? '<span class="kc-badge">KC</span>' : '';
    return `<span class="subject-chip ${inactive}" title="${escapeHtml(`${subjectLabel(sub.name)} · ${statusLabel(sub.status)}`)}" >${escapeHtml(short)}${escapeHtml(lvl)}${kc}</span>`;
  });
  return `<div class="subj-badges-wrap">${chips.join('')}</div>`;
}

function renderTableBody() {
  const tbody = $('tableBody');
  if (!tbody) return;

  const total = state.filteredRows.length;
  if (total === 0) {
    const msg = state.students.length === 0 ? t('acs.noStudentsFound') : t('acs.noMatchingStudents');
    tbody.innerHTML = `<tr><td colspan="11" class="acs-empty-cell">${escapeHtml(msg)}</td></tr>`;
    return;
  }

  let pageRows;
  if (state.pageSize === 'all') {
    pageRows = state.filteredRows;
  } else {
    const start = (state.currentPage - 1) * state.pageSize;
    pageRows = state.filteredRows.slice(start, start + state.pageSize);
  }

  const isSubjectMode = state.viewMode === 'subjects';
  const frag = document.createDocumentFragment();

  pageRows.forEach((row) => {
    const tr = document.createElement('tr');
    tr.className = 'acs-row';
    tr.dataset.studentKey = row.uniqueKey;

    const nickHtml = row.nickname ? `<span class="cell-sub-nick">(${escapeHtml(row.nickname)})</span>` : '';
    const displayStatus = isSubjectMode ? row.subjectStatus : row.status;
    const statusClass = 'status-' + String(displayStatus || 'current').replace(/[^a-z0-9_-]/g, '');
    const centerPill = `<span class="center-pill ${row.centerColorClass}" title="${escapeHtml(row.centerName)}">${escapeHtml(row.centerName)}</span>`;
    const gradeHtml = row.grade ? `<span class="grade-badge">${escapeHtml(row.grade)}</span>` : '-';

    if (isSubjectMode) {
      const kc = row.worksheetType === 'Kumon Connect' ? '<span class="kc-badge">KC</span>' : '';
      const subjHtml = row.subjectName
        ? `<span class="subject-chip ${row.subjectStatus !== 'current' ? 'is-inactive' : ''}">${escapeHtml(subjectLabel(row.subjectName))}</span>${kc}`
        : '-';
      const levelHtml = row.level ? `<span class="level-badge">${escapeHtml(row.level)}</span>` : '-';

      tr.innerHTML = `
        <td data-label="${escapeHtml(t('acs.thCenter'))}">${centerPill}</td>
        <td data-label="${escapeHtml(t('acs.thNameAlpha'))}" class="cell-name">${escapeHtml(row.namePinyin || '-')}${nickHtml}</td>
        <td data-label="${escapeHtml(t('acs.thNameCn'))}">${escapeHtml(row.nameCn || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thStatus'))}"><span class="status-pill ${statusClass}">${escapeHtml(statusLabel(displayStatus))}</span></td>
        <td data-label="${escapeHtml(t('acs.thSubject'))}">${subjHtml}</td>
        <td data-label="${escapeHtml(t('acs.thLevel'))}">${levelHtml}</td>
        <td data-label="${escapeHtml(t('acs.thGrade'))}">${gradeHtml}</td>
        <td data-label="${escapeHtml(t('acs.thSchool'))}" class="cell-school" title="${escapeHtml(row.school)}">${escapeHtml(row.school || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thStudentId'))}">${escapeHtml(row.studentNumber || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thEnrolDate'))}">${escapeHtml(row.enrolDate || '-')}</td>
        <td class="cell-actions"><button type="button" class="row-view-btn" data-open-detail="${escapeHtml(row.uniqueKey)}">${escapeHtml(t('acs.thActions'))}</button></td>
      `;
    } else {
      tr.innerHTML = `
        <td data-label="${escapeHtml(t('acs.thCenter'))}">${centerPill}</td>
        <td data-label="${escapeHtml(t('acs.thNameAlpha'))}" class="cell-name">${escapeHtml(row.namePinyin || '-')}${nickHtml}</td>
        <td data-label="${escapeHtml(t('acs.thNameCn'))}">${escapeHtml(row.nameCn || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thStatus'))}"><span class="status-pill ${statusClass}">${escapeHtml(statusLabel(displayStatus))}</span></td>
        <td data-label="${escapeHtml(t('acs.thGrade'))}">${gradeHtml}</td>
        <td data-label="${escapeHtml(t('acs.thSchool'))}" class="cell-school" title="${escapeHtml(row.school)}">${escapeHtml(row.school || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thSubjects'))}">${renderSubjectBadgesHtml(row.subjects)}</td>
        <td data-label="${escapeHtml(t('acs.thStudentId'))}">${escapeHtml(row.studentNumber || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thDob'))}">${escapeHtml(row.birthday || '-')}</td>
        <td data-label="${escapeHtml(t('acs.thEnrolDate'))}">${escapeHtml(row.earliestEnrolDate || '-')}</td>
        <td class="cell-actions"><button type="button" class="row-view-btn" data-open-detail="${escapeHtml(row.uniqueKey)}">${escapeHtml(t('acs.thActions'))}</button></td>
      `;
    }

    frag.appendChild(tr);
  });

  tbody.innerHTML = '';
  tbody.appendChild(frag);
}

function getTotalPages() {
  if (state.pageSize === 'all') return 1;
  return Math.max(1, Math.ceil(state.filteredRows.length / state.pageSize));
}

function renderPagination() {
  const total = state.filteredRows.length;
  const totalPages = getTotalPages();
  const infoEl = $('paginationInfo');

  if (infoEl) {
    if (total === 0) {
      infoEl.textContent = t('acs.zeroItems');
    } else if (state.pageSize === 'all') {
      infoEl.textContent = t('acs.itemsOf', { start: 1, end: total, total });
    } else {
      const start = (state.currentPage - 1) * state.pageSize + 1;
      const end = Math.min(state.currentPage * state.pageSize, total);
      infoEl.textContent = t('acs.itemsOf', { start, end, total });
    }
  }

  $('firstPageBtn').disabled = state.currentPage <= 1;
  $('prevPageBtn').disabled = state.currentPage <= 1;
  $('nextPageBtn').disabled = state.currentPage >= totalPages;
  $('lastPageBtn').disabled = state.currentPage >= totalPages;

  const numWrap = $('paginationNumbers');
  if (!numWrap) return;
  numWrap.innerHTML = '';

  const maxBtns = 5;
  let startP = Math.max(1, state.currentPage - 2);
  let endP = Math.min(totalPages, startP + maxBtns - 1);
  if (endP - startP < maxBtns - 1) {
    startP = Math.max(1, endP - maxBtns + 1);
  }

  for (let p = startP; p <= endP; p++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pg-btn ${p === state.currentPage ? 'active' : ''}`;
    btn.textContent = String(p);
    btn.addEventListener('click', () => goToPage(p));
    numWrap.appendChild(btn);
  }
}

function goToPage(page) {
  const totalPages = getTotalPages();
  const clamped = Math.max(1, Math.min(totalPages, page));
  if (clamped === state.currentPage) return;
  state.currentPage = clamped;
  renderTableBody();
  renderPagination();
  const wrap = $('tableWrapper');
  if (wrap) wrap.scrollTop = 0;
}

/* ============================================================
   6. STUDENT QUICK-VIEW DETAIL MODAL
   ============================================================ */
function openStudentDetailModal(uniqueKey) {
  const st = state.students.find((x) => x.uniqueKey === uniqueKey);
  if (!st) return;
  state.detailStudentKey = uniqueKey;

  const titleEl = $('detailModalTitle');
  const subEl = $('detailModalSub');
  const bodyEl = $('detailModalBody');

  if (titleEl) {
    const displayName = [st.namePinyin, st.nameCn].filter(Boolean).join(' · ') || st.studentNumber || t('acs.detailTitle');
    titleEl.textContent = displayName;
  }
  if (subEl) {
    subEl.textContent = `${st.centerName} · ${st.studentNumber || '-'} · ${statusLabel(st.overallStatus)}`;
  }

  const item = (labelKey, val, fullSpan = false) => `
    <div class="acs-detail-item ${fullSpan ? 'full-span' : ''}">
      <span class="acs-detail-key">${escapeHtml(t(labelKey))}</span>
      <span class="acs-detail-val">${escapeHtml(val !== null && val !== undefined && String(val).trim() !== '' ? val : '-')}</span>
    </div>
  `;

  const subjectsHtml = st.subjects.length
    ? st.subjects.map((sub) => {
        const sc = 'status-' + String(sub.status || 'current').replace(/[^a-z0-9_-]/g, '');
        const kc = sub.worksheetType === 'Kumon Connect' ? '<span class="kc-badge">KC</span>' : '';
        return `
          <div class="acs-detail-subj-card">
            <div class="acs-detail-subj-top">
              <div>
                <strong>${escapeHtml(subjectLabel(sub.name))}</strong>${kc}
              </div>
              <span class="status-pill ${sc}">${escapeHtml(statusLabel(sub.status))}</span>
            </div>
            <div class="acs-detail-subj-meta">
              <span>${escapeHtml(t('acs.fieldStartLevel'))}: <strong>${escapeHtml(sub.startLevel || '-')}${sub.startWS ? ` (${sub.startWS})` : ''}</strong></span>
              <span>${escapeHtml(t('acs.fieldCurrentLevel'))}: <strong>${escapeHtml(sub.currentLevel || '-')}${sub.currentWS ? ` (${sub.currentWS})` : ''}</strong></span>
              <span>${escapeHtml(t('acs.fieldEnrolDate'))}: <strong>${escapeHtml(sub.enrolDate || '-')}</strong></span>
              <span>${escapeHtml(t('acs.fieldWorksheet'))}: <strong>${escapeHtml(sub.worksheetType || 'Paper')}</strong></span>
              ${sub.classSchedule ? `<span>${escapeHtml(t('acs.fieldSchedule'))}: <strong>${escapeHtml(sub.classSchedule)}</strong></span>` : ''}
            </div>
          </div>
        `;
      }).join('')
    : `<p class="acs-field-hint">${escapeHtml(t('acs.detailNoSubjects'))}</p>`;

  if (bodyEl) {
    bodyEl.innerHTML = `
      <div class="acs-detail-section">
        <h3>${escapeHtml(t('acs.detailBasicInfo'))}</h3>
        <div class="acs-detail-grid">
          ${item('acs.fieldCenter', st.centerName)}
          ${item('acs.fieldStudentNo', st.studentNumber)}
          ${item('acs.fieldKcNo', st.kcNo)}
          ${item('acs.fieldNamePinyin', st.namePinyin)}
          ${item('acs.fieldNameCn', st.nameCn)}
          ${item('acs.fieldNickname', st.nickname)}
          ${item('acs.fieldStatus', statusLabel(st.overallStatus))}
          ${item('acs.fieldGrade', st.grade)}
          ${item('acs.fieldSchool', st.school)}
          ${item('acs.fieldBirthday', st.birthday)}
          ${item('acs.fieldAge', st.age !== null ? String(st.age) : '')}
          ${item('acs.fieldGender', st.gender)}
          ${item('acs.fieldNationality', st.nationality)}
          ${item('acs.fieldPO', st.parentOrientation)}
          ${item('acs.fieldPODate', st.poDate)}
          ${item('acs.detailTeachers', st.teachersStr || t('acs.detailNoTeachers'), true)}
        </div>
      </div>

      <div class="acs-detail-section">
        <h3>${escapeHtml(t('acs.detailContactInfo'))}</h3>
        <div class="acs-detail-grid">
          ${item('acs.fieldEmail', st.email)}
          ${item('acs.fieldPhoneMom', st.phoneMom)}
          ${item('acs.fieldPhoneDad', st.phoneDad)}
          ${item('acs.fieldPhoneOwn', st.phoneOwn)}
          ${item('acs.fieldAddress', st.address, true)}
        </div>
      </div>

      <div class="acs-detail-section">
        <h3>${escapeHtml(t('acs.detailSubjectsInfo'))}</h3>
        ${subjectsHtml}
      </div>
    `;
  }

  $('studentDetailModal')?.classList.remove('hidden');
}

function closeStudentDetailModal() {
  $('studentDetailModal')?.classList.add('hidden');
  state.detailStudentKey = null;
}

function openCurrentStudentInForm() {
  const st = state.students.find((x) => x.uniqueKey === state.detailStudentKey);
  if (!st) return;
  try {
    sessionStorage.setItem('selectedCenter', st.centerId);
    sessionStorage.setItem('selectedCenterName', st.centerName);
    sessionStorage.setItem('kumonStudentSnapshot', JSON.stringify({
      id: st.id,
      ts: Date.now(),
      data: st.raw
    }));
  } catch (_) {}
  window.location.href = `student-form.html?id=${encodeURIComponent(st.id)}`;
}

/* ============================================================
   7. CUSTOMIZABLE EXCEL EXPORT MODAL & GENERATOR
   ============================================================ */
function populateExportModalStaticControls() {
  // Grade selects
  populateGradeSelect($('expGradeFrom'), 'acs.gradeAnyFrom');
  populateGradeSelect($('expGradeTo'), 'acs.gradeAnyTo');

  // Sort selects
  populateSortSelect($('expSort1Field'), 'centerName');
  populateSortSelect($('expSort2Field'), 'grade');
  populateSortSelect($('expSort3Field'), 'namePinyin');

  // Centers checklist
  const centersGrid = $('expCentersGrid');
  if (centersGrid) {
    const prevChecked = new Set(
      Array.from(centersGrid.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value)
    );
    const hasPrev = centersGrid.children.length > 0;
    centersGrid.innerHTML = state.centers.map((c) => {
      const checked = hasPrev ? prevChecked.has(c.id) : true;
      const disTag = c.isDisabled
        ? `<span class="acs-disabled-tag">${escapeHtml(t('acs.disabledCenterTag'))}</span>`
        : '';
      return `
        <label class="acs-check-card">
          <span class="acs-check-card-left">
            <input type="checkbox" value="${escapeHtml(c.id)}" ${checked ? 'checked' : ''}>
            <span title="${escapeHtml(c.name)}">${escapeHtml(c.name)}${disTag}</span>
          </span>
          <span class="acs-count-chip">${c.studentCount}</span>
        </label>
      `;
    }).join('');
  }

  // Nationality dropdown
  const natSel = $('expNationality');
  if (natSel) {
    const prev = natSel.value || 'all';
    natSel.innerHTML = `<option value="all">${escapeHtml(t('acs.allNationalities'))}</option>` +
      state.nationalities.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
    natSel.value = state.nationalities.includes(prev) ? prev : 'all';
  }

  // Teacher dropdown
  const teacherSel = $('expTeacher');
  if (teacherSel) {
    const prev = teacherSel.value || 'all';
    teacherSel.innerHTML = `<option value="all">${escapeHtml(t('acs.allTeachers'))}</option>` +
      state.teachersList.map((tr) => `<option value="${escapeHtml(tr.uid)}">${escapeHtml(tr.name)}</option>`).join('');
    teacherSel.value = state.teachersList.some((tr) => tr.uid === prev) ? prev : 'all';
  }

  renderExportSchoolsChecklist();
  renderExportColumnsGrid();
}

function renderExportSchoolsChecklist() {
  const wrap = $('expSchoolsList');
  if (!wrap) return;
  const q = String($('expSchoolSearch')?.value || '').trim().toLowerCase();
  const visible = state.schools.filter((sc) => !q || sc.name.toLowerCase().includes(q));

  wrap.innerHTML = visible.map((sc) => {
    const checked = state.exportSelectedSchools === null || state.exportSelectedSchools.has(sc.name);
    return `
      <label class="acs-check-card">
        <span class="acs-check-card-left">
          <input type="checkbox" data-exp-school="${escapeHtml(sc.name)}" ${checked ? 'checked' : ''}>
          <span title="${escapeHtml(sc.name)}">${escapeHtml(sc.name)}</span>
        </span>
        <span class="acs-count-chip">${sc.count}</span>
      </label>
    `;
  }).join('');

  updateExportSchoolsBadge();
}

function updateExportSchoolsBadge() {
  const badge = $('expSchoolsCountBadge');
  if (!badge) return;
  if (state.exportSelectedSchools === null || state.exportSelectedSchools.size === state.schools.length) {
    badge.textContent = t('acs.expAllSchoolsSelected');
  } else {
    badge.textContent = t('acs.expSelectedSchoolsCount', { count: state.exportSelectedSchools.size });
  }
}

function renderExportColumnsGrid() {
  const mode = $('expRowMode')?.value || 'student';
  const block = $('expColumnsBlock');
  const note = $('expFullDbNote');
  const grid = $('expColumnsGrid');

  if (mode === 'fulldb') {
    block?.classList.add('hidden');
    note?.classList.remove('hidden');
    return;
  }

  block?.classList.remove('hidden');
  note?.classList.add('hidden');
  if (!grid) return;

  const colDefs = mode === 'subject' ? EXPORT_COLUMNS_SUBJECT : EXPORT_COLUMNS_STUDENT;
  const selectedSet = state.exportSelectedCols[mode];

  grid.innerHTML = colDefs.map((col) => {
    const checked = selectedSet.has(col.id);
    return `
      <label class="acs-check-card">
        <span class="acs-check-card-left">
          <input type="checkbox" data-exp-col="${escapeHtml(col.id)}" ${checked ? 'checked' : ''}>
          <span>${escapeHtml(t(col.labelKey))}</span>
        </span>
      </label>
    `;
  }).join('');
}

function readExportConfig() {
  const centerIds = new Set(
    Array.from(document.querySelectorAll('#expCentersGrid input[type="checkbox"]:checked')).map((el) => el.value)
  );
  const statuses = new Set(
    Array.from(document.querySelectorAll('#expStatusesGrid input[type="checkbox"]:checked')).map((el) => el.value)
  );
  const subjects = new Set(
    Array.from(document.querySelectorAll('#expSubjectsGrid input[type="checkbox"]:checked')).map((el) => el.value)
  );
  const allSubjectsChecked = subjects.size === ALL_SUBJECTS.length;

  const gradeFrom = $('expGradeFrom')?.value || '';
  const gradeTo = $('expGradeTo')?.value || '';
  const includeOtherGrades = $('expIncludeOtherGrades')?.checked === true;

  const worksheet = $('expWorksheet')?.value || 'all';
  const gender = $('expGender')?.value || 'all';
  const nationality = $('expNationality')?.value || 'all';
  const teacherUid = $('expTeacher')?.value || 'all';
  const po = $('expPO')?.value || 'all';
  const enrolFrom = $('expEnrolFrom')?.value || '';
  const enrolTo = $('expEnrolTo')?.value || '';
  const dobFrom = $('expDobFrom')?.value || '';
  const dobTo = $('expDobTo')?.value || '';

  const sortRules = [
    { field: $('expSort1Field')?.value || '', dir: $('expSort1Dir')?.value || 'asc' },
    { field: $('expSort2Field')?.value || '', dir: $('expSort2Dir')?.value || 'asc' },
    { field: $('expSort3Field')?.value || '', dir: $('expSort3Dir')?.value || 'asc' }
  ];

  const rowMode = $('expRowMode')?.value || 'student';
  const sheetSplit = $('expSheetSplit')?.value || 'single';
  const fileName = String($('expFileName')?.value || '').trim();

  return {
    centerIds,
    statuses,
    subjects,
    allSubjectsChecked,
    gradeFrom,
    gradeTo,
    includeOtherGrades,
    schools: state.exportSelectedSchools,
    worksheet,
    gender,
    nationality,
    teacherUid,
    po,
    enrolFrom,
    enrolTo,
    dobFrom,
    dobTo,
    sortRules,
    rowMode,
    sheetSplit,
    fileName
  };
}

function studentMatchesCommonExportFilters(st, cfg) {
  if (!cfg.centerIds.has(st.centerId)) return false;

  if (!matchesGradeRange(st.grade, cfg.gradeFrom, cfg.gradeTo, cfg.includeOtherGrades)) {
    return false;
  }

  if (cfg.schools !== null) {
    if (cfg.schools.size === 0) return false;
    if (!cfg.schools.has(st.school)) return false;
  }

  if (cfg.gender !== 'all' && st.gender.toLowerCase() !== cfg.gender.toLowerCase()) return false;
  if (cfg.nationality !== 'all' && st.nationality !== cfg.nationality) return false;
  if (cfg.teacherUid !== 'all' && !st.teacherUids.has(cfg.teacherUid)) return false;

  if (cfg.po !== 'all') {
    if (cfg.po === 'unset') {
      if (st.parentOrientation) return false;
    } else if (st.parentOrientation.toLowerCase() !== cfg.po.toLowerCase()) {
      return false;
    }
  }

  if (cfg.dobFrom && (!st.birthday || st.birthday < cfg.dobFrom)) return false;
  if (cfg.dobTo && (!st.birthday || st.birthday > cfg.dobTo)) return false;

  return true;
}

function computeExportDataset(cfg) {
  if (cfg.centerIds.size === 0 || cfg.statuses.size === 0) {
    return { uniqueStudents: 0, rows: [] };
  }

  if (cfg.rowMode === 'subject') {
    const matchedRows = [];
    const studentKeys = new Set();

    state.subjectRows.forEach((row) => {
      if (!studentMatchesCommonExportFilters(row, cfg)) return;
      if (!cfg.statuses.has(row.subjectStatus)) return;
      if (!cfg.allSubjectsChecked) {
        if (!row.subjectName || !cfg.subjects.has(row.subjectName)) return;
      }
      if (cfg.worksheet !== 'all' && row.worksheetType !== cfg.worksheet) return;
      if (cfg.enrolFrom && (!row.enrolDate || row.enrolDate < cfg.enrolFrom)) return;
      if (cfg.enrolTo && (!row.enrolDate || row.enrolDate > cfg.enrolTo)) return;

      matchedRows.push(row);
      studentKeys.add(row.uniqueKey);
    });

    return {
      uniqueStudents: studentKeys.size,
      rows: applyMultiSort(matchedRows, cfg.sortRules)
    };
  }

  // 'student' or 'fulldb' mode (one row per student)
  const matchedStudents = state.students.filter((st) => {
    if (!studentMatchesCommonExportFilters(st, cfg)) return false;
    if (!cfg.statuses.has(st.status)) return false;

    if (!cfg.allSubjectsChecked) {
      if (cfg.subjects.size === 0) return false;
      const hasSubj = st.subjects.some((sub) => cfg.subjects.has(sub.name));
      if (!hasSubj) return false;
    }

    if (cfg.worksheet !== 'all' && !st.worksheetSet.has(cfg.worksheet)) return false;

    if (cfg.enrolFrom || cfg.enrolTo) {
      const dates = st.subjects.map((sub) => sub.enrolDate).filter(Boolean);
      const anyInRange = dates.some((d) => {
        if (cfg.enrolFrom && d < cfg.enrolFrom) return false;
        if (cfg.enrolTo && d > cfg.enrolTo) return false;
        return true;
      });
      if (!anyInRange) return false;
    }

    return true;
  });

  const sorted = applyMultiSort(matchedStudents, cfg.sortRules);
  return {
    uniqueStudents: sorted.length,
    rows: sorted
  };
}

function buildDefaultExportFilename(cfg) {
  const parts = ['Kumon'];
  if (cfg.centerIds.size === 1) {
    const cid = Array.from(cfg.centerIds)[0];
    const cname = state.centersById.get(cid)?.name || cid;
    parts.push(cname.replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, '_').replace(/^_|_$/g, ''));
  } else {
    parts.push('AllCenters');
  }
  if (cfg.gradeFrom || cfg.gradeTo) {
    parts.push(`Grade_${cfg.gradeFrom || 'K0'}_to_${cfg.gradeTo || 'OverF6'}`.replace(/\s+/g, ''));
  }
  if (cfg.statuses.size === 1) {
    parts.push(Array.from(cfg.statuses)[0]);
  }
  parts.push(formatTodayIso());
  return parts.filter(Boolean).join('_');
}

function updateExportPreview() {
  const cfg = readExportConfig();

  // Show helpful swap note if gradeFrom > gradeTo
  const swapNote = $('expGradeSwapNote');
  if (swapNote) {
    const swapped = Boolean(cfg.gradeFrom && cfg.gradeTo && gradeRank(cfg.gradeFrom) > gradeRank(cfg.gradeTo));
    swapNote.classList.toggle('hidden', !swapped);
  }

  const { uniqueStudents, rows } = computeExportDataset(cfg);
  const pill = $('exportPreviewPill');
  const footerNote = $('exportFooterNote');
  const dlBtn = $('downloadExcelBtn');

  const isZero = rows.length === 0;
  const text = isZero
    ? t('acs.exportPreviewZero')
    : t('acs.exportPreviewCount', {
        students: uniqueStudents.toLocaleString(),
        rows: rows.length.toLocaleString()
      });

  if (pill) {
    pill.textContent = text;
    pill.classList.toggle('is-zero', isZero);
  }
  if (footerNote) {
    footerNote.textContent = text;
  }

  const hasColumns = cfg.rowMode === 'fulldb' || state.exportSelectedCols[cfg.rowMode].size > 0;
  if (dlBtn) {
    dlBtn.disabled = isZero || !hasColumns;
  }

  if (!state.exportFilenameEdited && $('expFileName')) {
    $('expFileName').value = buildDefaultExportFilename(cfg);
  }
}

function syncExportModalFromTable() {
  const f = state.filters;

  // Centers
  document.querySelectorAll('#expCentersGrid input[type="checkbox"]').forEach((cb) => {
    cb.checked = f.center === 'all' ? true : cb.value === f.center;
  });

  // Status
  document.querySelectorAll('#expStatusesGrid input[type="checkbox"]').forEach((cb) => {
    cb.checked = f.status === 'all' ? true : cb.value === f.status;
  });

  // Grade range
  if ($('expGradeFrom')) $('expGradeFrom').value = f.gradeFrom || '';
  if ($('expGradeTo')) $('expGradeTo').value = f.gradeTo || '';
  if ($('expIncludeOtherGrades')) $('expIncludeOtherGrades').checked = !(f.gradeFrom || f.gradeTo);

  // Subjects
  document.querySelectorAll('#expSubjectsGrid input[type="checkbox"]').forEach((cb) => {
    cb.checked = f.subject === 'all' ? true : cb.value === f.subject;
  });

  // School
  state.exportSelectedSchools = f.school === 'all' ? null : new Set([f.school]);
  if ($('expSchoolSearch')) $('expSchoolSearch').value = '';
  renderExportSchoolsChecklist();

  // Worksheet & extra filters
  if ($('expWorksheet')) $('expWorksheet').value = f.worksheet || 'all';
  if ($('expGender')) $('expGender').value = 'all';
  if ($('expNationality')) $('expNationality').value = 'all';
  if ($('expTeacher')) $('expTeacher').value = 'all';
  if ($('expPO')) $('expPO').value = 'all';
  if ($('expEnrolFrom')) $('expEnrolFrom').value = '';
  if ($('expEnrolTo')) $('expEnrolTo').value = '';
  if ($('expDobFrom')) $('expDobFrom').value = '';
  if ($('expDobTo')) $('expDobTo').value = '';

  // Sort
  if ($('expSort1Field')) $('expSort1Field').value = state.sort[0].field;
  if ($('expSort1Dir')) $('expSort1Dir').value = state.sort[0].dir;
  if ($('expSort2Field')) $('expSort2Field').value = state.sort[1].field;
  if ($('expSort2Dir')) $('expSort2Dir').value = state.sort[1].dir;
  if ($('expSort3Field')) $('expSort3Field').value = state.sort[2].field;
  if ($('expSort3Dir')) $('expSort3Dir').value = state.sort[2].dir;

  // Row mode matches current table view
  if ($('expRowMode')) {
    $('expRowMode').value = state.viewMode === 'subjects' ? 'subject' : 'student';
  }
  state.exportFilenameEdited = false;
  renderExportColumnsGrid();
  updateExportPreview();
}

function resetExportModalDefaults() {
  document.querySelectorAll('#expCentersGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });
  document.querySelectorAll('#expStatusesGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });
  document.querySelectorAll('#expSubjectsGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });

  if ($('expGradeFrom')) $('expGradeFrom').value = '';
  if ($('expGradeTo')) $('expGradeTo').value = '';
  if ($('expIncludeOtherGrades')) $('expIncludeOtherGrades').checked = true;

  state.exportSelectedSchools = null;
  if ($('expSchoolSearch')) $('expSchoolSearch').value = '';
  renderExportSchoolsChecklist();

  if ($('expWorksheet')) $('expWorksheet').value = 'all';
  if ($('expGender')) $('expGender').value = 'all';
  if ($('expNationality')) $('expNationality').value = 'all';
  if ($('expTeacher')) $('expTeacher').value = 'all';
  if ($('expPO')) $('expPO').value = 'all';
  if ($('expEnrolFrom')) $('expEnrolFrom').value = '';
  if ($('expEnrolTo')) $('expEnrolTo').value = '';
  if ($('expDobFrom')) $('expDobFrom').value = '';
  if ($('expDobTo')) $('expDobTo').value = '';

  if ($('expSort1Field')) $('expSort1Field').value = 'centerName';
  if ($('expSort1Dir')) $('expSort1Dir').value = 'asc';
  if ($('expSort2Field')) $('expSort2Field').value = 'grade';
  if ($('expSort2Dir')) $('expSort2Dir').value = 'asc';
  if ($('expSort3Field')) $('expSort3Field').value = 'namePinyin';
  if ($('expSort3Dir')) $('expSort3Dir').value = 'asc';

  if ($('expRowMode')) $('expRowMode').value = 'student';
  if ($('expSheetSplit')) $('expSheetSplit').value = 'single';

  state.exportSelectedCols.student = new Set(EXPORT_COLUMNS_STUDENT.filter((c) => c.defaultOn).map((c) => c.id));
  state.exportSelectedCols.subject = new Set(EXPORT_COLUMNS_SUBJECT.filter((c) => c.defaultOn).map((c) => c.id));
  state.exportFilenameEdited = false;

  renderExportColumnsGrid();
  updateExportPreview();
}

function openExportModal() {
  populateExportModalStaticControls();
  if (!state.exportModalOpenedOnce) {
    state.exportModalOpenedOnce = true;
    syncExportModalFromTable();
  } else {
    updateExportPreview();
  }
  $('exportModal')?.classList.remove('hidden');
}

function closeExportModal() {
  $('exportModal')?.classList.add('hidden');
}

/* --- Excel Row Builders & Sheet Utilities --- */
function getExportCellValue(row, colId, mode) {
  switch (colId) {
    case 'centerName': return row.centerName || '';
    case 'studentNumber': return row.studentNumber || '';
    case 'kcNo': return row.kcNo || '';
    case 'namePinyin': return row.namePinyin || '';
    case 'nameCn': return row.nameCn || '';
    case 'nickname': return row.nickname || '';
    case 'overallStatus': return row.overallStatus || '';
    case 'subjectStatus': return row.subjectStatus ? (row.subjectStatus.charAt(0).toUpperCase() + row.subjectStatus.slice(1)) : '';
    case 'grade': return row.grade || '';
    case 'school': return row.school || '';
    case 'subjectName': return row.subjectName || '';
    case 'subjectsSummary': return row.subjectsSummary || '';
    case 'startLevel': return row.startLevel || '';
    case 'currentLevel': return row.currentLevel || row.level || '';
    case 'enrolDate': return row.enrolDate || '';
    case 'earliestEnrolDate': return row.earliestEnrolDate || '';
    case 'classSchedule': return row.classSchedule || '';
    case 'worksheetType': return row.worksheetType || '';
    case 'worksheetTypes': return row.worksheetTypesStr || '';
    case 'teachers': return row.teachersStr || '';
    case 'birthday': return row.birthday || '';
    case 'age': return row.age !== null && row.age !== undefined ? row.age : '';
    case 'gender': return row.gender || '';
    case 'nationality': return row.nationality || '';
    case 'parentOrientation': return row.parentOrientation || '';
    case 'poDate': return row.poDate || '';
    case 'email': return row.email || '';
    case 'phoneMom': return row.phoneMom || '';
    case 'phoneDad': return row.phoneDad || '';
    case 'phoneOwn': return row.phoneOwn || '';
    case 'address': return row.address || '';
    default: return mode ? '' : '';
  }
}

function buildFullDbExportRow(st) {
  const getSubj = (name) => st.subjects.find((sub) => sub.name === name) || {};
  const math = getSubj('Math');
  const eng = getSubj('English ERP');
  const efl = getSubj('English EFL');
  const chi = getSubj('Chinese (Trad)');
  const chiSimp = getSubj('Chinese (Simp)');

  return {
    'Center': st.centerName || '',
    'StudentNo': st.studentNumber || '',
    'KC No': st.kcNo || '',
    'Chinese Name (Alphabet)': st.namePinyin || '',
    'Chinese Name': st.nameCn || '',
    'Nickname': st.nickname || '',
    'SchoolGrade': st.grade || '',
    'SchoolName': st.school || '',
    'DateOfBirth': st.birthday || '',
    'Age': st.age !== null ? st.age : '',
    'Gender': st.gender || '',
    'Nationality': st.nationality || '',
    'Email': st.email || '',
    'Phone (Emergency_M)': st.phoneMom || '',
    'Phone (Emergency_D)': st.phoneDad || '',
    'Phone (Emergency_Self)': st.phoneOwn || '',
    'Ship Address': st.address || '',
    'Parent Orientation': st.parentOrientation || '',
    'Orientation Date': st.poDate || '',
    'Overall Status': st.overallStatus || '',
    'Teachers': st.teachersStr || '',
    'Maths': math.name ? '1' : '',
    'MStatus': math.status || '',
    'MStarting': math.startLevel || '',
    'MStartingNo': math.startWS ?? '',
    'MEnrollmentDate': math.enrolDate || '',
    'MClassDay': math.timeslots?.[0]?.day || '',
    'MClassTime': math.timeslots?.[0]?.time || '',
    'MClassDay2': math.timeslots?.[1]?.day || '',
    'MClassTime2': math.timeslots?.[1]?.time || '',
    'CurrentMath': math.currentLevel || '',
    'MathNo': math.currentWS ?? '',
    'MWorksheetType': math.name ? (math.worksheetType || 'Paper') : '',
    'English': eng.name ? '1' : '',
    'EStatus': eng.status || '',
    'EStarting': eng.startLevel || '',
    'EStartingNo': eng.startWS ?? '',
    'EEnrollmentDate': eng.enrolDate || '',
    'EClassDay': eng.timeslots?.[0]?.day || '',
    'EClassTime': eng.timeslots?.[0]?.time || '',
    'EClassDay2': eng.timeslots?.[1]?.day || '',
    'EClassTime2': eng.timeslots?.[1]?.time || '',
    'CurrentEng': eng.currentLevel || '',
    'EngNo': eng.currentWS ?? '',
    'EWorksheetType': eng.name ? (eng.worksheetType || 'Paper') : '',
    'EFL': efl.name ? '1' : '',
    'EFLStatus': efl.status || '',
    'EFLStarting': efl.startLevel || '',
    'EFLStartingNo': efl.startWS ?? '',
    'EFLEnrollmentDate': efl.enrolDate || '',
    'EFLClassDay': efl.timeslots?.[0]?.day || '',
    'EFLClassTime': efl.timeslots?.[0]?.time || '',
    'EFLClassDay2': efl.timeslots?.[1]?.day || '',
    'EFLClassTime2': efl.timeslots?.[1]?.time || '',
    'CurrentEFL': efl.currentLevel || '',
    'EFLNo': efl.currentWS ?? '',
    'EFLWorksheetType': efl.name ? (efl.worksheetType || 'Paper') : '',
    'Chinese': chi.name ? '1' : '',
    'CStatus': chi.status || '',
    'CStarting': chi.startLevel || '',
    'CStartingNo': chi.startWS ?? '',
    'CEnrollmentDate': chi.enrolDate || '',
    'CClassDay': chi.timeslots?.[0]?.day || '',
    'CClassTime': chi.timeslots?.[0]?.time || '',
    'CClassDay2': chi.timeslots?.[1]?.day || '',
    'CClassTime2': chi.timeslots?.[1]?.time || '',
    'CurrentChinese': chi.currentLevel || '',
    'ChiNo': chi.currentWS ?? '',
    'CWorksheetType': chi.name ? (chi.worksheetType || 'Paper') : '',
    'Chinese (Simp)': chiSimp.name ? '1' : '',
    'CSStatus': chiSimp.status || '',
    'CSStarting': chiSimp.startLevel || '',
    'CSStartingNo': chiSimp.startWS ?? '',
    'CSEnrollmentDate': chiSimp.enrolDate || '',
    'CSClassDay': chiSimp.timeslots?.[0]?.day || '',
    'CSClassTime': chiSimp.timeslots?.[0]?.time || '',
    'CSClassDay2': chiSimp.timeslots?.[1]?.day || '',
    'CSClassTime2': chiSimp.timeslots?.[1]?.time || '',
    'CurrentChineseSimp': chiSimp.currentLevel || '',
    'ChiSimpNo': chiSimp.currentWS ?? '',
    'CSWorksheetType': chiSimp.name ? (chiSimp.worksheetType || 'Paper') : ''
  };
}

function buildExportObjects(rows, cfg) {
  if (cfg.rowMode === 'fulldb') {
    return rows.map((st) => buildFullDbExportRow(st));
  }

  const colDefs = cfg.rowMode === 'subject' ? EXPORT_COLUMNS_SUBJECT : EXPORT_COLUMNS_STUDENT;
  const activeCols = colDefs.filter((c) => state.exportSelectedCols[cfg.rowMode].has(c.id));
  const headers = activeCols.map((c) => ({ id: c.id, label: t(c.labelKey) }));

  return rows.map((row) => {
    const obj = {};
    headers.forEach((h) => {
      obj[h.label] = getExportCellValue(row, h.id, cfg.rowMode);
    });
    return obj;
  });
}

function displayWidth(str) {
  const s = String(str ?? '');
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    // Double-width for CJK characters so Chinese text fits cleanly in Excel
    w += code > 0x2e80 ? 2 : 1;
  }
  return w;
}

function createStyledSheet(objects) {
  const ws = XLSX.utils.json_to_sheet(objects);
  if (!objects.length) return ws;

  const keys = Object.keys(objects[0]);
  const cols = keys.map((k) => {
    let maxW = displayWidth(k) + 3;
    const sampleLimit = Math.min(objects.length, 400);
    for (let i = 0; i < sampleLimit; i++) {
      const w = displayWidth(objects[i][k]);
      if (w > maxW) maxW = w;
    }
    return { wch: Math.min(48, Math.max(10, maxW + 2)) };
  });
  ws['!cols'] = cols;
  if (ws['!ref']) {
    ws['!autofilter'] = { ref: ws['!ref'] };
  }
  return ws;
}

function makeUniqueSheetName(rawName, usedLowerSet) {
  const cleaned = String(rawName || 'Sheet')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Sheet';

  let base = cleaned.slice(0, 31).trim() || 'Sheet';
  let candidate = base;
  let n = 2;
  while (usedLowerSet.has(candidate.toLowerCase())) {
    const suffix = ` (${n})`;
    candidate = base.slice(0, 31 - suffix.length).trim() + suffix;
    n++;
  }
  usedLowerSet.add(candidate.toLowerCase());
  return candidate;
}

function buildSummaryObjects(groups) {
  const summaryRows = [];
  let grandUnique = new Set();
  let grandRows = 0;
  const grandCounts = { current: 0, inquiry: 0, pause: 0, drop: 0, completer: 0 };

  groups.forEach(({ label, rows }) => {
    const uniqueInGroup = new Map();
    rows.forEach((r) => {
      uniqueInGroup.set(r.uniqueKey, r);
      grandUnique.add(r.uniqueKey);
    });
    const counts = { current: 0, inquiry: 0, pause: 0, drop: 0, completer: 0 };
    uniqueInGroup.forEach((st) => {
      const k = String(st.overallStatus || '').toLowerCase();
      if (counts[k] !== undefined) counts[k]++;
    });
    grandRows += rows.length;
    summaryRows.push({
      [t('acs.expSummaryGroup')]: label,
      [t('acs.expSummaryUniqueStudents')]: uniqueInGroup.size,
      [t('acs.expSummaryRows')]: rows.length,
      [t('acs.expSummaryCurrent')]: counts.current,
      [t('acs.expSummaryInquiry')]: counts.inquiry,
      [t('acs.expSummaryPause')]: counts.pause,
      [t('acs.expSummaryDrop')]: counts.drop,
      [t('acs.expSummaryCompleter')]: counts.completer
    });
  });

  // Compute exact unique totals across grandUnique
  state.students.forEach((st) => {
    if (!grandUnique.has(st.uniqueKey)) return;
    const k = String(st.overallStatus || '').toLowerCase();
    if (grandCounts[k] !== undefined) grandCounts[k]++;
  });

  summaryRows.push({
    [t('acs.expSummaryGroup')]: t('acs.expSummaryTotal'),
    [t('acs.expSummaryUniqueStudents')]: grandUnique.size,
    [t('acs.expSummaryRows')]: grandRows,
    [t('acs.expSummaryCurrent')]: grandCounts.current,
    [t('acs.expSummaryInquiry')]: grandCounts.inquiry,
    [t('acs.expSummaryPause')]: grandCounts.pause,
    [t('acs.expSummaryDrop')]: grandCounts.drop,
    [t('acs.expSummaryCompleter')]: grandCounts.completer
  });

  return summaryRows;
}

function executeExcelExport() {
  if (typeof XLSX === 'undefined') {
    showToast(t('acs.expErrorNoXlsx'), 'warning');
    return;
  }

  const cfg = readExportConfig();
  if (cfg.centerIds.size === 0) {
    showToast(t('acs.expErrorNoCenter'), 'warning');
    return;
  }
  if (cfg.rowMode !== 'fulldb' && state.exportSelectedCols[cfg.rowMode].size === 0) {
    showToast(t('acs.expErrorNoColumns'), 'warning');
    return;
  }

  const { uniqueStudents, rows } = computeExportDataset(cfg);
  if (rows.length === 0) {
    showToast(t('acs.expErrorNoMatch'), 'warning');
    return;
  }

  const dlBtn = $('downloadExcelBtn');
  const dlLabel = $('downloadExcelBtnLabel');
  if (dlBtn) dlBtn.disabled = true;
  if (dlLabel) dlLabel.textContent = t('acs.expExporting');

  try {
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();
    let sheetCount = 0;

    if (cfg.sheetSplit === 'single') {
      const objects = buildExportObjects(rows, cfg);
      const ws = createStyledSheet(objects);
      XLSX.utils.book_append_sheet(wb, ws, makeUniqueSheetName('Students', usedNames));
      sheetCount = 1;
    } else {
      const groupMap = new Map();
      rows.forEach((r) => {
        let key;
        if (cfg.sheetSplit === 'center') {
          key = r.centerName || r.centerId;
        } else if (cfg.sheetSplit === 'grade') {
          key = r.grade ? `Grade ${r.grade}` : t('acs.ungraded');
        } else {
          const stKey = cfg.rowMode === 'subject' ? r.subjectStatus : r.status;
          key = statusLabel(stKey);
        }
        if (!groupMap.has(key)) groupMap.set(key, []);
        groupMap.get(key).push(r);
      });

      const groups = Array.from(groupMap.entries()).map(([label, grpRows]) => ({ label, rows: grpRows }));

      if (cfg.sheetSplit === 'grade') {
        groups.sort((a, b) => {
          const gA = a.rows[0]?.grade || '';
          const gB = b.rows[0]?.grade || '';
          const rA = gradeRank(gA);
          const rB = gradeRank(gB);
          if (rA !== -1 && rB !== -1) return rA - rB;
          if (rA !== -1) return -1;
          if (rB !== -1) return 1;
          return a.label.localeCompare(b.label);
        });
      } else if (cfg.sheetSplit === 'status') {
        groups.sort((a, b) => {
          const kA = cfg.rowMode === 'subject' ? a.rows[0]?.subjectStatus : a.rows[0]?.status;
          const kB = cfg.rowMode === 'subject' ? b.rows[0]?.subjectStatus : b.rows[0]?.status;
          return (STATUS_ORDER[kA] ?? 99) - (STATUS_ORDER[kB] ?? 99);
        });
      } else {
        groups.sort((a, b) => a.label.localeCompare(b.label));
      }

      // First tab: Summary
      const summaryWs = createStyledSheet(buildSummaryObjects(groups));
      XLSX.utils.book_append_sheet(wb, summaryWs, makeUniqueSheetName(t('acs.expSummarySheetName'), usedNames));
      sheetCount++;

      // Individual tabs
      groups.forEach(({ label, rows: grpRows }) => {
        const objects = buildExportObjects(grpRows, cfg);
        const ws = createStyledSheet(objects);
        XLSX.utils.book_append_sheet(wb, ws, makeUniqueSheetName(label, usedNames));
        sheetCount++;
      });
    }

    let safeFile = (cfg.fileName || buildDefaultExportFilename(cfg))
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\.xlsx$/i, '')
      .trim() || `Kumon_AllCenters_${formatTodayIso()}`;

    XLSX.writeFile(wb, `${safeFile}.xlsx`);

    window.trackActivity?.('export_all_center_students', {
      centersCount: cfg.centerIds.size,
      uniqueStudents,
      exportedRows: rows.length,
      rowMode: cfg.rowMode,
      sheetSplit: cfg.sheetSplit,
      gradeFrom: cfg.gradeFrom || 'any',
      gradeTo: cfg.gradeTo || 'any'
    });

    showToast(t('acs.expSuccessToast', { rows: rows.length.toLocaleString(), sheets: sheetCount }), 'success');
    closeExportModal();
  } catch (err) {
    console.error('Excel export failed:', err);
    showToast(err?.message || 'Excel export failed', 'error');
  } finally {
    if (dlBtn) dlBtn.disabled = false;
    if (dlLabel) dlLabel.textContent = t('acs.expDownloadBtn');
  }
}

/* ============================================================
   8. EVENT BINDING
   ============================================================ */
function bindEvents() {
  // Header buttons
  $('refreshBtn')?.addEventListener('click', () => loadAllCentersStudentData(true));
  $('openExportModalBtn')?.addEventListener('click', openExportModal);

  // KPI quick-status filter clicks
  document.querySelectorAll('.acs-kpi[data-kpi-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.kpiStatus;
      state.filters.status = state.filters.status === target && target !== 'all' ? 'all' : target;
      if ($('filterStatus')) $('filterStatus').value = state.filters.status;
      applyFiltersAndRender();
    });
  });

  // View mode switch (Students vs By Subject)
  document.querySelectorAll('.acs-view-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.view;
      if (!next || next === state.viewMode) return;
      state.viewMode = next;
      document.querySelectorAll('.acs-view-btn').forEach((b) => {
        const active = b.dataset.view === next;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      applyFiltersAndRender();
    });
  });

  // Mobile filters panel toggle
  $('toggleFiltersBtn')?.addEventListener('click', () => {
    $('filtersPanel')?.classList.toggle('is-open');
  });

  // Search input with Chinese IME composition support
  let isComposing = false;
  const searchInput = $('searchInput');
  if (searchInput) {
    searchInput.addEventListener('compositionstart', () => { isComposing = true; });
    searchInput.addEventListener('compositionend', (e) => {
      isComposing = false;
      state.filters.search = e.target.value;
      applyFiltersAndRender();
    });
    searchInput.addEventListener('input', (e) => {
      if (isComposing) return;
      state.filters.search = e.target.value;
      applyFiltersAndRender();
    });
  }

  // Filter dropdowns
  const bindFilter = (id, key) => {
    $(id)?.addEventListener('change', (e) => {
      state.filters[key] = e.target.value;
      applyFiltersAndRender();
    });
  };
  bindFilter('filterCenter', 'center');
  bindFilter('filterStatus', 'status');
  bindFilter('filterSubject', 'subject');
  bindFilter('filterGradeFrom', 'gradeFrom');
  bindFilter('filterGradeTo', 'gradeTo');
  bindFilter('filterSchool', 'school');
  bindFilter('filterWorksheet', 'worksheet');

  // Sort dropdowns
  [0, 1, 2].forEach((idx) => {
    const n = idx + 1;
    $(`sort${n}Field`)?.addEventListener('change', (e) => {
      state.sort[idx].field = e.target.value;
      applyFiltersAndRender();
    });
    $(`sort${n}Dir`)?.addEventListener('change', (e) => {
      state.sort[idx].dir = e.target.value;
      applyFiltersAndRender();
    });
  });

  // Reset all main filters & sort
  $('resetFiltersBtn')?.addEventListener('click', () => {
    state.filters = {
      search: '',
      center: 'all',
      status: 'all',
      subject: 'all',
      gradeFrom: '',
      gradeTo: '',
      school: 'all',
      worksheet: 'all'
    };
    state.sort = [
      { field: 'centerName', dir: 'asc' },
      { field: 'grade', dir: 'asc' },
      { field: 'namePinyin', dir: 'asc' }
    ];
    if ($('searchInput')) $('searchInput').value = '';
    if ($('filterCenter')) $('filterCenter').value = 'all';
    if ($('filterStatus')) $('filterStatus').value = 'all';
    if ($('filterSubject')) $('filterSubject').value = 'all';
    if ($('filterGradeFrom')) $('filterGradeFrom').value = '';
    if ($('filterGradeTo')) $('filterGradeTo').value = '';
    if ($('filterSchool')) $('filterSchool').value = 'all';
    if ($('filterWorksheet')) $('filterWorksheet').value = 'all';
    if ($('sort1Field')) $('sort1Field').value = 'centerName';
    if ($('sort1Dir')) $('sort1Dir').value = 'asc';
    if ($('sort2Field')) $('sort2Field').value = 'grade';
    if ($('sort2Dir')) $('sort2Dir').value = 'asc';
    if ($('sort3Field')) $('sort3Field').value = 'namePinyin';
    if ($('sort3Dir')) $('sort3Dir').value = 'asc';
    applyFiltersAndRender();
  });

  // Clickable table header sorting
  $('tableHead')?.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort-col]');
    if (!th) return;
    const field = th.dataset.sortCol;
    if (!field) return;

    if (state.sort[0].field === field) {
      state.sort[0].dir = state.sort[0].dir === 'asc' ? 'desc' : 'asc';
    } else {
      const prevPrimary = { ...state.sort[0] };
      state.sort[0] = { field, dir: 'asc' };
      if (prevPrimary.field && prevPrimary.field !== field) {
        if (state.sort[1].field !== prevPrimary.field) {
          state.sort[2] = { ...state.sort[1] };
        }
        state.sort[1] = prevPrimary;
      }
    }

    if ($('sort1Field')) $('sort1Field').value = state.sort[0].field;
    if ($('sort1Dir')) $('sort1Dir').value = state.sort[0].dir;
    if ($('sort2Field')) $('sort2Field').value = state.sort[1].field;
    if ($('sort2Dir')) $('sort2Dir').value = state.sort[1].dir;
    if ($('sort3Field')) $('sort3Field').value = state.sort[2].field;
    if ($('sort3Dir')) $('sort3Dir').value = state.sort[2].dir;
    applyFiltersAndRender();
  });

  // Clickable table rows -> student quick-view modal
  $('tableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-detail]');
    if (btn) {
      e.stopPropagation();
      openStudentDetailModal(btn.dataset.openDetail);
      return;
    }
    const tr = e.target.closest('tr.acs-row');
    if (tr?.dataset.studentKey) {
      openStudentDetailModal(tr.dataset.studentKey);
    }
  });

  // Pagination
  $('firstPageBtn')?.addEventListener('click', () => goToPage(1));
  $('prevPageBtn')?.addEventListener('click', () => goToPage(state.currentPage - 1));
  $('nextPageBtn')?.addEventListener('click', () => goToPage(state.currentPage + 1));
  $('lastPageBtn')?.addEventListener('click', () => goToPage(getTotalPages()));
  $('pageSizeSelect')?.addEventListener('change', (e) => {
    state.pageSize = e.target.value === 'all' ? 'all' : parseInt(e.target.value, 10) || 100;
    state.currentPage = 1;
    renderTableBody();
    renderPagination();
  });

  // Student Detail Modal events
  $('closeDetailModalBtn')?.addEventListener('click', closeStudentDetailModal);
  $('closeDetailModalFootBtn')?.addEventListener('click', closeStudentDetailModal);
  $('openInStudentFormBtn')?.addEventListener('click', openCurrentStudentInForm);
  $('studentDetailModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeStudentDetailModal();
  });

  // Export Modal events
  $('closeExportModalBtn')?.addEventListener('click', closeExportModal);
  $('cancelExportModalBtn')?.addEventListener('click', closeExportModal);
  $('exportModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeExportModal();
  });
  $('syncTableFiltersBtn')?.addEventListener('click', syncExportModalFromTable);
  $('resetExportBtn')?.addEventListener('click', resetExportModalDefaults);
  $('downloadExcelBtn')?.addEventListener('click', executeExcelExport);

  // Export Centers quick buttons
  $('expCentersAllBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expCentersGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });
    updateExportPreview();
  });
  $('expCentersActiveBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expCentersGrid input[type="checkbox"]').forEach((cb) => {
      const c = state.centersById.get(cb.value);
      cb.checked = c ? !c.isDisabled : true;
    });
    updateExportPreview();
  });
  $('expCentersClearBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expCentersGrid input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
    updateExportPreview();
  });

  // Export Status quick buttons
  $('expStatusCurrentBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expStatusesGrid input[type="checkbox"]').forEach((cb) => {
      cb.checked = cb.value === 'current';
    });
    updateExportPreview();
  });
  $('expStatusAllBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expStatusesGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });
    updateExportPreview();
  });

  // Export Subjects quick buttons
  $('expSubjectsAllBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expSubjectsGrid input[type="checkbox"]').forEach((cb) => { cb.checked = true; });
    updateExportPreview();
  });
  $('expSubjectsClearBtn')?.addEventListener('click', () => {
    document.querySelectorAll('#expSubjectsGrid input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
    updateExportPreview();
  });

  // Export Grade Range smart behavior: auto-uncheck "include blank/custom" when user picks a range
  const handleExpGradeChange = () => {
    const hasRange = Boolean($('expGradeFrom')?.value || $('expGradeTo')?.value);
    if ($('expIncludeOtherGrades')) {
      $('expIncludeOtherGrades').checked = !hasRange;
    }
    updateExportPreview();
  };
  $('expGradeFrom')?.addEventListener('change', handleExpGradeChange);
  $('expGradeTo')?.addEventListener('change', handleExpGradeChange);

  // Export Schools search & checklist
  $('expSchoolSearch')?.addEventListener('input', renderExportSchoolsChecklist);
  $('expSchoolsAllBtn')?.addEventListener('click', () => {
    state.exportSelectedSchools = null;
    renderExportSchoolsChecklist();
    updateExportPreview();
  });
  $('expSchoolsClearBtn')?.addEventListener('click', () => {
    state.exportSelectedSchools = new Set();
    renderExportSchoolsChecklist();
    updateExportPreview();
  });
  $('expSchoolsList')?.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-exp-school]');
    if (!cb) return;
    if (state.exportSelectedSchools === null) {
      state.exportSelectedSchools = new Set(state.schools.map((s) => s.name));
    }
    const name = cb.dataset.expSchool;
    if (cb.checked) state.exportSelectedSchools.add(name);
    else state.exportSelectedSchools.delete(name);
    if (state.exportSelectedSchools.size === state.schools.length) {
      state.exportSelectedSchools = null;
    }
    updateExportSchoolsBadge();
    updateExportPreview();
  });

  // Export Columns toggles & presets
  $('expRowMode')?.addEventListener('change', () => {
    renderExportColumnsGrid();
    updateExportPreview();
  });

  $('expColumnsGrid')?.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-exp-col]');
    if (!cb) return;
    const mode = $('expRowMode')?.value || 'student';
    if (mode === 'fulldb') return;
    const set = state.exportSelectedCols[mode];
    if (cb.checked) set.add(cb.dataset.expCol);
    else set.delete(cb.dataset.expCol);
    updateExportPreview();
  });

  document.querySelectorAll('[data-col-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.colPreset;
      const mode = $('expRowMode')?.value || 'student';
      if (mode === 'fulldb') return;
      const allDefs = mode === 'subject' ? EXPORT_COLUMNS_SUBJECT : EXPORT_COLUMNS_STUDENT;
      if (preset === 'all') {
        state.exportSelectedCols[mode] = new Set(allDefs.map((c) => c.id));
      } else if (COL_PRESETS[mode]?.[preset]) {
        state.exportSelectedCols[mode] = new Set(COL_PRESETS[mode][preset]);
      }
      renderExportColumnsGrid();
      updateExportPreview();
    });
  });

  // Track manual filename edits
  $('expFileName')?.addEventListener('input', () => {
    state.exportFilenameEdited = true;
  });

  // General live preview updates for any other control inside export modal
  const exportModal = $('exportModal');
  exportModal?.addEventListener('change', (e) => {
    if (e.target.id === 'expGradeFrom' || e.target.id === 'expGradeTo' || e.target.id === 'expRowMode') return;
    if (e.target.hasAttribute('data-exp-school') || e.target.hasAttribute('data-exp-col')) return;
    updateExportPreview();
  });

  // Escape closes topmost modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('exportModal')?.classList.contains('hidden')) {
      closeExportModal();
    } else if (!$('studentDetailModal')?.classList.contains('hidden')) {
      closeStudentDetailModal();
    }
  });
}

/* ============================================================
   9. BOOTSTRAP
   ============================================================ */
onAuthStateChanged(auth, async (user) => {
  await i18nReady.catch(() => {});
  applyI18n();

  if (!user || user.isAnonymous) {
    window.location.replace('index.html');
    return;
  }

  const allowed = await checkManagerAuthorization(user);
  if (!allowed) {
    showAccessDenied(user.email || '');
    return;
  }

  state.authorized = true;
  $('accessDenied')?.classList.add('hidden');
  $('mainContent')?.classList.remove('hidden');

  if (!state.initialized) {
    state.initialized = true;
    bindEvents();
    await loadAllCentersStudentData(false);
  }
});
