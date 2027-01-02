// teacher-profiles.js
import { db, auth, getCentersMeta, syncStoredUserDisplayName } from './auth.js';
import {
  ref,
  get,
  set,
  update,
  push,
  onValue
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { i18nReady, t, currentLanguage } from './teacher-profiles-i18n.js';
import { logActivity } from './activity-logger.js';

const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';
const TEACHER_POSITIONS = [
  'English Teacher',
  'Math Teacher',
  'Chinese Teacher',
  'Tutorial Teacher'
];
const ALL_POSITIONS = [
  'English Teacher',
  'Math Teacher',
  'Chinese Teacher',
  'Tutorial Teacher',
  'Admin',
  'Manager',
  'Master Admin',
  'Custodian'
];

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #4682B4, #63b3ed)',
  'linear-gradient(135deg, #0ea5e9, #38bdf8)',
  'linear-gradient(135deg, #0d9488, #2dd4bf)',
  'linear-gradient(135deg, #7c3aed, #a78bfa)',
  'linear-gradient(135deg, #ea580c, #fb923c)',
  'linear-gradient(135deg, #db2777, #f472b6)',
  'linear-gradient(135deg, #059669, #34d399)',
  'linear-gradient(135deg, #2563eb, #60a5fa)'
];

/* =========================================================
   FIELD REGISTRY
   Defines every editable field, its label key, and where it
   persists when published (teacherProfiles vs employees/users).
========================================================= */
const FIELD_DEFS = [
  { key: 'photoDataUrl', labelKey: 'tp.fieldPhoto', target: 'profile', isPhoto: true },
  { key: 'englishName', labelKey: 'tp.fieldEnglishName', target: 'employee', empPath: 'englishName', userPath: 'englishName' },
  { key: 'chineseName', labelKey: 'tp.fieldChineseName', target: 'employee', empPath: 'chineseName', userPath: 'chineseName' },
  { key: 'nickname', labelKey: 'tp.fieldNickname', target: 'profile' },
  { key: 'phone', labelKey: 'tp.fieldPhone', target: 'profile' },
  { key: 'whatsappOrWechat', labelKey: 'tp.fieldWhatsapp', target: 'profile' },
  { key: 'birthday', labelKey: 'tp.fieldBirthday', target: 'profile' },
  { key: 'gender', labelKey: 'tp.fieldGender', target: 'profile' },
  { key: 'nationality', labelKey: 'tp.fieldNationality', target: 'employee', empPath: 'nationality', userPath: 'nationality' },
  { key: 'languagesSpoken', labelKey: 'tp.fieldLanguages', target: 'profile' },
  { key: 'subjectsTaught', labelKey: 'tp.fieldSubjectsTaught', target: 'profile' },
  { key: 'education', labelKey: 'tp.fieldEducation', target: 'profile' },
  { key: 'teachingExperience', labelKey: 'tp.fieldExperience', target: 'profile' },
  { key: 'certifications', labelKey: 'tp.fieldCertifications', target: 'profile' },
  { key: 'specialties', labelKey: 'tp.fieldSpecialties', target: 'profile' },
  { key: 'bio', labelKey: 'tp.fieldBio', target: 'profile' },
  { key: 'teachingPhilosophy', labelKey: 'tp.fieldPhilosophy', target: 'profile' },
  { key: 'hobbies', labelKey: 'tp.fieldHobbies', target: 'profile' },
  { key: 'emergencyContactName', labelKey: 'tp.fieldEmergencyName', target: 'contract', empPath: 'contract/emergencyContactName' },
  { key: 'emergencyContactNumber', labelKey: 'tp.fieldEmergencyPhone', target: 'contract', empPath: 'contract/emergencyContactNumber' },
  { key: 'workerAddress', labelKey: 'tp.fieldHomeAddress', target: 'contract', empPath: 'contract/workerAddress' },
  { key: 'customFields', labelKey: 'tp.fieldCustomFields', target: 'profile', isCustomFields: true }
];
const FIELD_BY_KEY = Object.fromEntries(FIELD_DEFS.map((f) => [f.key, f]));

/* =========================================================
   STATE
========================================================= */
const state = {
  user: null,
  userData: null,
  isAdmin: false,
  isManager: false,
  currentEmpId: null,
  currentDisplayName: '',

  employees: {},
  centers: {},
  profiles: {},
  adminNotes: {},
  editsByEmp: {}, // { [empId]: { [editId]: editObj } }

  // UI state
  activeTab: 'directory', // 'directory' | 'approvals' | 'profile'
  selectedEmpId: null,
  directoryView: 'cards', // 'cards' | 'table'
  search: '',
  roleFilter: 'all',
  centerFilter: 'all',
  termsFilter: 'all',
  pendingOnly: false,
  showDisabled: false,
  approvalStatusFilter: 'pending',

  // Ephemeral UI state
  revealedSensitive: new Set(),
  dismissedBannerIds: new Set(),
  initialDeepLinkHandled: false,

  // Edit modal state
  editingEmpId: null,
  editingPendingId: null,
  editPhotoDataUrl: '',
  editCustomFields: [],
  photoBusy: false,

  // Review modal state
  reviewContext: null // { empId, editId, readOnly }
};

/* =========================================================
   HELPERS
========================================================= */
const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (s) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[s]));
}

function normText(v) {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getPositions(obj) {
  if (!obj) return [];
  if (Array.isArray(obj.positions)) return obj.positions.filter(Boolean);
  if (obj.position) return [obj.position];
  return [];
}

function hasManagementPosition(positions) {
  const lowered = positions.map((p) => String(p || '').trim().toLowerCase());
  return lowered.includes('manager') || lowered.includes('master admin');
}

function isTeacherPositions(positions) {
  return positions.some((p) =>
    TEACHER_POSITIONS.includes(p) || String(p || '').toLowerCase().includes('teacher')
  );
}

function hashString(str) {
  let h = 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function avatarHtml(profile, sizeClass = 'md', clickable = false) {
  const name = profile.nickname || profile.englishName || profile.email || '?';
  const photo = profile.photoDataUrl || '';
  const grad = AVATAR_GRADIENTS[hashString(profile.id || name) % AVATAR_GRADIENTS.length];
  const clickAttr = clickable && photo
    ? ` data-lightbox-src="${esc(photo)}" data-lightbox-caption="${esc(name)}"`
    : '';
  const cls = `tp-avatar ${sizeClass}${clickable && photo ? ' clickable' : ''}`;
  if (photo) {
    return `<div class="${cls}" style="background:${grad};"${clickAttr}><img src="${esc(photo)}" alt="${esc(name)}"></div>`;
  }
  return `<div class="${cls}" style="background:${grad};">${esc(getInitials(name))}</div>`;
}

function roleChipClass(pos) {
  const p = String(pos || '').toLowerCase();
  if (p.includes('english')) return 'role-english';
  if (p.includes('math')) return 'role-math';
  if (p.includes('chinese')) return 'role-chinese';
  if (p.includes('tutorial')) return 'role-tutorial';
  if (p.includes('master') || p.includes('manager')) return 'role-manager';
  if (p.includes('admin')) return 'role-admin';
  return 'role-other';
}

function positionLabel(pos) {
  const map = {
    'English Teacher': 'tp.posEnglishTeacher',
    'Math Teacher': 'tp.posMathTeacher',
    'Chinese Teacher': 'tp.posChineseTeacher',
    'Tutorial Teacher': 'tp.posTutorialTeacher',
    'Admin': 'tp.posAdmin',
    'Manager': 'tp.posManager',
    'Master Admin': 'tp.posMasterAdmin',
    'Custodian': 'tp.posCustodian'
  };
  return map[pos] ? t(map[pos]) : (pos || '');
}

function termsLabel(terms) {
  if (terms === 'Full-time') return t('tp.termsFullTime');
  if (terms === 'Part-time') return t('tp.termsPartTime');
  return terms || '';
}

function genderLabel(g) {
  if (g === 'Female') return t('tp.genderFemale');
  if (g === 'Male') return t('tp.genderMale');
  if (g === 'Prefer not to say') return t('tp.genderPreferNot');
  return g || '';
}

function residencyLabel(r) {
  if (r === 'Resident') return t('tp.residencyResident');
  if (r === 'Non-Resident') return t('tp.residencyNonResident');
  return r || '';
}

function normalizeCustomFields(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : Object.values(raw);
  return arr
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      label: String(item.label || '').trim(),
      value: String(item.value || '').trim()
    }))
    .filter((item) => item.label || item.value);
}

function formatCustomFieldsText(list) {
  const arr = normalizeCustomFields(list);
  if (!arr.length) return '';
  return arr.map((r) => `${r.label || '—'}: ${r.value || '—'}`).join('\n');
}

function formatDate(val) {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  const locale = currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(d);
}

function formatDateTime(val) {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  const locale = currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d);
}

function timeAgo(val) {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return currentLanguage() === 'zh-TW' ? '剛剛' : 'just now';
  if (mins < 60) return currentLanguage() === 'zh-TW' ? `${mins} 分鐘前` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return currentLanguage() === 'zh-TW' ? `${hrs} 小時前` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return currentLanguage() === 'zh-TW' ? `${days} 天前` : `${days}d ago`;
  return formatDate(val);
}

function computeTenure(employmentDate) {
  if (!employmentDate) return '';
  const start = new Date(`${employmentDate}T00:00:00`);
  if (isNaN(start.getTime())) return '';
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 0) return t('tp.tenureNew');
  const years = Math.floor(months / 12);
  const rem = months % 12;
  if (years > 0 && rem > 0) return t('tp.tenureYears', { years, months: rem });
  if (years > 0) return t('tp.tenureYearsOnly', { years });
  if (rem > 0) return t('tp.tenureMonthsOnly', { months: rem });
  return t('tp.tenureNew');
}

function getContractStatus(emp) {
  if (!emp || emp.residencyStatus !== 'Non-Resident') return null;
  const exp = emp.contract?.contractExpirationDate;
  if (!exp) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${exp}T00:00:00`);
  if (isNaN(target.getTime())) return null;
  const days = Math.ceil((target - today) / 86400000);
  if (days < 0) {
    return { level: 'expired', days, text: t('tp.contractExpired', { date: exp }) };
  }
  if (days === 0) {
    return { level: 'expired', days, text: t('tp.contractExpiresToday', { date: exp }) };
  }
  if (days <= 90) {
    return { level: 'warn', days, text: t('tp.contractExpiringSoon', { days, date: exp }) };
  }
  return { level: 'ok', days, text: t('tp.contractValid', { date: exp }) };
}

function maskSensitive(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return '•'.repeat(Math.max(4, s.length - 4)) + s.slice(-4);
}

function toast(msg, kind = 'ok', duration = 4200) {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `tp-toast ${kind}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, duration);
}

/* =========================================================
   DATA MERGING & EDIT QUERIES
========================================================= */
function getMergedProfile(empId) {
  const emp = state.employees[empId] || (empId === state.currentEmpId ? state.userData : null) || {};
  const prof = state.profiles[empId] || {};
  const contract = emp.contract || {};
  const positions = getPositions(emp);

  const centerPerms = emp.permissions?.centers || {};
  const assignedCenterIds = Object.entries(centerPerms)
    .filter(([, allowed]) => allowed === true)
    .map(([cid]) => cid);
  const assignedCenters = assignedCenterIds.map((cid) => ({
    id: cid,
    name: state.centers[cid]?.name || cid
  }));

  return {
    id: empId,
    hasEmployeeRecord: !!state.employees[empId],
    englishName: emp.englishName || emp.name || '',
    chineseName: emp.chineseName || '',
    email: emp.email || '',
    nationality: emp.nationality || '',
    positions,
    terms: emp.terms || '',
    employmentDate: emp.employmentDate || '',
    isDisabled: emp.isDisabled === true,
    residencyStatus: emp.residencyStatus || '',
    assignedCenterIds,
    assignedCenters,

    // Contract / Employer / Worker fields from Employee page
    employerName: contract.employerName || '',
    employerContactNo: contract.employerContactNo || '',
    employerAddress: contract.employerAddress || '',
    identityDocType: contract.identityDocType || '',
    identityDocNo: contract.identityDocNo || '',
    identityDocIssueDate: contract.identityDocIssueDate || '',
    ssfNo: contract.ssfNo || '',
    taxpayerNo: contract.taxpayerNo || '',
    contractType: contract.contractType || '',
    contractStartDate: contract.contractStartDate || '',
    contractExpirationDate: contract.contractExpirationDate || '',
    emergencyContactName: contract.emergencyContactName || '',
    emergencyContactNumber: contract.emergencyContactNumber || '',
    workerAddress: contract.workerAddress || '',

    // Extended profile fields from teacherProfiles/{empId}
    photoDataUrl: prof.photoDataUrl || '',
    nickname: prof.nickname || '',
    phone: prof.phone || '',
    whatsappOrWechat: prof.whatsappOrWechat || '',
    birthday: prof.birthday || '',
    gender: prof.gender || '',
    languagesSpoken: prof.languagesSpoken || '',
    subjectsTaught: prof.subjectsTaught || '',
    education: prof.education || '',
    certifications: prof.certifications || '',
    teachingExperience: prof.teachingExperience || '',
    specialties: prof.specialties || '',
    bio: prof.bio || '',
    teachingPhilosophy: prof.teachingPhilosophy || '',
    hobbies: prof.hobbies || '',
    customFields: normalizeCustomFields(prof.customFields),
    updatedAt: prof.updatedAt || emp.updatedAt || '',
    updatedByName: prof.updatedByName || '',

    // Internal admin notes (only loaded for managers)
    adminNotes: state.isManager ? (state.adminNotes[empId]?.notes || '') : ''
  };
}

