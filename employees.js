import { db, logout, requireAuth, firebaseConfig, getCentersMeta } from './auth.js';
import { ref, set, get, update, onValue, push, query, orderByKey, startAt, endAt } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth as getSecondaryAuth, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t, currentLanguage } from './employees-i18n.js';

await i18nReady.catch(() => {});

const KNOWN_ROLES = new Set([
  'English Teacher',
  'Math Teacher',
  'Chinese Teacher',
  'Tutorial Teacher',
  'Admin',
  'Manager',
  'Master Admin',
  'Custodian'
]);

function generateSecureTempPassword(length = 12) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const randIdx = (max) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const chars = [
    upper[randIdx(upper.length)],
    lower[randIdx(lower.length)],
    digits[randIdx(digits.length)],
    symbols[randIdx(symbols.length)]
  ];
  while (chars.length < length) chars.push(all[randIdx(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randIdx(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function translateRole(role) {
  const r = String(role || '').trim();
  if (!r) return '';
  return KNOWN_ROLES.has(r) ? t(`emp.roles.${r}`) : r;
}

function formatRolesDisplay(roles) {
  const list = Array.isArray(roles)
    ? roles
    : String(roles || '').split(',').map(s => s.trim()).filter(Boolean);
  return list.map(translateRole).filter(Boolean).join(', ');
}

function translateTerms(terms) {
  if (terms === 'Full-time') return t('emp.terms.fullTime');
  if (terms === 'Part-time') return t('emp.terms.partTime');
  return terms || '';
}

function getPageLabel(key) {
  return t(`emp.pages.${key}`, { defaultValue: key });
}

function formatCycleLabel(index, type) {
  const n = index + 1;
  const suffix = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  const ordinal = currentLanguage() === 'zh-TW' ? String(n) : `${n}${suffix}`;
  return t(type === 'in' ? 'emp.timeclock.thCycleIn' : 'emp.timeclock.thCycleOut', { ordinal });
}

const secondaryApp = initializeApp(firebaseConfig, 'SecondaryApp');
const secondaryAuth = getSecondaryAuth(secondaryApp);
const AUTHORIZED_EMAIL = "kumonchamps@gmail.com";
const auth = getAuth();
const mainContent = document.getElementById('mainContent');
const accessDenied = document.getElementById('accessDenied');

// ============================================
// 🏢 EMPLOYER CENTER ADDRESS MAP (autofill)
// ============================================
const EMPLOYER_CENTERS = {
  "Centro de Educação Kumon Champs": {
    chinese: "澳門荷蘭園大馬路113B號荷蘭花園C舖地下",
    english: "Ave Do Conselheiro Ferreira, De Almeida No. 113B R/C, C, Edf Ho Lan Fa Un"
  },
  "Centro de Educação Kumon Taipa Pac Tat": {
    chinese: "澳門氹仔永誠街120號, 百達花園第二座地下M座",
    english: "Rua De Viseu N˚ 120, Fast Garden, r/c, M, Taipa"
  },
  "Centro de Educação Kumon Tap Siac": {
    chinese: "澳門亞豐素街22B 翠麗大廈地下A舖",
    english: "Rua Afonso de Albuquerque, No. 22B RC-ARC Edif. Choi Lai"
  },
  "Centro de Educação Kumon Taipa Mei Keng": {
    chinese: "澳門氹仔柯維納馬路美景花園美德閣地下AU座",
    english: "NA TAIPA, ESTRADA GOVERNADOR ALBANO DE OLIVEIRA N° 24, MEI KENG FA UN RÉS-DO-CHÃO AU"
  },
   "Centro de Educação Long Kei ": {
    chinese:  "澳門下環鵝眉街2A-2B鵝眉大廈地下L2座",
    english:  ""
    },
  "Centro de Educação Kei Hok Fong": {
    chinese: "澳門氹仔柯維納馬路20號美景花園地下AO座",
    english: "Estrada Governador Albano de Oliveira, n.º20, Mei Keng Fa Un, r/c, AO, Taipa"
  },
  "Centro de Educação Oi Hok Fong 2 (EL Taipa)": {
    chinese: "氹仔基馬拉斯大馬路47號, 美景花園地下R座",
    english: "Avenida De Guimaraes 47, Mei Keng Fa Un, Res-Do-Chao R, Taipa, Macau"
  },
  "Centro de Educação Delight Learning (EL Macau)": {
    chinese: "澳門羅神父街14B-14C號其昌大廈地下A座(荷里活餐廳對面)",
    english: "Macau, Rua Do Padre Antonio Roliz Nos 14B-14C, Kei Cheong Res-Do-Chao A"
  },
  "Centro de Educação Wai Si (Wise Kids)": {
    chinese: "氹仔飛能便街72號地庫B座信虹花園第二期",
    english: ""
  }
};

// ============================================
// PERMISSION NORMALIZATION
// ============================================
const DASHBOARD_PERMISSION_ALIASES = {
  studentmanagement: 'studentManagement',

  newstudentlist: 'newStudentList',
  newstudent: 'newStudentList',
  studentlist: 'newStudentList',

  editstudent: 'editStudentDetails',
  editstudentdetails: 'editStudentDetails',
  editstudentdetail: 'editStudentDetails',

  timetable: 'timetable',
  monthlyreports: 'monthlyReports',
  progresscharts: 'progressCharts',
  attendance: 'attendance',
  followups: 'followUps',
  dropbook: 'dropBook',

  bulletin: 'bulletin',
  centrebulletin: 'bulletin',
  centerbulletin: 'bulletin',

  labeleditor: 'labelEditor',

  changeclasses: 'changeClasses',
  changeclass: 'changeClasses',
  changeClasses: 'changeClasses'
};

function normalizePermissionKey(key) {
  return String(key || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeDashboardPermissions(perms = {}) {
  const out = {};

  Object.entries(perms || {}).forEach(([key, value]) => {
    const normalizedKey = normalizePermissionKey(key);
    const canonicalKey = DASHBOARD_PERMISSION_ALIASES[normalizedKey] || key;

    // If any alias is true, make the canonical permission true
    if (value === true) {
      out[canonicalKey] = true;
    } else if (!(canonicalKey in out)) {
      out[canonicalKey] = value;
    }
  });

  return out;
}

function canonicalDashboardPermissionKey(key) {
  const normalizedKey = normalizePermissionKey(key);
  return DASHBOARD_PERMISSION_ALIASES[normalizedKey] || key;
}

function getEmpPositions(emp) {
  if (Array.isArray(emp.positions)) return emp.positions;
  if (emp.position) return [emp.position];
  return [];
}

async function checkAuthorization(user) {
  if (!user) {
    showAccessDenied(t('emp.access.loginFirstTitle'), `<p>${t('emp.access.noSession')}</p>`);
    return false;
  }
  const actualEmail = user.email?.toLowerCase() || '';
  const requiredEmail = AUTHORIZED_EMAIL.toLowerCase();

  if (actualEmail === requiredEmail) {
    grantAccess();
    return true;
  }

  try {
    const userSnap = await get(ref(db, `users/${user.uid}`));
    const userData = userSnap.val();
    if (userData) {
      const userPositions = getEmpPositions(userData).map(p => p.trim().toLowerCase());
      if (userPositions.includes('manager') || userPositions.includes('master admin')) {
        grantAccess();
        return true;
      }
    }

    const empSnap = await get(ref(db, 'employees'));
    const empData = empSnap.val();
    if (empData) {
      const matchingEmp = Object.values(empData).find(e => e.email?.toLowerCase() === user.email?.toLowerCase());
      if (matchingEmp) {
        const empPositions = getEmpPositions(matchingEmp).map(p => p.trim().toLowerCase());
        if (empPositions.includes('manager') || empPositions.includes('master admin')) {
          grantAccess();
          return true;
        }
      }
    }
  } catch (err) {
    console.error('❌ Error checking user role:', err);
  }

  showAccessDenied(
    t('emp.access.notAuthorizedTitle'),
    `<p><strong>${t('emp.access.notAuthorizedBody', { email: user.email || t('emp.access.notAvailable') })}</strong></p>`
  );
  return false;
}

function grantAccess() {
  if (accessDenied) accessDenied.classList.add('hidden');
  if (mainContent) {
    mainContent.classList.remove('hidden');
    mainContent.style.opacity = '1';
    mainContent.style.pointerEvents = 'auto';
  }
}

function showAccessDenied(title, messageHtml) {
  if (mainContent) mainContent.classList.add('hidden');
  if (accessDenied) {
    accessDenied.classList.remove('hidden');
    const content = accessDenied.querySelector('.access-denied-content');
    if (content) {
      content.innerHTML = `<h2>${title}</h2>${messageHtml}<button id="backToDashboard" class="primary" style="margin-top:1rem">${t('emp.access.backToCentersBtn')}</button>`;
    }
  }
  document.getElementById('backToDashboard')?.addEventListener('click', () => {
    window.location.href = 'centers.html';
  });
}

onAuthStateChanged(auth, async (user) => {
  const isAuthorized = await checkAuthorization(user);
  if (isAuthorized) {
    initApp();
  }
});

function initApp() {
  let employees = {};
  let currentQrData = "";
  let availableCenters = [];
  let currentTimeclockEmpId = null;
  let initialLoadDone = false;
  let currentEditingEmpId = null;
  let yearlyResetChecked = false;

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) { el.classList.remove('hidden'); el.style.display = 'flex'; }
  }
  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) { el.classList.add('hidden'); el.style.display = 'none'; }
  }

  // ============================================
// 👁️ VIEW / ✏️ EDIT MODE + 📄 CONTRACT DETAILS
// ============================================
let modalMode = 'edit';   // 'view' | 'edit'
let modalIsAdmin = true;

function setVal(id, v) { const el = document.getElementById(id); if (el) el.value = v ?? ''; }

function populateEmployerOptions() {
  const sel = document.getElementById('empEmployerName');
  if (!sel) return;
  sel.innerHTML = `<option value="">${t('emp.modal.selectCenter')}</option>` +
    Object.keys(EMPLOYER_CENTERS).map(n => `<option value="${n}">${n}</option>`).join('');
}

function onEmployerChange(e) {
  const addr = document.getElementById('empEmployerAddress');
  if (!addr) return;
  const info = EMPLOYER_CENTERS[e.target.value];
  if (info && (info.chinese || info.english)) {
    addr.value = [info.chinese, info.english].filter(Boolean).join('\n');
  } else if (e.target.value) {
    addr.value = '';
    addr.placeholder = t('emp.modal.phAddressManual');
  }
}

// Shows Contract Type / Start / Expiration ONLY for Non-Resident workers
function toggleResidencyFields() {
  const status = document.getElementById('empResidencyStatus')?.value;
  const isNonResident = status === 'Non-Resident';
  ['contractTypeGroup', 'contractStartGroup', 'contractExpirationGroup'].forEach(gid => {
    const g = document.getElementById(gid);
    if (g) g.style.display = isNonResident ? '' : 'none';
  });
  if (isNonResident) {
    const docType = document.getElementById('empIdentityDocType');
    if (docType && !docType.value) docType.value = "Non-Resident Worker's Identification Card";
  }
}

// 🚨 Alert banner inside the Details tab
function updateContractExpiryBadge() {
  const banner = document.getElementById('contractExpiryBanner');
  if (!banner) return;
  const status = document.getElementById('empResidencyStatus')?.value;
  const exp = document.getElementById('empContractExpirationDate')?.value;
  if (status !== 'Non-Resident' || !exp) {
    banner.style.display = 'none'; banner.textContent = ''; banner.className = '';
    return;
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.ceil((new Date(exp + 'T00:00:00') - today) / 86400000);
  banner.style.display = 'block';
  if (days < 0)        { banner.className = 'expired'; banner.textContent = t('emp.contract.expiredBanner', { days: Math.abs(days), date: exp }); }
  else if (days === 0) { banner.className = 'expired'; banner.textContent = t('emp.contract.expiresTodayBanner', { date: exp }); }
  else if (days <= 30) { banner.className = 'urgent';  banner.textContent = t('emp.contract.urgentBanner', { days, date: exp }); }
  else if (days <= 90) { banner.className = 'warn';    banner.textContent = t('emp.contract.warnBanner', { days, date: exp }); }
  else                 { banner.className = 'ok';      banner.textContent = t('emp.contract.validBanner', { date: exp, days }); }
}

// 🏷️ Small badge shown next to the name in the employee list
function getContractExpiryBadge(emp) {
  if (!emp || emp.residencyStatus !== 'Non-Resident') return '';
  const exp = emp.contract?.contractExpirationDate;
  if (!exp) return '';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.ceil((new Date(exp + 'T00:00:00') - today) / 86400000);
  if (days < 0)   return `<span class="contract-badge expired" title="${t('emp.contract.badgeExpiredTitle', { date: exp })}">${t('emp.contract.badgeExpired')}</span>`;
  if (days <= 30) return `<span class="contract-badge urgent" title="${t('emp.contract.badgeExpiresTitle', { date: exp })}">⏰ ${t('emp.contract.badgeDays', { days })}</span>`;
  if (days <= 90) return `<span class="contract-badge warn" title="${t('emp.contract.badgeExpiresTitle', { date: exp })}">⏳ ${t('emp.contract.badgeDays', { days })}</span>`;
  return '';
}

function populateContractFields(e) {
  const c = e.contract || {};
  setVal('empResidencyStatus', e.residencyStatus || '');
  setVal('empEmployerName', c.employerName || '');
  setVal('empEmployerContactNo', c.employerContactNo || '');
  setVal('empEmployerAddress', c.employerAddress || '');
  setVal('empIdentityDocType', c.identityDocType || '');
  setVal('empIdentityDocNo', c.identityDocNo || '');
  setVal('empIdentityDocIssueDate', c.identityDocIssueDate || '');
  setVal('empSsfNo', c.ssfNo || '');
  setVal('empTaxpayerNo', c.taxpayerNo || '');
  setVal('empContractStartDate', c.contractStartDate || '');
  setVal('empContractType', c.contractType || '');
  setVal('empContractExpirationDate', c.contractExpirationDate || '');
  setVal('empEmergencyContactName', c.emergencyContactName || '');
  setVal('empEmergencyContactNumber', c.emergencyContactNumber || '');
  setVal('empWorkerAddress', c.workerAddress || '');
  toggleResidencyFields();
  updateContractExpiryBadge();
}

function resetContractFields() {
  ['empResidencyStatus','empEmployerName','empEmployerContactNo','empEmployerAddress',
  'empIdentityDocType','empIdentityDocNo','empIdentityDocIssueDate','empSsfNo','empTaxpayerNo',
  'empContractStartDate','empContractType','empContractExpirationDate','empEmergencyContactName',
  'empEmergencyContactNumber','empWorkerAddress'].forEach(id => setVal(id, ''));
  toggleResidencyFields();
  updateContractExpiryBadge();
}

function applyModalMode() {
  const isView = modalMode === 'view';
  const modalContent = document.querySelector('#employeeModal .modal-content');
  if (modalContent) modalContent.classList.toggle('view-mode', isView);

  const editBtn = document.getElementById('editModeBtn');
  const saveBtnEl = document.getElementById('saveEmployee');
  const cancelBtnEl = document.getElementById('cancelModal');
  const title = document.getElementById('modalTitle');

  if (editBtn) editBtn.style.display = isView ? 'inline-flex' : 'none';
  if (saveBtnEl) saveBtnEl.style.display = isView ? 'none' : 'inline-flex';
  if (cancelBtnEl) cancelBtnEl.textContent = isView ? t('emp.modal.btnClose') : t('emp.modal.btnCancel');
  if (title) {
    const empId = document.getElementById('empId')?.value;
    title.textContent = isView ? t('emp.modal.titleView') : (empId ? t('emp.modal.titleEdit') : t('emp.modal.titleAdd'));
  }

  // Lock / unlock form fields
  document.querySelectorAll('#tab-details input, #tab-details select, #tab-details textarea, #tab-leave input')
    .forEach(el => { el.disabled = isView; });

  document.querySelectorAll('#tab-leave .edit-entitled-btn').forEach(b => b.disabled = isView);

  // Permissions stay admin-gated
  document.querySelectorAll('#tab-permissions input').forEach(input => {
    input.disabled = isView || !modalIsAdmin;
  });
}

function setupContractListeners() {
  populateEmployerOptions();
  document.getElementById('empEmployerName')?.addEventListener('change', onEmployerChange);
  document.getElementById('empResidencyStatus')?.addEventListener('change', () => {
    toggleResidencyFields();
    updateContractExpiryBadge();
  });
  document.getElementById('empContractExpirationDate')?.addEventListener('input', updateContractExpiryBadge);
  document.getElementById('editModeBtn')?.addEventListener('click', () => {
    modalMode = 'edit';
    applyModalMode();
    const empId = document.getElementById('empId')?.value;
    if (empId) loadTimeclock(empId, timeclockDateFilter?.value || null);
  });
}

  const searchInput = document.getElementById('searchEmployee');
  const tableBody = document.getElementById('employeeTableBody');
  const form = document.getElementById('employeeForm');
  const natSelect = document.getElementById('empNationality');
  const natOther = document.getElementById('empNationalityOther');
  const saveBtn = document.getElementById('saveEmployee');
  const cancelBtn = document.getElementById('cancelModal');
  const closeBtn = document.getElementById('closeModal');
  const addBtn = document.getElementById('addEmployeeBtn');
  const downloadQrBtn = document.getElementById('downloadQrBtn');
  const timeclockBody = document.getElementById('timeclockHistoryBody');
const exportBtn = document.getElementById('exportExcelBtn');
const monthPicker = document.getElementById('exportMonthPicker');

  // Export modal elements
  const exportModal = document.getElementById('exportModal');
  const closeExportModalBtn = document.getElementById('closeExportModal');
  const cancelExportBtn = document.getElementById('cancelExportBtn');
  const confirmExportBtn = document.getElementById('confirmExportBtn');

  const exportModeMonth = document.getElementById('exportModeMonth');
  const exportModeRange = document.getElementById('exportModeRange');

  const exportModalMonthPicker = document.getElementById('exportModalMonthPicker');
  const exportStartDate = document.getElementById('exportStartDate');
  const exportEndDate = document.getElementById('exportEndDate');

  const timeclockDateFilter = document.getElementById('timeclockDateFilter');
  const clearTimeclockFilter = document.getElementById('clearTimeclockFilter');

  document.getElementById('logoutBtn')?.addEventListener('click', logout);

  if (monthPicker) {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    monthPicker.value = `${yyyy}-${mm}`;
  }

  // ============================================
// 🔐 PERMISSIONS TAB - BULK ROLE/PAGE EDITOR
// ============================================

const PERMISSION_ROLES = [
  'English Teacher',
  'Math Teacher',
  'Chinese Teacher',
  'Tutorial Teacher',
  'Admin',
  'Manager',
  'Master Admin',
  'Custodian'
];

const PERMISSION_PAGE_LIST = [
  { key: 'studentManagement', label: 'Student Management' },
  { key: 'newStudentList', label: 'New Student List' },
  { key: 'editStudentDetails', label: 'Edit Student Details' },
  { key: 'changeClasses', label: 'Change Classes' },
  { key: 'timetable', label: 'Timetable' },
  { key: 'monthlyReports', label: 'Monthly Reports' },
  { key: 'progressCharts', label: 'Progress Charts' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'followUps', label: 'Follow Ups' },
  { key: 'dropBook', label: 'Drop Book' },
  { key: 'bulletin', label: 'Centre Bulletin' },
  { key: 'labelEditor', label: 'Label Editor' }
];

let permissionsDraft = {};
let permissionsBaseline = {};
let permissionsSaving = false;

function permEscapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function permissionsTabActive() {
  return document.getElementById('main-tab-permissions')?.classList.contains('active');
}

function getDraftPositionsArray(draft) {
  const knownPositions = PERMISSION_ROLES.filter(role => draft.positions.has(role));
  const hiddenPositions = draft.hiddenPositions || [];
  return [...new Set([...knownPositions, ...hiddenPositions])];
}

function defaultPermissionDraft(emp) {
  const dash = normalizeDashboardPermissions(emp?.permissions?.dashboardCards || {});
  const allPositions = getEmpPositions(emp).filter(Boolean);

  const knownPositions = new Set(
    allPositions.filter(position => PERMISSION_ROLES.includes(position))
  );

  const hiddenPositions = allPositions.filter(
    position => !PERMISSION_ROLES.includes(position)
  );

  const pages = {};
  PERMISSION_PAGE_LIST.forEach(page => {
    pages[page.key] = !!dash[page.key];
  });

  return {
    positions: knownPositions,
    hiddenPositions,
    pages
  };
}

function serializePermissionDraft(draft) {
  const pages = {};

  PERMISSION_PAGE_LIST.forEach(page => {
    pages[page.key] = !!draft.pages[page.key];
  });

  return {
    positions: getDraftPositionsArray(draft),
    pages
  };
}

function ensurePermissionDraft(empId) {
  if (!employees[empId]) return null;

  if (!permissionsDraft[empId]) {
    permissionsDraft[empId] = defaultPermissionDraft(employees[empId]);
  }

  if (!permissionsBaseline[empId]) {
    permissionsBaseline[empId] = JSON.stringify(
      serializePermissionDraft(defaultPermissionDraft(employees[empId]))
    );
  }

  return permissionsDraft[empId];
}

function isPermissionEmployeeChanged(empId) {
  const draft = permissionsDraft[empId];
  if (!draft) return false;

  if (!permissionsBaseline[empId] && employees[empId]) {
    permissionsBaseline[empId] = JSON.stringify(
      serializePermissionDraft(defaultPermissionDraft(employees[empId]))
    );
  }

  return JSON.stringify(serializePermissionDraft(draft)) !== permissionsBaseline[empId];
}

function getPermissionChangedIds() {
  return Object.keys(permissionsDraft).filter(empId => isPermissionEmployeeChanged(empId));
}

function hasPermissionChanges() {
  return getPermissionChangedIds().length > 0;
}

function buildPermissionDraftsFromEmployees() {
  permissionsDraft = {};
  permissionsBaseline = {};

  Object.entries(employees).forEach(([empId, emp]) => {
    const draft = defaultPermissionDraft(emp);
    permissionsDraft[empId] = draft;
    permissionsBaseline[empId] = JSON.stringify(serializePermissionDraft(draft));
  });

  updatePermissionSaveBar();
}

function populatePermissionFilters() {
  const roleFilter = document.getElementById('permissionsRoleFilter');
  if (roleFilter && roleFilter.options.length === 0) {
    roleFilter.innerHTML =
      `<option value="all">${permEscapeHtml(t('emp.permissionsTab.allRoles'))}</option>` +
      PERMISSION_ROLES
        .map(role => `<option value="${permEscapeHtml(role)}">${permEscapeHtml(translateRole(role))}</option>`)
        .join('');
  }

  const pageFilter = document.getElementById('permissionsPageFilter');
  if (pageFilter && pageFilter.options.length === 0) {
    pageFilter.innerHTML =
      `<option value="all">${permEscapeHtml(t('emp.permissionsTab.allPages'))}</option>` +
      PERMISSION_PAGE_LIST
        .map(page => `<option value="${permEscapeHtml(page.key)}">${permEscapeHtml(getPageLabel(page.key))}</option>`)
        .join('');
  }
}

function getFilteredPermissionEmployees() {
  const search = (document.getElementById('permissionsSearch')?.value || '').trim().toLowerCase();
  const roleFilter = document.getElementById('permissionsRoleFilter')?.value || 'all';
  const pageFilter = document.getElementById('permissionsPageFilter')?.value || 'all';
  const onlyChanged = document.getElementById('permissionsOnlyChanged')?.checked || false;

  return Object.entries(employees).filter(([empId, emp]) => {
    const draft = ensurePermissionDraft(empId);
    if (!draft) return false;

    const draftRoles = getDraftPositionsArray(draft);
    const positionsText = [
      draftRoles.join(' '),
      formatRolesDisplay(draftRoles)
    ].join(' ').toLowerCase();

    const searchText = [
      emp.englishName || '',
      emp.chineseName || '',
      emp.email || '',
      positionsText
    ].join(' ').toLowerCase();

    if (search && !searchText.includes(search)) return false;

    if (roleFilter !== 'all' && !draft.positions.has(roleFilter)) return false;

    if (pageFilter !== 'all' && !draft.pages[pageFilter]) return false;

    if (onlyChanged && !isPermissionEmployeeChanged(empId)) return false;

    return true;
  });
}

function buildPermissionsHead() {
  const thead = document.getElementById('permissionsThead');
  if (!thead) return;

  const roleColumns = PERMISSION_ROLES.map(role => {
    const roleLabel = translateRole(role);
    return `
      <th class="perm-role-th">
        <label class="perm-th-label" title="${permEscapeHtml(roleLabel)}">
          <input
            type="checkbox"
            class="perm-col-toggle"
            data-col-type="role"
            data-col-value="${permEscapeHtml(role)}"
          >
          <span>${permEscapeHtml(roleLabel)}</span>
        </label>
      </th>
    `;
  }).join('');

  const pageColumns = PERMISSION_PAGE_LIST.map(page => {
    const pageLabel = getPageLabel(page.key);
    return `
      <th class="perm-page-th">
        <label class="perm-th-label" title="${permEscapeHtml(pageLabel)}">
          <input
            type="checkbox"
            class="perm-col-toggle"
            data-col-type="page"
            data-col-value="${permEscapeHtml(page.key)}"
          >
          <span>${permEscapeHtml(pageLabel)}</span>
        </label>
      </th>
    `;
  }).join('');

  thead.innerHTML = `
    <tr>
      <th class="perm-employee-th">${permEscapeHtml(t('emp.permissionsTab.thEmployee'))}</th>
      ${roleColumns}
      ${pageColumns}
    </tr>
  `;
}

function findPermissionRow(empId) {
  return Array.from(
    document.querySelectorAll('#permissionsTableBody tr[data-emp-id]')
  ).find(row => row.dataset.empId === empId);
}

function updatePermissionRowChangedState(empId) {
  const row = findPermissionRow(empId);
  if (!row) return;

  const draft = permissionsDraft[empId];
  if (!draft) return;

  const changed = isPermissionEmployeeChanged(empId);

  row.classList.toggle('perm-changed', changed);

  const badge = row.querySelector('.perm-emp-changed-badge');
  if (badge) {
    badge.style.display = changed ? 'inline-block' : 'none';
  }

  const rolesLine = row.querySelector('.perm-emp-roles');
  if (rolesLine) {
    rolesLine.textContent = formatRolesDisplay(getDraftPositionsArray(draft)) || t('emp.permissionsTab.noRoles');
  }
}

function renderPermissionRows() {
  const tbody = document.getElementById('permissionsTableBody');
  if (!tbody) return;

  const totalColumns = 1 + PERMISSION_ROLES.length + PERMISSION_PAGE_LIST.length;
  const filteredEmployees = getFilteredPermissionEmployees();

  if (!filteredEmployees.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${totalColumns}" class="empty-state">
          ${permEscapeHtml(t('emp.permissionsTab.emptyFiltered'))}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filteredEmployees.map(([empId, emp]) => {
    const draft = ensurePermissionDraft(empId);
    const changed = isPermissionEmployeeChanged(empId);

    const statusBadge = emp.isDisabled === true
      ? `<span class="status-badge disabled">${permEscapeHtml(t('emp.list.statusDisabled'))}</span>`
      : `<span class="status-badge active">${permEscapeHtml(t('emp.list.statusActive'))}</span>`;

    const changedBadge = `
      <span
        class="status-badge perm-emp-changed-badge"
        style="background:var(--dm-amber-bg, #fef3c7);color:var(--dm-amber-text, #92400e);${changed ? '' : 'display:none;'}"
      >
        ${permEscapeHtml(t('emp.permissionsTab.badgeChanged'))}
      </span>
    `;

    const roleCells = PERMISSION_ROLES.map(role => {
      const roleLabel = translateRole(role);
      return `
        <td class="perm-cell" data-label="${permEscapeHtml(roleLabel)}">
          <input
            type="checkbox"
            class="perm-role"
            data-emp-id="${permEscapeHtml(empId)}"
            data-role="${permEscapeHtml(role)}"
            ${draft.positions.has(role) ? 'checked' : ''}
            aria-label="${permEscapeHtml(roleLabel)}"
          >
        </td>
      `;
    }).join('');

    const pageCells = PERMISSION_PAGE_LIST.map(page => {
      const pageLabel = getPageLabel(page.key);
      return `
        <td class="perm-cell" data-label="${permEscapeHtml(pageLabel)}">
          <input
            type="checkbox"
            class="perm-page"
            data-emp-id="${permEscapeHtml(empId)}"
            data-page="${permEscapeHtml(page.key)}"
            ${draft.pages[page.key] ? 'checked' : ''}
            aria-label="${permEscapeHtml(pageLabel)}"
          >
        </td>
      `;
    }).join('');

    return `
      <tr data-emp-id="${permEscapeHtml(empId)}" class="${changed ? 'perm-changed' : ''}">
        <td class="perm-employee-cell" data-label="${permEscapeHtml(t('emp.permissionsTab.thEmployee'))}">
          <div class="perm-emp-name">
            ${permEscapeHtml(String(emp.displayName || '').trim() || emp.englishName || '-')}
            ${statusBadge}
            ${changedBadge}
          </div>
          <div class="perm-emp-email">${permEscapeHtml(emp.email || '-')}</div>
          <div class="perm-emp-roles">
            ${permEscapeHtml(formatRolesDisplay(getDraftPositionsArray(draft)) || t('emp.permissionsTab.noRoles'))}
          </div>
        </td>
        ${roleCells}
        ${pageCells}
      </tr>
    `;
  }).join('');
}

function updatePermissionColumnToggles() {
  const rows = Array.from(
    document.querySelectorAll('#permissionsTableBody tr[data-emp-id]')
  );

  document.querySelectorAll('#permissionsThead .perm-col-toggle').forEach(header => {
    const type = header.dataset.colType;
    const value = header.dataset.colValue;

    let total = 0;
    let checkedCount = 0;

    rows.forEach(row => {
      const inputs = row.querySelectorAll(type === 'role' ? '.perm-role' : '.perm-page');

      inputs.forEach(input => {
        const matches =
          (type === 'role' && input.dataset.role === value) ||
          (type === 'page' && input.dataset.page === value);

        if (matches) {
          total++;
          if (input.checked) checkedCount++;
        }
      });
    });

    header.checked = total > 0 && checkedCount === total;
    header.indeterminate = checkedCount > 0 && checkedCount < total;
  });
}

function applyPermissionChange(empId, type, value, checked) {
  const draft = ensurePermissionDraft(empId);
  if (!draft) return;

  if (type === 'role') {
    if (checked) {
      draft.positions.add(value);
    } else {
      draft.positions.delete(value);
    }
  }

  if (type === 'page') {
    draft.pages[value] = checked;
  }

  updatePermissionRowChangedState(empId);
}

function handlePermissionCheckboxChange(e) {
  const input = e.target;

  if (!input.classList.contains('perm-role') && !input.classList.contains('perm-page')) {
    return;
  }

  const empId = input.dataset.empId;

  if (input.classList.contains('perm-role')) {
    applyPermissionChange(empId, 'role', input.dataset.role, input.checked);
  }

  if (input.classList.contains('perm-page')) {
    applyPermissionChange(empId, 'page', input.dataset.page, input.checked);
  }

  updatePermissionSaveBar();
  updatePermissionColumnToggles();
}

function handlePermissionColumnToggle(e) {
  const header = e.target.closest('.perm-col-toggle');
  if (!header) return;

  const type = header.dataset.colType;
  const value = header.dataset.colValue;
  const checked = header.checked;

  const rows = Array.from(
    document.querySelectorAll('#permissionsTableBody tr[data-emp-id]')
  );

  rows.forEach(row => {
    const empId = row.dataset.empId;

    const inputs = row.querySelectorAll(type === 'role' ? '.perm-role' : '.perm-page');

    inputs.forEach(input => {
      const matches =
        (type === 'role' && input.dataset.role === value) ||
        (type === 'page' && input.dataset.page === value);

      if (matches) {
        input.checked = checked;
      }
    });

    applyPermissionChange(empId, type, value, checked);
  });

  updatePermissionSaveBar();
  updatePermissionColumnToggles();
}

function bulkSetVisiblePages(value) {
  const rows = Array.from(
    document.querySelectorAll('#permissionsTableBody tr[data-emp-id]')
  );

  if (!rows.length) {
    alert(t('emp.permissionsTab.alertNoVisible'));
    return;
  }

  const confirmed = confirm(
    t(value ? 'emp.permissionsTab.confirmGrantAll' : 'emp.permissionsTab.confirmClearAll', { count: rows.length })
  );

  if (!confirmed) return;

  rows.forEach(row => {
    const empId = row.dataset.empId;

    row.querySelectorAll('.perm-page').forEach(cb => {
      cb.checked = value;
    });

    PERMISSION_PAGE_LIST.forEach(page => {
      applyPermissionChange(empId, 'page', page.key, value);
    });
  });

  updatePermissionSaveBar();
  updatePermissionColumnToggles();
}

function updatePermissionSaveBar() {
  const changedIds = getPermissionChangedIds();

  const summary = document.getElementById('permissionsChangeSummary');
  const saveBtn = document.getElementById('permissionsSaveBtn');
  const badge = document.getElementById('permissionsTabBadge');

  if (summary) {
    summary.textContent = changedIds.length
      ? t('emp.permissionsTab.unsavedCount', { count: changedIds.length })
      : t('emp.permissionsTab.noUnsaved');
  }

  if (saveBtn) {
    saveBtn.disabled = permissionsSaving || changedIds.length === 0;
  }

  if (badge) {
    if (changedIds.length > 0) {
      badge.textContent = changedIds.length > 99 ? '99+' : changedIds.length;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
}

function resetPermissionsTab() {
  if (!hasPermissionChanges()) {
    alert(t('emp.permissionsTab.alertNoReset'));
    return;
  }

  if (!confirm(t('emp.permissionsTab.confirmReset'))) return;

  buildPermissionDraftsFromEmployees();
  renderPermissionsTab();
}

async function savePermissionsTab() {
  const changedIds = getPermissionChangedIds();

  if (!changedIds.length) {
    alert(t('emp.permissionsTab.alertNoSave'));
    return;
  }

  const invalidEmployees = changedIds.filter(empId => {
    return getDraftPositionsArray(permissionsDraft[empId]).length === 0;
  });

  if (invalidEmployees.length) {
    const names = invalidEmployees
      .map(empId => String(employees[empId]?.displayName || '').trim() || employees[empId]?.englishName || empId)
      .join(', ');

    alert(t('emp.permissionsTab.alertSelectRole', { names }));
    return;
  }

  const saveBtn = document.getElementById('permissionsSaveBtn');
  const originalButtonText = saveBtn?.textContent || t('emp.permissionsTab.btnSave');

  permissionsSaving = true;

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = t('emp.permissionsTab.btnSaving');
  }

  try {
    const updates = {};
    const savedById = {};

    changedIds.forEach(empId => {
      const draft = permissionsDraft[empId];

      const positions = getDraftPositionsArray(draft);

      const pageValues = {};
      PERMISSION_PAGE_LIST.forEach(page => {
        pageValues[page.key] = !!draft.pages[page.key];
      });

      const dashboardCards = normalizeDashboardPermissions(pageValues);

      savedById[empId] = {
        positions,
        dashboardCards
      };

      updates[`employees/${empId}/positions`] = positions;
      updates[`employees/${empId}/position`] = positions[0] || '';
      updates[`employees/${empId}/permissions/dashboardCards`] = dashboardCards;
      updates[`employees/${empId}/updatedAt`] = new Date().toISOString();
    });

    await update(ref(db), updates);

    await Promise.all(
      changedIds.map(async empId => {
        const existingEmployee = employees[empId] || {};
        const { positions, dashboardCards } = savedById[empId];
        const centers = existingEmployee.permissions?.centers || {};

        employees[empId] = {
          ...existingEmployee,
          positions,
          position: positions[0] || '',
          permissions: {
            ...(existingEmployee.permissions || {}),
            centers,
            dashboardCards
          },
          updatedAt: new Date().toISOString()
        };

        const uid = await findUserUidForEmployee(empId, employees[empId]);

        if (uid) {
          await syncUserPermissionsToUserRecord(
            uid,
            centers,
            dashboardCards,
            positions,
            positions[0] || ''
          );
        }
      })
    );

    buildPermissionDraftsFromEmployees();
    renderPermissionsTab();

    alert(t('emp.permissionsTab.saveSuccess'));
  } catch (err) {
    console.error('Error saving permissions:', err);
    alert(t('emp.permissionsTab.saveFailed', { message: err.message }));
  } finally {
    permissionsSaving = false;

    if (saveBtn) {
      saveBtn.textContent = originalButtonText;
      updatePermissionSaveBar();
    }
  }
}

function renderPermissionsTab() {
  if (!document.getElementById('permissionsTableBody')) return;

  populatePermissionFilters();
  buildPermissionsHead();
  renderPermissionRows();
  updatePermissionColumnToggles();
  updatePermissionSaveBar();
}

function openPermissionsTab() {
  if (!hasPermissionChanges()) {
    buildPermissionDraftsFromEmployees();
  }

  renderPermissionsTab();
}

function refreshPermissionsTabIfVisible() {
  if (!permissionsTabActive()) return;

  if (hasPermissionChanges()) return;

  buildPermissionDraftsFromEmployees();
  renderPermissionsTab();
}

function setupPermissionsTab() {
  const permissionsTabButton = document.querySelector('[data-main-tab="permissions"]');
  permissionsTabButton?.addEventListener('click', openPermissionsTab);

  document.getElementById('permissionsSearch')?.addEventListener('input', () => {
    renderPermissionRows();
    updatePermissionColumnToggles();
    updatePermissionSaveBar();
  });

  document.getElementById('permissionsRoleFilter')?.addEventListener('change', () => {
    renderPermissionRows();
    updatePermissionColumnToggles();
    updatePermissionSaveBar();
  });

  document.getElementById('permissionsPageFilter')?.addEventListener('change', () => {
    renderPermissionRows();
    updatePermissionColumnToggles();
    updatePermissionSaveBar();
  });

  document.getElementById('permissionsOnlyChanged')?.addEventListener('change', () => {
    renderPermissionRows();
    updatePermissionColumnToggles();
    updatePermissionSaveBar();
  });

  document.getElementById('permissionsRefreshBtn')?.addEventListener('click', () => {
    buildPermissionDraftsFromEmployees();
    renderPermissionsTab();
  });

  document.getElementById('permissionsResetBtn')?.addEventListener('click', resetPermissionsTab);

  document.getElementById('permissionsSaveBtn')?.addEventListener('click', savePermissionsTab);

  document.getElementById('permGrantAllVisible')?.addEventListener('click', () => {
    bulkSetVisiblePages(true);
  });

  document.getElementById('permClearAllVisible')?.addEventListener('click', () => {
    bulkSetVisiblePages(false);
  });

  document.getElementById('permissionsTableBody')?.addEventListener(
    'change',
    handlePermissionCheckboxChange
  );

  document.getElementById('permissionsThead')?.addEventListener(
    'change',
    handlePermissionColumnToggle
  );
}

setupPermissionsTab();

window.addEventListener('beforeunload', (e) => {
  if (hasPermissionChanges()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

  exportBtn?.addEventListener('click', openExportModal);
  natSelect?.addEventListener('change', e => natOther.classList.toggle('visible', e.target.value === 'Others'));
  saveBtn?.addEventListener('click', saveEmployee);
  searchInput?.addEventListener('input', e => renderTable(e.target.value));
  addBtn?.addEventListener('click', () => openEmployeeModal(null, true));

  timeclockDateFilter?.addEventListener('change', (e) => {
    if (currentTimeclockEmpId) loadTimeclock(currentTimeclockEmpId, e.target.value || null);
  });
  clearTimeclockFilter?.addEventListener('click', (e) => {
    e.preventDefault();
    if (timeclockDateFilter) timeclockDateFilter.value = '';
    if (currentTimeclockEmpId) loadTimeclock(currentTimeclockEmpId, null);
  });

  window.resetPassword = async (email) => {
    if (!confirm(t('emp.list.confirmResetPw', { email }))) return;
    try {
      await sendPasswordResetEmail(auth, email);
      alert(t('emp.list.resetPwSuccess'));
    } catch (err) {
      alert(t('emp.list.resetPwFailed', { message: err.message }));
    }
  };

  window.verifyUser = async (uid, isVerified) => {
    if (!confirm(t(isVerified ? 'emp.verifications.confirmVerify' : 'emp.verifications.confirmReject'))) return;
    try {
      if (isVerified) {
        const userSnap = await get(ref(db, `users/${uid}`));
        const userData = userSnap.val();
        if (userData) {
          await update(ref(db, `users/${uid}`), { isVerified: true });
          const empSnap = await get(ref(db, `employees/${uid}`));
          if (!empSnap.exists()) {
            const empData = {
              englishName: userData.englishName || '',
              chineseName: userData.chineseName || '',
              email: userData.email || '',
              nationality: userData.nationality || '',
              positions: userData.positions || (userData.position ? [userData.position] : []),
              position: userData.position || (userData.positions ? userData.positions[0] : ''),
              employmentDate: userData.employmentDate || new Date().toISOString().split('T')[0],
              terms: userData.terms || 'Full-time',
              qrCode: `EMP_${uid.slice(0, 8)}`,
              permissions: {
                centers: userData.permissions?.centers || {},
                dashboardCards: normalizeDashboardPermissions(userData.permissions?.dashboardCards || {})
              },
              updatedAt: new Date().toISOString()
            };
            await set(ref(db, `employees/${uid}`), empData);
          }
        }
        alert(t('emp.verifications.verifySuccess'));
      } else {
        await update(ref(db, `users/${uid}`), { isVerified: false, status: 'rejected' });
        alert(t('emp.verifications.rejectSuccess'));
      }
    } catch (err) {
      console.error(err);
      alert(t('emp.verifications.updateFailed'));
    }
  };

  window.toggleEmpStatus = async (uid, disable) => {
    const emp = employees[uid];
    const name = emp?.englishName || t('emp.list.thisEmployee');
    if (!confirm(t(disable ? 'emp.list.confirmDisable' : 'emp.list.confirmEnable', { name }))) return;
    try {
      await update(ref(db, `employees/${uid}`), { isDisabled: disable });
      await update(ref(db, `users/${uid}`), { isDisabled: disable });
      alert(t(disable ? 'emp.list.disabledSuccess' : 'emp.list.enabledSuccess', { name }));
    } catch (err) {
      console.error('Toggle error:', err);
      alert(t('emp.list.toggleStatusFailed'));
    }
  };

  async function seedMasterAdmin() {
    const empSnap = await get(ref(db, 'employees'));
    const empData = empSnap.val() || {};
    const hasMaster = Object.values(empData).some(e => e.email?.toLowerCase() === 'kumonchamps@gmail.com');
    if (!hasMaster) {
      const usersSnap = await get(ref(db, 'users'));
      const usersData = usersSnap.val() || {};
      let masterUid = Object.keys(usersData).find(uid => usersData[uid].email?.toLowerCase() === 'kumonchamps@gmail.com');
      if (masterUid) {
        await set(ref(db, `employees/${masterUid}`), {
          englishName: 'Kumon Master Admin',
          email: 'kumonchamps@gmail.com',
          positions: ['Master Admin'],
          position: 'Master Admin',
          terms: 'Full-time',
          employmentDate: new Date().toISOString().split('T')[0],
          isVerified: true,
          mustChangePassword: false,
          permissions: { centers: {}, dashboardCards: {} }
        });
      }
    }
  }

  function loadEmployees() {
    onValue(ref(db, 'employees'), (snapshot) => {
      employees = snapshot.val() || {};
      renderTable();
      refreshPermissionsTabIfVisible();
      if (!initialLoadDone) {
        initialLoadDone = true;
        updateIncompleteBadge();
        if (!yearlyResetChecked) {
          yearlyResetChecked = true;
          performYearlyLeaveReset();
        }
      }
    }, { onlyOnce: false });
  }

  async function performYearlyLeaveReset() {
    const currentYear = new Date().getFullYear();
    const updates = {};
    Object.entries(employees).forEach(([empId, emp]) => {
      const leave = emp.leaveEntitlement || {};
      if (!leave.lastResetYear) {
        updates[`employees/${empId}/leaveEntitlement/lastResetYear`] = currentYear;
      } else if (currentYear > leave.lastResetYear) {
        updates[`employees/${empId}/leaveEntitlement/annualUsed`] = 0;
        updates[`employees/${empId}/leaveEntitlement/sickUsed`] = 0;
        updates[`employees/${empId}/leaveEntitlement/timeOffUsed`] = 0;
        updates[`employees/${empId}/leaveEntitlement/lastResetYear`] = currentYear;
      }
    });
    if (Object.keys(updates).length > 0) {
      try {
        await update(ref(db), updates);
        console.log(`✅ Yearly leave reset completed.`);
      } catch (err) {
        console.error('❌ Error during yearly leave reset:', err);
      }
    }
  }

  function loadVerifications() {
    onValue(ref(db, 'users'), (snapshot) => {
      const users = snapshot.val() || {};
      const tbody = document.getElementById('verificationsTableBody');
      if (!tbody) return;
      tbody.innerHTML = '';
      const pending = Object.entries(users).filter(([uid, u]) => !u.isVerified);
      const vBadge = document.getElementById('verificationsBadge');
      if (vBadge) {
        if (pending.length > 0) {
          vBadge.textContent = pending.length > 99 ? '99+' : pending.length;
          vBadge.classList.remove('hidden');
        } else {
          vBadge.classList.add('hidden');
        }
      }
      if (pending.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty-state">${permEscapeHtml(t('emp.verifications.empty'))}</td></tr>`;
        return;
      }
      pending.forEach(([uid, u]) => {
        const row = document.createElement('tr');
        const userPositions = formatRolesDisplay(getEmpPositions(u)) || '-';
        const regDate = u.createdAt ? new Date(u.createdAt).toLocaleDateString(currentLanguage()) : '-';
        row.innerHTML = `
          <td data-label="${permEscapeHtml(t('emp.verifications.dlEmail'))}">${permEscapeHtml(u.email || '-')}</td>
          <td data-label="${permEscapeHtml(t('emp.verifications.dlName'))}">${permEscapeHtml(u.englishName || '-')}</td>
          <td data-label="${permEscapeHtml(t('emp.verifications.dlPosition'))}">${permEscapeHtml(userPositions)}</td>
          <td data-label="${permEscapeHtml(t('emp.verifications.dlRegistered'))}">${permEscapeHtml(regDate)}</td>
          <td data-label="">
            <div class="student-actions">
              <button type="button" class="primary js-verify-approve">${permEscapeHtml(t('emp.verifications.btnVerify'))}</button>
              <button type="button" class="danger js-verify-reject">${permEscapeHtml(t('emp.verifications.btnReject'))}</button>
            </div>
          </td>
        `;
        row.querySelector('.js-verify-approve')?.addEventListener('click', () => window.verifyUser(uid, true));
        row.querySelector('.js-verify-reject')?.addEventListener('click', () => window.verifyUser(uid, false));
        tbody.appendChild(row);
      });
    });
  }

  async function loadCentersForPermissions() {
    const centerPermsContainer = document.getElementById('centerPermissions');
    if (!centerPermsContainer) return;
    try {
      const centers = await getCentersMeta();
      if (centers && Object.keys(centers).length) {
        availableCenters = Object.entries(centers).map(([id, data]) => ({ id, name: data.name || id }));
        centerPermsContainer.innerHTML = '';
        Object.entries(centers).forEach(([centerId, centerData]) => {
          const label = document.createElement('label');
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = centerId;
          label.appendChild(checkbox);
          label.appendChild(document.createTextNode(`${centerData.name || centerId}`));
          centerPermsContainer.appendChild(label);
        });
      }
    } catch (err) {
      console.error("Error loading centers for permissions:", err);
    }
  }

  loadEmployees();
  loadVerifications();
  loadCentersForPermissions();
  setupTabs();
  seedMasterAdmin();
  setupLeaveEntitlementListeners();
  setupContractListeners();

function renderTable(filter = '') {
  const lower = filter.toLowerCase();
  const filtered = Object.entries(employees).filter(([_, e]) => {
    const rawPos = getEmpPositions(e);
    const positionsStr = [rawPos.join(' '), formatRolesDisplay(rawPos)].join(' ').toLowerCase();
    return (e.displayName || '').toLowerCase().includes(lower) ||
      e.englishName?.toLowerCase().includes(lower) ||
      (e.chineseName || '').toLowerCase().includes(lower) ||
      positionsStr.includes(lower) ||
      e.email?.toLowerCase().includes(lower);
  });

  tableBody.innerHTML = filtered.length === 0
    ? `<tr><td colspan="6" class="empty-state">${permEscapeHtml(t('emp.list.empty'))}</td></tr>`
    : '';

  filtered.forEach(([id, e]) => {
    const isDisabled = e.isDisabled === true;
    const rowClass = isDisabled ? 'disabled-row' : '';
    const statusBadge = isDisabled
      ? `<span class="status-badge disabled">${permEscapeHtml(t('emp.list.statusDisabled'))}</span>`
      : `<span class="status-badge active">${permEscapeHtml(t('emp.list.statusActive'))}</span>`;
    const toggleBtnText = isDisabled ? t('emp.list.btnEnable') : t('emp.list.btnDisable');
    const toggleBtnClass = isDisabled ? 'secondary' : 'danger';
    const positionsText = formatRolesDisplay(getEmpPositions(e)) || '-';
    const termsText = translateTerms(e.terms || '');
    const expiryBadge = getContractExpiryBadge(e);
    const row = document.createElement('tr');
    row.className = rowClass;
    const displayPrimary = String(e.displayName || '').trim() || e.englishName || '';
    const legalSub = (e.displayName && e.englishName && String(e.displayName).trim() !== String(e.englishName).trim())
      ? `<div style="font-size:0.78rem;color:#64748b;">${permEscapeHtml(e.englishName)}</div>`
      : '';
    row.innerHTML = `
      <td data-label="${permEscapeHtml(t('emp.list.dlName'))}">${permEscapeHtml(displayPrimary)} ${statusBadge}${expiryBadge}${legalSub}</td>
      <td data-label="${permEscapeHtml(t('emp.list.dlChinese'))}">${permEscapeHtml(e.chineseName || '-')}</td>
      <td data-label="${permEscapeHtml(t('emp.list.dlEmail'))}">${permEscapeHtml(e.email || '-')}</td>
      <td data-label="${permEscapeHtml(t('emp.list.dlPosition'))}">${permEscapeHtml(positionsText)}</td>
      <td data-label="${permEscapeHtml(t('emp.list.dlTerms'))}">${permEscapeHtml(termsText)}</td>
      <td data-label="">
        <div class="student-actions">
          <button type="button" class="secondary js-emp-view">${permEscapeHtml(t('emp.list.btnView'))}</button>
          <button type="button" class="secondary js-emp-reset" title="${permEscapeHtml(t('emp.list.btnResetTitle'))}" style="background:var(--dm-surface-2, #f8f9fa);color:var(--dm-accent-bright, #4682B4);border:1px solid var(--dm-border-strong, #cbd5e1);">${permEscapeHtml(t('emp.list.btnReset'))}</button>
          <button type="button" class="${toggleBtnClass} js-emp-toggle">${permEscapeHtml(toggleBtnText)}</button>
        </div>
      </td>
    `;
    row.querySelector('.js-emp-view')?.addEventListener('click', () => window.viewEmp(id));
    row.querySelector('.js-emp-reset')?.addEventListener('click', () => window.resetPassword(e.email));
    row.querySelector('.js-emp-toggle')?.addEventListener('click', () => window.toggleEmpStatus(id, !isDisabled));
    tableBody.appendChild(row);
  });
}

  async function openEmployeeModal(id, startInEditMode = false) {
    modalMode = startInEditMode ? 'edit' : (id ? 'view' : 'edit');
    openModal('employeeModal');
    document.getElementById('modalTitle').textContent = id ? t('emp.modal.titleEdit') : t('emp.modal.titleAdd');
    document.querySelectorAll('#employeeModal .tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('#employeeModal .tab-content').forEach(c => c.classList.remove('active'));
    document.querySelector('#employeeModal .tab-btn[data-tab="details"]').classList.add('active');
    document.getElementById('tab-details').classList.add('active');
    form.reset();
    natOther.classList.remove('visible');

    const pwField = document.getElementById('passwordFieldContainer');
    if (pwField) {
      pwField.style.display = id ? 'none' : 'block';
      if (!id) document.getElementById('empPassword').value = generateSecureTempPassword();
    }

    if (id && employees[id]) {
      const e = employees[id];
      document.getElementById('empId').value = id;
      document.getElementById('empEnglish').value = e.englishName || '';
      document.getElementById('empChinese').value = e.chineseName || '';
      document.getElementById('empEmail').value = e.email || '';
      document.getElementById('empNationality').value = ['Filipino', 'Chinese', 'Portuguese'].includes(e.nationality) ? e.nationality : 'Others';
      if (!['Filipino', 'Chinese', 'Portuguese'].includes(e.nationality)) natOther.value = e.nationality || '';

      document.querySelectorAll('#empPositionsGroup input').forEach(cb => cb.checked = false);
      const empPositions = getEmpPositions(e);
      empPositions.forEach(pos => {
        const cb = document.querySelector(`#empPositionsGroup input[value="${pos}"]`);
        if (cb) cb.checked = true;
      });

      document.getElementById('empDate').value = e.employmentDate || new Date().toISOString().split('T')[0];
      document.getElementById('empTerms').value = e.terms || 'Full-time';

      const leaveData = e.leaveEntitlement || {};
      document.getElementById('empAnnualLeave').value = leaveData.annual || '';
      document.getElementById('empSickLeave').value = leaveData.sick || '';
      document.getElementById('empTimeOff').value = leaveData.timeOff || '';

      toggleLeaveFields();

      currentQrData = e.qrCode || `EMP_${id}`;
      const selectedDate = timeclockDateFilter?.value || null;
      loadTimeclock(id, selectedDate);

      if (id) loadLeaveEntitlement(id);
      populateContractFields(e);

      const perms = e.permissions || {};
      const centerPerms = perms.centers || {};
      const dashPerms = normalizeDashboardPermissions(perms.dashboardCards || {});

      setTimeout(() => {
        document.querySelectorAll('#centerPermissions input').forEach(cb => {
          cb.checked = !!centerPerms[cb.value];
        });

        document.querySelectorAll('#dashboardPermissions input').forEach(cb => {
          const canonicalKey = canonicalDashboardPermissionKey(cb.value);
          cb.checked = !!dashPerms[canonicalKey];
        });
      }, 100);
    } else {
      document.getElementById('empId').value = '';
      document.getElementById('empDate').value = new Date().toISOString().split('T')[0];
      document.getElementById('empAnnualLeave').value = '';
      document.getElementById('empSickLeave').value = '';
      document.getElementById('empTimeOff').value = '';
      document.getElementById('annualEntitled').textContent = '0';
      document.getElementById('annualUsed').textContent = '0';
      document.getElementById('annualBalance').textContent = '0';
      document.getElementById('sickEntitled').textContent = '0';
      document.getElementById('sickUsed').textContent = '0';
      document.getElementById('sickBalance').textContent = '0';
      document.getElementById('partTimeUsed').textContent = '0';

      currentQrData = `EMP_${crypto.randomUUID().slice(0, 8)}`;
      resetContractFields();
      document.querySelectorAll('#empPositionsGroup input').forEach(cb => cb.checked = false);
      setTimeout(() => {
        document.querySelectorAll('#tab-permissions input').forEach(cb => cb.checked = false);
      }, 100);
    }

    const currentUserEmail = auth.currentUser?.email?.toLowerCase();
    let isAdmin = currentUserEmail === 'kumonchamps@gmail.com';
    if (!isAdmin && auth.currentUser) {
      try {
        const userSnap = await get(ref(db, `users/${auth.currentUser.uid}`));
        const userData = userSnap.val();
        if (userData) {
          const userPositions = getEmpPositions(userData).map(p => p.trim().toLowerCase());
          if (userPositions.includes('manager') || userPositions.includes('master admin')) isAdmin = true;
        }
        if (!isAdmin) {
          const empSnap = await get(ref(db, 'employees'));
          const empData = empSnap.val();
          if (empData) {
            const matchingEmp = Object.values(empData).find(e => e.email?.toLowerCase() === currentUserEmail);
            if (matchingEmp) {
              const empPositions = getEmpPositions(matchingEmp).map(p => p.trim().toLowerCase());
              if (empPositions.includes('manager') || empPositions.includes('master admin')) isAdmin = true;
            }
          }
        }
      } catch (err) { console.error('Error checking admin status:', err); }
    }
    modalIsAdmin = isAdmin;                        // ✅ now reflects the FINAL value
    const permInputs = document.querySelectorAll('#tab-permissions input');
    const permMsg = document.getElementById('permissionsLockedMsg');
    if (!isAdmin) {
      permInputs.forEach(input => input.disabled = true);
      permMsg.style.display = 'block';
    } else {
      permInputs.forEach(input => input.disabled = false);
      permMsg.style.display = 'none';
    }

    const qrContainer = document.getElementById('qrContainer');
    if (qrContainer) {
      qrContainer.querySelectorAll('canvas, img.qrcode').forEach(el => {
        if (el.id !== 'empQrImg') el.remove();
      });
    }
    generateQR(currentQrData);
    applyModalMode();
  }

  function generateQR(text) {
    const qrImg = document.getElementById('empQrImg');
    if (!qrImg || !text) return;
    qrImg.style.opacity = '0.5';
    qrImg.alt = t('emp.modal.qrGenerating');
    qrImg.src = '';
    if (typeof window.QRCode === 'undefined') return;
    try {
      const tempDiv = document.createElement('div');
      tempDiv.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;';
      document.body.appendChild(tempDiv);
      new window.QRCode(tempDiv, { text: text, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel.H });
      setTimeout(() => {
        const generated = tempDiv.querySelector('canvas') || tempDiv.querySelector('img.qrcode');
        if (generated) {
          qrImg.src = generated.tagName === 'CANVAS' ? generated.toDataURL('image/png') : generated.src;
          qrImg.style.opacity = '1';
          qrImg.alt = t('emp.modal.qrAltReady');
        }
        tempDiv.remove();
      }, 100);
    } catch (e) { console.error('QR Generation Error:', e); }
  }

  downloadQrBtn?.addEventListener('click', () => {
    const qrImg = document.getElementById('empQrImg');
    if (!qrImg || !qrImg.src || qrImg.src.includes(window.location.href)) {
      const container = document.getElementById('qrContainer');
      const generated = container?.querySelector('img.qrcode') || container?.querySelector('canvas');
      if (generated) {
        const url = generated.tagName === 'CANVAS' ? generated.toDataURL('image/png') : generated.src;
        const link = document.createElement('a');
        link.download = `qr_${currentQrData}.png`;
        link.href = url;
        link.click();
        return;
      }
      return alert(t('emp.modal.errQrNotReady'));
    }
    const link = document.createElement('a');
    link.download = `qr_${currentQrData}.png`;
    link.href = qrImg.src;
    link.click();
  });

  async function findUserUidForEmployee(employeeId, employeeData) {
    // 1. Prefer explicit authUid
    const authUid = employeeData?.authUid || employees[employeeId]?.authUid;
    if (authUid) return authUid;

    // 2. Check whether employee ID itself is the auth UID
    if (employeeId) {
      try {
        const userSnap = await get(ref(db, `users/${employeeId}`));
        if (userSnap.exists()) return employeeId;
      } catch (err) {
        console.error('Error checking user by employee ID:', err);
      }
    }

    // 3. Fallback: match by email
    const email = String(employeeData?.email || '').toLowerCase();
    if (!email) return null;

    try {
      const usersSnap = await get(ref(db, 'users'));
      const users = usersSnap.val() || {};

      const matchingUid = Object.keys(users).find(uid =>
        String(users[uid].email || '').toLowerCase() === email
      );

      return matchingUid || null;
    } catch (err) {
      console.error('Error finding user by email:', err);
      return null;
    }
  }

  async function syncUserPermissionsToUserRecord(uid, centers, dashboardCards, positions, position) {
    if (!uid) return;

    try {
      const userPermSnap = await get(ref(db, `users/${uid}/permissions`));
      const existingPermissions = userPermSnap.val() || {};

      const mergedPermissions = {
        centers: {
          ...(existingPermissions.centers || {}),
          ...centers
        },
        dashboardCards: {
          ...normalizeDashboardPermissions(existingPermissions.dashboardCards || {}),
          ...dashboardCards
        }
      };

      await update(ref(db, `users/${uid}`), {
        permissions: mergedPermissions,
        positions,
        position
      });

      console.log(`✅ Synced permissions to users/${uid}`);
    } catch (err) {
      console.error('Error syncing permissions to user record:', err);
    }
  }

  async function saveEmployee() {
    const empId = document.getElementById('empId')?.value;
    const englishName = document.getElementById('empEnglish')?.value.trim();
    const chineseName = document.getElementById('empChinese')?.value.trim();
    const email = document.getElementById('empEmail')?.value.trim();
    let nationality = document.getElementById('empNationality')?.value;
    if (nationality === 'Others') nationality = document.getElementById('empNationalityOther')?.value.trim();

    const positions = [];
    document.querySelectorAll('#empPositionsGroup input:checked').forEach(cb => positions.push(cb.value));
    if (positions.length === 0) return alert(t('emp.modal.errSelectPosition'));
    const position = positions[0];

    const employmentDate = document.getElementById('empDate')?.value;
    const terms = document.getElementById('empTerms')?.value;
    const rawInitPw = (document.getElementById('empPassword')?.value || '').trim();
    const initialPassword = rawInitPw.length >= 6 ? rawInitPw : generateSecureTempPassword();

    if (!englishName || !nationality || positions.length === 0 || !employmentDate || !email) {
      return alert(t('emp.modal.errRequiredFields'));
    }

    // Preserve existing permission keys that may not be present in the form
    const existingEmployee = empId ? employees[empId] : null;
    const existingPermissions = existingEmployee?.permissions || {};

    // Merge center permissions instead of wiping unknown keys
    const centers = { ...(existingPermissions.centers || {}) };
    document.querySelectorAll('#centerPermissions input').forEach(cb => {
      centers[cb.value] = cb.checked;
    });

    // Merge dashboard permissions instead of wiping unknown keys
    let dashboardCards = normalizeDashboardPermissions(existingPermissions.dashboardCards || {});

    document.querySelectorAll('#dashboardPermissions input').forEach(cb => {
      const canonicalKey = canonicalDashboardPermissionKey(cb.value);
      dashboardCards[canonicalKey] = cb.checked;
    });

    // Normalize again after applying checkbox states
    dashboardCards = normalizeDashboardPermissions(dashboardCards);

    let existingLeave = {};
    if (empId && employees[empId]) {
      existingLeave = employees[empId].leaveEntitlement || {};
    }

    const leaveEntitlement = {
      annual: parseInt(document.getElementById('empAnnualLeave')?.value) || existingLeave.annual || 0,
      annualUsed: existingLeave.annualUsed || 0,
      sick: parseInt(document.getElementById('empSickLeave')?.value) || existingLeave.sick || 0,
      sickUsed: existingLeave.sickUsed || 0,
      timeOff: parseInt(document.getElementById('empTimeOff')?.value) || existingLeave.timeOff || 0,
      timeOffUsed: existingLeave.timeOffUsed || 0,
      lastResetYear: existingLeave.lastResetYear || new Date().getFullYear()
    };


     // ---- 📄 Contract / residency data ----
    const residencyStatus = document.getElementById('empResidencyStatus')?.value || '';
    const contract = {
      employerName: document.getElementById('empEmployerName')?.value || '',
      employerContactNo: document.getElementById('empEmployerContactNo')?.value.trim() || '',
      employerAddress: document.getElementById('empEmployerAddress')?.value.trim() || '',
      identityDocType: document.getElementById('empIdentityDocType')?.value || '',
      identityDocNo: document.getElementById('empIdentityDocNo')?.value.trim() || '',
      identityDocIssueDate: document.getElementById('empIdentityDocIssueDate')?.value || '',
      ssfNo: document.getElementById('empSsfNo')?.value.trim() || '',
      taxpayerNo: document.getElementById('empTaxpayerNo')?.value.trim() || '',
      contractStartDate: residencyStatus === 'Non-Resident' ? (document.getElementById('empContractStartDate')?.value || '') : '',
      contractType: residencyStatus === 'Non-Resident' ? (document.getElementById('empContractType')?.value || '') : '',
      contractExpirationDate: residencyStatus === 'Non-Resident' ? (document.getElementById('empContractExpirationDate')?.value || '') : '',
      emergencyContactName: document.getElementById('empEmergencyContactName')?.value.trim() || '',
      emergencyContactNumber: document.getElementById('empEmergencyContactNumber')?.value.trim() || '',
      workerAddress: document.getElementById('empWorkerAddress')?.value.trim() || ''
    };
    if (residencyStatus === 'Non-Resident') {
      if (!contract.contractType) return alert(t('emp.modal.errContractType'));
      if (!contract.contractStartDate) return alert(t('emp.modal.errContractStart'));
      if (!contract.contractExpirationDate) return alert(t('emp.modal.errContractExp'));
    }

    const employeeData = {
      englishName,
      chineseName: chineseName || '',
      email,
      nationality,
      positions: positions,
      position: position,
      employmentDate,
      terms,
      qrCode: currentQrData,
      permissions: { centers, dashboardCards },
      leaveEntitlement: leaveEntitlement,
      residencyStatus: residencyStatus,
      contract: contract,
      updatedAt: new Date().toISOString()
    };

    try {
      let saveId = empId;
      if (!empId) {
        saveBtn.disabled = true;
        saveBtn.textContent = t('emp.modal.btnCreatingAccount');
        try {
          const userCred = await createUserWithEmailAndPassword(secondaryAuth, email, initialPassword);
          const newUid = userCred.user.uid;
          await signOut(secondaryAuth);
          await set(ref(db, `users/${newUid}`), {
            email, englishName, chineseName, nationality, positions: positions, position: position,
            employmentDate, terms, isVerified: true, mustChangePassword: true,
            permissions: { centers, dashboardCards }, createdAt: new Date().toISOString()
          });
          saveId = newUid;
          employeeData.authUid = newUid;
        } catch (authErr) {
          saveBtn.disabled = false;
          saveBtn.textContent = t('emp.modal.btnSaveEmployee');
          if (authErr.code === 'auth/email-already-in-use') return alert(t('emp.modal.errEmailInUse'));
          throw authErr;
        }
      }

      await set(ref(db, `employees/${saveId}`), employeeData);

      const userUid = await findUserUidForEmployee(saveId, employeeData);

      if (userUid) {
        await syncUserPermissionsToUserRecord(
          userUid,
          centers,
          dashboardCards,
          positions,
          position
        );
      }

      employees[saveId] = { ...employeeData, id: saveId };
      renderTable(searchInput?.value || '');
      closeModal('employeeModal');
      alert(empId ? t('emp.modal.saveUpdatedSuccess') : t('emp.modal.saveAddedSuccess', { password: initialPassword }));
    } catch (err) {
      console.error('Save error:', err);
      alert(t('emp.modal.saveFailed', { message: err.message }));
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = t('emp.modal.btnSaveEmployee');
    }
  }

  cancelBtn.onclick = closeBtn.onclick = () => closeModal('employeeModal');

  // ==========================================
  // TIMECLOCK & INCOMPLETE LOGIC (FIXED)
  // ==========================================

  function timeToMinutes(timeStr) {
    if (!timeStr) return null;
    const [hours, minutes] = timeStr.split(':').map(Number);
    return (hours * 60) + minutes;
  }

  function minutesToTime(mins) {
    if (mins < 0) mins = 0;
    if (mins > 1439) mins = 1439;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function formatDuration(minutes) {
    if (minutes === null || minutes < 0) return '-';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return t('emp.timeclock.durationMins', { m });
    if (m === 0) return t('emp.timeclock.durationHours', { h });
    return t('emp.timeclock.durationHoursMins', { h, m });
  }

  function autoFixLogs(logs, terms = 'Full-time') {
    if (!logs || logs.length === 0) return { logs, changed: false };
    const sorted = [...logs].sort((a, b) => a.time.localeCompare(b.time));
    const fixedLogs = [];
    let changed = false;
    let currentInLog = null;
    for (let i = 0; i < sorted.length; i++) {
      const log = sorted[i];
      if (log.type === 'in') {
        if (currentInLog && currentInLog.location !== log.location) {
          if (terms === 'Full-time') {
            const inTimeMins = timeToMinutes(log.time);
            const autoOutMins = Math.max(0, inTimeMins - 1);
            fixedLogs.push({ type: 'out', time: minutesToTime(autoOutMins), location: currentInLog.location, autoGenerated: true });
            changed = true;
          }
        }
        currentInLog = log;
        fixedLogs.push(log);
      } else if (log.type === 'out') {
        if (currentInLog) {
          currentInLog = null;
          fixedLogs.push(log);
        } else {
          fixedLogs.push(log);
        }
      }
    }
    fixedLogs.sort((a, b) => a.time.localeCompare(b.time));
    return { logs: fixedLogs, changed };
  }

  // 📍 OFF-SITE marker detection (matches the addon's log.location)
  // ⚠️ Must live OUTSIDE getLogsRows so exportToExcel() can call it too.
  function isOffsiteLocation(location) {
    return String(location || '').trim().toLowerCase() === 'off-site';
  }

  function getLogsRows(logs) {
    const sortedLogs = [...logs].sort((a, b) => a.time.localeCompare(b.time));
    const rows = [];
    let currentRow = { inTime: '', inIndex: -1, outTime: '', outIndex: -1, inLocation: '', inLog: null, outLog: null };
    for (let i = 0; i < sortedLogs.length; i++) {
      const log = sortedLogs[i];
      if (log.type === 'in') {
        if (currentRow.inTime !== '') {
          rows.push(currentRow);
          currentRow = { inTime: log.time, inIndex: i, outTime: '', outIndex: -1, inLocation: log.location, inLog: log, outLog: null };
        } else {
          currentRow.inTime = log.time;
          currentRow.inIndex = i;
          currentRow.inLocation = log.location;
          currentRow.inLog = log;
        }
      } else if (log.type === 'out') {
        if (currentRow.outTime !== '') {
          rows.push(currentRow);
          currentRow = { inTime: '', inIndex: -1, outTime: log.time, outIndex: i, inLocation: '', inLog: null, outLog: log };
        } else {
          // ✅ PAIRING v2: an OUT closes the open IN even if recorded at a
          // different location (off-site or another center).
          currentRow.outTime = log.time;
          currentRow.outIndex = i;
          currentRow.outLocation = log.location;
          currentRow.outLog = log;
        }
      }
    }
    if (currentRow.inTime !== '' || currentRow.outTime !== '') {
      rows.push(currentRow);
    }
    return rows;
  }

  function loadTimeclock(empId, filterDate = null) {
    currentTimeclockEmpId = empId;
    let fetchPromise;
    
    if (filterDate) {
      if (filterDate.length === 7) {
        const startAtVal = filterDate;
        const endAtVal = filterDate + '\uf8ff';
        fetchPromise = get(query(ref(db, 'timecards'), orderByKey(), startAt(startAtVal), endAt(endAtVal))).then(snap => {
          const allData = snap.val() || {};
          const filteredData = {};
          Object.keys(allData).forEach(dateKey => {
            if (allData[dateKey] && allData[dateKey][empId]) {
              filteredData[dateKey] = { [empId]: allData[dateKey][empId] };
            }
          });
          return filteredData;
        });
      } else {
        fetchPromise = get(ref(db, `timecards/${filterDate}/${empId}`)).then(snap => {
          const data = snap.val();
          return data ? { [filterDate]: { [empId]: data } } : {};
        });
      }
    } else {
      fetchPromise = get(ref(db, 'timecards')).then(snap => snap.val() || {});
    }
    
    fetchPromise.then(all => {
      timeclockBody.innerHTML = '';
      const records = [];
      let maxCycles = 3;
      
      Object.entries(all).forEach(([date, dayData]) => {
        if (dayData[empId]?.logs?.length) {
          const rawLogs = dayData[empId].logs;
          const { logs: fixedLogs } = autoFixLogs(rawLogs, employees[empId]?.terms || 'Full-time');
          const sortedLogs = [...fixedLogs].sort((a, b) => a.time.localeCompare(b.time));
          const rows = getLogsRows(sortedLogs);
          
          if (rows.length > maxCycles) maxCycles = rows.length;
          
          let totalMinutes = 0;
          let hasValidCycle = false;
          let currentIn = null;
          let currentInLocation = null;
          
          for (const log of sortedLogs) {
            if (log.type === 'in') {
              currentIn = timeToMinutes(log.time);
              currentInLocation = log.location;
            } else if (log.type === 'out') {
                // ✅ PAIRING v2: OUT closes the open IN regardless of location
                if (currentIn !== null) {
                const outMins = timeToMinutes(log.time);
                if (outMins !== null && outMins >= currentIn) {
                  totalMinutes += (outMins - currentIn);
                  hasValidCycle = true;
                }
                currentIn = null;
                currentInLocation = null;
              } else {
                currentIn = null;
                currentInLocation = null;
              }
            }
          }
          
          const durationText = hasValidCycle ? formatDuration(totalMinutes) : '-';
          records.push({ date, rows, durationText });
        }
      });
      
      records.sort((a, b) => b.date.localeCompare(a.date));
      
      if (records.length === 0) {
        timeclockBody.innerHTML = `<tr><td colspan="9" class="empty-state">${permEscapeHtml(t('emp.timeclock.noRecords'))}</td></tr>`;
        return;
      }
      
      // Simple flat header - no rowspan/colspan
      const table = timeclockBody.parentElement;
      let theadHtml = `<thead id="timeclockThead"><tr><th>${permEscapeHtml(t('emp.timeclock.thDate'))}</th>`;
      for (let i = 0; i < maxCycles; i++) {
        theadHtml += `<th>${permEscapeHtml(formatCycleLabel(i, 'in'))}</th><th>${permEscapeHtml(formatCycleLabel(i, 'out'))}</th>`;
      }
      theadHtml += `<th>${permEscapeHtml(t('emp.timeclock.thTotalHours'))}</th><th>${permEscapeHtml(t('emp.timeclock.thAction'))}</th></tr></thead>`;
      
      const existingThead = table.querySelector('thead');
      if (existingThead) existingThead.outerHTML = theadHtml;
      else table.insertAdjacentHTML('afterbegin', theadHtml);
      
      const delTitle = permEscapeHtml(t('emp.timeclock.btnDeleteTitle'));
      records.forEach(r => {
        const row = document.createElement('tr');
        row.dataset.editing = 'false';
        row.dataset.date = r.date;
        
        let rowHtml = `<td data-label="${permEscapeHtml(t('emp.timeclock.thDate'))}">${r.date}</td>`;
        
        for (let i = 0; i < maxCycles; i++) {
          const cycle = r.rows[i] || { inTime: '', inIndex: -1, outTime: '', outIndex: -1, inLocation: '' };
          const inLoc = cycle.inLocation || '';
          const inLabel = permEscapeHtml(formatCycleLabel(i, 'in'));
          const outLabel = permEscapeHtml(formatCycleLabel(i, 'out'));
          
          if (cycle.inTime === '' && cycle.outTime === '') {
            rowHtml += `<td data-label="${inLabel}" style="color:#cbd5e1; text-align:center;">-</td>`;
            rowHtml += `<td data-label="${outLabel}" style="color:#cbd5e1; text-align:center;">-</td>`;
          } else {
            rowHtml += `
              <td data-label="${inLabel}">
                <div class="time-cell">
                  <input type="time" value="${cycle.inTime}" disabled class="tc-input" data-type="in" data-location="${inLoc}">
                  ${cycle.inTime ? `<button class="delete-log-btn" data-type="in" data-time="${cycle.inTime}" data-idx="${cycle.inIndex}" title="${delTitle}">🗑️</button>` : ''}
                </div>
              </td>
              <td data-label="${outLabel}">
                <div class="time-cell">
                  <input type="time" value="${cycle.outTime}" disabled class="tc-input" data-type="out" data-location="${cycle.outLocation || inLoc}">
                  ${cycle.outTime ? `<button class="delete-log-btn" data-type="out" data-time="${cycle.outTime}" data-idx="${cycle.outIndex}" title="${delTitle}">🗑️</button>` : ''}
                </div>
              </td>
            `;
          }
        }
        
        rowHtml += `
          <td data-label="${permEscapeHtml(t('emp.timeclock.dlTotal'))}" class="total-hours-cell">${r.durationText}</td>
          <td data-label="">
            <div class="action-buttons-container">
              <button class="edit-log-btn secondary" data-date="${r.date}">${permEscapeHtml(t('emp.timeclock.btnEdit'))}</button>
              <button class="add-log-btn" data-date="${r.date}">${permEscapeHtml(t('emp.timeclock.btnAdd'))}</button>
            </div>
          </td>
        `;
        
        row.innerHTML = rowHtml;
        timeclockBody.appendChild(row);
      });
      
      // Edit Button Logic
      document.querySelectorAll('.edit-log-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          const mainRow = btn.closest('tr');
          const isEditing = mainRow.dataset.editing === 'true';
          const date = btn.dataset.date;
          const inputs = mainRow.querySelectorAll('.tc-input');
          
          if (!isEditing) {
            mainRow.dataset.editing = 'true';
            inputs.forEach(input => {
              input.disabled = false;
              input.style.borderColor = '#4682B4';
            });
            btn.textContent = t('emp.timeclock.btnSave');
            btn.classList.remove('secondary');
            btn.classList.add('primary');
            
            const modalContent = document.querySelector('#employeeModal .modal-content');
            let dropdownContainer = modalContent?.querySelector('.center-selector-container');
            if (!dropdownContainer) {
              dropdownContainer = document.createElement('div');
              dropdownContainer.className = 'center-selector-container';
              dropdownContainer.style.cssText = 'margin-top: 1rem; padding: 1rem; background: #f8f9fa; border-radius: 8px; border: 1px solid #e2e8f0;';
              dropdownContainer.innerHTML = `
                <label style="font-size: 0.9rem; font-weight: 600; color: #4682B4; display: block; margin-bottom: 0.5rem;">${permEscapeHtml(t('emp.timeclock.newEntryCenterLabel'))}</label>
                <select id="newEntryCenter" style="width: 100%; max-width: 400px; padding: 0.6rem; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.9rem; background: white;">
                  <option value="auto">${permEscapeHtml(t('emp.timeclock.autoDetectNearby'))}</option>
                  ${availableCenters.map(c => `<option value="${c.name}">${c.name}</option>`).join('')}
                </select>
                <small style="font-size: 0.8rem; color: #666; display: block; margin-top: 0.5rem;">${permEscapeHtml(t('emp.timeclock.newEntryCenterHint'))}</small>
              `;
              if (modalContent) modalContent.appendChild(dropdownContainer);
            }
          } else {
            btn.textContent = t('emp.timeclock.btnSaving');
            btn.disabled = true;
            try {
              const newLogs = [];
              inputs.forEach(input => {
                if (input.value) {
                  newLogs.push({
                    type: input.dataset.type,
                    time: input.value,
                    location: input.dataset.location || 'Manual Edit'
                  });
                }
              });
              newLogs.sort((a, b) => a.time.localeCompare(b.time));
              await update(ref(db, `timecards/${date}/${empId}`), { logs: newLogs });
              
              mainRow.dataset.editing = 'false';
              inputs.forEach(input => {
                input.disabled = true;
                input.style.borderColor = '#cbd5e1';
              });
              
              const dropdown = document.querySelector('#employeeModal .modal-content .center-selector-container');
              if (dropdown) dropdown.remove();
              
              btn.textContent = t('emp.timeclock.btnEdit');
              btn.classList.remove('primary');
              btn.classList.add('secondary');
              btn.disabled = false;
              
              loadTimeclock(empId, timeclockDateFilter?.value || null);
            } catch (err) {
              console.error("Error saving timeclock:", err);
              alert(t('emp.timeclock.errSaveFailed'));
              btn.textContent = t('emp.timeclock.btnSave');
              btn.disabled = false;
            }
          }
        });
      });
      
      // Delete Button Logic
      document.querySelectorAll('.delete-log-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const date = btn.closest('tr').dataset.date;
          const type = btn.dataset.type;
          const time = btn.dataset.time;
          const idx = parseInt(btn.dataset.idx, 10);
          showDeleteConfirmation(date, empId, type, time, idx);
        });
      });
      
   // Add Button Logic
      document.querySelectorAll('.add-log-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const date = btn.dataset.date;
          showAddEntryModal(date, empId);
        });
      });
      // 👁️ In View mode, lock timeclock editing
      if (modalMode === 'view') {
        timeclockBody.querySelectorAll('.edit-log-btn, .add-log-btn, .delete-log-btn')
          .forEach(b => b.style.display = 'none');
      }
    }).catch(err => {
      console.error("Error loading timeclock:", err);
      timeclockBody.innerHTML = `<tr><td colspan="9" class="empty-state">${permEscapeHtml(t('emp.timeclock.loadError'))}</td></tr>`;
    });
  }

  // ==========================================
  // ADD / DELETE MODAL FUNCTIONS
  // ==========================================

  function showAddEntryModal(date, empId) {
    const modalHtml = `
      <div id="addEntryModal" class="confirmation-modal" style="display: flex;">
        <div class="modal-content">
          <span class="close-btn" onclick="closeAddEntryModal()">&times;</span>
          <h3>${permEscapeHtml(t('emp.timeclock.addModalTitle'))}</h3>
          <p>${permEscapeHtml(t('emp.timeclock.addModalSubtitle', { date }))}</p>
          <div class="add-entry-form">
            <div class="time-type-selector">
              <label><input type="radio" name="entryType" value="in" checked> ${permEscapeHtml(t('emp.timeclock.clockIn'))}</label>
              <label><input type="radio" name="entryType" value="out"> ${permEscapeHtml(t('emp.timeclock.clockOut'))}</label>
            </div>
            <div class="form-group">
              <label for="newEntryTime">${permEscapeHtml(t('emp.timeclock.lblTime'))}</label>
              <input type="time" id="newEntryTime" required>
            </div>
            <div class="form-group">
              <label for="newEntryLocation">${permEscapeHtml(t('emp.timeclock.lblLocation'))}</label>
              <select id="newEntryLocation">
                <option value="auto">${permEscapeHtml(t('emp.timeclock.autoDetectPlain'))}</option>
                ${availableCenters.map(c => `<option value="${permEscapeHtml(c.name)}">${permEscapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="modal-actions">
            <button type="button" class="secondary js-cancel-add-entry">${permEscapeHtml(t('emp.modal.btnCancel'))}</button>
            <button type="button" class="primary js-confirm-add-entry">${permEscapeHtml(t('emp.timeclock.btnAddEntry'))}</button>
          </div>
        </div>
      </div>
    `;
    const existing = document.getElementById('addEntryModal');
    if (existing) existing.remove();
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const addModal = document.getElementById('addEntryModal');
    addModal?.querySelector('.js-cancel-add-entry')?.addEventListener('click', () => window.closeAddEntryModal());
    addModal?.querySelector('.js-confirm-add-entry')?.addEventListener('click', () => window.confirmAddEntry(date, empId));
  }

  window.closeAddEntryModal = function() {
    const modal = document.getElementById('addEntryModal');
    if (modal) modal.remove();
  };

  window.confirmAddEntry = async function(date, empId) {
    const entryType = document.querySelector('input[name="entryType"]:checked').value;
    const newTime = document.getElementById('newEntryTime').value;
    const locationSelect = document.getElementById('newEntryLocation').value;

    if (!newTime) { alert(t('emp.timeclock.errEnterTime')); return; }

    try {
      const daySnap = await get(ref(db, `timecards/${date}/${empId}`));
      let currentLogs = daySnap.val()?.logs || [];
      if (!Array.isArray(currentLogs)) currentLogs = Object.values(currentLogs);

      let matchedLocation = 'Manual Edit';
      if (locationSelect !== 'auto') {
        matchedLocation = locationSelect;
      } else {
        const newTimeMins = timeToMinutes(newTime);
        let closestLog = null;
        let minTimeDiff = Infinity;
        currentLogs.forEach(existingLog => {
          const existingTimeMins = timeToMinutes(existingLog.time);
          const timeDiff = Math.abs(existingTimeMins - newTimeMins);
          if (timeDiff < 120 && timeDiff < minTimeDiff) {
            minTimeDiff = timeDiff;
            closestLog = existingLog;
          }
        });
        if (closestLog && closestLog.location && closestLog.location !== 'Manual Edit') {
          matchedLocation = closestLog.location;
        }
      }

      currentLogs.push({ type: entryType, time: newTime, location: matchedLocation });
      currentLogs.sort((a, b) => a.time.localeCompare(b.time));

      await update(ref(db, `timecards/${date}/${empId}`), { logs: currentLogs });
      closeAddEntryModal();
      loadTimeclock(empId, timeclockDateFilter?.value || null);
      alert(t('emp.timeclock.addSuccess'));
    } catch (err) {
      console.error('Error adding entry:', err);
      alert(t('emp.timeclock.addFailed'));
    }
  };

  function showDeleteConfirmation(date, empId, type, time, idx) {
    const typeLabel = type === 'in' ? t('emp.timeclock.clockIn') : t('emp.timeclock.clockOut');
    const modalHtml = `
      <div id="deleteConfirmationModal" class="confirmation-modal" style="display: flex;">
        <div class="modal-content">
          <span class="close-btn" onclick="closeDeleteConfirmation()">&times;</span>
          <h3>${permEscapeHtml(t('emp.timeclock.delModalTitle'))}</h3>
          <p>${permEscapeHtml(t('emp.timeclock.delModalConfirm', { type: typeLabel }))}</p>
          <p style="font-weight: 600; color: #4682B4; font-size: 1.1rem;">${permEscapeHtml(time)}</p>
          <p style="font-size: 0.9rem; color: #999;">${permEscapeHtml(t('emp.timeclock.delModalDate', { date }))}</p>
          <div class="modal-actions">
            <button type="button" class="secondary js-cancel-del-entry">${permEscapeHtml(t('emp.modal.btnCancel'))}</button>
            <button type="button" class="danger js-confirm-del-entry">${permEscapeHtml(t('emp.timeclock.btnDelete'))}</button>
          </div>
        </div>
      </div>
    `;
    const existing = document.getElementById('deleteConfirmationModal');
    if (existing) existing.remove();
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const delModal = document.getElementById('deleteConfirmationModal');
    delModal?.querySelector('.js-cancel-del-entry')?.addEventListener('click', () => window.closeDeleteConfirmation());
    delModal?.querySelector('.js-confirm-del-entry')?.addEventListener('click', () => window.confirmDeleteEntry(date, empId, type, time, idx));
  }

  window.closeDeleteConfirmation = function() {
    const modal = document.getElementById('deleteConfirmationModal');
    if (modal) modal.remove();
  };

  // FIXED: Uses exact array index to splice out exactly one record
  window.confirmDeleteEntry = async function(date, empId, type, time, idx) {
    try {
      const daySnap = await get(ref(db, `timecards/${date}/${empId}`));
      let currentLogs = daySnap.val()?.logs || [];
      if (!Array.isArray(currentLogs)) currentLogs = Object.values(currentLogs);

      if (typeof idx === 'number' && idx >= 0 && idx < currentLogs.length) {
        if (currentLogs[idx].type === type && currentLogs[idx].time === time) {
          currentLogs.splice(idx, 1);
        } else {
          const fallbackIdx = currentLogs.findIndex(l => l.type === type && l.time === time);
          if (fallbackIdx !== -1) currentLogs.splice(fallbackIdx, 1);
        }
      } else {
        const fallbackIdx = currentLogs.findIndex(l => l.type === type && l.time === time);
        if (fallbackIdx !== -1) currentLogs.splice(fallbackIdx, 1);
      }

      currentLogs.sort((a, b) => a.time.localeCompare(b.time));
      await update(ref(db, `timecards/${date}/${empId}`), { logs: currentLogs });
      
      closeDeleteConfirmation();
      loadTimeclock(empId, timeclockDateFilter?.value || null);
      alert(t('emp.timeclock.delSuccess'));
    } catch (err) {
      console.error('Error deleting entry:', err);
      alert(t('emp.timeclock.delFailed'));
    }
  };

// ==========================================
// 📤 EXPORT v2 – MODERN MODAL, PRESETS, PREVIEW
// ==========================================
const EXPORT_SETTINGS_KEY = 'kumonExportSettingsV2';
const exportSeparateTerms = document.getElementById('exportSeparateTerms');
const exportPTDays = document.getElementById('exportPTDays');
const exportDetailSheets = document.getElementById('exportDetailSheets');
const exportExcludeDisabled = document.getElementById('exportExcludeDisabled');
const exportModeSwitch = document.getElementById('exportModeSwitch');
const exportPreviewText = document.getElementById('exportPreviewText');
let timecardsCache = { data: null, fetchedAt: 0 };

function isoDate(d) { return d.toISOString().split('T')[0]; }

function getExportOptions() {
  return {
    separateTerms: exportSeparateTerms ? exportSeparateTerms.checked : true,
    ptDays: exportPTDays ? exportPTDays.checked : true,
    detailSheets: exportDetailSheets ? exportDetailSheets.checked : true,
    excludeDisabled: exportExcludeDisabled ? exportExcludeDisabled.checked : true
  };
}

function openExportModal() {
  if (!exportModal) return;
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  if (exportModalMonthPicker && !exportModalMonthPicker.value) exportModalMonthPicker.value = `${yyyy}-${mm}`;
  if (exportStartDate && !exportStartDate.value) exportStartDate.value = `${yyyy}-${mm}-01`;
  if (exportEndDate && !exportEndDate.value) exportEndDate.value = isoDate(now);
  restoreExportSettings();
  updateExportModeFields();
  exportModal.style.display = 'flex';
  updateExportPreview();
}
function closeExportModal() { if (exportModal) exportModal.style.display = 'none'; }

function updateExportModeFields() {
  const isMonthMode = exportModeMonth?.checked ?? true;
  document.getElementById('exportMonthField')?.classList.toggle('active', isMonthMode);
  document.getElementById('exportDateRangeField')?.classList.toggle('active', !isMonthMode);
  exportModeSwitch?.classList.toggle('range-active', !isMonthMode);
}

// ---------- Quick presets ----------
function applyExportPreset(preset) {
  const now = new Date();
  let start = isoDate(now), end = isoDate(now);
  if (preset === 'week') { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); start = isoDate(d); }
  else if (preset === 'last30') { const d = new Date(); d.setDate(d.getDate() - 29); start = isoDate(d); }
  else if (preset === 'thisMonth') { start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`; }
  else if (preset === 'lastMonth') { start = isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)); end = isoDate(new Date(now.getFullYear(), now.getMonth(), 0)); }
  if (exportModeRange) exportModeRange.checked = true;
  if (exportStartDate) exportStartDate.value = start;
  if (exportEndDate) exportEndDate.value = end;
  updateExportModeFields();
  updateExportPreview();
}

// ---------- Cached timecards + live preview ----------
async function getTimecardsCached() {
  if (timecardsCache.data && Date.now() - timecardsCache.fetchedAt < 60000) return timecardsCache.data;
  const snap = await get(ref(db, 'timecards'));
  timecardsCache = { data: snap.val() || {}, fetchedAt: Date.now() };
  return timecardsCache.data;
}
function currentExportDateMatcher() {
  const isRange = exportModeRange?.checked;
  const month = exportModalMonthPicker?.value || '';
  const start = exportStartDate?.value || '', end = exportEndDate?.value || '';
  if (!isRange && !month) return null;
  if (isRange && (!start || !end || start > end)) return null;
  return (date) => (isRange ? (date >= start && date <= end) : date.startsWith(month));
}
async function updateExportPreview() {
  if (!exportPreviewText) return;
  const matcher = currentExportDateMatcher();
  if (!matcher) { exportPreviewText.textContent = t('emp.exportModal.previewDefault'); return; }
  exportPreviewText.textContent = t('emp.exportModal.previewScanning');
  try {
    const timecards = await getTimecardsCached();
    let dayCount = 0, logCount = 0;
    const empSet = new Set();
    Object.entries(timecards).forEach(([date, dayData]) => {
      if (!matcher(date)) return;
      dayCount++;
      Object.entries(dayData || {}).forEach(([empId, d]) => {
        const n = (d?.logs || []).length;
        if (n) { empSet.add(empId); logCount += n; }
      });
    });
    exportPreviewText.textContent = t('emp.exportModal.previewResult', { days: dayCount, logs: logCount, employees: empSet.size });
  } catch (err) { console.error('Preview error:', err); exportPreviewText.textContent = t('emp.exportModal.previewUnavailable'); }
}