function getAllEditsFlat() {
  const out = [];
  Object.entries(state.editsByEmp || {}).forEach(([empId, empEdits]) => {
    if (!empEdits || typeof empEdits !== 'object') return;
    Object.entries(empEdits).forEach(([editId, edit]) => {
      if (!edit || typeof edit !== 'object') return;
      out.push({ empId, editId, ...edit });
    });
  });
  return out.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
}

function getEditsForEmp(empId) {
  const empEdits = state.editsByEmp[empId] || {};
  return Object.entries(empEdits)
    .filter(([, e]) => e && typeof e === 'object')
    .map(([editId, e]) => ({ empId, editId, ...e }))
    .sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
}

function getPendingEditForEmp(empId) {
  return getEditsForEmp(empId).find((e) => normText(e.status) === 'pending') || null;
}

/* =========================================================
   PHOTO COMPRESSION (Client-side Canvas -> compact JPEG)
========================================================= */
function compressPhotoFile(file, maxDim = 560, maxKB = 115) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('invalid_type'));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (!w || !h) throw new Error('bad_dimensions');

        if (w > maxDim || h > maxDim) {
          const ratio = maxDim / Math.max(w, h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        let quality = 0.85;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        const calcKB = (du) => (du.length * 3) / 4 / 1024;

        while (calcKB(dataUrl) > maxKB && quality > 0.45) {
          quality -= 0.08;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }

        if (calcKB(dataUrl) > maxKB) {
          const shrink = Math.sqrt(maxKB / calcKB(dataUrl)) * 0.9;
          canvas.width = Math.max(160, Math.round(w * shrink));
          canvas.height = Math.max(160, Math.round(h * shrink));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }

        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('load_error'));
    };
    img.src = objectUrl;
  });
}

/* =========================================================
   IDENTITY RESOLUTION
========================================================= */
async function resolveCurrentUser(user) {
  const email = String(user.email || '').trim().toLowerCase();
  const isAdmin = email === MASTER_ADMIN_EMAIL;

  const [userSnap, directEmpSnap] = await Promise.all([
    get(ref(db, `users/${user.uid}`)),
    get(ref(db, `employees/${user.uid}`)).catch(() => null)
  ]);

  const userData = userSnap.exists() ? userSnap.val() : null;
  if (!userData) return { blocked: true, reason: 'no_user' };
  if (userData.isDisabled === true || !userData.isVerified) {
    return { blocked: true, reason: 'inactive' };
  }

  let empId = user.uid;
  let empRecord = directEmpSnap && directEmpSnap.exists() ? directEmpSnap.val() : null;

  if (empRecord && empRecord.email && normText(empRecord.email) !== normText(user.email)) {
    empRecord = null;
  }

  if (!empRecord && email) {
    try {
      const allEmpSnap = await get(ref(db, 'employees'));
      if (allEmpSnap.exists()) {
        const match = Object.entries(allEmpSnap.val()).find(
          ([, e]) => normText(e?.email) === normText(user.email)
        );
        if (match) {
          empId = match[0];
          empRecord = match[1];
        }
      }
    } catch (err) {
      console.warn('Fallback employee lookup failed:', err);
    }
  }

  let isManager = isAdmin;
  if (!isManager) {
    if (hasManagementPosition(getPositions(userData))) {
      isManager = true;
    } else if (empRecord && empRecord.isDisabled !== true && hasManagementPosition(getPositions(empRecord))) {
      isManager = true;
    }
  }

  let preferredNick = '';
  try {
    const nickSnap = await get(ref(db, `teacherProfiles/${empId}/nickname`));
    if (nickSnap.exists()) preferredNick = String(nickSnap.val() || '').trim();
  } catch (_) {}

  const displayName =
    preferredNick ||
    String(empRecord?.displayName || '').trim() ||
    String(userData.displayName || '').trim() ||
    empRecord?.englishName ||
    userData.englishName ||
    userData.name ||
    user.email ||
    '';

  if (preferredNick) {
    if (String(userData.displayName || '').trim() !== preferredNick) {
      update(ref(db, `users/${user.uid}`), { displayName: preferredNick }).catch(() => {});
    }
    if (empRecord && String(empRecord.displayName || '').trim() !== preferredNick) {
      update(ref(db, `employees/${empId}`), { displayName: preferredNick }).catch(() => {});
    }
  }
  syncStoredUserDisplayName(user.uid, displayName);

  return {
    blocked: false,
    userData,
    empId,
    empRecord,
    isAdmin,
    isManager,
    displayName
  };
}

/* =========================================================
   RENDERING — TOP LEVEL ROUTER
========================================================= */
function updateHeaderForRole() {
  const titleText = $('pageTitleText');
  if (state.isManager) {
    document.title = t('tp.docTitleAdmin');
    if (titleText) {
      titleText.setAttribute('data-i18n', 'tp.pageTitleAdmin');
      titleText.textContent = t('tp.pageTitleAdmin');
    }
  } else {
    document.title = t('tp.docTitleTeacher');
    if (titleText) {
      titleText.setAttribute('data-i18n', 'tp.pageTitleTeacher');
      titleText.textContent = t('tp.pageTitleTeacher');
    }
  }
  const userEl = $('userEmail');
  if (userEl) {
    userEl.textContent = state.currentDisplayName;
    userEl.title = state.user?.email || '';
  }
}

function updatePendingBadge() {
  const badge = $('pendingTabBadge');
  const count = state.isManager
    ? getAllEditsFlat().filter((e) => normText(e.status) === 'pending').length
    : 0;
  try { sessionStorage.setItem('kumonPendingProfileEditsCount', String(count)); } catch (_) {}
  try { window.dispatchEvent(new CustomEvent('kumon-pending-edits-change', { detail: { count } })); } catch (_) {}
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderAll() {
  updateHeaderForRole();
  updatePendingBadge();

  if (!state.isManager) {
    // Strictly teacher-only view: always show own profile
    state.selectedEmpId = state.currentEmpId;
    state.activeTab = 'profile';
    $('adminNavBar')?.classList.add('hidden');
    $('directorySection')?.classList.add('hidden');
    $('approvalsSection')?.classList.add('hidden');
    $('profileSection')?.classList.remove('hidden');
    renderProfileDetail(state.currentEmpId);
    return;
  }

  $('adminNavBar')?.classList.remove('hidden');
  populateFilterDropdowns();

  const dirSec = $('directorySection');
  const appSec = $('approvalsSection');
  const profSec = $('profileSection');

  $('tabBtnDirectory')?.classList.toggle('active', state.activeTab === 'directory');
  $('tabBtnApprovals')?.classList.toggle('active', state.activeTab === 'approvals');

  dirSec?.classList.toggle('hidden', state.activeTab !== 'directory');
  appSec?.classList.toggle('hidden', state.activeTab !== 'approvals');
  profSec?.classList.toggle('hidden', state.activeTab !== 'profile');

  if (state.activeTab === 'directory') {
    renderKpis();
    renderDirectory();
  } else if (state.activeTab === 'approvals') {
    renderApprovalsQueue();
  } else if (state.activeTab === 'profile') {
    renderProfileDetail(state.selectedEmpId || state.currentEmpId);
  }
}

/* =========================================================
   ADMIN DIRECTORY VIEW
========================================================= */
function populateFilterDropdowns() {
  const roleSel = $('roleFilter');
  if (roleSel) {
    const cur = state.roleFilter;
    roleSel.innerHTML = [
      `<option value="all">${esc(t('tp.filterRoleAll'))}</option>`,
      `<option value="__teachers__">${esc(t('tp.filterRoleTeachers'))}</option>`,
      `<option value="__managers__">${esc(t('tp.filterRoleManagers'))}</option>`,
      ...ALL_POSITIONS.map((p) => `<option value="${esc(p)}">${esc(positionLabel(p))}</option>`)
    ].join('');
    roleSel.value = cur;
  }

  const centerSel = $('centerFilter');
  if (centerSel) {
    const cur = state.centerFilter;
    const centerEntries = Object.entries(state.centers || {})
      .filter(([, c]) => c && c.isDisabled !== true)
      .sort((a, b) => String(a[1]?.name || a[0]).localeCompare(String(b[1]?.name || b[0])));
    centerSel.innerHTML =
      `<option value="all">${esc(t('tp.filterCenterAll'))}</option>` +
      centerEntries.map(([cid, c]) => `<option value="${esc(cid)}">${esc(c.name || cid)}</option>`).join('');
    centerSel.value = centerEntries.some(([cid]) => cid === cur) ? cur : 'all';
    if (centerSel.value === 'all') state.centerFilter = 'all';
  }
}

function getFilteredProfiles() {
  const q = normText(state.search);
  const allIds = Object.keys(state.employees || {});

  return allIds
    .map((id) => getMergedProfile(id))
    .filter((p) => {
      if (!state.showDisabled && p.isDisabled) return false;
      if (state.pendingOnly && !getPendingEditForEmp(p.id)) return false;

      if (state.roleFilter === '__teachers__') {
        if (!isTeacherPositions(p.positions)) return false;
      } else if (state.roleFilter === '__managers__') {
        if (!hasManagementPosition(p.positions) && !p.positions.includes('Admin')) return false;
      } else if (state.roleFilter !== 'all') {
        if (!p.positions.includes(state.roleFilter)) return false;
      }

      if (state.centerFilter !== 'all') {
        if (!p.assignedCenterIds.includes(state.centerFilter)) return false;
      }

      if (state.termsFilter !== 'all') {
        if (p.terms !== state.termsFilter) return false;
      }

      if (q) {
        const hay = normText([
          p.englishName,
          p.chineseName,
          p.nickname,
          p.email,
          p.phone,
          p.positions.join(' '),
          p.subjectsTaught,
          p.languagesSpoken,
          p.specialties,
          p.assignedCenters.map((c) => c.name).join(' ')
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      // Pending edits float gently or sort alphabetically
      if (a.isDisabled !== b.isDisabled) return a.isDisabled ? 1 : -1;
      return String(a.nickname || a.englishName || a.email).localeCompare(String(b.nickname || b.englishName || b.email));
    });
}

function renderKpis() {
  const el = $('kpiStrip');
  if (!el) return;
  const activeEmps = Object.keys(state.employees || {})
    .map((id) => getMergedProfile(id))
    .filter((p) => !p.isDisabled);
  const teachersCount = activeEmps.filter((p) => isTeacherPositions(p.positions)).length;
  const withPhotoCount = activeEmps.filter((p) => !!p.photoDataUrl).length;
  const pendingCount = getAllEditsFlat().filter((e) => normText(e.status) === 'pending').length;

  el.innerHTML = `
    <div class="tp-kpi">
      <span class="tp-kpi-label">${esc(t('tp.kpiTotal'))}</span>
      <strong class="tp-kpi-val">${activeEmps.length}</strong>
    </div>
    <div class="tp-kpi kpi-teachers">
      <span class="tp-kpi-label">${esc(t('tp.kpiTeachers'))}</span>
      <strong class="tp-kpi-val">${teachersCount}</strong>
    </div>
    <div class="tp-kpi kpi-photo">
      <span class="tp-kpi-label">${esc(t('tp.kpiWithPhoto'))}</span>
      <strong class="tp-kpi-val">${withPhotoCount} / ${activeEmps.length}</strong>
    </div>
    <div class="tp-kpi kpi-pending clickable ${pendingCount > 0 ? 'has-items' : ''}" id="kpiPendingCard" role="button" tabindex="0">
      <span class="tp-kpi-label">${esc(t('tp.kpiPending'))}</span>
      <strong class="tp-kpi-val">${pendingCount}</strong>
    </div>
  `;

  $('kpiPendingCard')?.addEventListener('click', () => switchTab('approvals'));
}

function renderDirectory() {
  const container = $('directoryBody');
  if (!container) return;

  const list = getFilteredProfiles();
  if (!list.length) {
    container.innerHTML = `
      <div class="tp-empty">
        <div class="tp-empty-icon">🔍</div>
        <strong>${esc(t('tp.noResultsTitle'))}</strong>
        <p>${esc(t('tp.noResultsBody'))}</p>
      </div>
    `;
    return;
  }

  if (state.directoryView === 'table') {
    container.innerHTML = `
      <div class="tp-table-wrap">
        <table class="tp-table">
          <thead>
            <tr>
              <th>${esc(t('tp.fieldEnglishName'))}</th>
              <th>${esc(t('tp.fieldPositions'))}</th>
              <th>${esc(t('tp.fieldAssignedCenters'))}</th>
              <th>${esc(t('tp.fieldPhone'))} / ${esc(t('tp.fieldEmail'))}</th>
              <th>${esc(t('tp.fieldTerms'))}</th>
              <th>${esc(t('tp.colStatus'))}</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((p) => {
              const pending = getPendingEditForEmp(p.id);
              return `
                <tr data-open-profile="${esc(p.id)}">
                  <td>
                    <div class="tp-table-emp">
                      ${avatarHtml(p, 'xs')}
                      <div>
                        <div style="font-weight:700;color:var(--ink);">${esc(p.nickname || p.englishName || p.email)}${p.chineseName ? ` <span style="color:var(--muted);font-weight:500;">(${esc(p.chineseName)})</span>` : ''}</div>
                        ${p.nickname && p.englishName && p.nickname !== p.englishName ? `<div style="font-size:0.78rem;color:var(--muted);">${esc(p.englishName)}</div>` : ''}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div class="tp-chips">
                      ${p.positions.map((pos) => `<span class="tp-chip ${roleChipClass(pos)}">${esc(positionLabel(pos))}</span>`).join('')}
                    </div>
                  </td>
                  <td>
                    <div class="tp-chips">
                      ${p.assignedCenters.slice(0, 3).map((c) => `<span class="tp-chip center">${esc(c.name)}</span>`).join('') || '<span style="color:#94a3b8;">—</span>'}
                      ${p.assignedCenters.length > 3 ? `<span class="tp-chip center">+${p.assignedCenters.length - 3}</span>` : ''}
                    </div>
                  </td>
                  <td>
                    <div style="font-size:0.83rem;">${esc(p.phone || '—')}</div>
                    <div style="font-size:0.78rem;color:var(--muted);">${esc(p.email || '—')}</div>
                  </td>
                  <td><span class="tp-chip terms">${esc(termsLabel(p.terms) || '—')}</span></td>
                  <td>
                    <div class="tp-chips">
                      <span class="tp-chip ${p.isDisabled ? 'status-disabled' : 'status-active'}">${esc(p.isDisabled ? t('tp.statusDisabled') : t('tp.statusActive'))}</span>
                      ${pending ? `<span class="tp-chip status-pending">⏳ ${esc(t('tp.badgePendingEdit'))}</span>` : ''}
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="tp-cards-grid">
        ${list.map((p) => {
          const pending = getPendingEditForEmp(p.id);
          const contractStat = getContractStatus(state.employees[p.id]);
          const tenure = computeTenure(p.employmentDate);
          return `
            <article class="tp-card ${p.isDisabled ? 'is-disabled' : ''} ${pending ? 'has-pending' : ''}" data-open-profile="${esc(p.id)}">
              ${pending ? `<span class="tp-card-pending-pill">⏳ ${esc(t('tp.badgePendingEdit'))}</span>` : ''}
              <div class="tp-card-top">
                ${avatarHtml(p, 'md')}
                <div class="tp-card-identity">
                  <div class="tp-card-name">${esc(p.nickname || p.englishName || p.email || t('common.unknown'))}</div>
                  ${(p.chineseName || (p.nickname && p.englishName && p.nickname !== p.englishName)) ? `<div class="tp-card-subname">${esc([p.chineseName, p.nickname && p.englishName !== p.nickname ? p.englishName : ''].filter(Boolean).join(' · '))}</div>` : ''}
                </div>
              </div>

              <div class="tp-chips">
                ${p.positions.map((pos) => `<span class="tp-chip ${roleChipClass(pos)}">${esc(positionLabel(pos))}</span>`).join('')}
                ${p.terms ? `<span class="tp-chip terms">${esc(termsLabel(p.terms))}</span>` : ''}
                ${p.isDisabled ? `<span class="tp-chip status-disabled">${esc(t('tp.statusDisabled'))}</span>` : ''}
                ${contractStat && contractStat.level !== 'ok' ? `<span class="tp-chip ${contractStat.level === 'expired' ? 'contract-expired' : 'contract-warn'}">⏰ ${esc(contractStat.text)}</span>` : ''}
              </div>

              ${p.bio ? `<p class="tp-card-bio">${esc(p.bio)}</p>` : ''}

              <div class="tp-card-meta">
                ${p.subjectsTaught ? `<div class="tp-card-meta-row">📚 ${esc(p.subjectsTaught)}</div>` : ''}
                ${p.assignedCenters.length ? `<div class="tp-card-meta-row">🏢 ${esc(p.assignedCenters.map((c) => c.name).join(', '))}</div>` : ''}
                <div class="tp-card-meta-row">✉️ ${esc(p.email || '—')}${p.phone ? ` · 📞 ${esc(p.phone)}` : ''}</div>
              </div>

              <div class="tp-card-foot">
                <span class="tp-card-tenure">${tenure ? `🗓️ ${esc(tenure)}` : ''}</span>
                <span class="tp-card-cta">${esc(t('tp.viewProfileBtn'))} →</span>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }
}

/* =========================================================
   ADMIN APPROVALS QUEUE VIEW
========================================================= */
function renderApprovalsQueue() {
  const all = getAllEditsFlat();
  const pending = all.filter((e) => normText(e.status) === 'pending');
  const approved = all.filter((e) => normText(e.status) === 'approved');
  const rejected = all.filter((e) => normText(e.status) === 'rejected');

  if ($('countApprovalPending')) $('countApprovalPending').textContent = String(pending.length);
  if ($('countApprovalApproved')) $('countApprovalApproved').textContent = String(approved.length);
  if ($('countApprovalRejected')) $('countApprovalRejected').textContent = String(rejected.length);
  if ($('countApprovalAll')) $('countApprovalAll').textContent = String(all.length);

  document.querySelectorAll('#approvalStatusPills .tp-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.status === state.approvalStatusFilter);
  });

  const filtered = state.approvalStatusFilter === 'all'
    ? all
    : all.filter((e) => normText(e.status) === state.approvalStatusFilter);

  const body = $('approvalsBody');
  if (!body) return;

  if (!filtered.length) {
    const isPendingTab = state.approvalStatusFilter === 'pending';
    body.innerHTML = `
      <div class="tp-empty">
        <div class="tp-empty-icon">${isPendingTab ? '✅' : '📭'}</div>
        <strong>${esc(isPendingTab ? t('tp.noPendingApprovalsTitle') : t('tp.noHistoryApprovalsTitle'))}</strong>
        <p>${esc(isPendingTab ? t('tp.noPendingApprovalsBody') : t('tp.noHistoryApprovalsBody'))}</p>
      </div>
    `;
    return;
  }

  body.innerHTML = `
    <div class="tp-approvals-list">
      ${filtered.map((edit) => {
        const profile = getMergedProfile(edit.empId);
        const status = normText(edit.status);
        const changeKeys = Object.keys(edit.changes || {});
        const statusChip = renderStatusChip(status);
        const isPending = status === 'pending';

        return `
          <div class="tp-approval-card status-${esc(status)}">
            <div class="tp-approval-top">
              <div class="tp-approval-emp">
                ${avatarHtml(profile, 'sm')}
                <div>
                  <div style="font-weight:700;font-size:1rem;color:var(--ink);">
                    ${esc(profile.englishName || edit.empName || t('common.unknown'))}
                    ${profile.chineseName ? `<span style="color:var(--muted);font-weight:500;"> (${esc(profile.chineseName)})</span>` : ''}
                    ${statusChip}
                  </div>
                  <div style="font-size:0.8rem;color:var(--muted);margin-top:0.15rem;">
                    ${esc(t('tp.submittedAt'))}: ${esc(formatDateTime(edit.submittedAt))} (${esc(timeAgo(edit.submittedAt))})
                    ${edit.reviewedAt ? ` · ${esc(t('tp.reviewedBy'))}: ${esc(edit.reviewedByName || t('tp.posAdmin'))} (${esc(formatDateTime(edit.reviewedAt))})` : ''}
                  </div>
                </div>
              </div>

              <div class="tp-approval-actions">
                <button type="button" class="btn ghost small" data-open-profile="${esc(edit.empId)}">
                  👤 ${esc(t('tp.viewProfileBtn'))}
                </button>
                <button type="button" class="btn ${isPending ? 'primary' : 'ghost'} small" data-review-emp="${esc(edit.empId)}" data-review-id="${esc(edit.editId)}">
                  ${isPending ? '🔍 ' + esc(t('tp.reviewBtn')) : '👁️ ' + esc(t('tp.viewPendingBtn'))}
                </button>
              </div>
            </div>

            <div class="tp-chips">
              <span class="tp-chip terms">${esc(t('tp.fieldsChangedCount', { count: changeKeys.length }))}</span>
              ${changeKeys.map((k) => {
                const def = FIELD_BY_KEY[k];
                const label = def ? t(def.labelKey) : k;
                return `<span class="tp-chip center">${k === 'photoDataUrl' ? '📷 ' : ''}${esc(label)}</span>`;
              }).join('')}
            </div>

            ${edit.note ? `<div class="tp-approval-note"><strong>${esc(t('tp.employeeNotePrefix'))}</strong> ${esc(edit.note)}</div>` : ''}
            ${edit.reviewComment ? `<div class="tp-approval-note" style="background:var(--dm-amber-bg, #fffbeb);border-color:var(--dm-amber-line, #fde68a);"><strong>${esc(t('tp.rejectedReasonLabel'))}</strong> ${esc(edit.reviewComment)}</div>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderStatusChip(status) {
  const s = normText(status);
  if (s === 'pending') return `<span class="tp-chip status-pending">⏳ ${esc(t('tp.statusPending'))}</span>`;
  if (s === 'approved') return `<span class="tp-chip status-active">✅ ${esc(t('tp.statusApproved'))}</span>`;
  if (s === 'rejected') return `<span class="tp-chip status-disabled">❌ ${esc(t('tp.statusRejected'))}</span>`;
  if (s === 'cancelled') return `<span class="tp-chip terms">↩ ${esc(t('tp.statusCancelled'))}</span>`;
  return '';
}

/* =========================================================
   PROFILE DETAIL VIEW (SHARED BY ADMIN & TEACHER)
========================================================= */
function renderProfileDetail(empId) {
  const container = $('profileContainer');
  if (!container) return;

  // Guard: non-managers can strictly ONLY render their own profile
  if (!state.isManager && empId !== state.currentEmpId) {
    empId = state.currentEmpId;
  }

  const p = getMergedProfile(empId);
  if (!p.englishName && !p.email && !p.hasEmployeeRecord) {
    container.innerHTML = `
      <div class="tp-empty">
        <div class="tp-empty-icon">🪪</div>
        <strong>${esc(t('tp.profileMissingTitle'))}</strong>
        <p>${esc(t('tp.profileMissingBody', { email: state.user?.email || '' }))}</p>
      </div>
    `;
    return;
  }

  const edits = getEditsForEmp(empId);
  const pendingEdit = edits.find((e) => normText(e.status) === 'pending') || null;
  const latestResolved = edits.find((e) => ['approved', 'rejected'].includes(normText(e.status))) || null;
  const tenure = computeTenure(p.employmentDate);
  const contractStat = getContractStatus(state.employees[empId]);

  const valOrEmpty = (v) =>
    v ? `<div class="tp-info-value">${esc(v)}</div>` : `<div class="tp-info-value empty">${esc(t('tp.notProvided'))}</div>`;

  const sensitiveItem = (fieldKey, label, rawVal) => {
    const idKey = `${empId}:${fieldKey}`;
    const revealed = state.revealedSensitive.has(idKey);
    if (!rawVal) {
      return `
        <div class="tp-info-item">
          <div class="tp-info-label">${esc(label)}</div>
          <div class="tp-info-value empty">${esc(t('tp.notProvided'))}</div>
        </div>
      `;
    }
    return `
      <div class="tp-info-item">
        <div class="tp-info-label">${esc(label)}</div>
        <div class="tp-info-value tp-sensitive-wrap">
          <span>${esc(revealed ? rawVal : maskSensitive(rawVal))}</span>
          <button type="button" class="tp-reveal-btn no-print" data-toggle-sensitive="${esc(idKey)}">
            ${revealed ? '🙈 ' + esc(t('tp.hideSensitive')) : '👁️ ' + esc(t('tp.showSensitive'))}
          </button>
        </div>
      </div>
    `;
  };

  // Status Banners
  let bannersHtml = '';
  if (pendingEdit) {
    const count = Object.keys(pendingEdit.changes || {}).length;
    if (state.isManager) {
      bannersHtml += `
        <div class="tp-banner pending">
          <div class="tp-banner-body">
            <div class="tp-banner-title">⏳ ${esc(t('tp.pendingBannerAdminTitle'))}</div>
            <div class="tp-banner-text">${esc(t('tp.pendingBannerAdminBody', {
              name: pendingEdit.submittedByName || p.englishName,
              count,
              time: timeAgo(pendingEdit.submittedAt)
            }))}</div>
            ${pendingEdit.note ? `<div class="tp-banner-reason"><strong>${esc(t('tp.employeeNotePrefix'))}</strong> ${esc(pendingEdit.note)}</div>` : ''}
          </div>
          <div class="tp-banner-actions">
            <button type="button" class="btn primary small" data-review-emp="${esc(empId)}" data-review-id="${esc(pendingEdit.editId)}">
              🔍 ${esc(t('tp.reviewPendingBtn'))}
            </button>
          </div>
        </div>
      `;
    } else {
      bannersHtml += `
        <div class="tp-banner pending">
          <div class="tp-banner-body">
            <div class="tp-banner-title">⏳ ${esc(t('tp.pendingBannerTeacherTitle'))}</div>
            <div class="tp-banner-text">${esc(t('tp.pendingBannerTeacherBody', {
              time: formatDateTime(pendingEdit.submittedAt),
              count
            }))}</div>
          </div>
          <div class="tp-banner-actions">
            <button type="button" class="btn ghost small" data-review-emp="${esc(empId)}" data-review-id="${esc(pendingEdit.editId)}" data-review-readonly="1">
              👁️ ${esc(t('tp.viewPendingBtn'))}
            </button>
            <button type="button" class="btn primary small" id="editPendingBannerBtn">
              ✏️ ${esc(t('tp.editPendingRequest'))}
            </button>
            <button type="button" class="btn danger small" data-withdraw-emp="${esc(empId)}" data-withdraw-id="${esc(pendingEdit.editId)}">
              ↩ ${esc(t('tp.withdrawPendingBtn'))}
            </button>
          </div>
        </div>
      `;
    }
  } else if (
    !state.isManager &&
    latestResolved &&
    !state.dismissedBannerIds.has(latestResolved.editId)
  ) {
    const resolvedStatus = normText(latestResolved.status);
    const isRejected = resolvedStatus === 'rejected';
    // Show recent feedback banner (within 14 days, or always for rejected until dismissed)
    const ageDays = (Date.now() - new Date(latestResolved.reviewedAt || 0).getTime()) / 86400000;
    if (isRejected || ageDays <= 14) {
      bannersHtml += `
        <div class="tp-banner ${isRejected ? 'rejected' : 'approved'}">
          <div class="tp-banner-body">
            <div class="tp-banner-title">${isRejected ? '❌ ' + esc(t('tp.rejectedBannerTitle')) : '✅ ' + esc(t('tp.approvedBannerTitle'))}</div>
            <div class="tp-banner-text">${esc(t(isRejected ? 'tp.rejectedBannerBody' : 'tp.approvedBannerBody', {
              reviewer: latestResolved.reviewedByName || t('tp.posAdmin'),
              date: formatDateTime(latestResolved.reviewedAt)
            }))}</div>
            ${latestResolved.reviewComment ? `<div class="tp-banner-reason"><strong>${esc(t('tp.rejectedReasonLabel'))}</strong> ${esc(latestResolved.reviewComment)}</div>` : ''}
          </div>
          <div class="tp-banner-actions">
            <button type="button" class="btn ghost small" data-dismiss-banner="${esc(latestResolved.editId)}">
              ${esc(t('tp.dismissBtn'))}
            </button>
          </div>
        </div>
      `;
    }
  }

  const editBtnLabel = !state.isManager && pendingEdit
    ? t('tp.editPendingRequest')
    : t('tp.editProfile');

  container.innerHTML = `
    <div class="tp-profile-topbar">
      <div>
        ${state.isManager ? `<button type="button" class="btn ghost small" id="backToDirBtn">${esc(t('tp.backToAll'))}</button>` : ''}
      </div>
      <div class="tp-profile-actions">
        <button type="button" class="btn ghost small" id="quickPhotoBtn">
          📷 ${esc(p.photoDataUrl ? t('tp.changePhoto') : t('tp.uploadPhoto'))}
        </button>
        <button type="button" class="btn primary small" id="openEditProfileBtn">
          ✏️ ${esc(editBtnLabel)}
        </button>
        <button type="button" class="btn ghost small" id="printProfileBtn">
          🖨️ ${esc(t('tp.printProfile'))}
        </button>
      </div>
    </div>

    ${bannersHtml}

    <!-- HERO CARD -->
    <div class="tp-hero">
      <div class="tp-hero-cover"></div>
      <div class="tp-hero-content">
        <div class="tp-hero-avatar-wrap">
          ${avatarHtml(p, 'xl', true)}
          <button type="button" class="tp-hero-photo-btn no-print" id="heroPhotoBtn" title="${esc(p.photoDataUrl ? t('tp.changePhoto') : t('tp.uploadPhoto'))}">📷</button>
        </div>
        <div class="tp-hero-info">
          <div class="tp-hero-name-row">
            <h2 class="tp-hero-name">${esc(p.nickname || p.englishName || p.email || t('common.unknown'))}</h2>
            ${p.chineseName ? `<span class="tp-hero-chinese">${esc(p.chineseName)}</span>` : ''}
          </div>
          ${p.nickname && p.englishName && p.nickname !== p.englishName ? `<div class="tp-hero-nickname">${esc(p.englishName)}</div>` : ''}
          <div class="tp-chips tp-hero-chips">
            ${p.positions.map((pos) => `<span class="tp-chip ${roleChipClass(pos)}">${esc(positionLabel(pos))}</span>`).join('')}
            ${p.terms ? `<span class="tp-chip terms">${esc(termsLabel(p.terms))}</span>` : ''}
            <span class="tp-chip ${p.isDisabled ? 'status-disabled' : 'status-active'}">${esc(p.isDisabled ? t('tp.statusDisabled') : t('tp.statusActive'))}</span>
            ${tenure ? `<span class="tp-chip center">🗓️ ${esc(tenure)}</span>` : ''}
          </div>
          <div class="tp-hero-quick">
            ${p.email ? `<span>✉️ ${esc(p.email)}</span>` : ''}
            ${p.phone ? `<span>📞 ${esc(p.phone)}</span>` : ''}
            ${p.whatsappOrWechat ? `<span>💬 ${esc(p.whatsappOrWechat)}</span>` : ''}
            ${p.updatedAt ? `<span>🕒 ${esc(t('tp.lastUpdated', { date: formatDate(p.updatedAt) }))}</span>` : ''}
          </div>
        </div>
      </div>
    </div>

    <!-- INFO CARDS GRID -->
    <div class="tp-detail-grid">
      <!-- 1. ABOUT & TEACHING PROFILE -->
      <section class="tp-info-card">
        <div class="tp-info-card-head">
          <h3>📚 ${esc(t('tp.sectionOverview'))}</h3>
        </div>
        ${p.teachingPhilosophy ? `<blockquote class="tp-quote">“${esc(p.teachingPhilosophy)}”</blockquote>` : ''}
        <div class="tp-info-list">
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldBio'))}</div>
            ${valOrEmpty(p.bio)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldSubjectsTaught'))}</div>
            ${valOrEmpty(p.subjectsTaught)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEducation'))}</div>
            ${valOrEmpty(p.education)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldExperience'))}</div>
            ${valOrEmpty(p.teachingExperience)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldCertifications'))}</div>
            ${valOrEmpty(p.certifications)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldSpecialties'))}</div>
            ${valOrEmpty(p.specialties)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldHobbies'))}</div>
            ${valOrEmpty(p.hobbies)}
          </div>
        </div>
      </section>

      <!-- 2. PERSONAL & CONTACT -->
      <section class="tp-info-card">
        <div class="tp-info-card-head">
          <h3>👤 ${esc(t('tp.sectionPersonal'))}</h3>
        </div>
        <div class="tp-info-list">
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEnglishName'))}</div>
            ${valOrEmpty(p.englishName)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldChineseName'))}</div>
            ${valOrEmpty(p.chineseName)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldNickname'))}</div>
            ${valOrEmpty(p.nickname)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmail'))}</div>
            ${valOrEmpty(p.email)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldPhone'))}</div>
            ${valOrEmpty(p.phone)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldWhatsapp'))}</div>
            ${valOrEmpty(p.whatsappOrWechat)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldBirthday'))}</div>
            ${valOrEmpty(p.birthday ? formatDate(`${p.birthday}T00:00:00`) : '')}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldGender'))}</div>
            ${valOrEmpty(genderLabel(p.gender))}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldNationality'))}</div>
            ${valOrEmpty(p.nationality)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldLanguages'))}</div>
            ${valOrEmpty(p.languagesSpoken)}
          </div>
        </div>
      </section>

      <!-- 3. EMPLOYMENT & ASSIGNED CENTERS -->
      <section class="tp-info-card">
        <div class="tp-info-card-head">
          <h3>🏢 ${esc(t('tp.sectionEmployment'))}</h3>
          <span class="tp-chip terms">${esc(t('tp.managedByAdmin'))}</span>
        </div>
        <div class="tp-info-list">
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldPositions'))}</div>
            <div class="tp-chips" style="margin-top:0.2rem;">
              ${p.positions.length
                ? p.positions.map((pos) => `<span class="tp-chip ${roleChipClass(pos)}">${esc(positionLabel(pos))}</span>`).join('')
                : `<span class="tp-info-value empty">${esc(t('tp.notProvided'))}</span>`}
            </div>
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldTerms'))}</div>
            ${valOrEmpty(termsLabel(p.terms))}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmploymentDate'))}</div>
            ${valOrEmpty(p.employmentDate ? formatDate(`${p.employmentDate}T00:00:00`) : '')}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldTenure'))}</div>
            ${valOrEmpty(tenure)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldAssignedCenters'))}</div>
            <div class="tp-chips" style="margin-top:0.2rem;">
              ${p.assignedCenters.length
                ? p.assignedCenters.map((c) => `<span class="tp-chip center">🏢 ${esc(c.name)}</span>`).join('')
                : `<span class="tp-info-value empty">${esc(t('tp.notProvided'))}</span>`}
            </div>
          </div>
        </div>
      </section>

      <!-- 4. EMERGENCY CONTACT & HOME ADDRESS -->
      <section class="tp-info-card">
        <div class="tp-info-card-head">
          <h3>🆘 ${esc(t('tp.sectionEmergency'))}</h3>
        </div>
        <div class="tp-info-list">
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmergencyName'))}</div>
            ${valOrEmpty(p.emergencyContactName)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmergencyPhone'))}</div>
            ${valOrEmpty(p.emergencyContactNumber)}
          </div>
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldHomeAddress'))}</div>
            ${valOrEmpty(p.workerAddress)}
          </div>
        </div>
      </section>

      <!-- 5. RESIDENCY, EMPLOYER & CONTRACT (FROM EMPLOYEE PAGE) -->
      <section class="tp-info-card full-span">
        <div class="tp-info-card-head">
          <h3>🪪 ${esc(t('tp.sectionContract'))}</h3>
          <span class="tp-chip terms">${esc(t('tp.managedByAdmin'))}</span>
        </div>
        ${contractStat ? `<div class="tp-contract-banner ${esc(contractStat.level)}">${esc(contractStat.text)}</div>` : ''}
        <div class="tp-info-list">
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldResidency'))}</div>
            ${valOrEmpty(residencyLabel(p.residencyStatus))}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmployerName'))}</div>
            ${valOrEmpty(p.employerName)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldEmployerPhone'))}</div>
            ${valOrEmpty(p.employerContactNo)}
          </div>
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldIdDocType'))}</div>
            ${valOrEmpty(p.identityDocType)}
          </div>
          ${sensitiveItem('identityDocNo', t('tp.fieldIdDocNo'), p.identityDocNo)}
          <div class="tp-info-item">
            <div class="tp-info-label">${esc(t('tp.fieldIdDocIssue'))}</div>
            ${valOrEmpty(p.identityDocIssueDate)}
          </div>
          ${sensitiveItem('ssfNo', t('tp.fieldSsfNo'), p.ssfNo)}
          ${sensitiveItem('taxpayerNo', t('tp.fieldTaxpayerNo'), p.taxpayerNo)}
          ${p.residencyStatus === 'Non-Resident' ? `
            <div class="tp-info-item">
              <div class="tp-info-label">${esc(t('tp.fieldContractType'))}</div>
              ${valOrEmpty(p.contractType)}
            </div>
            <div class="tp-info-item">
              <div class="tp-info-label">${esc(t('tp.fieldContractStart'))}</div>
              ${valOrEmpty(p.contractStartDate)}
            </div>
            <div class="tp-info-item">
              <div class="tp-info-label">${esc(t('tp.fieldContractExpiry'))}</div>
              ${valOrEmpty(p.contractExpirationDate)}
            </div>
          ` : ''}
          <div class="tp-info-item full">
            <div class="tp-info-label">${esc(t('tp.fieldEmployerAddress'))}</div>
            ${valOrEmpty(p.employerAddress)}
          </div>
        </div>
      </section>

      <!-- 6. ADDITIONAL PER-TEACHER CUSTOM INFORMATION -->
      <section class="tp-info-card ${state.isManager ? '' : 'full-span'}">
        <div class="tp-info-card-head">
          <h3>🧩 ${esc(t('tp.sectionCustom'))}</h3>
          <button type="button" class="btn ghost small no-print" id="editCustomFieldsShortcutBtn">
            ✏️ ${esc(editBtnLabel)}
          </button>
        </div>
        ${p.customFields.length ? `
          <div class="tp-info-list">
            ${p.customFields.map((row) => `
              <div class="tp-info-item">
                <div class="tp-info-label">${esc(row.label || '—')}</div>
                <div class="tp-info-value">${esc(row.value || '—')}</div>
              </div>
            `).join('')}
          </div>
        ` : `<div class="tp-info-value empty">${esc(t('tp.emptyCustomFields'))}</div>`}
      </section>

      <!-- 7. INTERNAL MANAGER NOTES (MANAGERS/ADMINS ONLY) -->
      ${state.isManager ? `
        <section class="tp-info-card admin-notes-card">
          <div class="tp-info-card-head">
            <h3>🔒 ${esc(t('tp.sectionAdminNotes'))}</h3>
            <span class="tp-chip status-pending">${esc(t('tp.sectionAdminNotesHint'))}</span>
          </div>
          ${valOrEmpty(p.adminNotes)}
        </section>
      ` : ''}

      <!-- 8. PROFILE EDIT HISTORY -->
      ${edits.length ? `
        <section class="tp-info-card full-span no-print">
          <div class="tp-info-card-head">
            <h3>📜 ${esc(t('tp.sectionEditHistory'))}</h3>
          </div>
          <div class="tp-history-list">
            ${edits.slice(0, 8).map((ed) => {
              const keys = Object.keys(ed.changes || {});
              const st = normText(ed.status);
              return `
                <div class="tp-history-item">
                  <div>
                    <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                      ${renderStatusChip(st)}
                      <span style="font-weight:700;font-size:0.86rem;">${esc(formatDateTime(ed.submittedAt))}</span>
                      <span class="tp-history-meta">(${esc(t('tp.fieldsChangedCount', { count: keys.length }))})</span>
                    </div>
                    <div class="tp-history-fields">
                      ${keys.map((k) => {
                        const def = FIELD_BY_KEY[k];
                        return `<span class="tp-chip center">${k === 'photoDataUrl' ? '📷 ' : ''}${esc(def ? t(def.labelKey) : k)}</span>`;
                      }).join('')}
                    </div>
                    ${ed.note ? `<div class="tp-history-meta" style="margin-top:0.35rem;"><strong>${esc(t('tp.employeeNotePrefix'))}</strong> ${esc(ed.note)}</div>` : ''}
                    ${ed.reviewedAt ? `<div class="tp-history-meta" style="margin-top:0.2rem;">${esc(t('tp.reviewedBy'))}: ${esc(ed.reviewedByName || t('tp.posAdmin'))} · ${esc(formatDateTime(ed.reviewedAt))}${ed.reviewComment ? ` — "${esc(ed.reviewComment)}"` : ''}</div>` : ''}
                  </div>
                  <div>
                    <button type="button" class="btn ghost small" data-review-emp="${esc(empId)}" data-review-id="${esc(ed.editId)}" data-review-readonly="${state.isManager && st === 'pending' ? '0' : '1'}">
                      ${state.isManager && st === 'pending' ? '🔍 ' + esc(t('tp.reviewBtn')) : '👁️ ' + esc(t('tp.viewPendingBtn'))}
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}
    </div>
  `;

  // Bind detail-level buttons
  $('backToDirBtn')?.addEventListener('click', () => switchTab('directory'));
  $('printProfileBtn')?.addEventListener('click', () => window.print());
  $('openEditProfileBtn')?.addEventListener('click', () => openEditModal(empId, false));
  $('editCustomFieldsShortcutBtn')?.addEventListener('click', () => openEditModal(empId, false));
  $('editPendingBannerBtn')?.addEventListener('click', () => openEditModal(empId, false));
  $('quickPhotoBtn')?.addEventListener('click', () => openEditModal(empId, true));
  $('heroPhotoBtn')?.addEventListener('click', () => openEditModal(empId, true));
}

/* =========================================================
   EDIT PROFILE MODAL
========================================================= */
function openEditModal(empId, focusPhoto = false) {
  if (!state.isManager && empId !== state.currentEmpId) {
    empId = state.currentEmpId;
  }

  const published = getMergedProfile(empId);
  const pendingEdit = !state.isManager ? getPendingEditForEmp(empId) : null;

  // If teacher already has a pending edit, prefill form with their pending values over published
  const initial = { ...published };
  if (pendingEdit && pendingEdit.changes) {
    Object.entries(pendingEdit.changes).forEach(([k, diff]) => {
      if (diff && 'new' in diff) {
        initial[k] = k === 'customFields' ? normalizeCustomFields(diff.new) : diff.new;
      }
    });
  }

  state.editingEmpId = empId;
  state.editingPendingId = pendingEdit ? pendingEdit.editId : null;
  state.editPhotoDataUrl = initial.photoDataUrl || '';
  state.editCustomFields = normalizeCustomFields(initial.customFields).map((r) => ({ ...r }));
  state.photoBusy = false;

  // Modal headers & role notice
  $('editModalTitle').textContent = state.isManager
    ? t('tp.editModalTitleAdmin')
    : t('tp.editModalTitleTeacher');
  $('editModalSub').textContent = [published.englishName, published.chineseName, published.email]
    .filter(Boolean)
    .join(' · ');

  const noticeEl = $('editRoleNotice');
  noticeEl.className = `tp-notice ${state.isManager ? 'admin' : 'teacher'}`;
  noticeEl.textContent = state.isManager
    ? `✅ ${t('tp.editNoticeAdmin')}`
    : `⏳ ${t('tp.editNoticeTeacher')}`;

  // Fill fields
  const setV = (id, val) => { const el = $(id); if (el) el.value = val ?? ''; };
  setV('fEnglishName', initial.englishName);
  setV('fChineseName', initial.chineseName);
  setV('fNickname', initial.nickname);
  setV('fPhone', initial.phone);
  setV('fWhatsapp', initial.whatsappOrWechat);
  setV('fBirthday', initial.birthday);
  setV('fGender', initial.gender);
  setV('fNationality', initial.nationality);
  setV('fLanguages', initial.languagesSpoken);
  setV('fSubjectsTaught', initial.subjectsTaught);
  setV('fEducation', initial.education);
  setV('fExperience', initial.teachingExperience);
  setV('fCertifications', initial.certifications);
  setV('fSpecialties', initial.specialties);
  setV('fBio', initial.bio);
  setV('fPhilosophy', initial.teachingPhilosophy);
  setV('fHobbies', initial.hobbies);
  setV('fEmergencyName', initial.emergencyContactName);
  setV('fEmergencyPhone', initial.emergencyContactNumber);
  setV('fHomeAddress', initial.workerAddress);
  setV('fAdminNotes', published.adminNotes || '');
  setV('fEmployeeNote', pendingEdit?.note || '');

  // Admin notes vs Employee note visibility
  $('adminNotesEditGroup')?.classList.toggle('hidden', !state.isManager);
  $('employeeNoteGroup')?.classList.toggle('hidden', state.isManager);

  // Submit button text
  const submitBtn = $('submitEditModalBtn');
  if (submitBtn) {
    submitBtn.disabled = false;
    if (state.isManager) {
      submitBtn.textContent = `💾 ${t('tp.savePublishBtn')}`;
    } else if (pendingEdit) {
      submitBtn.textContent = `📤 ${t('tp.updatePendingSubmitBtn')}`;
    } else {
      submitBtn.textContent = `📤 ${t('tp.submitForApprovalBtn')}`;
    }
  }

  $('photoUploadStatus').textContent = '';
  $('photoUploadStatus').className = 'tp-photo-msg';
  renderEditPhotoPreview(published);
  renderCustomFieldsEditor();

  $('editModal')?.classList.remove('hidden');

  if (focusPhoto) {
    setTimeout(() => $('photoFileInput')?.click(), 80);
  }
}

function closeEditModal() {
  $('editModal')?.classList.add('hidden');
  state.editingEmpId = null;
  state.editingPendingId = null;
}

function renderEditPhotoPreview(publishedProfile) {
  const wrap = $('editPhotoPreview');
  const removeBtn = $('removePhotoBtn');
  const badge = $('editPhotoBadge');
  if (!wrap) return;

  const p = publishedProfile || getMergedProfile(state.editingEmpId);
  const name = p.englishName || p.email || '?';
  const grad = AVATAR_GRADIENTS[hashString(p.id || name) % AVATAR_GRADIENTS.length];
  wrap.style.background = grad;

  if (state.editPhotoDataUrl) {
    wrap.innerHTML = `<img src="${esc(state.editPhotoDataUrl)}" alt="${esc(name)}">`;
    removeBtn?.classList.remove('hidden');
  } else {
    wrap.innerHTML = esc(getInitials(name));
    removeBtn?.classList.add('hidden');
  }

  const changed = (state.editPhotoDataUrl || '') !== (p.photoDataUrl || '');
  if (badge) {
    if (changed) {
      badge.textContent = state.editPhotoDataUrl
        ? (p.photoDataUrl ? t('tp.photoUpdated') : t('tp.photoAdded'))
        : t('tp.photoRemoved');
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
}

function renderCustomFieldsEditor() {
  const listEl = $('customFieldsList');
  if (!listEl) return;

  if (!state.editCustomFields.length) {
    listEl.innerHTML = `<p class="tp-field-hint">${esc(t('tp.emptyCustomFields'))}</p>`;
    return;
  }

  listEl.innerHTML = state.editCustomFields
    .map((row, idx) => `
      <div class="tp-custom-row" data-custom-idx="${idx}">
        <input
          type="text"
          class="tp-custom-label"
          value="${esc(row.label)}"
          placeholder="${esc(t('tp.customLabelPlaceholder'))}"
        >
        <input
          type="text"
          class="tp-custom-value"
          value="${esc(row.value)}"
          placeholder="${esc(t('tp.customValuePlaceholder'))}"
        >
        <button type="button" class="tp-custom-remove" data-remove-custom="${idx}" aria-label="${esc(t('tp.removeFieldAria'))}">✕</button>
      </div>
    `)
    .join('');
}

function syncCustomFieldsFromDom() {
  const rows = [];
  document.querySelectorAll('#customFieldsList .tp-custom-row').forEach((rowEl) => {
    const label = rowEl.querySelector('.tp-custom-label')?.value.trim() || '';
    const value = rowEl.querySelector('.tp-custom-value')?.value.trim() || '';
    rows.push({ label, value });
  });
  state.editCustomFields = rows;
}

async function handleSelectedPhotoFile(file) {
  if (!file) return;
  const statusEl = $('photoUploadStatus');
  if (!file.type || !file.type.startsWith('image/')) {
    if (statusEl) {
      statusEl.textContent = t('tp.photoInvalid');
      statusEl.className = 'tp-photo-msg err';
    }
    return;
  }
  state.photoBusy = true;
  if (statusEl) {
    statusEl.textContent = t('tp.photoProcessing');
    statusEl.className = 'tp-photo-msg';
  }
  try {
    const dataUrl = await compressPhotoFile(file);
    state.editPhotoDataUrl = dataUrl;
    const kb = Math.round(((dataUrl.length * 3) / 4) / 1024);
    if (statusEl) {
      statusEl.textContent = t('tp.photoReady', { kb });
      statusEl.className = 'tp-photo-msg';
    }
    renderEditPhotoPreview();
  } catch (err) {
    console.error('Photo compression failed:', err);
    if (statusEl) {
      statusEl.textContent = t('tp.photoError');
      statusEl.className = 'tp-photo-msg err';
    }
  } finally {
    state.photoBusy = false;
  }
}

function collectEditFormValues() {
  syncCustomFieldsFromDom();
  const cleanCustom = state.editCustomFields.filter((r) => r.label || r.value);
  const g = (id) => ($(id)?.value || '').trim();
  return {
    photoDataUrl: state.editPhotoDataUrl || '',
    englishName: g('fEnglishName'),
    chineseName: g('fChineseName'),
    nickname: g('fNickname'),
    phone: g('fPhone'),
    whatsappOrWechat: g('fWhatsapp'),
    birthday: g('fBirthday'),
    gender: g('fGender'),
    nationality: g('fNationality'),
    languagesSpoken: g('fLanguages'),
    subjectsTaught: g('fSubjectsTaught'),
    education: g('fEducation'),
    teachingExperience: g('fExperience'),
    certifications: g('fCertifications'),
    specialties: g('fSpecialties'),
    bio: g('fBio'),
    teachingPhilosophy: g('fPhilosophy'),
    hobbies: g('fHobbies'),
    emergencyContactName: g('fEmergencyName'),
    emergencyContactNumber: g('fEmergencyPhone'),
    workerAddress: g('fHomeAddress'),
    customFields: cleanCustom
  };
}

function computeProfileDiff(published, proposed) {
  const changes = {};
  for (const def of FIELD_DEFS) {
    const k = def.key;
    if (def.isCustomFields) {
      const oldList = normalizeCustomFields(published.customFields);
      const newList = normalizeCustomFields(proposed.customFields);
      if (JSON.stringify(oldList) !== JSON.stringify(newList)) {
        changes[k] = { old: oldList, new: newList };
      }
    } else {
      const oldVal = String(published[k] ?? '').trim();
      const newVal = String(proposed[k] ?? '').trim();
      if (oldVal !== newVal) {
        changes[k] = { old: oldVal, new: newVal };
      }
    }
  }
  return changes;
}

async function findMatchingUserUid(empId, empEmail) {
  try {
    const direct = await get(ref(db, `users/${empId}`));
    if (direct.exists()) return empId;
    if (!empEmail) return null;
    const allUsersSnap = await get(ref(db, 'users'));
    if (!allUsersSnap.exists()) return null;
    const match = Object.entries(allUsersSnap.val()).find(
      ([, u]) => normText(u?.email) === normText(empEmail)
    );
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

async function applyPublishedChanges(empId, fieldsToApply, publishedProfile) {
  const now = new Date().toISOString();
  const profilePatch = {};
  const empPatch = {};
  const userPatch = {};

  Object.entries(fieldsToApply).forEach(([key, value]) => {
    const def = FIELD_BY_KEY[key];
    if (!def) return;
    if (def.target === 'profile') {
      profilePatch[key] = def.isCustomFields ? normalizeCustomFields(value) : value;
      if (key === 'nickname') {
        const cleanNick = String(value || '').trim();
        empPatch.displayName = cleanNick || null;
        userPatch.displayName = cleanNick || null;
      }
    } else if (def.target === 'employee' || def.target === 'contract') {
      if (def.empPath) empPatch[def.empPath] = value;
      if (def.userPath) userPatch[def.userPath] = value;
    }
  });

  profilePatch.updatedAt = now;
  profilePatch.updatedBy = state.user?.uid || '';
  profilePatch.updatedByName = state.currentDisplayName || state.user?.email || '';

  const tasks = [update(ref(db, `teacherProfiles/${empId}`), profilePatch)];

  if (Object.keys(empPatch).length > 0 && publishedProfile.hasEmployeeRecord) {
    empPatch.updatedAt = now;
    tasks.push(update(ref(db, `employees/${empId}`), empPatch));
  }

  let targetUid = null;
  if (Object.keys(userPatch).length > 0) {
    targetUid = await findMatchingUserUid(empId, publishedProfile.email);
    if (targetUid) {
      tasks.push(update(ref(db, `users/${targetUid}`), userPatch));
    }
  }

  await Promise.all(tasks);

  // Immediately refresh current user's header + cached display name if their own profile was updated
  if (
    ('nickname' in fieldsToApply || 'englishName' in fieldsToApply) &&
    (empId === state.currentEmpId || (targetUid && targetUid === state.user?.uid))
  ) {
    const nextNick = 'nickname' in fieldsToApply ? String(fieldsToApply.nickname || '').trim() : String(publishedProfile.nickname || '').trim();
    const nextEng = 'englishName' in fieldsToApply ? String(fieldsToApply.englishName || '').trim() : String(publishedProfile.englishName || '').trim();
    const nextDisplay = nextNick || nextEng || state.user?.email || '';
    if (nextDisplay) {
      state.currentDisplayName = nextDisplay;
      const emailEl = $('userEmail');
      if (emailEl) emailEl.textContent = nextDisplay;
      syncStoredUserDisplayName(state.user?.uid, nextDisplay);
    }
  }
}

async function handleSubmitEditModal() {
  if (state.photoBusy) return;
  const empId = state.editingEmpId;
  if (!empId) return;

  // Enforce permission strictly
  if (!state.isManager && empId !== state.currentEmpId) {
    toast(t('tp.accessDeniedTitle'), 'err');
    return;
  }

  const published = getMergedProfile(empId);
  const formVals = collectEditFormValues();
  if (published.englishName && !formVals.englishName) {
    toast(t('tp.fieldRequired', { field: t('tp.fieldEnglishName') }), 'warn');
    $('fEnglishName')?.focus();
    return;
  }
  const changes = computeProfileDiff(published, formVals);

  const newAdminNotes = state.isManager ? ($('fAdminNotes')?.value || '').trim() : '';
  const adminNotesChanged = state.isManager && newAdminNotes !== (published.adminNotes || '');

  if (Object.keys(changes).length === 0 && !adminNotesChanged) {
    toast(t('tp.noChangesDetected'), 'warn');
    return;
  }

  const submitBtn = $('submitEditModalBtn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (state.isManager) {
      // Master Admin / Manager edits publish immediately
      const valuesToApply = {};
      Object.entries(changes).forEach(([k, d]) => { valuesToApply[k] = d.new; });

      if (Object.keys(valuesToApply).length > 0) {
        await applyPublishedChanges(empId, valuesToApply, published);
      }

      if (adminNotesChanged) {
        await update(ref(db, `teacherProfileAdminNotes/${empId}`), {
          notes: newAdminNotes,
          updatedAt: new Date().toISOString(),
          updatedBy: state.user?.uid || '',
          updatedByName: state.currentDisplayName || ''
        });
      }

      logActivity('admin_edit_teacher_profile', {
        empId,
        empName: published.englishName,
        fields: Object.keys(changes),
        adminNotesUpdated: adminNotesChanged
      });

      closeEditModal();
      toast(`✅ ${t('tp.saveSuccessAdmin')}`, 'ok');
    } else {
      // Teacher / employee edits go into pending approval queue
      const note = ($('fEmployeeNote')?.value || '').trim();
      const now = new Date().toISOString();
      const payload = {
        empId,
        empName: published.englishName || state.currentDisplayName,
        empChineseName: published.chineseName || '',
        empEmail: published.email || state.user?.email || '',
        submittedByUid: state.user?.uid || '',
        submittedByName: state.currentDisplayName || state.user?.email || '',
        submittedAt: now,
        status: 'pending',
        note,
        changes,
        reviewedByUid: null,
        reviewedByName: null,
        reviewedAt: null,
        reviewComment: ''
      };

      const isUpdate = !!state.editingPendingId;
      if (isUpdate) {
        await update(ref(db, `teacherProfileEdits/${empId}/${state.editingPendingId}`), payload);
      } else {
        await set(push(ref(db, `teacherProfileEdits/${empId}`)), payload);
      }

      logActivity('submit_teacher_profile_edit', {
        empId,
        fields: Object.keys(changes),
        updatedExistingPending: isUpdate
      });

      closeEditModal();
      toast(`⏳ ${t(isUpdate ? 'tp.submitUpdatedTeacher' : 'tp.submitSuccessTeacher')}`, 'ok', 6000);
    }
  } catch (err) {
    console.error('Failed saving profile edit:', err);
    toast(`❌ ${t('tp.saveError')}`, 'err');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function handleWithdrawPending(empId, editId) {
  if (!state.isManager && empId !== state.currentEmpId) return;
  if (!confirm(t('tp.withdrawConfirm'))) return;

  try {
    await update(ref(db, `teacherProfileEdits/${empId}/${editId}`), {
      status: 'cancelled',
      cancelledAt: new Date().toISOString(),
      cancelledByUid: state.user?.uid || ''
    });
    logActivity('withdraw_teacher_profile_edit', { empId, editId });
    toast(t('tp.withdrawSuccess'), 'ok');
  } catch (err) {
    console.error('Withdraw error:', err);
    toast(t('tp.actionFailed'), 'err');
  }
}

/* =========================================================
   REVIEW & APPROVAL MODAL (SIDE-BY-SIDE DIFF)
========================================================= */
function renderDiffCellValue(key, val, isNew) {
  const def = FIELD_BY_KEY[key];
  if (def?.isPhoto) {
    if (!val) {
      return `<div class="${isNew ? 'tp-diff-new' : 'tp-diff-old'}"><span class="tp-diff-empty">${esc(t('tp.photoNone'))}</span></div>`;
    }
    return `
      <img
        src="${esc(val)}"
        alt="${esc(t('tp.fieldPhoto'))}"
        class="tp-diff-photo-thumb"
        data-lightbox-src="${esc(val)}"
        data-lightbox-caption="${esc(isNew ? t('tp.colProposed') : t('tp.colCurrent'))}"
      >
    `;
  }
  const text = def?.isCustomFields ? formatCustomFieldsText(val) : String(val ?? '').trim();
  if (!text) {
    return `<div class="${isNew ? 'tp-diff-new' : 'tp-diff-old'}"><span class="tp-diff-empty">${esc(t('tp.notProvided'))}</span></div>`;
  }
  return `<div class="${isNew ? 'tp-diff-new' : 'tp-diff-old'}">${esc(text)}</div>`;
}

function openReviewModal(empId, editId, readOnly = false) {
  // Security guard: non-managers can only inspect their own edits in read-only mode
  if (!state.isManager) {
    if (empId !== state.currentEmpId) return;
    readOnly = true;
  }

  const edit = state.editsByEmp[empId]?.[editId];
  if (!edit) return;

  const isPending = normText(edit.status) === 'pending';
  const canAct = state.isManager && isPending && !readOnly;
  const profile = getMergedProfile(empId);
  const changeEntries = Object.entries(edit.changes || {});

  state.reviewContext = { empId, editId, readOnly: !canAct };

  $('reviewModalTitle').textContent = t('tp.reviewModalTitle');
  $('reviewModalSub').innerHTML = `
    ${esc(profile.englishName || edit.empName || '')} ·
    ${esc(t('tp.submittedAt'))}: ${esc(formatDateTime(edit.submittedAt))}
    ${renderStatusChip(edit.status)}
  `;

  const approvedSet = new Set(Array.isArray(edit.approvedFields) ? edit.approvedFields : []);
  const isApproved = normText(edit.status) === 'approved';

  const body = $('reviewModalBody');
  body.innerHTML = `
    ${edit.note ? `
      <div class="tp-approval-note">
        <strong>${esc(t('tp.employeeNotePrefix'))}</strong> ${esc(edit.note)}
      </div>
    ` : ''}

    <div class="tp-diff-table-wrap">
      <table class="tp-diff-table">
        <thead>
          <tr>
            ${canAct ? `<th style="width:52px;text-align:center;">${esc(t('tp.colSelect'))}</th>` : ''}
            <th style="width:190px;">${esc(t('tp.colField'))}</th>
            <th>${esc(t('tp.colCurrent'))}</th>
            <th>${esc(t('tp.colProposed'))}</th>
          </tr>
        </thead>
        <tbody>
          ${changeEntries.map(([key, diff]) => {
            const def = FIELD_BY_KEY[key];
            const label = def ? t(def.labelKey) : key;
            const liveVal = isPending ? (profile[key] ?? diff?.old ?? '') : (diff?.old ?? '');
            const proposedVal = diff?.new ?? '';
            const fieldBadge = isApproved && approvedSet.size > 0
              ? (approvedSet.has(key)
                  ? ` <span class="tp-chip status-active" style="margin-top:4px;">✅</span>`
                  : ` <span class="tp-chip terms" style="margin-top:4px;">—</span>`)
              : '';
            return `
              <tr>
                ${canAct ? `<td style="text-align:center;"><input type="checkbox" class="tp-diff-check" data-diff-key="${esc(key)}" checked></td>` : ''}
                <td style="font-weight:700;color:var(--ink);">${key === 'photoDataUrl' ? '📷 ' : ''}${esc(label)}${fieldBadge}</td>
                <td>${renderDiffCellValue(key, liveVal, false)}</td>
                <td>${renderDiffCellValue(key, proposedVal, true)}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>

    ${canAct ? `
      <div class="tp-review-comment-box">
        <label for="adminReviewComment">${esc(t('tp.reviewCommentLabel'))}</label>
        <textarea id="adminReviewComment" rows="2" placeholder="${esc(t('tp.reviewCommentPlaceholder'))}"></textarea>
      </div>
    ` : (edit.reviewedAt ? `
      <div class="tp-approval-note" style="background:var(--dm-surface-2, #f8fbff);">
        <strong>${esc(t('tp.reviewedBy'))}:</strong> ${esc(edit.reviewedByName || t('tp.posAdmin'))} · ${esc(formatDateTime(edit.reviewedAt))}
        ${edit.reviewComment ? `<div style="margin-top:0.3rem;"><strong>${esc(t('tp.rejectedReasonLabel'))}</strong> ${esc(edit.reviewComment)}</div>` : ''}
      </div>
    ` : '')}
  `;

  const foot = $('reviewModalFoot');
  if (canAct) {
    const totalCount = changeEntries.length;
    foot.innerHTML = `
      <button type="button" class="btn ghost" id="cancelReviewBtn">${esc(t('tp.cancelBtn'))}</button>
      <button type="button" class="btn danger" id="rejectEditBtn">❌ ${esc(t('tp.rejectBtn'))}</button>
      <button type="button" class="btn success" id="approveEditBtn">✅ ${esc(t('tp.approveAllBtn'))} (${totalCount})</button>
    `;
    const syncApproveBtnText = () => {
      const btn = $('approveEditBtn');
      if (!btn) return;
      const checkedCount = document.querySelectorAll('#reviewModalBody .tp-diff-check:checked').length;
      if (checkedCount === totalCount) {
        btn.textContent = `✅ ${t('tp.approveAllBtn')} (${totalCount})`;
        btn.disabled = false;
      } else if (checkedCount > 0) {
        btn.textContent = `✅ ${t('tp.approveSelectedBtn')} (${checkedCount}/${totalCount})`;
        btn.disabled = false;
      } else {
        btn.textContent = `✅ ${t('tp.approveSelectedBtn')} (0/${totalCount})`;
        btn.disabled = true;
      }
    };
    body.querySelectorAll('.tp-diff-check').forEach((cb) => {
      cb.addEventListener('change', syncApproveBtnText);
    });
    $('cancelReviewBtn')?.addEventListener('click', closeReviewModal);
    $('rejectEditBtn')?.addEventListener('click', () => processReviewDecision(false));
    $('approveEditBtn')?.addEventListener('click', () => processReviewDecision(true));
  } else {
    foot.innerHTML = `<button type="button" class="btn primary" id="cancelReviewBtn">${esc(t('common.close'))}</button>`;
    $('cancelReviewBtn')?.addEventListener('click', closeReviewModal);
  }

  $('reviewModal')?.classList.remove('hidden');
}

function closeReviewModal() {
  $('reviewModal')?.classList.add('hidden');
  state.reviewContext = null;
}

async function processReviewDecision(approve) {
  if (!state.isManager || !state.reviewContext) return;
  const { empId, editId } = state.reviewContext;
  const edit = state.editsByEmp[empId]?.[editId];
  if (!edit || normText(edit.status) !== 'pending') {
    closeReviewModal();
    return;
  }

  const profile = getMergedProfile(empId);
  const empName = profile.englishName || edit.empName || t('common.unknown');
  const reviewComment = ($('adminReviewComment')?.value || '').trim();

  const approveBtn = $('approveEditBtn');
  const rejectBtn = $('rejectEditBtn');

  if (approve) {
    const checkedKeys = Array.from(document.querySelectorAll('#reviewModalBody .tp-diff-check:checked'))
      .map((cb) => cb.dataset.diffKey)
      .filter(Boolean);

    if (!checkedKeys.length) {
      toast(t('tp.selectAtLeastOneField'), 'warn');
      return;
    }

    if (!confirm(t('tp.confirmApprove', { count: checkedKeys.length, name: empName }))) {
      return;
    }

    if (approveBtn) approveBtn.disabled = true;
    if (rejectBtn) rejectBtn.disabled = true;

    try {
      const fieldsToApply = {};
      checkedKeys.forEach((k) => {
        if (edit.changes && edit.changes[k] && 'new' in edit.changes[k]) {
          fieldsToApply[k] = edit.changes[k].new;
        }
      });

      await applyPublishedChanges(empId, fieldsToApply, profile);

      const totalFields = Object.keys(edit.changes || {}).length;
      const autoNote = checkedKeys.length < totalFields
        ? t('tp.partialApprovedNote', { approved: checkedKeys.length, total: totalFields })
        : '';
      const finalComment = [autoNote, reviewComment].filter(Boolean).join(' · ');

      await update(ref(db, `teacherProfileEdits/${empId}/${editId}`), {
        status: 'approved',
        approvedFields: checkedKeys,
        reviewedByUid: state.user?.uid || '',
        reviewedByName: state.currentDisplayName || state.user?.email || '',
        reviewedAt: new Date().toISOString(),
        reviewComment: finalComment
      });

      logActivity('approve_teacher_profile_edit', {
        empId,
        empName,
        editId,
        approvedFields: checkedKeys
      });

      closeReviewModal();
      toast(`✅ ${t('tp.approveSuccess', { name: empName })}`, 'ok');
    } catch (err) {
      console.error('Approval failed:', err);
      toast(`❌ ${t('tp.actionFailed')}`, 'err');
      if (approveBtn) approveBtn.disabled = false;
      if (rejectBtn) rejectBtn.disabled = false;
    }
  } else {
    if (!confirm(t('tp.confirmReject', { name: empName }))) return;

    if (approveBtn) approveBtn.disabled = true;
    if (rejectBtn) rejectBtn.disabled = true;

    try {
      await update(ref(db, `teacherProfileEdits/${empId}/${editId}`), {
        status: 'rejected',
        reviewedByUid: state.user?.uid || '',
        reviewedByName: state.currentDisplayName || state.user?.email || '',
        reviewedAt: new Date().toISOString(),
        reviewComment
      });

      logActivity('reject_teacher_profile_edit', {
        empId,
        empName,
        editId,
        reviewComment
      });

      closeReviewModal();
      toast(t('tp.rejectSuccess'), 'warn');
    } catch (err) {
      console.error('Rejection failed:', err);
      toast(`❌ ${t('tp.actionFailed')}`, 'err');
      if (approveBtn) approveBtn.disabled = false;
      if (rejectBtn) rejectBtn.disabled = false;
    }
  }
}

/* =========================================================
   CSV EXPORT (ADMIN / MANAGER)
========================================================= */
function exportFilteredCsv() {
  if (!state.isManager) return;
  const rows = getFilteredProfiles();
  if (!rows.length) {
    toast(t('tp.noResultsTitle'), 'warn');
    return;
  }

  const headers = [
    'English Name',
    'Chinese Name',
    'Nickname',
    'Email',
    'Phone',
    'WhatsApp / WeChat',
    'Positions',
    'Assigned Centers',
    'Terms',
    'Employment Date',
    'Nationality',
    'Languages Spoken',
    'Subjects / Levels Taught',
    'Education',
    'Certifications',
    'Teaching Experience',
    'Specialties',
    'Bio',
    'Emergency Contact Name',
    'Emergency Contact Phone',
    'Home Address',
    'Has Photo',
    'Additional Info',
    'Status'
  ];

  const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((p) => [
      p.englishName,
      p.chineseName,
      p.nickname,
      p.email,
      p.phone,
      p.whatsappOrWechat,
      p.positions.join('; '),
      p.assignedCenters.map((c) => c.name).join('; '),
      p.terms,
      p.employmentDate,
      p.nationality,
      p.languagesSpoken,
      p.subjectsTaught,
      p.education,
      p.certifications,
      p.teachingExperience,
      p.specialties,
      p.bio,
      p.emergencyContactName,
      p.emergencyContactNumber,
      p.workerAddress,
      p.photoDataUrl ? 'Yes' : 'No',
      formatCustomFieldsText(p.customFields).replace(/\n/g, ' | '),
      p.isDisabled ? 'Disabled' : 'Active'
    ].map(csvCell).join(','))
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `teacher-profiles-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* =========================================================
   LIGHTBOX & TAB NAVIGATION
========================================================= */
function openLightbox(src, caption = '') {
  if (!src) return;
  $('lightboxImg').src = src;
  $('lightboxCaption').textContent = caption;
  $('photoLightbox')?.classList.remove('hidden');
}

function closeLightbox() {
  $('photoLightbox')?.classList.add('hidden');
  $('lightboxImg').src = '';
}

function switchTab(tab, empId = null) {
  if (!state.isManager) {
    state.activeTab = 'profile';
    state.selectedEmpId = state.currentEmpId;
    renderAll();
    return;
  }
  state.activeTab = tab;
  if (empId) state.selectedEmpId = empId;
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function handleInitialDeepLink() {
  if (state.initialDeepLinkHandled || !state.isManager) return;
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  const empParam = params.get('emp');

  if (tabParam === 'approvals') {
    state.initialDeepLinkHandled = true;
    state.activeTab = 'approvals';
    renderAll();
    if (empParam) {
      const pending = getPendingEditForEmp(empParam);
      if (pending) openReviewModal(empParam, pending.editId, false);
    }
    return;
  }

  if (empParam && state.employees[empParam]) {
    state.initialDeepLinkHandled = true;
    state.activeTab = 'profile';
    state.selectedEmpId = empParam;
    renderAll();
  }
}

/* =========================================================
   REALTIME SUBSCRIPTIONS
========================================================= */
let _preferredNamesSyncedOnce = false;
async function syncPreferredDisplayNamesToDirectory() {
  if (_preferredNamesSyncedOnce || !state.isManager) return;
  const empEntries = Object.entries(state.employees || {});
  const profEntries = Object.entries(state.profiles || {});
  if (!empEntries.length || !profEntries.length) return;
  _preferredNamesSyncedOnce = true;

  try {
    const usersSnap = await get(ref(db, 'users')).catch(() => null);
    const allUsers = usersSnap?.exists() ? (usersSnap.val() || {}) : {};
    const uidByEmail = {};
    Object.entries(allUsers).forEach(([uid, u]) => {
      const em = normText(u?.email);
      if (em) uidByEmail[em] = uid;
    });

    const patch = {};
    empEntries.forEach(([empId, emp]) => {
      if (!emp || typeof emp !== 'object') return;
      const desired = String(state.profiles?.[empId]?.nickname || '').trim();
      const curEmpDisp = String(emp.displayName || '').trim();
      if (desired !== curEmpDisp) {
        patch[`employees/${empId}/displayName`] = desired || null;
      }
      const targetUid = allUsers[empId] ? empId : uidByEmail[normText(emp.email)];
      if (targetUid) {
        const curUserDisp = String(allUsers[targetUid]?.displayName || '').trim();
        if (desired !== curUserDisp) {
          patch[`users/${targetUid}/displayName`] = desired || null;
        }
      }
    });

    if (Object.keys(patch).length > 0) {
      await update(ref(db), patch);
    }
  } catch (err) {
    console.warn('Background preferred display name sync skipped:', err);
  }
}

function subscribeData() {
  getCentersMeta()
    .then((meta) => {
      state.centers = meta || {};
      renderAll();
    })
    .catch((err) => console.warn('Failed to load centers metadata:', err));

  if (state.isManager) {
    onValue(ref(db, 'employees'), (snap) => {
      state.employees = snap.val() || {};
      renderAll();
      handleInitialDeepLink();
      syncPreferredDisplayNamesToDirectory();
    });

    onValue(ref(db, 'teacherProfiles'), (snap) => {
      state.profiles = snap.val() || {};
      renderAll();
      syncPreferredDisplayNamesToDirectory();
    });

    onValue(ref(db, 'teacherProfileAdminNotes'), (snap) => {
      state.adminNotes = snap.val() || {};
      renderAll();
    });

    onValue(ref(db, 'teacherProfileEdits'), (snap) => {
      state.editsByEmp = snap.val() || {};
      renderAll();
      handleInitialDeepLink();
    });
  } else {
    // Strictly subscribe ONLY to the teacher's own data paths
    const myId = state.currentEmpId;
    onValue(ref(db, `employees/${myId}`), (snap) => {
      state.employees = snap.exists() ? { [myId]: snap.val() } : {};
      renderAll();
    });

    onValue(ref(db, `teacherProfiles/${myId}`), (snap) => {
      state.profiles = snap.exists() ? { [myId]: snap.val() } : {};
      renderAll();
    });

    onValue(ref(db, `teacherProfileEdits/${myId}`), (snap) => {
      state.editsByEmp = snap.exists() ? { [myId]: snap.val() } : {};
      renderAll();
    });
  }
}

/* =========================================================
   EVENT BINDINGS
========================================================= */
function bindGlobalEvents() {
  // Admin tabs & bar
  $('tabBtnDirectory')?.addEventListener('click', () => switchTab('directory'));
  $('tabBtnApprovals')?.addEventListener('click', () => switchTab('approvals'));
  $('openMyProfileBtn')?.addEventListener('click', () => switchTab('profile', state.currentEmpId));
  $('exportCsvBtn')?.addEventListener('click', exportFilteredCsv);

  // Directory filters
  $('searchInput')?.addEventListener('input', (e) => {
    state.search = e.target.value;
    renderDirectory();
  });
  $('roleFilter')?.addEventListener('change', (e) => {
    state.roleFilter = e.target.value;
    renderDirectory();
  });
  $('centerFilter')?.addEventListener('change', (e) => {
    state.centerFilter = e.target.value;
    renderDirectory();
  });
  $('termsFilter')?.addEventListener('change', (e) => {
    state.termsFilter = e.target.value;
    renderDirectory();
  });
  $('pendingOnlyFilter')?.addEventListener('change', (e) => {
    state.pendingOnly = e.target.checked;
    renderDirectory();
  });
  $('showDisabledFilter')?.addEventListener('change', (e) => {
    state.showDisabled = e.target.checked;
    renderDirectory();
  });
  $('viewCardsBtn')?.addEventListener('click', () => {
    state.directoryView = 'cards';
    $('viewCardsBtn')?.classList.add('active');
    $('viewTableBtn')?.classList.remove('active');
    renderDirectory();
  });
  $('viewTableBtn')?.addEventListener('click', () => {
    state.directoryView = 'table';
    $('viewTableBtn')?.classList.add('active');
    $('viewCardsBtn')?.classList.remove('active');
    renderDirectory();
  });
  $('resetFiltersBtn')?.addEventListener('click', () => {
    state.search = '';
    state.roleFilter = 'all';
    state.centerFilter = 'all';
    state.termsFilter = 'all';
    state.pendingOnly = false;
    state.showDisabled = false;
    if ($('searchInput')) $('searchInput').value = '';
    if ($('roleFilter')) $('roleFilter').value = 'all';
    if ($('centerFilter')) $('centerFilter').value = 'all';
    if ($('termsFilter')) $('termsFilter').value = 'all';
    if ($('pendingOnlyFilter')) $('pendingOnlyFilter').checked = false;
    if ($('showDisabledFilter')) $('showDisabledFilter').checked = false;
    renderDirectory();
  });

  // Approval status filter pills
  $('approvalStatusPills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.tp-pill');
    if (!pill) return;
    state.approvalStatusFilter = pill.dataset.status || 'pending';
    renderApprovalsQueue();
  });

  // Delegated clicks inside main content
  $('appMain')?.addEventListener('click', (e) => {
    // Lightbox trigger
    const lb = e.target.closest('[data-lightbox-src]');
    if (lb) {
      e.stopPropagation();
      openLightbox(lb.dataset.lightboxSrc, lb.dataset.lightboxCaption || '');
      return;
    }

    // Review modal trigger
    const revBtn = e.target.closest('[data-review-emp]');
    if (revBtn) {
      e.stopPropagation();
      openReviewModal(
        revBtn.dataset.reviewEmp,
        revBtn.dataset.reviewId,
        revBtn.dataset.reviewReadonly === '1'
      );
      return;
    }

    // Withdraw pending request
    const wdBtn = e.target.closest('[data-withdraw-emp]');
    if (wdBtn) {
      e.stopPropagation();
      handleWithdrawPending(wdBtn.dataset.withdrawEmp, wdBtn.dataset.withdrawId);
      return;
    }

    // Dismiss feedback banner
    const disBtn = e.target.closest('[data-dismiss-banner]');
    if (disBtn) {
      state.dismissedBannerIds.add(disBtn.dataset.dismissBanner);
      renderProfileDetail(state.selectedEmpId || state.currentEmpId);
      return;
    }

    // Toggle sensitive field visibility
    const sensBtn = e.target.closest('[data-toggle-sensitive]');
    if (sensBtn) {
      const k = sensBtn.dataset.toggleSensitive;
      if (state.revealedSensitive.has(k)) state.revealedSensitive.delete(k);
      else state.revealedSensitive.add(k);
      renderProfileDetail(state.selectedEmpId || state.currentEmpId);
      return;
    }

    // Open profile card/row (managers only)
    const openEl = e.target.closest('[data-open-profile]');
    if (openEl && state.isManager) {
      switchTab('profile', openEl.dataset.openProfile);
    }
  });

  // Edit modal controls
  $('closeEditModalBtn')?.addEventListener('click', closeEditModal);
  $('cancelEditModalBtn')?.addEventListener('click', closeEditModal);
  $('submitEditModalBtn')?.addEventListener('click', handleSubmitEditModal);
  $('editModal')?.addEventListener('click', (e) => {
    if (e.target === $('editModal')) closeEditModal();
  });

  // Photo uploader controls
  const dropZone = $('photoDropZone');
  const fileInput = $('photoFileInput');
  $('choosePhotoBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });
  $('removePhotoBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    state.editPhotoDataUrl = '';
    if (fileInput) fileInput.value = '';
    $('photoUploadStatus').textContent = '';
    renderEditPhotoPreview();
  });
  dropZone?.addEventListener('click', () => fileInput?.click());
  dropZone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleSelectedPhotoFile(file);
  });
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleSelectedPhotoFile(file);
    e.target.value = '';
  });

  // Custom fields editor controls
  $('addCustomFieldBtn')?.addEventListener('click', () => {
    syncCustomFieldsFromDom();
    state.editCustomFields.push({ label: '', value: '' });
    renderCustomFieldsEditor();
    const rows = document.querySelectorAll('#customFieldsList .tp-custom-label');
    rows[rows.length - 1]?.focus();
  });
  $('customFieldsList')?.addEventListener('click', (e) => {
    const rem = e.target.closest('[data-remove-custom]');
    if (!rem) return;
    syncCustomFieldsFromDom();
    const idx = parseInt(rem.dataset.removeCustom, 10);
    if (!isNaN(idx)) {
      state.editCustomFields.splice(idx, 1);
      renderCustomFieldsEditor();
    }
  });

  // Review modal controls & lightbox inside review modal
  $('closeReviewModalBtn')?.addEventListener('click', closeReviewModal);
  $('reviewModal')?.addEventListener('click', (e) => {
    if (e.target === $('reviewModal')) { closeReviewModal(); return; }
    const lb = e.target.closest('[data-lightbox-src]');
    if (lb) openLightbox(lb.dataset.lightboxSrc, lb.dataset.lightboxCaption || '');
  });

  // Photo lightbox controls
  $('closeLightboxBtn')?.addEventListener('click', closeLightbox);
  $('photoLightbox')?.addEventListener('click', (e) => {
    if (e.target === $('photoLightbox')) closeLightbox();
  });

  // Escape closes top-most modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('photoLightbox')?.classList.contains('hidden')) { closeLightbox(); return; }
    if (!$('reviewModal')?.classList.contains('hidden')) { closeReviewModal(); return; }
    if (!$('editModal')?.classList.contains('hidden')) { closeEditModal(); }
  });
}

/* =========================================================
   BOOT
========================================================= */
let bootedUid = null;

function showBlocked(titleKey, bodyKey) {
  $('page-loader')?.classList.add('hidden');
  $('appMain')?.classList.add('hidden');
  const denied = $('accessDenied');
  if (denied) denied.classList.remove('hidden');
  if (titleKey && $('deniedTitle')) $('deniedTitle').textContent = t(titleKey);
  if (bodyKey && $('deniedBody')) $('deniedBody').textContent = t(bodyKey);
}

bindGlobalEvents();

onAuthStateChanged(auth, async (user) => {
  if (!user || user.isAnonymous) {
    window.location.href = 'index.html';
    return;
  }
  if (bootedUid === user.uid) return;
  bootedUid = user.uid;

  try {
    await i18nReady.catch(() => {});
    const resolved = await resolveCurrentUser(user);
    if (resolved.blocked) {
      showBlocked('tp.accessDeniedTitle', 'tp.accessDeniedBody');
      return;
    }

    state.user = user;
    state.userData = resolved.userData;
    state.currentEmpId = resolved.empId;
    state.isAdmin = resolved.isAdmin;
    state.isManager = resolved.isManager;
    state.currentDisplayName = resolved.displayName;
    state.selectedEmpId = resolved.empId;
    state.activeTab = resolved.isManager ? 'directory' : 'profile';

    if (resolved.empRecord) {
      state.employees[resolved.empId] = resolved.empRecord;
    }

    $('page-loader')?.classList.add('hidden');
    $('accessDenied')?.classList.add('hidden');
    $('appMain')?.classList.remove('hidden');

    renderAll();
    subscribeData();
  } catch (err) {
    console.error('Teacher Profiles init failed:', err);
    showBlocked('tp.accessDeniedTitle', 'tp.accessDeniedBody');
  }
});