// ---------- Remember last settings ----------
function saveExportSettings() {
  try {
    localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify({
      mode: exportModeRange?.checked ? 'range' : 'month',
      separateTerms: exportSeparateTerms?.checked,
      ptDays: exportPTDays?.checked,
      detailSheets: exportDetailSheets?.checked,
      excludeDisabled: exportExcludeDisabled?.checked
    }));
  } catch (e) { /* storage unavailable */ }
}
function restoreExportSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) || 'null');
    if (!s) return;
    if (exportSeparateTerms) exportSeparateTerms.checked = s.separateTerms !== false;
    if (exportPTDays) exportPTDays.checked = s.ptDays !== false;
    if (exportDetailSheets) exportDetailSheets.checked = s.detailSheets !== false;
    if (exportExcludeDisabled) exportExcludeDisabled.checked = s.excludeDisabled !== false;
    if (s.mode === 'range' && exportModeRange) exportModeRange.checked = true;
    else if (exportModeMonth) exportModeMonth.checked = true;
  } catch (e) { /* ignore */ }
}

function handleExportConfirm() {
  const isRangeMode = exportModeRange?.checked;
  if (!isRangeMode) {
    const selectedMonth = exportModalMonthPicker?.value;
    if (!selectedMonth) return alert(t('emp.exportModal.errSelectMonth'));
    saveExportSettings(); closeExportModal();
    exportToExcel({ mode: 'month', month: selectedMonth });
  } else {
    const start = exportStartDate?.value, end = exportEndDate?.value;
    if (!start || !end) return alert(t('emp.exportModal.errSelectBothDates'));
    if (start > end) return alert(t('emp.exportModal.errStartAfterEnd'));
    saveExportSettings(); closeExportModal();
    exportToExcel({ mode: 'range', start, end });
  }
}

// ---------- Listeners ----------
closeExportModalBtn?.addEventListener('click', closeExportModal);
cancelExportBtn?.addEventListener('click', closeExportModal);
confirmExportBtn?.addEventListener('click', handleExportConfirm);
exportModeMonth?.addEventListener('change', () => { updateExportModeFields(); updateExportPreview(); });
exportModeRange?.addEventListener('change', () => { updateExportModeFields(); updateExportPreview(); });
exportModalMonthPicker?.addEventListener('change', updateExportPreview);
exportStartDate?.addEventListener('change', updateExportPreview);
exportEndDate?.addEventListener('change', updateExportPreview);
document.querySelectorAll('.preset-chips .chip').forEach(ch =>
  ch.addEventListener('click', () => applyExportPreset(ch.dataset.preset)));
exportModal?.addEventListener('click', (e) => { if (e.target === exportModal) closeExportModal(); });

// ---------- EXPORT ENGINE v2 ----------
async function exportToExcel(options = {}) {
  if (typeof XLSX === 'undefined') return alert(t('emp.exportModal.errXlsxMissing'));

  const mode = options.mode === 'range' ? 'range' : 'month';
  let selectedMonth = '', startDate = '', endDate = '';
  if (mode === 'range') {
    startDate = options.start || ''; endDate = options.end || '';
    if (!startDate || !endDate) return alert(t('emp.exportModal.errSelectBothDates'));
  } else {
    selectedMonth = options.month || monthPicker?.value || '';
    if (!selectedMonth) return alert(t('emp.exportModal.errSelectMonth'));
  }

  const opts = getExportOptions();
  const originalText = exportBtn?.textContent || t('emp.exportBar.btn');
  if (exportBtn) { exportBtn.textContent = t('emp.exportModal.statusPreparing'); exportBtn.disabled = true; }

  try {
    const timecards = await getTimecardsCached();
    const employeesSnap = await get(ref(db, 'employees'));
    const employeesData = employeesSnap.val() || {};
    const matchesDate = (date) => (mode === 'range' ? (date >= startDate && date <= endDate) : date.startsWith(selectedMonth));

    const CENTER_ORDER = ['C', 'PT', 'MK', 'TS'];
    const empData = {};

    Object.entries(timecards).forEach(([date, dayData]) => {
      if (!matchesDate(date)) return;
      Object.entries(dayData).forEach(([empId, empDayData]) => {
        const empInfo = employeesData[empId] || {};
        if (opts.excludeDisabled && empInfo.isDisabled === true) return;
        if (!empData[empId]) {
          empData[empId] = {
            name: String(empInfo.displayName || '').trim() || empInfo.englishName || t('common.unknown'),
            position: formatRolesDisplay(getEmpPositions(empInfo)) || t('common.unknown'),
            terms: empInfo.terms || 'Full-time',
            totalMinutes: 0,
            days: new Set(),
            centers: {},
            offsite: { minutes: 0, records: [] }
          };
        }
        const rawLogs = empDayData.logs || [];
        const { logs } = autoFixLogs(rawLogs, empInfo.terms || 'Full-time');
        // ✅ PAIRING v2: pair on the FULL day log list (an OUT closes the open IN
        // even off-site / cross-center), then attribute each cycle to the
        // clock-IN's center. Off-site clock-ins stay excluded from center columns.
        const rows = getLogsRows([...logs].sort((a, b) => String(a.time || '').localeCompare(String(b.time || ''))));
        const perCenter = {};
        rows.forEach(row => {
          // 📍 OFF-SITE cycle → Off-site sheet + counted in Total Hours & Days
          if (row.inTime && isOffsiteLocation(row.inLocation)) {
            const os = empData[empId].offsite;
            let mins = 0;
            if (row.outTime) {
              const inM = timeToMinutes(row.inTime), outM = timeToMinutes(row.outTime);
              if (inM !== null && outM !== null && outM >= inM) mins = outM - inM;
            }
            os.minutes += mins;
            os.records.push({
              date,
              in: row.inTime,
              out: row.outTime || '',
              minutes: mins,
              status: row.inLog?.status || 'approved',
              reason: row.inLog?.reason || ''
            });
            empData[empId].totalMinutes += mins;
            empData[empId].days.add(date);
            return;
          }
          let abbr = null;
          if (row.inTime) abbr = getCenterAbbr(row.inLocation);
          else if (row.outTime) abbr = getCenterAbbr(row.outLocation || row.inLocation);
          if (!abbr || abbr === 'Unknown') return; // unknown → not a center column
          const c = perCenter[abbr] || (perCenter[abbr] = { minutes: 0, cycles: [] });
          if (row.inTime && row.outTime) {
            const inM = timeToMinutes(row.inTime), outM = timeToMinutes(row.outTime);
            if (inM !== null && outM !== null && outM >= inM) { c.minutes += (outM - inM); c.cycles.push({ in: row.inTime, out: row.outTime }); }
          } else if (row.inTime) c.cycles.push({ in: row.inTime, out: '' });
          else c.cycles.push({ in: '', out: row.outTime });
        });
        Object.entries(perCenter).forEach(([abbr, data]) => {
          const c = empData[empId].centers[abbr] || (empData[empId].centers[abbr] = { minutes: 0, records: [], days: new Set() });
          c.minutes += data.minutes;
          c.days.add(date);                       // 📍 day counted at this center
          empData[empId].totalMinutes += data.minutes;
          empData[empId].days.add(date);          // 📍 unique day worked
          if (data.cycles.length) c.records.push({ date, cycles: data.cycles });
        });
      });
    });

    if (Object.keys(empData).length === 0) { alert(t('emp.exportModal.errNoRecords')); return; }
    if (exportBtn) exportBtn.textContent = t('emp.exportModal.statusBuilding');

    const wb = XLSX.utils.book_new();
    const usedSheetNames = new Set();
    const uniqueSheetName = (base) => {
      let name = base.substring(0, 31);
      let i = 2;
      while (usedSheetNames.has(name)) name = `${base.substring(0, 27)} (${i++})`.substring(0, 31);
      usedSheetNames.add(name);
      return name;
    };

    const allAbbrs = [...new Set(Object.values(empData).flatMap(e => Object.keys(e.centers)))]
      .sort((a, b) => {
        const ia = CENTER_ORDER.indexOf(a), ib = CENTER_ORDER.indexOf(b);
        return ((ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)) || a.localeCompare(b);
      });

    const sortedEmps = Object.values(empData).sort((a, b) => a.name.localeCompare(b.name));
    const ftEmps = sortedEmps.filter(e => e.terms !== 'Part-time');
    const ptEmps = sortedEmps.filter(e => e.terms === 'Part-time');

    // --- Summary sheet(s) ---
    const summaryHeader = [
      t('emp.exportModal.colName'),
      t('emp.exportModal.colPosition'),
      t('emp.exportModal.colTerms'),
      t('emp.exportModal.colDaysWorked'),
      t('emp.exportModal.colTotalHours'),
      t('emp.exportModal.colAvgHoursDay'),
      ...allAbbrs,
      t('emp.exportModal.colOffsite')
    ];
    const summaryRow = (e) => [
      e.name, e.position, translateTerms(e.terms), e.days.size,
      formatExcelTime(e.totalMinutes),
      e.days.size ? formatDuration(Math.round(e.totalMinutes / e.days.size)) : '-',
      ...allAbbrs.map(a => formatExcelTime(e.centers[a]?.minutes || 0)),
      formatExcelTime(e.offsite?.minutes || 0)
    ];
    if (opts.separateTerms) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([summaryHeader, ...ftEmps.map(summaryRow)]), uniqueSheetName(t('emp.exportModal.sheetSummaryFT')));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([summaryHeader, ...ptEmps.map(summaryRow)]), uniqueSheetName(t('emp.exportModal.sheetSummaryPT')));
    } else {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([summaryHeader, ...sortedEmps.map(summaryRow)]), uniqueSheetName(t('emp.exportModal.sheetSummary')));
    }

    // --- 🆕 PT days-per-center matrix ---
    if (opts.ptDays && ptEmps.length) {
      const ptHeader = [
        t('emp.exportModal.colName'),
        t('emp.exportModal.colPosition'),
        ...allAbbrs.map(a => t('emp.exportModal.colCenterDays', { abbr: a })),
        t('emp.exportModal.colTotalUniqueDays'),
        t('emp.exportModal.colTotalHours')
      ];
      const ptRows = ptEmps.map(e => [
        e.name, e.position,
        ...allAbbrs.map(a => e.centers[a]?.days.size || 0),
        e.days.size,
        formatExcelTime(e.totalMinutes)
      ]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ptHeader, ...ptRows]), uniqueSheetName(t('emp.exportModal.sheetPtDays')));
    }

     // --- 📍 OFF-SITE sheet (created only when off-site sessions exist) ---
    const osEmps = sortedEmps.filter(e => (e.offsite?.records || []).length > 0);
    if (osEmps.length) {
      const osHeader = [
        t('emp.exportModal.colName'),
        t('emp.exportModal.colPosition'),
        t('emp.exportModal.colTerms'),
        t('emp.exportModal.colDate'),
        t('emp.exportModal.colIn'),
        t('emp.exportModal.colOut'),
        t('emp.exportModal.colHours'),
        t('emp.exportModal.colStatus'),
        t('emp.exportModal.colReason')
      ];
      const osRows = [];
      osEmps.forEach(e => {
        e.offsite.records
          .slice()
          .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.in).localeCompare(String(b.in)))
          .forEach(r => {
            osRows.push([
              e.name, e.position, translateTerms(e.terms), r.date, r.in, r.out || '-',
              formatExcelTime(r.minutes),
              String(r.status || 'approved').toUpperCase(),
              r.reason
            ]);
          });
        osRows.push([
          t('emp.exportModal.offsiteTotalRow', { name: e.name }),
          '', '',
          t('emp.exportModal.offsiteSessions', { count: e.offsite.records.length }),
          '', '', formatExcelTime(e.offsite.minutes), '', ''
        ]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([osHeader, ...osRows]), uniqueSheetName(t('emp.exportModal.sheetOffsite')));
    }

    // --- Detail sheets (same as before, now optional) ---
    if (opts.detailSheets) {
      Object.entries(empData).forEach(([empId, emp]) => {
        Object.entries(emp.centers).forEach(([abbr, centerData]) => {
          if (!centerData.records.length) return;
          let maxCycles = 0;
          centerData.records.forEach(rec => { if (rec.cycles.length > maxCycles) maxCycles = rec.cycles.length; });
          const headers = [t('emp.exportModal.colDate')];
          for (let i = 1; i <= maxCycles; i++) headers.push(t('emp.exportModal.colInN', { n: i }), t('emp.exportModal.colOutN', { n: i }));
          headers.push(t('emp.exportModal.colOverallTotal'));
          const sheetData = [headers];
          centerData.records.forEach(rec => {
            const row = [rec.date];
            let dayMins = 0;
            for (let i = 0; i < maxCycles; i++) {
              const cycle = rec.cycles[i];
              if (cycle) {
                row.push(cycle.in || '', cycle.out || '');
                if (cycle.in && cycle.out) {
                  const inM = timeToMinutes(cycle.in), outM = timeToMinutes(cycle.out);
                  if (inM !== null && outM !== null && outM >= inM) dayMins += (outM - inM);
                }
              } else row.push('', '');
            }
            row.push(formatExcelTime(dayMins));
            sheetData.push(row);
          });
          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetData), uniqueSheetName(`${abbr}_${emp.name}`));
        });
      });
    }

    let fileIdentifier;
    if (mode === 'range') fileIdentifier = `${startDate}_to_${endDate}`;
    else { const [year, month] = selectedMonth.split('-'); fileIdentifier = `${month}-${year}`; }

    XLSX.writeFile(wb, `Kumon_Timeclock_Records_${fileIdentifier}.xlsx`);
    timecardsCache = { data: timecards, fetchedAt: Date.now() };
    alert(t('emp.exportModal.exportSuccess', { count: wb.SheetNames.length }));
  } catch (err) {
    console.error('Export error:', err);
    alert(t('emp.exportModal.exportFailed'));
  } finally {
    if (exportBtn) { exportBtn.textContent = originalText; exportBtn.disabled = false; }
  }
}

  function getCenterAbbr(location) {
    if (!location) return 'Unknown';
    const loc = location.toLowerCase();
    if (loc.includes('mei keng')) return 'MK';
    if (loc.includes('pac tat')) return 'PT';
    if (loc.includes('tap siac')) return 'TS';
    if (loc.includes('champs')) return 'C';
    if (loc.includes('taipa')) return 'TS';
    return 'Unknown';
  }

  function formatExcelTime(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}:${String(m).padStart(2, '0')}:00`;
  }

  function setupTabs() {
    document.querySelectorAll('[data-main-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-main-tab]').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('[id^="main-tab-"]').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`main-tab-${btn.dataset.mainTab}`)?.classList.add('active');
        if (btn.dataset.mainTab === 'incomplete') loadIncompleteTimecards();
      });
    });
    document.querySelectorAll('#employeeModal .tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#employeeModal .tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#employeeModal .tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`)?.classList.add('active');
      });
    });
  }

  async function updateIncompleteBadge() {
    if (Object.keys(employees).length === 0) return;
    try {
      const [timecardsSnap, verificationsSnap] = await Promise.all([
        get(ref(db, 'timecards')), get(ref(db, 'timecardVerifications'))
      ]);
      const timecards = timecardsSnap.val() || {};
      const verifications = verificationsSnap.val() || {};
      let count = 0;
      const seenKeys = new Set();

      Object.entries(timecards).forEach(([date, dayData]) => {
        Object.entries(dayData).forEach(([empId, empData]) => {
          const emp = employees[empId];
          if (!emp) return;
          const rawLogs = empData.logs || [];
          const sortedLogs = [...rawLogs].sort((a, b) => a.time.localeCompare(b.time));
          let pendingIn = null;

          for (const log of sortedLogs) {
            if (log.type === 'in') {
              if (pendingIn) {
                const key = `${empId}_${date}_${pendingIn.time}_out`;
                if (!seenKeys.has(key)) { seenKeys.add(key); count++; }
              }
              pendingIn = log;
              } else if (log.type === 'out') {
                // ✅ PAIRING v2: any OUT closes the open IN
                if (pendingIn) {
                  pendingIn = null;
                } else {
                  const key = `${empId}_${date}_${log.time}_in`;
                if (!seenKeys.has(key)) { seenKeys.add(key); count++; }
                pendingIn = null;
              }
            }
          }
          if (pendingIn) {
            const key = `${empId}_${date}_${pendingIn.time}_out`;
            if (!seenKeys.has(key)) { seenKeys.add(key); count++; }
          }
        });
      });

      const pendingCount = Object.values(verifications).filter(v => v.status === 'pending').length;
      count += pendingCount;

      const badge = document.getElementById('incompleteBadge');
      if (badge) {
        if (count > 0) {
          badge.textContent = count > 99 ? '99+' : count;
          badge.classList.remove('hidden');
        } else {
          badge.classList.add('hidden');
        }
      }
    } catch (err) {
      console.error('Error updating incomplete badge:', err);
    }
  }

  function formatTime12Hour(time24) {
    if (!time24) return '-';
    const [hours, minutes] = time24.split(':');
    let h = parseInt(hours, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    h = h ? h : 12;
    return `${h}:${minutes} ${ampm}`;
  }

  // ==========================================
  // LEAVE ENTITLEMENT DISPLAY & EDIT LOGIC
  // ==========================================

  function loadLeaveEntitlement(empId) {
    currentEditingEmpId = empId;
    const emp = employees[empId];
    if (!emp) return;
    const terms = emp.terms || 'Full-time';
    const leaveData = emp.leaveEntitlement || {};
    const fullTimeSection = document.getElementById('fullTimeLeaveSection');
    const partTimeSection = document.getElementById('partTimeLeaveSection');

    if (terms === 'Full-time') {
      fullTimeSection.style.display = 'block';
      partTimeSection.style.display = 'none';
      const annualEntitled = leaveData.annual || 0;
      const annualUsed = leaveData.annualUsed || 0;
      document.getElementById('annualEntitled').textContent = annualEntitled;
      document.getElementById('annualUsed').textContent = annualUsed;
      document.getElementById('annualBalance').textContent = Math.max(0, annualEntitled - annualUsed);

      const sickEntitled = leaveData.sick || 0;
      const sickUsed = leaveData.sickUsed || 0;
      document.getElementById('sickEntitled').textContent = sickEntitled;
      document.getElementById('sickUsed').textContent = sickUsed;
      document.getElementById('sickBalance').textContent = Math.max(0, sickEntitled - sickUsed);
    } else {
      fullTimeSection.style.display = 'none';
      partTimeSection.style.display = 'block';
      document.getElementById('partTimeUsed').textContent = leaveData.timeOffUsed || 0;
    }
  }

  async function saveEntitlement(leaveType, newEntitledValue) {
    if (!currentEditingEmpId) return;
    try {
      const empRef = ref(db, `employees/${currentEditingEmpId}`);
      const empSnap = await get(empRef);
      const empData = empSnap.val();
      if (!empData) throw new Error('Employee not found');

      const currentLeave = empData.leaveEntitlement || {};
      const updatedLeave = {
        ...currentLeave,
        annualUsed: currentLeave.annualUsed || 0,
        sickUsed: currentLeave.sickUsed || 0,
        timeOffUsed: currentLeave.timeOffUsed || 0
      };

      if (leaveType === 'annual') updatedLeave.annual = parseInt(newEntitledValue) || 0;
      else if (leaveType === 'sick') updatedLeave.sick = parseInt(newEntitledValue) || 0;

      await update(empRef, { leaveEntitlement: updatedLeave, updatedAt: new Date().toISOString() });
      loadLeaveEntitlement(currentEditingEmpId);
      alert(t(leaveType === 'annual' ? 'emp.leave.updatedAnnual' : 'emp.leave.updatedSick', { days: newEntitledValue }));
    } catch (err) {
      console.error('Error saving entitlement:', err);
      alert(t('emp.leave.updateFailed'));
    }
  }

  function showEditEntitledModal(leaveType) {
    const currentValue = leaveType === 'annual' ? document.getElementById('annualEntitled').textContent : document.getElementById('sickEntitled').textContent;
    const modalTitle = leaveType === 'annual' ? t('emp.leave.editModalTitleAnnual') : t('emp.leave.editModalTitleSick');
    const modalHtml = `
      <div id="editEntitledModal" class="modal edit-entitled-modal" style="display: flex;">
        <div class="modal-content">
          <span class="close-btn" onclick="closeEditEntitledModal()">&times;</span>
          <h3 style="color: #4682B4; margin-bottom: 1.5rem;">${permEscapeHtml(modalTitle)}</h3>
          <div class="edit-entitled-form">
            <div class="form-group">
              <label for="newEntitledValue">${permEscapeHtml(t('emp.leave.lblNewEntitlement'))}</label>
              <input type="number" id="newEntitledValue" min="0" max="365" value="${permEscapeHtml(currentValue)}" oninput="this.value = this.value.replace(/[^0-9]/g, '')">
            </div>
            <div style="display: flex; gap: 1rem; margin-top: 1.5rem;">
              <button type="button" class="primary js-confirm-entitled" style="flex: 1;">${permEscapeHtml(t('emp.leave.btnSave'))}</button>
              <button type="button" class="secondary js-cancel-entitled" style="flex: 1;">${permEscapeHtml(t('emp.modal.btnCancel'))}</button>
            </div>
          </div>
        </div>
      </div>
    `;
    const existingModal = document.getElementById('editEntitledModal');
    if (existingModal) existingModal.remove();
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const entModal = document.getElementById('editEntitledModal');
    entModal?.querySelector('.js-confirm-entitled')?.addEventListener('click', () => window.confirmEditEntitled(leaveType));
    entModal?.querySelector('.js-cancel-entitled')?.addEventListener('click', () => window.closeEditEntitledModal());
  }

  window.closeEditEntitledModal = function() {
    const modal = document.getElementById('editEntitledModal');
    if (modal) modal.remove();
  };

  window.confirmEditEntitled = function(leaveType) {
    const newValue = document.getElementById('newEntitledValue').value;
    if (!newValue || newValue < 0) { alert(t('emp.leave.errValidNumber')); return; }

    if (leaveType === 'annual') {
      document.getElementById('annualEntitled').textContent = newValue;
      document.getElementById('empAnnualLeave').value = newValue;
      const used = parseInt(document.getElementById('annualUsed').textContent) || 0;
      document.getElementById('annualBalance').textContent = Math.max(0, parseInt(newValue) - used);
    } else if (leaveType === 'sick') {
      document.getElementById('sickEntitled').textContent = newValue;
      document.getElementById('empSickLeave').value = newValue;
      const used = parseInt(document.getElementById('sickUsed').textContent) || 0;
      document.getElementById('sickBalance').textContent = Math.max(0, parseInt(newValue) - used);
    }

    if (currentEditingEmpId) saveEntitlement(leaveType, newValue);
    closeEditEntitledModal();
  };

  function setupLeaveEntitlementListeners() {
    document.addEventListener('click', (e) => {
      if (e.target.classList.contains('edit-entitled-btn')) {
        showEditEntitledModal(e.target.dataset.leaveType);
      }
    });
  }

  function toggleLeaveFields() {
    const isFullTime = document.getElementById('empTerms')?.value === 'Full-time';
    const fullTimeSection = document.getElementById('fullTimeLeaveSection');
    const partTimeSection = document.getElementById('partTimeLeaveSection');
    if (fullTimeSection) fullTimeSection.style.display = isFullTime ? 'block' : 'none';
    if (partTimeSection) partTimeSection.style.display = isFullTime ? 'none' : 'block';
  }

  document.getElementById('empTerms')?.addEventListener('change', toggleLeaveFields);

  ['empAnnualLeave', 'empSickLeave', 'empTimeOff'].forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/[^0-9]/g, ''); });
      input.addEventListener('keydown', (e) => { if (['-', '+', '.', 'e', 'E'].includes(e.key)) e.preventDefault(); });
    }
  });

async function loadIncompleteTimecards() {
  const tbody = document.getElementById('incompleteTableBody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="8" class="empty-state">${permEscapeHtml(t('emp.incomplete.loadingShort'))}</td></tr>`;

  try {
    const [timecardsSnap, verificationsSnap] = await Promise.all([
      get(ref(db, 'timecards')), get(ref(db, 'timecardVerifications'))
    ]);
    const timecards = timecardsSnap.val() || {};
    const verifications = verificationsSnap.val() || {};
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const cutoffDate = thirtyDaysAgo.toISOString().split('T')[0];
    const incompleteRecords = [];

    Object.entries(timecards).forEach(([date, dayData]) => {
      if (date < cutoffDate) return;
      Object.entries(dayData).forEach(([empId, empData]) => {
        const emp = employees[empId];
        if (!emp) return;
        const rawLogs = empData.logs || [];
        const sortedLogs = [...rawLogs].sort((a, b) => a.time.localeCompare(b.time));
        let currentIn = null;

        for (let i = 0; i < sortedLogs.length; i++) {
          const log = sortedLogs[i];
          if (log.type === 'in') {
            if (currentIn !== null) {
              incompleteRecords.push({ empId, date, name: String(emp.displayName || '').trim() || emp.englishName || '', chineseName: emp.chineseName || '', position: getEmpPositions(emp).join(', ') || '', terms: emp.terms || 'Full-time', center: currentIn.location || '', type: 'IN', time: currentIn.time, missingType: 'out' });
            }
            currentIn = log;
            } else if (log.type === 'out') {
              // ✅ PAIRING v2: any OUT closes the open IN (off-site / other center included)
              currentIn = null;
            }
          }
        if (currentIn !== null) {
          incompleteRecords.push({ empId, date, name: String(emp.displayName || '').trim() || emp.englishName || '', chineseName: emp.chineseName || '', position: getEmpPositions(emp).join(', ') || '', terms: emp.terms || 'Full-time', center: currentIn.location || '', type: 'IN', time: currentIn.time, missingType: 'out' });
        }
      });
    });

    const verificationList = Object.entries(verifications).map(([id, v]) => ({ id, ...v })).filter(v => v.status !== 'confirmed');
    const verificationKeys = new Set(verificationList.map(v => `${v.empId}_${v.date}_${v.inTime}`));
    const filteredIncomplete = incompleteRecords.filter(rec => !verificationKeys.has(`${rec.empId}_${rec.date}_${rec.time}`));

    const allRecords = [
      ...filteredIncomplete.map(r => ({ ...r, isVerification: false, status: 'incomplete' })),
      ...verificationList.map(v => ({
        ...v,
        isVerification: true,
        status: String(v.status || '').toLowerCase()
      }))
    ];

    allRecords.sort((a, b) => {
      const statusOrder = {
        pending: 0,
        denied: 1,
        incomplete: 2
      };

      const aOrder = statusOrder[a.status] ?? 99;
      const bOrder = statusOrder[b.status] ?? 99;

      if (aOrder !== bOrder) return aOrder - bOrder;

      return b.date.localeCompare(a.date) ||
        (a.name || a.empName || '').localeCompare(b.name || b.empName || '');
    });

    tbody.innerHTML = '';
    if (allRecords.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-state">${permEscapeHtml(t('emp.incomplete.empty'))}</td></tr>`;
      return;
    }

    allRecords.forEach(rec => {
      const tr = document.createElement('tr');
      tr.dataset.empId = rec.empId;
      tr.dataset.date = rec.date;
      tr.dataset.missingType = rec.missingType;
      tr.dataset.center = rec.center;
      tr.dataset.time = rec.time || rec.inTime;

      const name = rec.name || rec.empName || t('common.unknown');
      const chineseName = rec.chineseName || '';
      const position = formatRolesDisplay(rec.position) || '-';
      const terms = rec.terms ? translateTerms(rec.terms) : '-';
      const date = rec.date;
      const center = rec.center || '-';

      let statusBadge = '';
      let timeCell = '';
      let actionCell = '';

      if (rec.isVerification) {
        const inTime = rec.inTime || rec.proposedInTime || '-';
        const outTime = rec.outTime || rec.proposedOutTime || rec.actualOutTime || '-';
        const isMissingOut = rec.missingType === 'out';
        if (rec.status === 'pending') {
          statusBadge = `<span class="status-badge" style="background:var(--dm-amber-bg, #fef3c7);color:var(--dm-amber-text, #92400e);">${permEscapeHtml(t('emp.incomplete.statusPending'))}</span>`;
          timeCell = isMissingOut
            ? `${permEscapeHtml(t('emp.incomplete.labelIn'))} <strong>${inTime}</strong><br>${permEscapeHtml(t('emp.incomplete.labelProposedOut'))} <strong>${outTime}</strong>`
            : `${permEscapeHtml(t('emp.incomplete.labelProposedIn'))} <strong>${inTime}</strong><br>${permEscapeHtml(t('emp.incomplete.labelOut'))} <strong>${outTime}</strong>`;
          actionCell = `<div class="student-actions"><button class="primary verify-btn" data-id="${rec.id}" data-action="confirm" style="padding:0.4rem 0.8rem;font-size:0.85rem;">${permEscapeHtml(t('emp.incomplete.btnConfirm'))}</button><button class="danger verify-btn" data-id="${rec.id}" data-action="deny" style="padding:0.4rem 0.8rem;font-size:0.85rem;">${permEscapeHtml(t('emp.incomplete.btnDeny'))}</button></div>`;
        } else if (rec.status === 'denied') {
          statusBadge = `<span class="status-badge" style="background:#fee2e2;color:#991b1b;">${permEscapeHtml(t('emp.incomplete.statusDenied'))}</span>`;
          const inputVal = isMissingOut ? (rec.actualOutTime || '') : (rec.actualInTime || '');
          timeCell = isMissingOut
            ? `${permEscapeHtml(t('emp.incomplete.labelIn'))} <strong>${inTime}</strong><br>${permEscapeHtml(t('emp.incomplete.labelManualOut'))} <input type="time" class="manual-time-input" value="${inputVal}" style="width:130px;padding:0.4rem;border:1px solid #cbd5e1;border-radius:4px;">`
            : `${permEscapeHtml(t('emp.incomplete.labelManualIn'))} <input type="time" class="manual-time-input" value="${inputVal}" style="width:130px;padding:0.4rem;border:1px solid #cbd5e1;border-radius:4px;"><br>${permEscapeHtml(t('emp.incomplete.labelOut'))} <strong>${outTime}</strong>`;
          actionCell = `<button class="primary save-manual-btn" data-id="${rec.id}" style="padding:0.4rem 0.8rem;font-size:0.85rem;">${permEscapeHtml(t('emp.incomplete.btnSave'))}</button>`;
        }
      } else {
        const typeLabel = rec.type === 'IN'
          ? `<span class="status-badge" style="background:#dbeafe;color:#1e40af;">${permEscapeHtml(t('emp.incomplete.inOnly'))}</span>`
          : `<span class="status-badge" style="background:var(--dm-amber-bg, #fef3c7);color:var(--dm-amber-text, #92400e);">${permEscapeHtml(t('emp.incomplete.outOnly'))}</span>`;
        const missingLabel = rec.missingType === 'in' ? t('emp.incomplete.missingIn') : t('emp.incomplete.missingOut');
        statusBadge = `<span class="status-badge" style="background:#e2e8f0;color:#475569;">${permEscapeHtml(t('emp.incomplete.statusIncomplete'))}</span>`;
        timeCell = `${typeLabel} <small style="color:#666;">${permEscapeHtml(missingLabel)}</small><br><strong>${rec.time}</strong>`;
        actionCell = `<div style="display:flex;gap:0.25rem;flex-wrap:wrap;"><input type="time" class="incomplete-time-input" style="width:130px;padding:0.4rem;border:1px solid #cbd5e1;border-radius:4px;"><button class="primary save-incomplete-btn" style="padding:0.4rem 0.8rem;font-size:0.85rem;">${permEscapeHtml(t('emp.incomplete.btnSave'))}</button></div>`;
      }

      tr.innerHTML = `
        <td data-label="${permEscapeHtml(t('emp.incomplete.thEmployee'))}">${name} ${chineseName ? '(' + chineseName + ')' : ''}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.thPosition'))}">${position}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.thTerms'))}">${terms}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.thDate'))}">${date}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.thCenter'))}">${center}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.dlTime'))}">${timeCell}</td>
        <td data-label="${permEscapeHtml(t('emp.incomplete.thStatus'))}">${statusBadge}</td>
        <td data-label="">${actionCell}</td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.save-incomplete-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tr = btn.closest('tr');
        const input = tr.querySelector('.incomplete-time-input');
        const newTime = input.value.trim();
        if (!newTime) { alert(t('emp.incomplete.errEnterMissingTime')); input.focus(); return; }

        const empId = tr.dataset.empId;
        const date = tr.dataset.date;
        const missingType = tr.dataset.missingType;
        const center = tr.dataset.center;

        btn.disabled = true; btn.textContent = t('emp.incomplete.btnSaving');
        try {
          const daySnap = await get(ref(db, `timecards/${date}/${empId}`));
          let currentLogs = daySnap.val()?.logs || [];
          if (!Array.isArray(currentLogs)) currentLogs = Object.values(currentLogs);
          currentLogs.push({ type: missingType, time: newTime, location: center || 'Manual Fix' });
          currentLogs.sort((a, b) => a.time.localeCompare(b.time));
          await update(ref(db, `timecards/${date}/${empId}`), { logs: currentLogs });
          btn.textContent = t('emp.incomplete.btnSaved'); btn.classList.remove('primary'); btn.style.background = '#059669';
          input.disabled = true;
          setTimeout(() => { tr.style.opacity = '0.4'; tr.style.textDecoration = 'line-through'; }, 500);
          updateIncompleteBadge();
        } catch (err) {
          console.error(err); alert(t('emp.incomplete.errSaveFailed')); btn.disabled = false; btn.textContent = t('emp.incomplete.btnSaveShort');
        }
      });
    });
  } catch (err) {
    console.error('Error loading incomplete timecards:', err);
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">${permEscapeHtml(t('emp.incomplete.loadError'))}</td></tr>`;
  }
}

  document.getElementById('incompleteTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.classList.contains('verify-btn')) {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      if (action === 'confirm') {
        if (!confirm(t('emp.incomplete.confirmProposed'))) return;
        try {
          await update(ref(db, `timecardVerifications/${id}`), { status: 'confirmed', resolvedBy: auth.currentUser.uid, resolvedAt: new Date().toISOString() });
          const vSnap = await get(ref(db, `timecardVerifications/${id}`));
          const v = vSnap.val();
          const daySnap = await get(ref(db, `timecards/${v.date}/${v.empId}`));
          let logs = daySnap.val()?.logs || [];
          if (!Array.isArray(logs)) logs = Object.values(logs);
          logs.push({ type: 'out', time: v.proposedOutTime, location: v.center || 'Manual Fix' });
          logs.sort((a, b) => a.time.localeCompare(b.time));
          await update(ref(db, `timecards/${v.date}/${v.empId}`), { logs });
          loadIncompleteTimecards();
          updateIncompleteBadge();
        } catch (err) { console.error(err); alert(t('emp.incomplete.errConfirmFailed')); }
      } else if (action === 'deny') {
        if (!confirm(t('emp.incomplete.confirmDeny'))) return;
        try {
          await update(ref(db, `timecardVerifications/${id}`), { status: 'denied', resolvedBy: auth.currentUser.uid, resolvedAt: new Date().toISOString() });
          loadIncompleteTimecards();
          updateIncompleteBadge();
        } catch (err) { console.error(err); alert(t('emp.incomplete.errDenyFailed')); }
      }
    }

    if (btn.classList.contains('save-manual-btn')) {
      const id = btn.dataset.id;
      const tr = btn.closest('tr');
      const input = tr.querySelector('.manual-time-input');
      const newTime = input.value.trim();
      if (!newTime) { alert(t('emp.incomplete.errEnterCorrectTime')); return; }

      btn.disabled = true; btn.textContent = t('emp.incomplete.btnSaving');
      try {
        const vSnap = await get(ref(db, `timecardVerifications/${id}`));
        const v = vSnap.val();
        const daySnap = await get(ref(db, `timecards/${v.date}/${v.empId}`));
        let logs = daySnap.val()?.logs || [];
        if (!Array.isArray(logs)) logs = Object.values(logs);
        logs.push({ type: 'out', time: newTime, location: v.center || 'Manual Fix' });
        logs.sort((a, b) => a.time.localeCompare(b.time));
        await update(ref(db, `timecards/${v.date}/${v.empId}`), { logs });
        await update(ref(db, `timecardVerifications/${id}`), { status: 'confirmed', actualOutTime: newTime, resolvedBy: auth.currentUser.uid, resolvedAt: new Date().toISOString() });
        loadIncompleteTimecards();
        updateIncompleteBadge();
      } catch (err) {
        console.error(err); alert(t('emp.incomplete.errSaveFailed')); btn.disabled = false; btn.textContent = t('emp.incomplete.btnSaveShort');
      }
    }
  });

window.viewEmp = (id) => openEmployeeModal(id, false); // 👁️ View (read-only)
window.editEmp = (id) => openEmployeeModal(id, true);  // kept for compatibility
}