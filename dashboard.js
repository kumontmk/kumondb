// dashboard.js (PART 1/2)
import './dashboard-i18n.js';
import { i18nReady, t, currentLanguage } from './i18n-core.js';
import { auth, requireAuth, logout, db, syncPendingRequests, getCenterName } from './auth.js';
import { ref, get, update, remove, push, serverTimestamp, onValue, off, onChildAdded, onChildChanged, onChildRemoved } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { OVER_F6 } from './grade-rollover.js';
import { getAcademicYearSafe, runSafeGradeRollover } from './academic-year.js';
import { ensurePoLangStyles, ensurePoLangField, applyPoLangs, readPoLangs, normalizePoLanguages, poLangRequiredMsg, poLangTitle, poLangTagsHtml, poLangDayTooltip, poLangReportSuffix } from './po-language.js';

// ============================================
// GLOBAL STATE
// ============================================
let isAdmin = false;
let poDataMap = {};
let dtDataMap = {}; // Stores Diagnostic Test events
let calendarEventsMap = {}; // Stores holiday events
let centerName = ""; // Stores the center name to determine closed days

// Tracks which month the user is currently viewing in the calendar
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth();

let editingCalendarDate = null;
let pendingOtherEvents = [];

const centerId = sessionStorage.getItem('selectedCenter');

// Locale-aware date formatting
const dateLocale = () => (currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US');

// ============================================
// 🕒 DASHBOARD ATTENDANCE STATE
// ============================================
let allStudentsForAttendance = [];
let attendanceStudentsLoaded = false;
let attendanceStudentById = new Map();
let attendanceStudentByNumber = new Map();
let attendanceStudentByQr = new Map();

let attendanceRecordsCache = [];
let attendanceRecordsLoaded = false;

let attendanceSelectedStudent = null;
let attendanceLastMethod = 'manual';

let attendanceHtml5QrCode = null;
let dashAttendanceRestartTimer = null;

let expectedRealtimeRef = null;
let expectedTickerTimer = null;

// ============================================
// 🔄 CLASS CHANGE / MISSED CLASS STATE
// ============================================
let classChangesCache = [];
let classChangesLoaded = false;
let classChangesRealtimeRef = null;
let attendanceConfirmMode = 'attendance';

// ============================================
// 🌐 CROSS-CENTER ATTENDANCE STATE
// ============================================
let allStudentsGlobal = [];
let allStudentsGlobalLoaded = false;
let allStudentsByIdGlobal = new Map();
let allStudentsByNumberGlobal = new Map();
let centerNamesCache = new Map();

// ============================================
// DASHBOARD INITIALIZATION
// ============================================
document.addEventListener('DOMContentLoaded', async () => {
  await i18nReady.catch(() => {});

  // 1. Ensure user is authenticated
  const isAuth = requireAuth();
  if (!isAuth) return;
  initCalendarShell(); // 🗓️ Reserve calendar space + skeleton immediately (prevents layout shift)

  // 2. Kick off center metadata, students, calendar & permissions in parallel (1 single students download)
  const centerNamePromise = loadCenterName();
  const studentsPromise = centerId
    ? get(ref(db, `centers/${centerId}/students`)).then(s => (s.exists() ? (s.val() || {}) : {})).catch(() => null)
    : Promise.resolve(null);
  const calendarPromise = centerId
    ? get(ref(db, `centers/${centerId}/calendar`)).then(s => (s.exists() ? (s.val() || {}) : {})).catch(() => null)
    : Promise.resolve(null);

  let permsPromise = Promise.resolve();
  const storedUser = sessionStorage.getItem('kumonUser');
  if (storedUser) {
    try {
      const user = JSON.parse(storedUser);
      const userInfoEl = document.getElementById('userInfo');
      if (userInfoEl) {
        userInfoEl.textContent = t('dashboard.welcome', { name: user.name });
      }
      const dashboardUserNameEl = document.getElementById('dashboard-user-name');
      if (dashboardUserNameEl) {
        dashboardUserNameEl.textContent = user.name || 'there';
      }
      window.addEventListener('kumonUserNameUpdated', (ev) => {
        const nextName = ev?.detail?.name;
        if (!nextName) return;
        if (userInfoEl) userInfoEl.textContent = t('dashboard.welcome', { name: nextName });
        if (dashboardUserNameEl) dashboardUserNameEl.textContent = nextName;
      });
      permsPromise = applyDashboardPermissions(user);
    } catch (error) {
      console.error('Error parsing user data:', error);
    }
  }

  // 3. Attach Logout Event Listener
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      logoutBtn.textContent = t('common.loggingOut');
      logoutBtn.disabled = true;
      await logout();
    });
  }

  // 4. Set current date
  const today = new Date();
  const formattedDate = today.toLocaleDateString(dateLocale(), {
    year: 'numeric', month: 'long', day: 'numeric'
  });
  const dateEl = document.getElementById('current-date');
  if (dateEl) dateEl.textContent = formattedDate;

  // 5. Wait for initial parallel reads, then reuse the single students snapshot across housekeeping & calendar
  try {
    const [, , studentsObj, calendarObj] = await Promise.all([
      permsPromise,
      centerNamePromise,
      studentsPromise,
      calendarPromise
    ]);

    if (studentsObj) {
      // processResumeRequests must finish before syncPendingRequests (both check subjects);
      // grade rollover writes only grade/lastGradeUpdateYear so it runs safely in parallel.
      await Promise.all([
        processResumeRequests(studentsObj).then(() => syncPendingRequests(centerId, studentsObj)),
        runSafeGradeRollover(db, centerId, studentsObj)
      ]);
    } else {
      await processResumeRequests();
      await runSafeGradeRollover(db, centerId);
      await syncPendingRequests(centerId);
    }

    // 6. Initialize PO Calendar and Hide Loader
    await initPOCalendar(studentsObj, calendarObj);
    initCalendarNav();
    initWeeklyReport(); 
    initFAB();
    initQuickInquiry();
    setupSchedulePOModalListeners();
    setupSearchStudentModalListeners();
    setupDashboardAttendanceModals();
    setupLogFollowUpModalListeners();
  } catch (err) {
    console.error("Error initializing dashboard:", err);
  } finally {
    const loader = document.getElementById('page-loader');
    if (loader) loader.classList.add('hidden');
  }
  console.log('Dashboard loaded successfully for user:', auth.currentUser?.email);
});


// ============================================
// FAB & SCHEDULE PO LOGIC
// ============================================
let allStudentsForPO = []; // Cache for students without PO

function initFAB() {
  const fabBtn = document.getElementById('fabBtn');
  const fabMenu = document.getElementById('fabMenu');
  const fabOverlay = document.getElementById('fabOverlay');
  const fabAddStudent = document.getElementById('fabAddStudent');
  const fabSchedulePO = document.getElementById('fabSchedulePO');
  const fabSearchStudent = document.getElementById('fabSearchStudent');
  const fabScheduleDT = document.getElementById('fabScheduleDT');
  const fabAttendance = document.getElementById('fabAttendance');
  const fabChangeClasses = document.getElementById('fabChangeClasses');
  const fabLogFollowUp = document.getElementById('fabLogFollowUp');

  if (fabChangeClasses) {
    fabChangeClasses.addEventListener('click', () => {
      closeFAB();
      window.location.href = 'change-classes.html';
    });
  }

  if (fabLogFollowUp) {
    fabLogFollowUp.addEventListener('click', () => {
      closeFAB();
      openLogFollowUpModal();
    });
  }

  if (!fabBtn || !fabMenu || !fabOverlay) return;

  function closeFAB() {
    fabBtn.classList.remove('active');
    fabMenu.classList.add('hidden');
    fabOverlay.classList.add('hidden');
  }

  fabBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isActive = fabBtn.classList.toggle('active');
    fabMenu.classList.toggle('hidden', !isActive);
    fabOverlay.classList.toggle('hidden', !isActive);
  });

  fabOverlay.addEventListener('click', closeFAB);

  fabAddStudent.addEventListener('click', () => {
    closeFAB();
    window.location.href = 'student-form.html?returnUrl=dashboard.html';
  });

  fabSchedulePO.addEventListener('click', () => {
    closeFAB();
    openSchedulePOModal();
  });

  fabSearchStudent.addEventListener('click', () => {
    closeFAB();
    openSearchStudentModal();
  });

  if (fabScheduleDT) {
    fabScheduleDT.addEventListener('click', () => {
      closeFAB();
      openScheduleDTModalDash();
    });
  }

  if (fabAttendance) {
    fabAttendance.addEventListener('click', async () => {
      closeFAB();
      await openDashboardAttendanceEntry();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !fabMenu.classList.contains('hidden')) {
      closeFAB();
    }
  });
}

function setupSchedulePOModalListeners() {
  const modal = document.getElementById('schedulePOModal');
  const closeBtn = document.getElementById('closeSchedulePOModal');
  if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (modal) modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
}

async function openSchedulePOModal() {
  const modal = document.getElementById('schedulePOModal');
  const searchInput = document.getElementById('poStudentSearch');
  const dropdown = document.getElementById('poStudentListDropdown');
  const selectedInfo = document.getElementById('selectedPOStudentInfo');
  const hiddenId = document.getElementById('selectedPOStudentId');
  const dateInput = document.getElementById('poDateInput');
  const notesInput = document.getElementById('poNotesInput');
  const saveBtn = document.getElementById('saveSchedulePOBtn');

  searchInput.value = '';
  dropdown.innerHTML = '';
  dropdown.style.display = 'none';
  selectedInfo.style.display = 'none';
  selectedInfo.textContent = '';
  hiddenId.value = '';
  dateInput.value = '';
  notesInput.value = '';
  ensurePoLangStyles();
  const notesAnchor = notesInput.closest('.form-group') || notesInput.parentElement;
  ensurePoLangField({ fieldId: 'poLangField', groupId: 'poLangGroup', anchor: notesAnchor, place: 'before' });
  applyPoLangs('poLangField', []);
  saveBtn.disabled = false;
  saveBtn.textContent = t('dashboard.schedulePO.saveBtn');

  await fetchStudentsWithoutPO();
  modal.classList.remove('hidden');

  searchInput.oninput = () => {
    const term = searchInput.value.toLowerCase().trim();
    if (!term) {
      dropdown.style.display = 'none';
      return;
    }
    const matches = allStudentsForPO.filter(s => 
      (s.namePinyin || '').toLowerCase().includes(term) ||
      (s.nameCn || '').toLowerCase().includes(term) ||
      (s.studentNumber || '').toLowerCase().includes(term)
    );
    dropdown.innerHTML = '';
    if (matches.length === 0) {
      dropdown.innerHTML = `<li style="padding:0.75rem; color:#999; text-align:center;">${t('dashboard.noStudentsFound')}</li>`;
    } else {
      matches.slice(0, 20).forEach(s => {
        const li = document.createElement('li');
        li.style.padding = '0.75rem';
        li.style.cursor = 'pointer';
        li.style.borderBottom = '1px solid #f1f5f9';
        li.innerHTML = `
          <div style="font-weight:600; color:var(--text);">${s.nameCn || 'N/A'} <span style="color:var(--text-light); font-weight:400;">(${s.namePinyin || ''})</span></div>
          <div style="font-size:0.8rem; color:var(--text-light);">${t('dashboard.gradeNo', { grade: s.grade || '-', number: s.studentNumber || '-' })}</div>
        `;
        li.onclick = () => {
          hiddenId.value = s.id;
          searchInput.value = `${s.nameCn} (${s.namePinyin})`;
          selectedInfo.textContent = t('dashboard.selected', { name: `${s.nameCn} (${s.namePinyin})` });
          selectedInfo.style.display = 'block';
          dropdown.style.display = 'none';
        };
        li.onmouseover = () => li.style.background = '#f8fafc';
        li.onmouseout = () => li.style.background = 'white';
        dropdown.appendChild(li);
      });
    }
    dropdown.style.display = 'block';
  };
  searchInput.onblur = () => {
    setTimeout(() => { dropdown.style.display = 'none'; }, 200);
  };

  saveBtn.onclick = async () => {
    const studentId = hiddenId.value;
    const poDate = dateInput.value;
    const poNote = notesInput.value.trim();
    if (!studentId) return alert(t('dashboard.schedulePO.selectStudent'));
    if (!poDate) return alert(t('dashboard.schedulePO.selectDate'));
    const poLangs = readPoLangs('poLangGroup');
    if (poLangs.length === 0) return alert(poLangRequiredMsg());
    
    saveBtn.disabled = true;
    saveBtn.textContent = t('common.saving');
    try {
      await update(ref(db, `centers/${centerId}/students/${studentId}`), {
          parentOrientation: 'Yes',
          poDate: poDate,
          poNote: poNote,
          poLanguages: poLangs,
        updatedAt: new Date().toISOString()
      });
      const studentSnap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
      const s = studentSnap.val();
      if (!poDataMap[poDate]) poDataMap[poDate] = [];
      const subjectsArray = Array.isArray(s.subjects) ? s.subjects : Object.values(s.subjects || {});
      const activeSubjects = subjectsArray
        .filter(sub => sub.status !== 'drop' && sub.status !== 'pause')
        .map(sub => ({ 
          name: sub.name, 
          startLevel: sub.startLevel || '-', 
          startWS: sub.startWS || '-',
          currentLevel: sub.currentLevel || '-' 
        }));
      poDataMap[poDate].push({
        id: studentId,
        nameCn: s.nameCn || '',
        namePinyin: s.namePinyin || '',
        nickname: s.nickname || '',
        grade: s.grade || '-',
        school: s.school || '-',
        subjects: activeSubjects,
        diagnosticTests: s.diagnosticTests || [],
        poNote: poNote,
        poLanguages: poLangs
      });
      renderDualCalendar();
      modal.classList.add('hidden');
      alert(t('dashboard.schedulePO.success'));
    } catch (err) {
      console.error('Error scheduling PO:', err);
      alert(t('dashboard.schedulePO.failed'));
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = t('dashboard.schedulePO.saveBtn');
    }
  };
}

async function fetchStudentsWithoutPO() {
  try {
    const snap = await get(ref(db, `centers/${centerId}/students`));
    if (!snap.exists()) {
      allStudentsForPO = [];
      return;
    }
    allStudentsForPO = [];
    snap.forEach(child => {
      const val = child.val();
      if (!val.poDate) {
        allStudentsForPO.push({
          id: child.key,
          nameCn: val.nameCn || '',
          namePinyin: val.namePinyin || '',
          grade: val.grade || '',
          studentNumber: val.studentNumber || ''
        });
      }
    });
    allStudentsForPO.sort((a, b) => {
      const nameA = (a.namePinyin || a.nameCn || '').toLowerCase();
      const nameB = (b.namePinyin || b.nameCn || '').toLowerCase();
      if (nameA < nameB) return -1;
      if (nameA > nameB) return 1;
      return 0;
    });
  } catch (err) {
    console.error('Error fetching students for PO:', err);
    allStudentsForPO = [];
  }
}

async function loadCenterName() {
  if (!centerId) return;
  try {
    const name = await getCenterName(centerId);
    if (name) {
      centerName = name;
      const calendarNameEl = document.getElementById('calendar-center-name');
      if (calendarNameEl) calendarNameEl.textContent = centerName;
      const titleCenterNameEl = document.getElementById('title-center-name');
      if (titleCenterNameEl) titleCenterNameEl.textContent = centerName;
      const mkLink = document.getElementById('link-mk-progress');
      if (mkLink) {
        const isMK = centerName.toLowerCase().includes('mei keng');
        if (isMK) {
          mkLink.style.display = 'flex';
        }
      }
    }
  } catch (err) {
    console.error("Error loading center name:", err);
  }
}

async function processResumeRequests(preloadedStudents = null) {
  if (!centerId) return;
  try {
    let students = preloadedStudents;
    if (!students || typeof students !== 'object') {
      const snap = await get(ref(db, `centers/${centerId}/students`));
      if (!snap.exists()) return;
      students = snap.val();
    }
    const now = new Date();
    const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
    const currentYear = String(now.getFullYear());
    const multiPathUpdates = {};
    for (const [studentId, student] of Object.entries(students || {})) {
      if (!student || typeof student !== 'object') continue;
      const subjects = Array.isArray(student.subjects) ? student.subjects : Object.values(student.subjects || {});
      let changed = false;
      subjects.forEach(sub => {
        if (sub.resumeRequest && !sub.resumeRequest.processed) {
          const { returnMonth, returnYear } = sub.resumeRequest;
          if (returnYear && returnMonth) {
            if (parseInt(returnYear) < parseInt(currentYear) || 
                (parseInt(returnYear) === parseInt(currentYear) && parseInt(returnMonth) <= parseInt(currentMonth))) {
              sub.status = 'current';
              sub.resumed = true;
              sub.resumedAt = new Date().toISOString();
              delete sub.resumeRequest;
              changed = true;
            }
          }
        }
      });
      if (changed) {
        const nowIso = new Date().toISOString();
        student.subjects = subjects;
        student.updatedAt = nowIso;
        // Write ONLY mutated fields so concurrent edits to sibling student fields are never clobbered.
        multiPathUpdates[`centers/${centerId}/students/${studentId}/subjects`] = subjects;
        multiPathUpdates[`centers/${centerId}/students/${studentId}/updatedAt`] = nowIso;
      }
    }
    if (Object.keys(multiPathUpdates).length > 0) {
      await update(ref(db), multiPathUpdates);
    }
  } catch (err) {
    console.error("Error processing resume requests:", err);
  }
}

async function applyDashboardPermissions(user) {
  try {
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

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
    };

    const normalizeDashboardPermissions = (perms = {}) => {
      const out = {};

      Object.entries(perms || {}).forEach(([key, value]) => {
        const normalizedKey = norm(key);
        const canonicalKey = DASHBOARD_PERMISSION_ALIASES[normalizedKey] || key;

        if (value === true) {
          out[canonicalKey] = true;
        } else if (!(canonicalKey in out)) {
          out[canonicalKey] = value;
        }
      });

      return out;
    };

    let uid = user?.uid || null;
    let userData = null;
    let employeeData = null;

    // Load user record
    if (uid) {
      const snap = await get(ref(db, `users/${uid}`));
      if (snap.exists()) userData = snap.val();
    }

    // Fallback: find user by email
    if (!userData && user?.email) {
      const usersSnap = await get(ref(db, 'users'));
      const users = usersSnap.val() || {};

      const matchingUid = Object.keys(users).find(u =>
        String(users[u].email || '').toLowerCase() === user.email.toLowerCase()
      ) || null;

      if (matchingUid) {
        uid = matchingUid;
        userData = users[matchingUid];
      }
    }

    // Load employee record by UID
    if (uid) {
      const empSnap = await get(ref(db, `employees/${uid}`));
      if (empSnap.exists()) employeeData = empSnap.val();
    }

    // Fallback: find employee by email
    if (!employeeData && user?.email) {
      const empSnap = await get(ref(db, 'employees'));
      const emps = empSnap.val() || {};

      employeeData = Object.values(emps).find(e =>
        String(e.email || '').toLowerCase() === user.email.toLowerCase()
      ) || null;
    }

    if (!userData && !employeeData) return;

    isAdmin = String(user.email || '').toLowerCase() === 'kumonchamps@gmail.com';

    // Merge permissions.
    // Employee permissions are placed after user permissions, so they override user permissions.
    const mergedDashboardCards = normalizeDashboardPermissions({
      ...(userData?.permissions?.dashboardCards || {}),
      ...(employeeData?.permissions?.dashboardCards || {})
    });

    const granted = new Set(
      Object.entries(mergedDashboardCards)
        .filter(([_, v]) => v === true)
        .map(([k]) => norm(k))
    );

    const has = (...aliases) =>
      isAdmin || aliases.some(a => granted.has(norm(a)));

    console.log('[PERMS] merged dashboardCards =', mergedDashboardCards);

    const cardRules = {
      'card-studentManagement': ['studentManagement'],
      'card-newStudentList': ['newStudentList', 'newStudent', 'studentList'],
      'card-timetable': ['timetable'],
      'card-monthlyReports': ['monthlyReports'],
      'card-progressCharts': ['progressCharts'],
      'card-attendance': ['attendance'],
      'card-followUps': ['followUps'],
      'card-dropBook': ['dropBook'],
      'card-bulletin': ['bulletin', 'centreBulletin', 'centerBulletin'],
      'card-labelEditor': ['labelEditor'],
      'card-changeClasses': ['changeClasses'],
      'card-audioManager': ['studentManagement', 'editStudent', 'editStudentDetails'],
    };

    for (const [cardId, aliases] of Object.entries(cardRules)) {
      const card = document.getElementById(cardId);
      if (card) card.style.display = has(...aliases) ? 'flex' : 'none';
    }

    const fabChangeClasses = document.getElementById('fabChangeClasses');
    if (fabChangeClasses) {
      fabChangeClasses.style.display = has('changeClasses') ? 'flex' : 'none';
    }

    // Optional:
    // If "Edit Student Details" should control access to searching/opening student edit form,
    // you can also hide the Search Student FAB.
    // Remove this if you do not want that behavior.
    const fabSearchStudent = document.getElementById('fabSearchStudent');
    if (fabSearchStudent) {
      fabSearchStudent.style.display =
        has('editStudentDetails', 'studentManagement') ? 'flex' : 'none';
    }

  } catch (err) {
    console.error('Error applying dashboard permissions:', err);
  }
}

// ============================================
// CALENDAR & PO LOGIC
// ============================================
async function initPOCalendar(preloadedStudents = null, preloadedCalendar = null) {
  if (!centerId) return;
  ensurePoLangStyles();
  try {
    let students = preloadedStudents;
    let calData = preloadedCalendar;
    if (!students || !calData) {
      const [studSnap, calSnap] = await Promise.all([
        students ? null : get(ref(db, `centers/${centerId}/students`)),
        calData ? null : get(ref(db, `centers/${centerId}/calendar`))
      ]);
      if (!students) students = studSnap?.exists() ? (studSnap.val() || {}) : {};
      if (!calData) calData = calSnap?.exists() ? (calSnap.val() || {}) : {};
    }

    poDataMap = {};
    dtDataMap = {};
    if (students && typeof students === 'object') {
      Object.entries(students).forEach(([id, s]) => {
        if (!s || typeof s !== 'object') return;
        if (s.parentOrientation === 'Yes' && s.poDate) {
          const dateKey = s.poDate; 
          if (!poDataMap[dateKey]) poDataMap[dateKey] = [];
          const subjectsArray = Array.isArray(s.subjects) ? s.subjects : Object.values(s.subjects || {});
          const activeSubjects = subjectsArray
            .filter(sub => sub.status !== 'drop' && sub.status !== 'pause')
            .map(sub => ({ 
              name: sub.name, 
              startLevel: sub.startLevel || '-', 
              startWS: sub.startWS || '-',
              currentLevel: sub.currentLevel || '-',
              timeslots: Array.isArray(sub.timeslots) ? sub.timeslots : Object.values(sub.timeslots || {}) // 🆕 For PO time fallback in reports
            }));
          poDataMap[dateKey].push({
            id,
            nameCn: s.nameCn || '',
            namePinyin: s.namePinyin || '',
            nickname: s.nickname || '',
            grade: s.grade || '-',
            school: s.school || '-',
            subjects: activeSubjects,
            diagnosticTests: s.diagnosticTests || [],
            poNote: s.poNote || '',
            poLanguages: normalizePoLanguages(s.poLanguages)
          });
        }
      });
      
      // Map Diagnostic Tests to dtDataMap
      Object.entries(students).forEach(([id, s]) => {
        if (!s || typeof s !== 'object') return;
        // 🆕 Hardened: Firebase sometimes converts arrays to objects. Handle both safely.
        const dtList = Array.isArray(s.diagnosticTests) 
          ? s.diagnosticTests 
          : Object.values(s.diagnosticTests || {});
          
        dtList.forEach(dt => {
          if (dt.date) {
            if (!dtDataMap[dt.date]) dtDataMap[dt.date] = [];
            dtDataMap[dt.date].push({
              id: id,
              studentData: s,
              dtData: dt
            });
          }
        });
      });
    }
    calendarEventsMap = (calData && typeof calData === 'object') ? calData : {};
    renderDualCalendar();
    setupModalListeners();
  } catch (err) {
    console.error("Error loading calendar data: ", err);
  }
}



function renderDualCalendar() {
    const today = new Date(); // Actual current date (used for highlighting "today")
    
    // Use the viewed month/year instead of the actual current month
    const currentYear = viewYear;
    const currentMonth = viewMonth;
    
    const nextMonth = currentMonth === 11 ? 0 : currentMonth + 1;
    const nextYear = currentMonth === 11 ? currentYear + 1 : currentYear;

    const monthNames = t('dashboard.months', { returnObjects: true });
    document.getElementById('currentMonthTitle').textContent = `${monthNames[currentMonth]} ${currentYear}`;
    document.getElementById('nextMonthTitle').textContent = `${monthNames[nextMonth]} ${nextYear}`;

    // Pass the actual 'today' date so the grid knows which day to highlight as "today"
    renderMonthGrid(currentYear, currentMonth, 'calendarCurrent', today);
    renderMonthGrid(nextYear, nextMonth, 'calendarNext', today);
    onCalendarRendered(); // 🗓️ Update stats, clear skeleton state, animate transition

    autoShrinkHolidayNames();
}


function initCalendarNav() {
    const prevBtn = document.getElementById('calPrevBtn');
    const nextBtn = document.getElementById('calNextBtn');
    const todayBtn = document.getElementById('calTodayBtn');

    if (prevBtn) {
        prevBtn.addEventListener('click', () => {
            viewMonth--;
            if (viewMonth < 0) {
                viewMonth = 11;
                viewYear--;
            }
            renderDualCalendar();
        });
    }

    if (nextBtn) {
        nextBtn.addEventListener('click', () => {
            viewMonth++;
            if (viewMonth > 11) {
                viewMonth = 0;
                viewYear++;
            }
            renderDualCalendar();
        });
    }

    if (todayBtn) {
        todayBtn.addEventListener('click', () => {
            const now = new Date();
            viewYear = now.getFullYear();
            viewMonth = now.getMonth();
            renderDualCalendar();
        });
    }
}

// ============================================
// 📋 WEEKLY DT & PO REPORT (today → +7 days)
// ============================================
const WR_CN_DOW = ['日','一','二','三','四','五','六'];
const WR_EN_DOW = ['Sun','Mon','Tues','Weds','Thurs','Fri','Sat'];
const WR_SUBJ_ABBR = { 'Math':'M', 'Chinese (Trad)':'Chi', 'Chinese (Simp)':'Chi', 'English ERP':'ERP', 'English EFL':'EFL' };
const WR_REPORT_DAYS = 7; // today + 7 days inclusive

function wrPad(n){ return String(n).padStart(2,'0'); }
function wrISO(d){ return `${d.getFullYear()}-${wrPad(d.getMonth()+1)}-${wrPad(d.getDate())}`; }
function wrTime12(t){ if(!t) return ''; const [h,m]=t.split(':').map(Number); if(isNaN(h)) return t; const h12=h%12===0?12:h%12; return `${h12}:${wrPad(m)}`; }
function wrDob(b){ if(!b) return ''; const [y,mo,d]=b.split('-'); return `${Number(d)}-${Number(mo)}-${Number(y)}`; }
function wrSchoolCode(school){ const s=(school||'').trim(); if(!s) return ''; const toks=s.split(/\s+/); const last=toks[toks.length-1]; return /^[A-Z]{2,5}$/.test(last)?last:s; }
function wrName(s){ const cn=s.nameCn||'', py=s.namePinyin||s.nickname||''; return (cn ? (py?`${cn} ${py}`:cn) : py) || 'Unknown'; }
function wrCenterAbbr(){ const n=(centerName||'').toLowerCase();
  if(n.includes('mei keng'))return 'MK'; if(n.includes('pac tat'))return 'PT';
  if(n.includes('tap siac'))return 'TS'; if(n.includes('champs'))return 'C';
  if(n.includes('t11'))return 'T11'; if(n.includes('ao'))return 'AO'; if(n.includes('am'))return 'AM';
  return (centerName||'').substring(0,2).toUpperCase(); }
function wrDateLabel(ds, withEn){ const d=new Date(ds+'T00:00:00'); const cn=WR_CN_DOW[d.getDay()];
  return withEn ? `${d.getDate()}/${d.getMonth()+1} (${cn}${WR_EN_DOW[d.getDay()]})` : `${d.getDate()}/${d.getMonth()+1}(${cn})`; }

  // Joins a list report-style: "A" | "A & B" | "A, B, & C"
function wrJoinList(items) {
  const list = (items || []).map(x => String(x ?? '').trim()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} & ${list[1]}`;
  return `${list.slice(0, -1).join(', ')}, & ${list[list.length - 1]}`;
}

function wrPoTime(st, ds){ if (st.poTime) return wrTime12(st.poTime);
  const dayName = new Date(ds+'T00:00:00').toLocaleDateString('en-US',{weekday:'long'});
  const slots = (st.subjects||[]).flatMap(s=>s.timeslots||[]).filter(ts=>ts.day===dayName && ts.time).map(ts=>ts.time).sort();
  return wrTime12(slots[0]||''); }

function buildWeeklyReport() {
  const days = [];
  for (let i = 0; i <= WR_REPORT_DAYS; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    days.push(wrISO(d));
  }

  const dtBlock = [];
  const poBlock = [];

    // ---- DT section (all DT days first) ----
    // One line per student per day: times & subjects merged
    // e.g. "1) 4:00 & 4:30 3 Name (MSY) M & Chi (22-6-2019)"
    // e.g. "1) 4:00, 4:30, & 5:00 3 Name (MSY) M, Chi, & ERP (22-6-2019)"
    days.forEach(ds => {
      const entries = dtDataMap[ds] || [];
      if (!entries.length) return;
      const groups = new Map(); // studentId -> one line, all subjects merged
      entries.forEach(e => {
        if (!groups.has(e.id)) groups.set(e.id, { e, pairs: [] });
        groups.get(e.id).pairs.push({
          time: e.dtData.DTtimeslot || '',
          subject: e.dtData.subject || ''
        });
      });
      const lines = [...groups.values()].map(g => {
        // Sort this student's subjects chronologically by timeslot
        g.pairs.sort((a, b) =>
          (a.time || '').localeCompare(b.time || '') ||
          (a.subject || '').localeCompare(b.subject || '')
        );
        g.firstTime = g.pairs[0] ? g.pairs[0].time : '';
        return g;
      }).sort((a, b) =>
        (a.firstTime || '').localeCompare(b.firstTime || '') ||
        wrName(a.e.studentData).localeCompare(wrName(b.e.studentData))
      );
      dtBlock.push(wrDateLabel(ds, true)); // date on its OWN line, CN + EN weekday
      lines.forEach((g, i) => {
        const s = g.e.studentData;
        // Unique times (in case 2 subjects share one slot), joined report-style
        const times = wrJoinList([...new Set(g.pairs.map(p => wrTime12(p.time)))]);
        const subjects = wrJoinList(g.pairs.map(p => WR_SUBJ_ABBR[p.subject] || p.subject));
        dtBlock.push(`${i + 1}) ${times} ${s.grade || ''} ${wrName(s)} (${wrSchoolCode(s.school)}) ${subjects} (${wrDob(s.birthday)})`);
      });
    });

// ---- PO section (all PO days after DT) ----
// NOTE: PO lines do NOT include a timeslot — times are DT-only.
days.forEach(ds => {
  const list = poDataMap[ds] || [];
  if (!list.length) return;
  // Still sort chronologically behind the scenes (fallback: name),
  // but the time is no longer printed.
  const sorted = [...list].sort((a, b) =>
    (wrPoTime(a, ds) || '').localeCompare(wrPoTime(b, ds) || '') ||
    wrName(a).localeCompare(wrName(b)));
  poBlock.push(wrDateLabel(ds, true)); // date on its own line, CN + EN weekday
  sorted.forEach((st, i) => {
    poBlock.push(`${i + 1}) ${st.grade || ''} ${st.nameCn || st.namePinyin || ''}(${wrSchoolCode(st.school)}) ${(st.subjects || []).map(x => WR_SUBJ_ABBR[x.name] || x.name).join(' & ')} (${wrCenterAbbr()})${poLangReportSuffix(st)}`);
  });
});

  // ---- Assemble: standalone headers; single blank line ONLY between DT and PO ----
  const out = [];
  if (dtBlock.length) { out.push('DT:'); out.push(...dtBlock); }
  if (dtBlock.length && poBlock.length) out.push('');
  if (poBlock.length) { out.push('PO:'); out.push(...poBlock); }

  return out.length ? out.join('\n') : 'No DTs or POs in the next 7 days.';
}

let weeklyReportRaw = '';

function wrEscapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

// Turns the plain-text report into styled cards (copy still uses the raw text)
function renderWeeklyReportHtml(text) {
  const body = document.getElementById('weeklyReportBody');
  if (!body) return;
  if (!text || text.startsWith('No DTs')) {
    body.innerHTML = `<div class="wr-empty">${t('dashboard.weeklyReport.empty')}</div>`;
    return;
  }
  let html = '', groupOpen = false, section = 'dt';
  const closeGroup = () => { if (groupOpen) { html += '</div>'; groupOpen = false; } };
  text.split('\n').forEach(rawLine => {
    const line = rawLine.trim();
    if (!line) { closeGroup(); return; }                        // blank line = section separator
    if (line.startsWith('DT:')) { section = 'dt'; closeGroup(); return; }
    if (line.startsWith('PO:')) { section = 'po'; closeGroup(); return; }
    if (/^\d{1,2}\/\d{1,2}/.test(line)) {                       // date header on its own line
      closeGroup();
      const cls  = section === 'po' ? 'wr-po' : 'wr-dt';
      const icon = section === 'po' ? '👨‍👩‍ PO · ' : ' DT · ';
      html += `<div class="wr-day-group ${cls}"><div class="wr-day-title">${icon}${wrEscapeHtml(line)}</div>`;
      groupOpen = true;
      return;
    }
    if (/^\d+\)/.test(line)) {                                  // numbered entry line
      if (!groupOpen) {
        html += `<div class="wr-day-group ${section === 'po' ? 'wr-po' : 'wr-dt'}">`;
        groupOpen = true;
      }
      html += `<div class="wr-line">${wrEscapeHtml(line)}</div>`;
      return;
    }
    if (!groupOpen) { html += '<div class="wr-day-group wr-dt">'; groupOpen = true; }
    html += `<div class="wr-line">${wrEscapeHtml(line)}</div>`;
  });
  closeGroup();
  body.innerHTML = html;
}

function initWeeklyReport() {
  const btn = document.getElementById('calReportsBtn');
  const modal = document.getElementById('weeklyReportModal');
  if (!btn || !modal) return;
  
  btn.addEventListener('click', () => {
    const now = new Date();
    const end = new Date(); end.setDate(end.getDate() + WR_REPORT_DAYS);
    const rangeEl = document.getElementById('weeklyReportRange');
    if (rangeEl) {
      rangeEl.textContent = t('dashboard.weeklyReport.range', {
        start: `${now.getDate()}/${now.getMonth() + 1}`,
        end: `${end.getDate()}/${end.getMonth() + 1}/${end.getFullYear()}`,
        days: WR_REPORT_DAYS
      });
    }
    
    weeklyReportRaw = buildWeeklyReport();
    renderWeeklyReportHtml(weeklyReportRaw);
    modal.classList.remove('hidden');
  });
  
  document.getElementById('closeWeeklyReportModal')?.addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.add('hidden'); });
  
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  });
  
  document.getElementById('copyWeeklyReportBtn')?.addEventListener('click', async (e) => {
    let ok = false;
    try { 
      await navigator.clipboard.writeText(weeklyReportRaw); 
      ok = true; 
    } catch {}
    
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = weeklyReportRaw; 
      ta.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(ta); 
      ta.select(); 
      ok = document.execCommand('copy'); 
      ta.remove();
    }
    
    // 🆕 Show the toast notification if copy was successful
    if (ok) {
      showDashboardToast(t('dashboard.weeklyReport.copiedToast'));
    }

    const b = e.currentTarget, orig = b.textContent;
    b.textContent = t('dashboard.weeklyReport.copiedBtn'); 
    b.disabled = true;
    setTimeout(() => { b.textContent = orig; b.disabled = false; }, 1500);
  });
}

function getClosedDaysForCenter(name) {
  const lowerName = name.toLowerCase();
  if (lowerName.includes('mei keng')) return [0];
  if (lowerName.includes('pac tat')) return [0, 6];
  if (lowerName.includes('champs')) return [0];
  if (lowerName.includes('tap siac')) return [2];
  return [];
}

function autoShrinkHolidayNames() {
  document.querySelectorAll('.holiday-name, .other-name').forEach(el => {
    let fontSize = 0.6;
    el.style.fontSize = fontSize + 'rem';

    while (el.scrollWidth > el.clientWidth && fontSize > 0.35) {
      fontSize -= 0.05;
      el.style.fontSize = fontSize + 'rem';
    }
  });
}

// ============================================
// 🕒 DT TIMESLOT HELPERS
// ============================================
function getSubjectAbbr(subject) {
  if (subject === 'Math') return 'M';
  if (subject === 'English EFL') return 'L';
  if (subject === 'English ERP') return 'R';
  if ((subject || '').includes('Chinese')) return 'C';
  return subject ? subject.charAt(0).toUpperCase() : '';
}

function getDTDateWarnings(dateStr) {
  const warnings = [];
  if (!dateStr) return warnings;

  const event = calendarEventsMap[dateStr];
  const nameSuffix = event?.name ? `: ${event.name}` : '';

  if (event?.type === 'public') {
    warnings.push(t('dashboard.dtWarning.publicHoliday', {
      date: dateStr,
      name: nameSuffix
    }));
  }

  if (event?.type === 'center') {
    warnings.push(t('dashboard.dtWarning.centerHoliday', {
      date: dateStr,
      name: nameSuffix
    }));
  }

  const dateObj = new Date(`${dateStr}T00:00:00`);
  if (!isNaN(dateObj.getTime())) {
    const closedDays = getClosedDaysForCenter(centerName);
    if (closedDays.includes(dateObj.getDay())) {
      warnings.push(t('dashboard.dtWarning.closedDay', { date: dateStr }));
    }
  }

  return warnings;
}

function confirmDTDateWarnings(dates = []) {
  const uniqueWarnings = [
    ...new Set(
      dates
        .filter(Boolean)
        .flatMap(date => getDTDateWarnings(date))
    )
  ];

  if (uniqueWarnings.length === 0) return true;

  return confirm(
    `${t('dashboard.dtWarning.continueAnyway')}\n\n${uniqueWarnings.join('\n')}`
  );
}

// ============================================
// 🕒 GLOBAL DT DATE & TIMESLOT HELPERS
// ============================================
function ensureScheduleDTGlobalFields() {
  const container = document.getElementById('dtSubjectsContainer');
  if (!container || document.getElementById('dtGlobalFieldsWrapper')) return;

  const wrapper = document.createElement('div');
  wrapper.id = 'dtGlobalFieldsWrapper';
  wrapper.innerHTML = `
    <div class="dt-global-date-group">
      <label for="dtDateInput" id="dtDateLabel">${t('dashboard.scheduleDT.dateLabel')}</label>
      <input type="date" id="dtDateInput" required>
    </div>
    <div class="dt-global-timeslot-group">
      <label for="dtTimeslotInput" id="dtTimeslotLabel">${t('dashboard.scheduleDT.timeslotLabel')}</label>
      <input type="time" id="dtTimeslotInput" required>
    </div>
  `;
  container.insertAdjacentElement('beforebegin', wrapper);
}

function ensureQIDTGlobalFields() {
  const container = document.getElementById('qiSubjectsContainer');
  if (!container || document.getElementById('qiGlobalFieldsWrapper')) return;

  const wrapper = document.createElement('div');
  wrapper.id = 'qiGlobalFieldsWrapper';
  wrapper.innerHTML = `
    <div class="qi-global-dt-group">
      <label class="checkbox-label">
        <input type="checkbox" id="qiScheduleDTGlobal">
        <span id="qiScheduleDTGlobalLabel">${t('dashboard.inquiry.scheduleDTGlobal')}</span>
      </label>
    </div>
    <div class="qi-global-dt-details" id="qiGlobalDtDetails" style="display: none;">
      <div class="qi-form-grid">
        <div class="form-group">
          <label for="qiDTDateGlobal" id="qiDTDateLabel">${t('dashboard.inquiry.dtDate')}</label>
          <input type="date" id="qiDTDateGlobal">
        </div>
        <div class="form-group">
          <label for="qiDTTimeslotGlobal" id="qiDTTimeslotLabel">${t('dashboard.inquiry.dtTimeslot')}</label>
          <input type="time" id="qiDTTimeslotGlobal">
        </div>
      </div>
    </div>
  `;
  container.insertAdjacentElement('beforebegin', wrapper);

  const checkbox = document.getElementById('qiScheduleDTGlobal');
  const details = document.getElementById('qiGlobalDtDetails');
  checkbox.addEventListener('change', () => {
    details.style.display = checkbox.checked ? 'block' : 'none';
    if (!checkbox.checked) {
      document.getElementById('qiDTDateGlobal').value = '';
      document.getElementById('qiDTTimeslotGlobal').value = '';
    }
  });
}

// ============================================
// 🩷 OTHER EVENTS HELPERS
// ============================================

function generateOtherEventKey() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }

  return `other_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function getOtherEventsFromCalendarEvent(event) {
  if (!event) return [];

  const results = [];

  if (event.others) {
    if (Array.isArray(event.others)) {
      event.others.forEach((item, index) => {
        if (!item) return;

        const name = typeof item === 'string' ? item : item.name;

        if (name) {
          results.push({
            id: item.id || `array_${index}`,
            name
          });
        }
      });
    } else if (typeof event.others === 'object') {
      Object.entries(event.others).forEach(([id, item]) => {
        if (!item) return;

        const name = typeof item === 'string' ? item : item.name;

        if (name) {
          results.push({
            id,
            name
          });
        }
      });
    }
  }

  // Legacy fallback:
  // If an older/simple version saved type: "other"
  if (event.type === 'other' && event.name) {
    results.push({
      id: 'legacy_other',
      name: event.name
    });
  }

  return results;
}

function renderOtherEventsList() {
  const list = document.getElementById('otherEventsList');
  if (!list) return;

  list.innerHTML = '';

  if (!pendingOtherEvents.length) {
    list.innerHTML = `<p class="no-other-events">${t('dashboard.noOtherEvents')}</p>`;
    return;
  }

  pendingOtherEvents.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'other-event-row';

    const nameEl = document.createElement('div');
    nameEl.className = 'other-event-name';
    nameEl.textContent = item.name;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-other-btn';
    removeBtn.textContent = '×';
    removeBtn.title = t('dashboard.removeOther');

    removeBtn.onclick = () => {
      pendingOtherEvents.splice(index, 1);
      renderOtherEventsList();
    };

    row.appendChild(nameEl);
    row.appendChild(removeBtn);

    list.appendChild(row);
  });
}

function renderMonthGrid(year, month, containerId, todayDate) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(k => t('dashboard.days.' + k));
  days.forEach(day => {
    const header = document.createElement('div');
    header.className = 'calendar-day-header';
    header.textContent = day;
    container.appendChild(header);
  });
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const closedDays = getClosedDaysForCenter(centerName);
  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'calendar-day empty';
    container.appendChild(empty);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const cell = document.createElement('div');
    cell.className = 'calendar-day';
    cell.textContent = day;
    cell.dataset.date = dateStr;
    if (year === todayDate.getFullYear() && month === todayDate.getMonth() && day === todayDate.getDate()) {
      cell.classList.add('today');
    }
    const dayOfWeek = new Date(year, month, day).getDay();
    const isClosed = closedDays.includes(dayOfWeek);
    const event = calendarEventsMap[dateStr] || null;
const otherEvents = getOtherEventsFromCalendarEvent(event);

const hasHoliday = event && (
  event.type === 'center' ||
  event.type === 'public'
);

if (hasHoliday) {
  if (event.type === 'public') {
    cell.classList.add('has-public-holiday');
  }

  if (event.type === 'center') {
    cell.classList.add('has-center-holiday');
  }
}

if (otherEvents.length > 0) {
  cell.classList.add('has-other-event');
}

if (hasHoliday && event.name) {
  const nameEl = document.createElement('div');
  nameEl.className = 'holiday-name';
  nameEl.textContent = event.name;
  nameEl.title = event.name;
  cell.appendChild(nameEl);
}

otherEvents.forEach(other => {
  const otherEl = document.createElement('div');
  otherEl.className = 'holiday-name other-name';
  otherEl.textContent = other.name;
  otherEl.title = other.name;
  cell.appendChild(otherEl);
});

const tooltipParts = [];

if (poDataMap[dateStr] && poDataMap[dateStr].length > 0) {
  cell.classList.add('has-po');

  tooltipParts.push(
    t('dashboard.poTooltip', {
      count: poDataMap[dateStr].length
    })
  );
  const langTip = poLangDayTooltip(poDataMap[dateStr]);
  if (langTip) tooltipParts.push(langTip);
}

if (hasHoliday) {
  const hType = event.type === 'center'
    ? t('dashboard.holidayCenter')
    : t('dashboard.holidayPublic');

  let holidayText = `${hType} ${t('dashboard.holiday')}`;

  if (event.name) {
    holidayText += `: ${event.name}`;
  }

  if (event.muc) {
    holidayText += ` ${t('dashboard.muc')}`;
  }

  tooltipParts.push(holidayText);
}

if (otherEvents.length > 0) {
  tooltipParts.push(
    `${t('dashboard.holidayOther')}: ${otherEvents.map(o => o.name).join(', ')}`
  );
}

if (tooltipParts.length > 0) {
  cell.title = tooltipParts.join(' | ');
} else if (isClosed) {
  cell.classList.add('closed-day');
}
    const hasDT = dtDataMap[dateStr] && dtDataMap[dateStr].length > 0;

    if (hasDT) {
      cell.classList.add('has-dt');

      const dtCounts = {};
      const dtTimesBySubject = {};

      dtDataMap[dateStr].forEach(entry => {
        const subj = entry.dtData.subject || '';
        const abbr = getSubjectAbbr(subj);

        if (!abbr) return;

        dtCounts[abbr] = (dtCounts[abbr] || 0) + 1;

        if (!dtTimesBySubject[abbr]) {
          dtTimesBySubject[abbr] = [];
        }

        if (entry.dtData.DTtimeslot) {
          dtTimesBySubject[abbr].push(entry.dtData.DTtimeslot);
        }
      });

      const indicators = Object.entries(dtCounts)
        .map(([abbr, count]) => `${abbr} (${count})`)
        .join(' ');

      const indicatorEl = document.createElement('div');
      indicatorEl.className = 'dt-indicator';
      indicatorEl.textContent = indicators;
      cell.appendChild(indicatorEl);

      const tooltipIndicators = Object.entries(dtCounts)
        .map(([abbr, count]) => {
          const uniqueTimes = [...new Set(dtTimesBySubject[abbr] || [])].sort();
          const timeText = uniqueTimes.length
            ? uniqueTimes.join(', ')
            : t('dashboard.noTime');

          return `${abbr} (${count}) ${timeText}`;
        })
        .join(', ');

      const dtTooltip = t('dashboard.dtTooltip', {
        indicators: tooltipIndicators
      });

      cell.title = cell.title ? `${cell.title} | ${dtTooltip}` : dtTooltip;
    }
    container.appendChild(cell);
  }
}

function setupModalListeners() {
  const poModal = document.getElementById('poModal');
  const closePoBtn = document.getElementById('closePoModal');
  const editModal = document.getElementById('editCalendarModal');
  const closeEditBtn = document.getElementById('closeEditCalendarModal');
  const dtModal = document.getElementById('dtModal');
  const closeDtBtn = document.getElementById('closeDtModal');
document.addEventListener('click', (e) => {
  const dayEl = e.target.closest('.calendar-day');

  if (!dayEl || dayEl.classList.contains('empty')) return;

  const dateStr = dayEl.dataset.date;
  if (!dateStr) return;

  if (dayEl.classList.contains('has-po')) {
    openPOModal(dateStr);
    return;
  }

  if (dayEl.classList.contains('has-dt')) {
    openDTModal(dateStr);
    return;
  }

  if (isAdmin) {
    openEditCalendarModal(dateStr);
    return;
  }

  // Non-admin users can view Other events if they exist
  const event = calendarEventsMap[dateStr] || null;
  const otherEvents = getOtherEventsFromCalendarEvent(event);

  if (otherEvents.length > 0) {
    const message = [
      `${t('dashboard.holidayOther')}:`,
      ...otherEvents.map(o => `• ${o.name}`)
    ].join('\n');

    alert(message);
  }
});
  closeDtBtn.addEventListener('click', () => dtModal.classList.add('hidden'));
  dtModal.addEventListener('click', (e) => { if (e.target === dtModal) dtModal.classList.add('hidden'); });
  closePoBtn.addEventListener('click', () => poModal.classList.add('hidden'));
  poModal.addEventListener('click', (e) => { if (e.target === poModal) poModal.classList.add('hidden'); });
  closeEditBtn.addEventListener('click', () => editModal.classList.add('hidden'));
  editModal.addEventListener('click', (e) => { if (e.target === editModal) editModal.classList.add('hidden'); });
}

function openPOModal(dateStr) {
  const modal = document.getElementById('poModal');
  const title = document.getElementById('modalDateTitle');
  const list = document.getElementById('poStudentList');
  const dateObj = new Date(dateStr + 'T00:00:00');
  title.textContent = t('dashboard.poOnDate', {
    date: dateObj.toLocaleDateString(dateLocale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  });
  list.innerHTML = '';
  const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const students = poDataMap[dateStr] || [];
  if (students.length === 0) {
    list.innerHTML = `<p style="text-align:center; color:#666;">${escHtml(t('dashboard.noOrientations'))}</p>`;
  } else {
    students.forEach(student => {
      const card = document.createElement('div');
      card.className = 'po-student-card';
      const nameParts = [];
      if (student.nameCn) nameParts.push(`<span class="student-name-cn">${escHtml(student.nameCn)}</span>`);
      if (student.namePinyin) nameParts.push(`<span class="student-name-pinyin">(${escHtml(student.namePinyin)})</span>`);
      if (student.nickname) nameParts.push(`<span class="student-name-nickname">"${escHtml(student.nickname)}"</span>`);
      const fullNameHtml = nameParts.length > 0 ? nameParts.join(' ') : escHtml(t('dashboard.unknownStudent'));
      const subjectsHtml = student.subjects.length > 0 
        ? student.subjects.map(s => `<span class="po-subject-tag">${escHtml(s.name)} (Current: ${escHtml(s.currentLevel)})</span>`).join('')
        : `<span style="color:#999; font-size:0.85rem;">${escHtml(t('dashboard.noActiveSubjects'))}</span>`;
        let dtHtml = '';

        if (student.diagnosticTests && student.diagnosticTests.length > 0) {
          dtHtml = `
            <div class="dt-table-wrapper">
              <table class="dt-mini-table">
                <thead>
                  <tr>
                    <th>${escHtml(t('dashboard.poTable.date'))}</th>
                    <th>${escHtml(t('dashboard.poTable.subject'))}</th>
                    <th>${escHtml(t('dashboard.poTable.timeslot'))}</th>
                    <th>${escHtml(t('dashboard.poTable.testAt'))}</th>
                    <th>${escHtml(t('dashboard.poTable.score'))}</th>
                    <th>${escHtml(t('dashboard.poTable.time'))}</th>
                    <th>${escHtml(t('dashboard.poTable.startLvl'))}</th>
                    <th>${escHtml(t('dashboard.poTable.startWS'))}</th>
                  </tr>
                </thead>
                <tbody>
                  ${student.diagnosticTests.map(dt => {
                    const subj = student.subjects.find(s => s.name === dt.subject);
                    const startLvl = subj ? subj.startLevel : '-';
                    const startWs = subj ? subj.startWS : '-';

                    return `
                      <tr>
                        <td>${escHtml(dt.date || '-')}</td>
                        <td>${escHtml(dt.subject || '-')}</td>
                        <td>${escHtml(dt.DTtimeslot ? dt.DTtimeslot : t('dashboard.noTime'))}</td>
                        <td>${escHtml(dt.test || '-')}</td>
                        <td>${escHtml(dt.score || '-')}</td>
                        <td>${escHtml(dt.time ? dt.time : '-')}</td>
                        <td>${escHtml(startLvl)}</td>
                        <td>${escHtml(startWs)}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `;
        } else {
          dtHtml = `<p style="font-size:0.85rem; color:#999; margin-top:0.5rem;">${escHtml(t('dashboard.noDTRecorded'))}</p>`;
        }
      const safeId = escHtml(student.id);
      card.innerHTML = `
        <h4>
          <span> ${fullNameHtml}</span>
          <span class="grade-school-badge">${escHtml(t('dashboard.gradeSchool', { grade: student.grade, school: student.school }))}</span>
        </h4>
        <div class="po-detail-grid">
          <div class="po-detail-item">
            <strong>${escHtml(t('dashboard.subjectsLevels'))}</strong>
            <div>${subjectsHtml}</div>
          </div>
        </div>
        <div class="po-detail-item po-lang-detail">
          <strong>${poLangTitle()}</strong>
          <div class="po-lang-tags">${poLangTagsHtml(student.poLanguages)}</div>
        </div>
        <div class="po-detail-item">
          <strong>${escHtml(t('dashboard.dtResults'))}</strong>
          ${dtHtml}
        </div>
        <div class="po-note-wrapper">
          <label for="note-${safeId}">${escHtml(t('dashboard.instructorNotes'))}</label>
          <textarea id="note-${safeId}" class="po-note-area" placeholder="${escHtml(t('dashboard.poNotePlaceholder'))}">${escHtml(student.poNote || '')}</textarea>
          <div style="display:flex; align-items:center; margin-top: 0.5rem;">
            <button type="button" class="save-note-btn js-save-po-note">${escHtml(t('common.saveNote'))}</button>
            <span class="save-status" id="status-${safeId}">${escHtml(t('common.saved'))}</span>
          </div>
        </div>
      `;
      card.querySelector('.js-save-po-note')?.addEventListener('click', function() {
        window.savePoNote(student.id, `note-${student.id}`, this);
      });
      list.appendChild(card);
    });
  }
const existingBtn =
  document.getElementById('adminEditCalendarFromPoBtn') ||
  document.getElementById('adminEditHolidayBtn');

if (existingBtn) existingBtn.remove();

if (isAdmin) {
  const editCalBtn = document.createElement('button');

  editCalBtn.id = 'adminEditCalendarFromPoBtn';
  editCalBtn.className = 'save-note-btn';
  editCalBtn.style.marginTop = '1.5rem';
  editCalBtn.style.background = '#be185d';
  editCalBtn.style.width = '100%';
  editCalBtn.textContent = t('dashboard.editCalendarOtherBtn');

  editCalBtn.onclick = () => {
    modal.classList.add('hidden');
    openEditCalendarModal(dateStr);
  };

  modal.querySelector('.modal-content').appendChild(editCalBtn);
}
  modal.classList.remove('hidden');
}

function openEditCalendarModal(dateStr) {
  const modal = document.getElementById('editCalendarModal');
  const title = document.getElementById('editCalendarDateTitle');
  const form = document.getElementById('editCalendarForm');

  if (!modal || !form) return;

  editingCalendarDate = dateStr;

  const dateObj = new Date(dateStr + 'T00:00:00');

  title.textContent = t('dashboard.editCalendarTitle', {
    date: dateObj.toLocaleDateString(dateLocale(), {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  });

  form.reset();

  const existingEvent = calendarEventsMap[dateStr] || {};

  const holidayType =
    existingEvent.type === 'center' ||
    existingEvent.type === 'public'
      ? existingEvent.type
      : 'none';

  const radio = form.querySelector(`input[name="eventType"][value="${holidayType}"]`);

  if (radio) {
    radio.checked = true;
  }

  const noteInput = document.getElementById('calendarNote');

  if (noteInput) {
    noteInput.value = holidayType === 'none'
      ? ''
      : (existingEvent.name || '');
  }

  // Load Other events
  pendingOtherEvents = getOtherEventsFromCalendarEvent(existingEvent).map(item => ({
    id: item.id,
    name: item.name
  }));

  renderOtherEventsList();

  const otherSection = document.getElementById('otherEventsSection');
  if (otherSection) {
    otherSection.style.display = isAdmin ? 'block' : 'none';
  }

  const addOtherBtn = document.getElementById('addOtherEventBtn');
  const newOtherInput = document.getElementById('newOtherEventInput');

  if (newOtherInput) {
    newOtherInput.value = '';
  }

  if (addOtherBtn && newOtherInput) {
    addOtherBtn.onclick = () => {
      const value = newOtherInput.value.trim();

      if (!value) return;

      pendingOtherEvents.push({
        id: null,
        name: value
      });

      newOtherInput.value = '';
      renderOtherEventsList();
      newOtherInput.focus();
    };

    newOtherInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addOtherBtn.click();
      }
    };
  }

  modal.classList.remove('hidden');

  form.onsubmit = async (e) => {
    e.preventDefault();

    const eventType = form.querySelector('input[name="eventType"]:checked')?.value || 'none';
    const note = document.getElementById('calendarNote').value.trim();

    const saveBtn = form.querySelector('button[type="submit"]');

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = t('common.saving');
    }

    try {
      const othersPayload = {};

      pendingOtherEvents.forEach(item => {
        const key = item.id && item.id !== 'legacy_other' && !String(item.id).startsWith('array_')
          ? item.id
          : generateOtherEventKey();

        othersPayload[key] = {
          name: item.name,
          updatedAt: new Date().toISOString()
        };
      });

      const hasHoliday = eventType !== 'none';
      const hasOthers = Object.keys(othersPayload).length > 0;

      const calendarRef = ref(db, `centers/${centerId}/calendar/${dateStr}`);

      if (!hasHoliday && !hasOthers) {
        await remove(calendarRef);
        delete calendarEventsMap[dateStr];
      } else {
        const updates = {
          type: hasHoliday ? eventType : null,
          name: hasHoliday ? note : null,
          muc: hasHoliday ? (existingEvent.muc || false) : null,
          others: hasOthers ? othersPayload : null,
          updatedAt: new Date().toISOString()
        };

        await update(calendarRef, updates);

        const newLocalEvent = {};

        if (hasHoliday) {
          newLocalEvent.type = eventType;
          newLocalEvent.name = note;
          newLocalEvent.muc = existingEvent.muc || false;
        }

        if (hasOthers) {
          newLocalEvent.others = othersPayload;
        }

        calendarEventsMap[dateStr] = newLocalEvent;
      }

      renderDualCalendar();
      modal.classList.add('hidden');
    } catch (err) {
      console.error("Error saving calendar event:", err);
      alert(t('dashboard.failedSave'));
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = t('common.saveChanges');
      }
    }
  };

  const clearBtn = document.getElementById('clearCalendarBtn');

  if (clearBtn) {
    clearBtn.onclick = () => {
      if (!confirm(t('dashboard.confirmClearEvent'))) return;

      const noneRadio = form.querySelector('input[name="eventType"][value="none"]');

      if (noneRadio) {
        noneRadio.checked = true;
      }

      const noteInput = document.getElementById('calendarNote');

      if (noteInput) {
        noteInput.value = '';
      }

      /*
        By default, Clear Event clears the holiday only.
        It does NOT clear Other events.

        If you want Clear Event to also delete all Other events,
        uncomment these lines:

        pendingOtherEvents = [];
        renderOtherEventsList();
      */

      form.dispatchEvent(new Event('submit'));
    };
  }
}

window.savePoNote = async function(studentId, textareaId, btnElement) {
  const textarea = document.getElementById(textareaId);
  const statusEl = document.getElementById(`status-${studentId}`);
  const noteText = textarea.value.trim();
  btnElement.disabled = true;
  btnElement.textContent = t('common.saving');
  try {
    await update(ref(db, `centers/${centerId}/students/${studentId}`), {
      poNote: noteText,
      updatedAt: new Date().toISOString()
    });
    const dateStr = Object.keys(poDataMap).find(key => 
      poDataMap[key].some(s => s.id === studentId)
    );
    if (dateStr) {
      const student = poDataMap[dateStr].find(s => s.id === studentId);
      if (student) student.poNote = noteText;
    }
    statusEl.classList.add('visible');
    setTimeout(() => statusEl.classList.remove('visible'), 2500);
  } catch (err) {
    console.error("Error saving note:", err);
    alert(t('dashboard.failedSaveNote'));
  } finally {
    btnElement.disabled = false;
    btnElement.textContent = t('common.saveNote');
  }
};


// ============================================
// SEARCH STUDENT MODAL LOGIC
// ============================================
let allStudentsForSearch = [];

function setupSearchStudentModalListeners() {
  const modal = document.getElementById('searchStudentModal');
  const closeBtn = document.getElementById('closeSearchStudentModal');
  if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (modal) modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
}

async function openSearchStudentModal() {
  const modal = document.getElementById('searchStudentModal');
  const searchInput = document.getElementById('searchStudentInput');
  const dropdown = document.getElementById('searchStudentDropdown');
  const selectedInfo = document.getElementById('selectedSearchStudentInfo');
  const hiddenId = document.getElementById('selectedSearchStudentId');
  const openFormBtn = document.getElementById('openStudentFormBtn');

  searchInput.value = '';
  dropdown.innerHTML = '';
  dropdown.style.display = 'none';
  selectedInfo.style.display = 'none';
  selectedInfo.textContent = '';
  hiddenId.value = '';
  openFormBtn.disabled = true;

  await fetchStudentsForSearch();
  modal.classList.remove('hidden');
  setTimeout(() => searchInput.focus(), 100);

  searchInput.oninput = () => {
    const term = searchInput.value.toLowerCase().trim();
    if (!term) {
      dropdown.style.display = 'none';
      return;
    }
    const matches = allStudentsForSearch.filter(s => 
      (s.namePinyin || '').toLowerCase().includes(term) ||
      (s.nameCn || '').toLowerCase().includes(term) ||
      (s.nickname || '').toLowerCase().includes(term) ||
      (s.studentNumber || '').toLowerCase().includes(term) ||
      (s.phoneMom || '').toLowerCase().includes(term) ||
      (s.phoneDad || '').toLowerCase().includes(term) ||
      (s.phoneOwn || '').toLowerCase().includes(term)
    );
    dropdown.innerHTML = '';
    if (matches.length === 0) {
      dropdown.innerHTML = `<li style="padding:0.75rem; color:#999; text-align:center;">${t('dashboard.noStudentsFound')}</li>`;
    } else {
      matches.slice(0, 30).forEach(s => {
        const li = document.createElement('li');
        li.style.padding = '0.75rem';
        li.style.cursor = 'pointer';
        li.style.borderBottom = '1px solid #f1f5f9';
            const nicknameHtml = s.nickname ? `<span style="color:var(--primary-dark); font-weight:500; font-style:italic;">"${s.nickname}"</span> ` : '';
            li.innerHTML = `
                <div style="font-weight:600; color:var(--text);">${nicknameHtml}${s.nameCn || 'N/A'} <span style="color:var(--text-light); font-weight:400;">(${s.namePinyin || ''})</span></div>
                <div style="font-size:0.8rem; color:var(--text-light); margin-top:0.25rem;">
                    ${t('dashboard.gradeNo', { grade: s.grade || '-', number: s.studentNumber || '-' })}
                </div>
          ${s.phoneMom || s.phoneDad || s.phoneOwn ? `
          <div style="font-size:0.75rem; color:#666; margin-top:0.25rem;">
            📞 ${s.phoneMom ? t('dashboard.phoneMom', { value: s.phoneMom }) : ''} 
            ${s.phoneMom && s.phoneDad ? ' | ' : ''}
            ${s.phoneDad ? t('dashboard.phoneDad', { value: s.phoneDad }) : ''}
            ${(s.phoneMom && s.phoneOwn) || (s.phoneDad && s.phoneOwn) ? ' | ' : ''}
            ${s.phoneOwn ? t('dashboard.phoneOwn', { value: s.phoneOwn }) : ''}
          </div>` : ''}
        `;
        li.onclick = () => {
          hiddenId.value = s.id;
          searchInput.value = `${s.nameCn} (${s.namePinyin})`;
          selectedInfo.textContent = t('dashboard.selected', { name: `${s.nameCn} (${s.namePinyin})` });
          selectedInfo.style.display = 'block';
          dropdown.style.display = 'none';
          openFormBtn.disabled = false;
        };
        li.onmouseover = () => li.style.background = '#f8fafc';
        li.onmouseout = () => li.style.background = 'white';
        dropdown.appendChild(li);
      });
    }
    dropdown.style.display = 'block';
  };
  searchInput.onblur = () => {
    setTimeout(() => { dropdown.style.display = 'none'; }, 200);
  };

  openFormBtn.onclick = () => {
    const studentId = hiddenId.value;
    if (!studentId) return alert(t('dashboard.schedulePO.selectStudent'));
    window.location.href = `student-form.html?id=${studentId}&returnUrl=dashboard.html`;
  };
}

// ============================================
// 🟠 DT DETAILS MODAL (CALENDAR CLICK)
// ============================================
function openDTModal(dateStr) {
  const modal = document.getElementById('dtModal');
  const title = document.getElementById('dtModalDateTitle');
  const list = document.getElementById('dtStudentList');
  const dateObj = new Date(dateStr + 'T00:00:00');
  title.textContent = t('dashboard.dtOnDate', {
    date: dateObj.toLocaleDateString(dateLocale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  });
  list.innerHTML = '';
  const entries = dtDataMap[dateStr] || [];

  if (entries.length === 0) {
    list.innerHTML = `<p style="text-align:center; color:#666;">${t('dashboard.noDTs')}</p>`;
  } else {
    const groupedByStudent = {};
    entries.forEach(entry => {
      if (!groupedByStudent[entry.id]) groupedByStudent[entry.id] = [];
      groupedByStudent[entry.id].push(entry);
    });

    const escDt = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
    Object.entries(groupedByStudent).forEach(([studentId, studentEntries]) => {
      const s = studentEntries[0].studentData;
      const card = document.createElement('div');
      card.className = 'po-student-card';
      card.style.borderLeftColor = '#FF8C00';

      const nameParts = [];
      if (s.nameCn) nameParts.push(`<span class="student-name-cn">${escDt(s.nameCn)}</span>`);
      if (s.namePinyin) nameParts.push(`<span class="student-name-pinyin">(${escDt(s.namePinyin)})</span>`);
      if (s.nickname) nameParts.push(`<span class="student-name-nickname">"${escDt(s.nickname)}"</span>`);
      const fullNameHtml = nameParts.length > 0 ? nameParts.join(' ') : escDt(t('dashboard.unknownStudent'));
      
      const phone = s.phone ? `${s.phone.mom || ''} ${s.phone.dad ? '| ' + s.phone.dad : ''} ${s.phone.own ? '| ' + s.phone.own : ''}`.trim().replace(/^\| /, '') : 'N/A';
      
      const subjectsArray = Array.isArray(s.subjects) ? s.subjects : Object.values(s.subjects || {});
      const activeSubjects = subjectsArray.filter(sub => sub.status !== 'drop').map(sub => sub.name);
      const subjectsHtml = activeSubjects.length > 0 
        ? activeSubjects.map(name => `<span class="po-subject-tag">${escDt(name)}</span>`).join('')
        : `<span style="color:#999; font-size:0.85rem;">${escDt(t('dashboard.noActiveSubjects'))}</span>`;

      let dtTableHtml = `
        <div class="dt-table-wrapper">
          <table class="dt-mini-table">
            <thead>
              <tr>
                <th>${escDt(t('dashboard.dtTable.subject'))}</th>
                <th>${escDt(t('dashboard.dtTable.timeslot'))}</th>
                <th>${escDt(t('dashboard.dtTable.test'))}</th>
                <th>${escDt(t('dashboard.dtTable.score'))}</th>
                <th>${escDt(t('dashboard.dtTable.time'))}</th>
                <th>${escDt(t('dashboard.dtTable.suggested'))}</th>
                <th>${escDt(t('dashboard.dtTable.actual'))}</th>
                <th>${escDt(t('dashboard.dtTable.note'))}</th>
                <th>${escDt(t('dashboard.dtTable.action'))}</th>
              </tr>
            </thead>
            <tbody>
      `;

      studentEntries.forEach(entry => {
        const dt = entry.dtData;
        const safeSubject = escDt(dt.subject || '');
        const safeTime = escDt(dt.DTtimeslot || '');

        dtTableHtml += `
          <tr>
            <td>${escDt(dt.subject || '-')}</td>
            <td>${escDt(dt.DTtimeslot ? dt.DTtimeslot : t('dashboard.noTime'))}</td>
            <td>${escDt(dt.test || '-')}</td>
            <td>${escDt(dt.score || '-')}</td>
            <td>${escDt(dt.time || '-')}</td>
            <td>${escDt(dt.suggestedStart || '-')}</td>
            <td>${escDt(dt.actualStart || '-')}</td>
            <td>${escDt(dt.dtNote || '-')}</td>
            <td style="white-space: nowrap;">
              <button class="dt-action-btn cancel"
                data-student="${escDt(studentId)}"
                data-date="${escDt(dateStr)}"
                data-subject="${safeSubject}"
                title="${escDt(t('dashboard.cancelDT.tooltip'))}">❌</button>

              <button class="dt-action-btn reschedule"
                data-student="${escDt(studentId)}"
                data-date="${escDt(dateStr)}"
                data-subject="${safeSubject}"
                data-time="${safeTime}"
                title="${escDt(t('dashboard.rescheduleDT.tooltip'))}">📅</button>
            </td>
          </tr>
        `;
      });

      dtTableHtml += `</tbody></table></div>`;

      const firstDt = studentEntries[0].dtData;
      const noteId = `dt-note-${studentId}`;
      const safeNoteId = escDt(noteId);
      const safeSid = escDt(studentId);
      
      card.innerHTML = `
        <h4>
          <span>${fullNameHtml}</span>
          <span class="grade-school-badge">${escDt(t('dashboard.gradeSchool', { grade: s.grade || 'N/A', school: s.school || 'N/A' }))}</span>
        </h4>
        <div class="po-detail-grid">
          <div class="po-detail-item"><strong>${escDt(t('dashboard.birthday'))}</strong><div>${escDt(s.birthday || s.dob || 'N/A')}</div></div>
          <div class="po-detail-item"><strong>${escDt(t('dashboard.contact'))}</strong><div>${escDt(phone)}</div></div>
          <div class="po-detail-item"><strong>${escDt(t('dashboard.subjects'))}</strong><div>${subjectsHtml}</div></div>
        </div>
        <div class="po-detail-item">
          <strong>${escDt(t('dashboard.dtDetails'))}</strong>
          ${dtTableHtml}
        </div>
        <div class="po-note-wrapper">
          <label for="${safeNoteId}">${escDt(t('dashboard.dtNotes'))}</label>
          <textarea id="${safeNoteId}" class="po-note-area" placeholder="${escDt(t('dashboard.dtNotePlaceholder'))}">${escDt(firstDt.dtNote || '')}</textarea>
          <div style="display:flex; align-items:center; margin-top: 0.5rem;">
            <button type="button" class="save-note-btn js-save-dt-note">${escDt(t('common.saveNote'))}</button>
            <span class="save-status" id="dt-status-${safeSid}">${escDt(t('common.saved'))}</span>
          </div>
        </div>
      `;
      card.querySelector('.js-save-dt-note')?.addEventListener('click', function() {
        window.saveDtNote(studentId, dateStr, noteId, this);
      });
      list.appendChild(card);

      card.querySelectorAll('.dt-action-btn.cancel').forEach(btn => {
        btn.onclick = () => cancelDT(btn.dataset.student, btn.dataset.date, btn.dataset.subject);
      });
      card.querySelectorAll('.dt-action-btn.reschedule').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();

          const cell = btn.closest('td');
          if (!cell || cell.querySelector('.inline-reschedule-wrapper')) return;

          const { student, date: oldDate, subject } = btn.dataset;
          const oldTime = btn.dataset.time || '';

          cell.querySelectorAll('.dt-action-btn').forEach(b => (b.style.display = 'none'));

          const wrapper = document.createElement('div');
          wrapper.className = 'inline-reschedule-wrapper';
          wrapper.innerHTML = `
            <input type="date" class="inline-reschedule-date" value="${oldDate}">
            <input type="time" class="inline-reschedule-time" value="${oldTime}">
            <button type="button" class="inline-confirm-btn" title="${t('dashboard.inlineConfirm')}">✓</button>
            <button type="button" class="inline-cancel-btn" title="${t('common.cancel')}">×</button>
          `;

          cell.appendChild(wrapper);

          const dateInput = wrapper.querySelector('.inline-reschedule-date');
          const timeInput = wrapper.querySelector('.inline-reschedule-time');
          const confirmBtn = wrapper.querySelector('.inline-confirm-btn');
          const cancelBtn = wrapper.querySelector('.inline-cancel-btn');

          const restoreButtons = () => {
            wrapper.remove();
            cell.querySelectorAll('.dt-action-btn').forEach(b => (b.style.display = ''));
          };

          confirmBtn.onclick = async (ev) => {
            ev.stopPropagation();

            const newDate = dateInput.value;
            const newTime = timeInput.value;

            if (!newDate) {
              alert(t('dashboard.schedulePO.selectDate'));
              return;
            }

            if (newDate === oldDate && newTime === oldTime) {
              restoreButtons();
              return;
            }

            if (!confirmDTDateWarnings([newDate])) {
              return;
            }

            restoreButtons();
            await rescheduleDT(student, oldDate, subject, newDate, newTime);
          };

          cancelBtn.onclick = (ev) => {
            ev.stopPropagation();
            restoreButtons();
          };

          dateInput.onkeydown = (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              confirmBtn.click();
            }

            if (ev.key === 'Escape') {
              ev.stopPropagation();
              cancelBtn.click();
            }
          };

          timeInput.onkeydown = (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              confirmBtn.click();
            }

            if (ev.key === 'Escape') {
              ev.stopPropagation();
              cancelBtn.click();
            }
          };
        };
      });
    });
  }
  const existingDtBtn = document.getElementById('adminEditCalendarFromDtBtn');

  if (existingDtBtn) {
    existingDtBtn.remove();
  }

  if (isAdmin) {
    const editCalBtn = document.createElement('button');

    editCalBtn.id = 'adminEditCalendarFromDtBtn';
    editCalBtn.className = 'save-note-btn';
    editCalBtn.style.marginTop = '1.5rem';
    editCalBtn.style.background = '#be185d';
    editCalBtn.style.width = '100%';
    editCalBtn.textContent = t('dashboard.editCalendarOtherBtn');

    editCalBtn.onclick = () => {
      modal.classList.add('hidden');
      openEditCalendarModal(dateStr);
    };

    modal.querySelector('.modal-content').appendChild(editCalBtn);
  }
  modal.classList.remove('hidden');
}

async function cancelDT(studentId, dateStr, subject) {
  if (!confirm(t('dashboard.cancelDT.confirm', { subject, date: dateStr }))) return;
  try {
    const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
    if (!snap.exists()) return;
    const s = snap.val();
    if (s.diagnosticTests) {
      s.diagnosticTests = s.diagnosticTests.filter(dt => !(dt.date === dateStr && dt.subject === subject));
      await update(ref(db, `centers/${centerId}/students/${studentId}`), { diagnosticTests: s.diagnosticTests });
    }
    if (dtDataMap[dateStr]) {
      dtDataMap[dateStr] = dtDataMap[dateStr].filter(entry => !(entry.id === studentId && entry.dtData.date === dateStr && entry.dtData.subject === subject));
      if (dtDataMap[dateStr].length === 0) delete dtDataMap[dateStr];
    }
    renderDualCalendar();
    openDTModal(dateStr);
    alert(t('dashboard.cancelDT.success'));
  } catch (err) {
    console.error('Error cancelling DT:', err);
    alert(t('dashboard.cancelDT.failed'));
  }
}

async function rescheduleDT(studentId, oldDateStr, subject, newDateStr, newTimeslot = null) {
  try {
    const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
    if (!snap.exists()) return;

    const s = snap.val();
    let updatedDt = null;

    if (s.diagnosticTests) {
      const dt = s.diagnosticTests.find(d => d.date === oldDateStr && d.subject === subject);

      if (dt) {
        const existsOnNewDate = s.diagnosticTests.some(
          d => d !== dt && d.subject === subject && d.date === newDateStr
        );

        if (existsOnNewDate) {
          alert(t('dashboard.rescheduleDT.exists'));
          openDTModal(oldDateStr);
          return;
        }

        dt.date = newDateStr;

        if (newTimeslot !== null) {
          dt.DTtimeslot = newTimeslot;
        }

        updatedDt = dt;
      }
    }

    if (!updatedDt) return;

    await update(ref(db, `centers/${centerId}/students/${studentId}`), {
      diagnosticTests: s.diagnosticTests
    });

    if (dtDataMap[oldDateStr]) {
      const entryIndex = dtDataMap[oldDateStr].findIndex(
        e =>
          e.id === studentId &&
          e.dtData.date === oldDateStr &&
          e.dtData.subject === subject
      );

      if (entryIndex !== -1) {
        const entry = dtDataMap[oldDateStr][entryIndex];

        entry.dtData.date = newDateStr;

        if (newTimeslot !== null) {
          entry.dtData.DTtimeslot = newTimeslot;
        }

        if (oldDateStr !== newDateStr) {
          if (!dtDataMap[newDateStr]) dtDataMap[newDateStr] = [];

          dtDataMap[newDateStr].push(entry);
          dtDataMap[oldDateStr].splice(entryIndex, 1);

          if (dtDataMap[oldDateStr].length === 0) {
            delete dtDataMap[oldDateStr];
          }
        }
      }
    }

    renderDualCalendar();
    openDTModal(newDateStr);
    alert(t('dashboard.rescheduleDT.success'));
  } catch (err) {
    console.error('Error rescheduling DT:', err);
    alert(t('dashboard.rescheduleDT.failed'));
  }
}

window.saveDtNote = async function(studentId, dateStr, textareaId, btnElement) {
  const textarea = document.getElementById(textareaId);
  const statusEl = document.getElementById(`dt-status-${studentId}`);
  const noteText = textarea.value.trim();
  btnElement.disabled = true;
  btnElement.textContent = t('common.saving');
  try {
    const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
    if (snap.exists()) {
      const s = snap.val();
      if (s.diagnosticTests && Array.isArray(s.diagnosticTests)) {
        let updated = false;
        s.diagnosticTests.forEach(dt => {
          if (dt.date === dateStr) { dt.dtNote = noteText; updated = true; }
        });
        if (updated) await update(ref(db, `centers/${centerId}/students/${studentId}`), { diagnosticTests: s.diagnosticTests });
      }
    }
    if (dtDataMap[dateStr]) {
      dtDataMap[dateStr].forEach(entry => {
        if (entry.id === studentId && entry.dtData.date === dateStr) entry.dtData.dtNote = noteText;
      });
    }
    statusEl.classList.add('visible');
    setTimeout(() => statusEl.classList.remove('visible'), 2500);
  } catch (err) {
    console.error("Error saving DT note:", err);
    alert(t('dashboard.failedSaveNote'));
  } finally {
    btnElement.disabled = false;
    btnElement.textContent = t('common.saveNote');
  }
};

// ============================================
// 📝 SCHEDULE DT MODAL (FAB ACTION)
// ============================================
function openScheduleDTModalDash() {
  const modal = document.getElementById('scheduleDTModalDash');
  const existingForm = document.getElementById('dtExistingForm');
  const searchInput = document.getElementById('dtStudentSearch');
  const dropdown = document.getElementById('dtStudentListDropdown');
  const selectedInfo = document.getElementById('selectedDTStudentInfo');
  const hiddenId = document.getElementById('selectedDTStudentId');
  const container = document.getElementById('dtSubjectsContainer');

  existingForm.style.display = 'none';
  searchInput.value = '';
  dropdown.innerHTML = '';
  dropdown.style.display = 'none';
  selectedInfo.style.display = 'none';
  hiddenId.value = '';
  container.innerHTML = '';

  // Inject global fields and reset them
  ensureScheduleDTGlobalFields();
  const dtDateLabel = document.getElementById('dtDateLabel');
  if (dtDateLabel) {
    dtDateLabel.textContent = t('dashboard.scheduleDT.dateLabel');
  }
  const dtTimeslotLabel = document.getElementById('dtTimeslotLabel');
  if (dtTimeslotLabel) {
    dtTimeslotLabel.textContent = t('dashboard.scheduleDT.timeslotLabel');
  }
  const dtDateInput = document.getElementById('dtDateInput');
  const dtTimeslotInput = document.getElementById('dtTimeslotInput');

if (dtDateInput) dtDateInput.value = '';
if (dtTimeslotInput) dtTimeslotInput.value = '';

  addDTSubjectRow(); 

  modal.classList.remove('hidden');
  document.getElementById('dtNewStudentBtn').onclick = () => {
    window.location.href = 'student-form.html?returnUrl=dashboard.html';
  };
  document.getElementById('dtExistingStudentBtn').onclick = async () => {
    existingForm.style.display = 'block';
    if (allStudentsForSearch.length === 0) await fetchStudentsForSearch();
  };
  document.getElementById('addDTSubjectRowBtn').onclick = () => addDTSubjectRow();

  searchInput.oninput = () => {
    const term = searchInput.value.toLowerCase().trim();
    if (!term) { dropdown.style.display = 'none'; return; }
    const matches = allStudentsForSearch.filter(s => 
      (s.namePinyin || '').toLowerCase().includes(term) ||
      (s.nameCn || '').toLowerCase().includes(term) ||
      (s.studentNumber || '').toLowerCase().includes(term)
    );
    dropdown.innerHTML = '';
    if (matches.length === 0) {
      dropdown.innerHTML = `<li style="padding:0.75rem; color:#999; text-align:center;">${t('dashboard.noStudentsFound')}</li>`;
    } else {
      matches.slice(0, 20).forEach(s => {
        const li = document.createElement('li');
        li.style.cssText = 'padding:0.75rem; cursor:pointer; border-bottom:1px solid #f1f5f9;';
        li.innerHTML = `
          <div style="font-weight:600;">${s.nameCn || 'N/A'} <span style="color:var(--text-light); font-weight:400;">(${s.namePinyin || ''})</span></div>
          <div style="font-size:0.8rem; color:var(--text-light);">${t('dashboard.gradeNo', { grade: s.grade || '-', number: s.studentNumber || '-' })}</div>
        `;
        li.onclick = () => {
          hiddenId.value = s.id;
          searchInput.value = `${s.nameCn} (${s.namePinyin})`;
          document.getElementById('selectedDTStudentName').textContent = `${s.nameCn} (${s.namePinyin})`;
          selectedInfo.style.display = 'flex'; 
          dropdown.style.display = 'none';
        };
        li.onmouseover = () => li.style.background = '#f8fafc';
        li.onmouseout = () => li.style.background = 'white';
        dropdown.appendChild(li);
      });
    }
    dropdown.style.display = 'block';
  };
  searchInput.onblur = () => {
    setTimeout(() => { dropdown.style.display = 'none'; }, 200);
  };

document.getElementById('saveScheduleDTBtnDash').onclick = async () => {
  const studentId = hiddenId.value;
  if (!studentId) return alert(t('dashboard.schedulePO.selectStudent'));

  const globalDate = document.getElementById('dtDateInput')?.value || '';
  const globalTimeslot = document.getElementById('dtTimeslotInput')?.value || '';

  if (!globalDate) return alert(t('dashboard.scheduleDT.selectDate'));
  if (!globalTimeslot) return alert(t('dashboard.scheduleDT.selectTimeslot'));

  const rows = container.querySelectorAll('.dt-subject-row');
  const dtEntries = [];
  let hasError = false;
  let duplicateSubject = null;
  const seenSubjects = new Set();

  for (const row of rows) {
    const subject = row.querySelector('.dt-row-subject')?.value || '';
    if (subject) {
      if (seenSubjects.has(subject)) {
        duplicateSubject = subject;
        break;
      }
      seenSubjects.add(subject);
      dtEntries.push({ subject });
    } else {
      hasError = true;
    }
  }

  if (duplicateSubject) {
    return alert(t('dashboard.scheduleDT.duplicateSubject', { subject: duplicateSubject }));
  }
  if (hasError) return alert(t('dashboard.scheduleDT.completeBoth'));
  if (dtEntries.length === 0) return alert(t('dashboard.scheduleDT.addAtLeastOne'));

  if (!confirmDTDateWarnings([globalDate])) return;

  const saveBtn = document.getElementById('saveScheduleDTBtnDash');

  try {
    const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
    if (!snap.exists()) throw new Error('Student not found.');

    const s = snap.val();
    if (!s.diagnosticTests) s.diagnosticTests = [];

    // Check against existing DB records: block same subject + same date
    let existingDuplicate = null;
    for (const entry of dtEntries) {
      const exists = s.diagnosticTests.some(
        dt => dt.subject === entry.subject && dt.date === globalDate
      );
      if (exists) {
        existingDuplicate = entry;
        break;
      }
    }

    if (existingDuplicate) {
      return alert(t('dashboard.scheduleDT.duplicateSubjectDate', { 
        subject: existingDuplicate.subject, 
        date: globalDate 
      }));
    }

    saveBtn.disabled = true;
    saveBtn.textContent = t('common.saving');

    let addedCount = 0;
    for (const entry of dtEntries) {
      const newDT = {
        subject: entry.subject,
        date: globalDate,
        DTtimeslot: globalTimeslot,
        test: '', score: '', time: '', suggestedStart: '', actualStart: '', dtNote: ''
      };

      s.diagnosticTests.push(newDT);
      addedCount++;

      if (!dtDataMap[globalDate]) dtDataMap[globalDate] = [];
      dtDataMap[globalDate].push({ id: studentId, studentData: s, dtData: newDT });
    }

    if (addedCount > 0) {
      await update(ref(db, `centers/${centerId}/students/${studentId}`), { diagnosticTests: s.diagnosticTests });
    }

    renderDualCalendar();
    modal.classList.add('hidden');
    alert(t('dashboard.scheduleDT.success', { count: addedCount }));
  } catch (err) {
    console.error('Error scheduling DT:', err);
    alert(t('dashboard.scheduleDT.failed'));
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = t('dashboard.scheduleDT.saveBtn');
  }
};
}

function addDTSubjectRow() {
  const container = document.getElementById('dtSubjectsContainer');
  const row = document.createElement('div');
  row.className = 'dt-subject-row';
  row.innerHTML = `
    <div class="dt-row-group" style="flex: 1;">
      <label>${t('dashboard.scheduleDT.subjectLabel')}</label>
      <select class="dt-row-subject">
        <option value="">${t('dashboard.scheduleDT.selectSubject')}</option>
        <option value="Math">Math</option>
        <option value="Chinese (Trad)">Chinese (Trad)</option>
        <option value="Chinese (Simp)">Chinese (Simp)</option>
        <option value="English ERP">English ERP</option>
        <option value="English EFL">English EFL</option>
      </select>
    </div>
    <button type="button" class="remove-dt-row-btn" title="${t('dashboard.removeRow')}">×</button>
  `;
  row.querySelector('.remove-dt-row-btn').onclick = () => {
    row.remove();
    if (container.children.length === 0) addDTSubjectRow(); 
  };
  container.appendChild(row);
}

document.getElementById('closeScheduleDTModalDash')?.addEventListener('click', () => document.getElementById('scheduleDTModalDash').classList.add('hidden'));
document.getElementById('scheduleDTModalDash')?.addEventListener('click', (e) => { if (e.target.id === 'scheduleDTModalDash') e.target.classList.add('hidden'); });

async function fetchStudentsForSearch() {
  try {
    const snap = await get(ref(db, `centers/${centerId}/students`));
    if (!snap.exists()) {
      allStudentsForSearch = [];
      return;
    }
    allStudentsForSearch = [];
        snap.forEach(child => {
            const val = child.val();
            allStudentsForSearch.push({
                id: child.key,
                nameCn: val.nameCn || '',
                namePinyin: val.namePinyin || '',
                nickname: val.nickname || '', 
                grade: val.grade || '',
                studentNumber: val.studentNumber || '',
                phoneMom: val.phone?.mom || '',
                phoneDad: val.phone?.dad || '',
                phoneOwn: val.phone?.own || ''
            });
        });
    allStudentsForSearch.sort((a, b) => {
      const nameA = (a.namePinyin || a.nameCn || '').toLowerCase();
      const nameB = (b.namePinyin || b.nameCn || '').toLowerCase();
      if (nameA < nameB) return -1;
      if (nameA > nameB) return 1;
      return 0;
    });
  } catch (err) {
    console.error('Error fetching students for search:', err);
    allStudentsForSearch = [];
  }
}

// ============================================
// 🔍 QUICK INQUIRY MODAL LOGIC
// ============================================
const SUBJECTS_QI = ['Math', 'Chinese (Trad)', 'Chinese (Simp)', 'English ERP', 'English EFL'];
const GRADES_QI = ['K0', 'K1', 'K2', 'K3', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', OVER_F6];
let qiSubjectCount = 0;

function initQuickInquiry() {
  const fabBtn = document.getElementById('fabAddInquiry');
  if (fabBtn) {
    fabBtn.addEventListener('click', () => {
      document.getElementById('fabBtn')?.classList.remove('active');
      document.getElementById('fabMenu')?.classList.add('hidden');
      document.getElementById('fabOverlay')?.classList.add('hidden');
      openQuickInquiryModal();
    });
  }

  const modal = document.getElementById('quickInquiryModal');
  const closeBtn = document.getElementById('closeQuickInquiryModal');
  const cancelBtn = document.getElementById('qiCancelBtn');
  const form = document.getElementById('quickInquiryForm');
  const addSubjectBtn = document.getElementById('qiAddSubjectBtn');

  if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (cancelBtn) cancelBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
  if (addSubjectBtn) addSubjectBtn.addEventListener('click', () => addQISubjectRow());
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveQuickInquiry();
    });
  }
}

function openQuickInquiryModal() {
  const modal = document.getElementById('quickInquiryModal');
  const form = document.getElementById('quickInquiryForm');
  const container = document.getElementById('qiSubjectsContainer');

  if (!modal || !form || !container) {
    console.error('Quick Inquiry modal elements not found.');
    return;
  }

  form.reset();

  container.innerHTML = '';
  qiSubjectCount = 0;

  const gradeSelect = document.getElementById('qiGrade');
  if (gradeSelect) {
    gradeSelect.innerHTML =
      `<option value="">${t('dashboard.inquiry.selectGrade')}</option>` +
      GRADES_QI.map(g => `<option value="${g}">${g}</option>`).join('');
  }

  // ============================================
  // 🕒 INJECT GLOBAL DT DATE/TIME FIELDS
  // ============================================
  if (typeof ensureQIDTGlobalFields === 'function') {
    ensureQIDTGlobalFields();
  }

  // Refresh global DT labels in case language changed
  const scheduleDTGlobalLabel = document.getElementById('qiScheduleDTGlobalLabel');
  if (scheduleDTGlobalLabel) {
    scheduleDTGlobalLabel.textContent = t('dashboard.inquiry.scheduleDTGlobal');
  }

  const dtDateLabel = document.getElementById('qiDTDateLabel');
  if (dtDateLabel) {
    dtDateLabel.textContent = t('dashboard.inquiry.dtDate');
  }

  const dtTimeslotLabel =
    document.getElementById('qiDTTimeslotLabel') ||
    document.querySelector('label[for="qiDTTimeslotGlobal"]') ||
    document.querySelector('label[for="qiDTTimeslotInput"]');

  if (dtTimeslotLabel) {
    dtTimeslotLabel.textContent = t('dashboard.inquiry.dtTimeslot');
  }

  // ============================================
  // RESET GLOBAL DT FIELDS
  // ============================================
  const qiCheckbox = document.getElementById('qiScheduleDTGlobal');
  const qiDetails = document.getElementById('qiGlobalDtDetails');
  const qiDate = document.getElementById('qiDTDateGlobal');

  // Supports either new global time ID or previous time ID
  const qiTime =
    document.getElementById('qiDTTimeslotGlobal') ||
    document.getElementById('qiDTTimeslotInput');

  if (qiCheckbox) qiCheckbox.checked = false;
  if (qiDetails) qiDetails.style.display = 'none';
  if (qiDate) qiDate.value = '';
  if (qiTime) qiTime.value = '';

  // Add first subject row after global fields are ready
  addQISubjectRow();

  modal.classList.remove('hidden');
}

function addQISubjectRow() {
  const container = document.getElementById('qiSubjectsContainer');
  if (qiSubjectCount >= 3) {
    alert(t('dashboard.inquiry.max3'));
    return;
  }
  const row = document.createElement('div');
  row.className = 'qi-subject-row';
  const usedSubjects = new Set();
  container.querySelectorAll('.qi-subject-select').forEach(sel => {
    if (sel.value) usedSubjects.add(sel.value);
  });
  const subjectOptions = SUBJECTS_QI.map(s => {
    const isUsed = usedSubjects.has(s);
    return `<option value="${s}" ${isUsed ? 'disabled' : ''}>${s}${isUsed ? t('dashboard.inquiry.added') : ''}</option>`;
  }).join('');

  row.innerHTML = `
    <div class="qi-row-group" style="flex: 1;">
      <label>${t('dashboard.scheduleDT.subjectLabel')}</label>
      <select class="qi-subject-select" required>
        <option value="">${t('dashboard.scheduleDT.selectSubject')}</option>
        ${subjectOptions}
      </select>
    </div>
    <button type="button" class="remove-qi-row-btn" title="${t('dashboard.removeRow')}">×</button>
  `;

  const removeBtn = row.querySelector('.remove-qi-row-btn');
  removeBtn.addEventListener('click', () => {
    row.remove();
    qiSubjectCount--;
    updateQISubjectOptions();
  });

  container.appendChild(row);
  qiSubjectCount++;
}

function updateQISubjectOptions() {
  const container = document.getElementById('qiSubjectsContainer');
  const usedSubjects = new Set();
  container.querySelectorAll('.qi-subject-select').forEach(sel => {
    if (sel.value) usedSubjects.add(sel.value);
  });
  container.querySelectorAll('.qi-subject-select').forEach(sel => {
    const currentVal = sel.value;
    sel.innerHTML = `<option value="">${t('dashboard.scheduleDT.selectSubject')}</option>` + 
      SUBJECTS_QI.map(s => {
        const isUsed = usedSubjects.has(s) && s !== currentVal;
        return `<option value="${s}" ${s === currentVal ? 'selected' : ''} ${isUsed ? 'disabled' : ''}>${s}${isUsed ? t('dashboard.inquiry.added') : ''}</option>`;
      }).join('');
  });
}

async function saveQuickInquiry() {
  const nameCn = document.getElementById('qiNameCn').value.trim();
  const namePinyin = document.getElementById('qiNamePinyin').value.trim();
  const dob = document.getElementById('qiDOB').value;
  const grade = document.getElementById('qiGrade').value;
  const school = document.getElementById('qiSchool').value.trim();
  const gender = document.getElementById('qiGender').value;
  const phoneMom = document.getElementById('qiPhoneMom').value.trim();
  const phoneDad = document.getElementById('qiPhoneDad').value.trim();
  const phoneOwn = document.getElementById('qiPhoneOwn').value.trim();

  if (!nameCn) return alert(t('dashboard.inquiry.nameCnRequired'));
  if (!dob) return alert(t('dashboard.inquiry.dobRequired'));
  if (!grade) return alert(t('dashboard.inquiry.gradeRequired'));
  if (!school) return alert(t('dashboard.inquiry.schoolRequired'));
  if (!phoneMom && !phoneDad && !phoneOwn) return alert(t('dashboard.inquiry.phoneRequired'));

  const container = document.getElementById('qiSubjectsContainer');
  const rows = container.querySelectorAll('.qi-subject-row');

  if (rows.length === 0) {
    return alert(t('dashboard.inquiry.addOneSubject'));
  }

  // ============================================
  // 🕒 GLOBAL DT DATE & TIMESLOT
  // ============================================
  const scheduleDTGlobal = document.getElementById('qiScheduleDTGlobal')?.checked || false;

  const dtDateGlobal =
    document.getElementById('qiDTDateGlobal')?.value || '';

  // Supports either the new global timeslot ID or your previous timeslot ID
  const dtTimeslotGlobal =
    document.getElementById('qiDTTimeslotGlobal')?.value ||
    document.getElementById('qiDTTimeslotInput')?.value ||
    '';

  if (scheduleDTGlobal) {
    if (!dtDateGlobal) {
      return alert(
        t('dashboard.inquiry.selectDTDateGlobal') ||
        '⚠️ Please select a DT date.'
      );
    }

    if (!dtTimeslotGlobal) {
      return alert(
        t('dashboard.inquiry.selectDTTimeslot') ||
        '⚠️ Please select a DT timeslot.'
      );
    }

    // Warn if DT date is a holiday/closed day, but allow saving
    if (!confirmDTDateWarnings([dtDateGlobal])) {
      return;
    }
  }

  const subjects = [];
  const diagnosticTests = [];
  const todayStr = new Date().toISOString().split('T')[0];
  const seenSubjects = new Set();

  for (const row of rows) {
    const subject = row.querySelector('.qi-subject-select')?.value || '';

    if (!subject) {
      return alert(t('dashboard.inquiry.selectSubjectAll'));
    }

    // Extra safety: prevent duplicate subject rows
    if (seenSubjects.has(subject)) {
      return alert(
        t('dashboard.inquiry.duplicateSubject') ||
        `⚠️ ${subject} has already been selected.`
      );
    }

    seenSubjects.add(subject);

    subjects.push({
      name: subject,
      startLevel: '',
      startWS: 0,
      inquiryDate: todayStr,
      currentLevel: '',
      enrolDate: '',
      status: 'inquiry',
      timeslots: [],
      progress: [],
      pencilSkill: null,
      pauseFromMonth: '',
      pauseFromYear: '',
      pauseToMonth: '',
      pauseToYear: '',
      pauseReason: '',
      dropMonth: '',
      dropYear: '',
      dropReason: '',
      pendingRequest: null,
      worksheetType: 'Paper'
    });

    // If global DT is checked, create one DT per selected subject
    // using the same global date and timeslot
    if (scheduleDTGlobal) {
      diagnosticTests.push({
        subject: subject,
        date: dtDateGlobal,
        DTtimeslot: dtTimeslotGlobal,
        test: '',
        score: '',
        time: '',
        suggestedStart: '',
        actualStart: '',
        dtNote: ''
      });
    }
  }

  const studentData = {
    gender: gender,
    studentNumber: '',
    nickname: '',
    namePinyin: namePinyin,
    nameCn: nameCn,
    grade: grade,
    school: school,
    address: '',
    nationality: '',
    email: '',
    birthday: dob,
    parentOrientation: 'No',
    poDate: '',
    poReason: 'Pending Inquiry',
    phone: {
      mom: phoneMom,
      dad: phoneDad,
      own: phoneOwn
    },
    qrCode: '',
    kcNo: '',
    subjects: subjects,
    diagnosticTests: diagnosticTests,
    achievementTests: [],
    assignedTeachers: {},
    createdAt: new Date().toISOString(),
    lastGradeUpdateYear: getAcademicYearSafe(), // enrolled at the grade typed, for this school year
    updatedAt: new Date().toISOString()
  };

  const saveBtn = document.getElementById('qiSaveBtn');
  saveBtn.disabled = true;
  saveBtn.textContent = t('common.saving');

  try {
    const newStudentRef = push(ref(db, `centers/${centerId}/students`), studentData);
    const newStudentId = newStudentRef.key;

    diagnosticTests.forEach(dt => {
      if (!dtDataMap[dt.date]) dtDataMap[dt.date] = [];

      dtDataMap[dt.date].push({
        id: newStudentId,
        studentData: studentData,
        dtData: dt
      });
    });

    renderDualCalendar();

    document.getElementById('quickInquiryModal')?.classList.add('hidden');

    alert(t('dashboard.inquiry.saved'));
  } catch (err) {
    console.error('Error saving quick inquiry:', err);
    alert(t('dashboard.inquiry.failed'));
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = t('dashboard.inquiry.saveBtn');
  }
}

// ============================================
// 🕒 DASHBOARD ATTENDANCE
// ============================================

function dashAttendanceTodayISO() {
  return new Date().toISOString().split('T')[0];
}

function dashAttendanceEscapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (match) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[match]));
}

function dashAttendanceNormalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dashAttendanceToSearchPart(value) {
  if (value === null || value === undefined) return '';

  if (typeof value === 'string') {
    return value.trim();
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (typeof value === 'object') {
    const possible = value.full || value.name || value.text || value.pinyin || '';
    return typeof possible === 'string' ? possible.trim() : '';
  }

  return '';
}

function getDashAttendancePinyin(student = {}) {
  const candidates = [
    student.pinyin,
    student.pinyinName,
    student.namePinyin,
    student.pinYin,
    student.pinYinName,
    student.py,
    student.pinyin_name,
    student.romanized,
    student.romanization,
    student.romanName
  ];

  for (const candidate of candidates) {
    const text = dashAttendanceToSearchPart(candidate);
    if (text) return text;
  }

  return '';
}

function getDashAttendanceSearchText(student = {}) {
  const parts = [
    dashAttendanceToSearchPart(student.nameCn),
    dashAttendanceToSearchPart(student.name),
    dashAttendanceToSearchPart(student.chineseName),
    dashAttendanceToSearchPart(student.fullName),
    dashAttendanceToSearchPart(student.nameEn),
    dashAttendanceToSearchPart(student.englishName),
    dashAttendanceToSearchPart(student.engName),
    getDashAttendancePinyin(student),
    dashAttendanceToSearchPart(student.nickname),
    dashAttendanceToSearchPart(student.studentNumber),
    dashAttendanceToSearchPart(student.school),
    dashAttendanceToSearchPart(student.grade),
    dashAttendanceToSearchPart(student.phone?.mom),
    dashAttendanceToSearchPart(student.phone?.dad),
    dashAttendanceToSearchPart(student.phone?.own)
  ].filter(Boolean);

  return dashAttendanceNormalizeText(parts.join(' '));
}

function normalizeDashAttendanceSubjects(student = {}) {
  const raw = student.subjects;

  if (Array.isArray(raw)) {
    return raw;
  }

  if (raw && typeof raw === 'object') {
    return Object.values(raw);
  }

  return [];
}

function getDashAttendanceCurrentSubjects(student = {}) {
  return normalizeDashAttendanceSubjects(student).filter((subject) => {
    return subject && subject.status === 'current' && subject.name;
  });
}

function hasCurrentDashAttendanceSubjects(student = {}) {
  return getDashAttendanceCurrentSubjects(student).length > 0;
}

function rebuildDashAttendanceIndexes() {
  attendanceStudentById = new Map();
  attendanceStudentByNumber = new Map();
  attendanceStudentByQr = new Map();

  allStudentsForAttendance.forEach((student) => {
    if (student.id) {
      attendanceStudentById.set(String(student.id), student);
    }

    if (
      student.studentNumber !== undefined &&
      student.studentNumber !== null &&
      String(student.studentNumber).trim() !== ''
    ) {
      attendanceStudentByNumber.set(String(student.studentNumber), student);
    }

    if (
      student.qrCode !== undefined &&
      student.qrCode !== null &&
      String(student.qrCode).trim() !== ''
    ) {
      attendanceStudentByQr.set(String(student.qrCode), student);
    }
  });
}

async function loadDashboardAttendanceStudents(force = false) {
  if (!centerId) return [];

  if (attendanceStudentsLoaded && !force) {
    return allStudentsForAttendance;
  }

  const snap = await get(ref(db, `centers/${centerId}/students`));
  allStudentsForAttendance = [];

  if (snap.exists()) {
    snap.forEach((child) => {
      allStudentsForAttendance.push({
        ...child.val(),
        id: child.key
      });
    });
  }

  attendanceStudentsLoaded = true;
  rebuildDashAttendanceIndexes();

  return allStudentsForAttendance;
}

async function loadDashboardAttendanceRecords(force = false) {
  if (!centerId) return [];

  if (attendanceRecordsLoaded && !force) {
    return attendanceRecordsCache;
  }

  const snap = await get(ref(db, `centers/${centerId}/attendance`));
  attendanceRecordsCache = [];

  if (snap.exists()) {
    snap.forEach((child) => {
      attendanceRecordsCache.push({
        ...child.val(),
        id: child.key
      });
    });
  }

  attendanceRecordsLoaded = true;

  return attendanceRecordsCache;
}

function getDashAttendanceExistingTodayFromCache(student = {}) {
  const now = new Date();
  const studentId = String(student.id || '');
  const studentNumber = String(student.studentNumber || '');
  const studentName = dashAttendanceNormalizeText(student.nameCn || student.name || '');

  return attendanceRecordsCache.filter((record) => {
    // ✅ Robust local-date check using checkInTime
    let isToday = false;
    if (record.checkInTime) {
      const d = new Date(record.checkInTime);
      if (!isNaN(d.getTime())) {
        isToday = (d.getFullYear() === now.getFullYear() &&
                   d.getMonth() === now.getMonth() &&
                   d.getDate() === now.getDate());
      }
    }
    if (!isToday) {
      // Fallback to date string if checkInTime is missing
      const todayUtc = dashAttendanceTodayISO();
      const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (record.date !== todayUtc && record.date !== todayLocal) return false;
    }

    const recordStudentId = String(record.studentId || '');
    const recordStudentNumber = String(record.studentNumber || '');
    const recordName = dashAttendanceNormalizeText(record.nameCn || '');

    if (studentId && recordStudentId && recordStudentId === studentId) return true;
    if (studentNumber && recordStudentNumber && recordStudentNumber === studentNumber) return true;
    if (studentName && recordName && recordName === studentName) return true;
    return false;
  });
}

function formatDashAttendanceTime(isoString) {
  try {
    return new Date(isoString).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '-';
  }
}

function formatDashAttendanceRecordLabel(record = {}) {
  const subject = record.subject || 'Subject';
  const time = formatDashAttendanceTime(record.checkInTime);
  const status = record.status || '-';

  return `${subject} • ${time} • ${status}`;
}

function calculateDashAttendanceStatus(timeStr, now) {
  if (!timeStr || timeStr === 'N/A' || timeStr === 'No schedule set') {
    return 'Not Today';
  }
  const parts = timeStr.split(':');
  if (parts.length < 2) return 'Not Today';
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return 'Not Today';
  const scheduled = new Date(now);
  scheduled.setHours(h, m, 0, 0);
  const diff = (now - scheduled) / 60000;
  if (diff < -15) return 'Early';
  if (diff > 15) return 'Late';
  return 'On Time';
}

// ============================================
// ⏳ EXPECTED TODAY — NOT ARRIVED (Manual modal panel)
// Timetable-grade logic ported from timetable.js
// ============================================
function expectedT(key, fallback, vars) {
  try {
    const out = t(key, vars);
    return (out && out !== key) ? out : fallback;
  } catch { return fallback; }
}

function getTodayDayName(date = new Date()) {
  const dayNames = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  return dayNames[date.getDay()];
}

// ---- Ported from timetable.js: robust day normalization ----
const EXPECTED_DAY_NUMBER_TO_NAME = {
  0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday',
  4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday'
};
const EXPECTED_DAY_ALIASES = {
  monday: 'Monday', mon: 'Monday',
  tuesday: 'Tuesday', tue: 'Tuesday', tues: 'Tuesday',
  wednesday: 'Wednesday', wed: 'Wednesday', weds: 'Wednesday',
  thursday: 'Thursday', thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday',
  friday: 'Friday', fri: 'Friday',
  saturday: 'Saturday', sat: 'Saturday',
  sunday: 'Sunday', sun: 'Sunday',
  '周一': 'Monday', '星期一': 'Monday', '礼拜一': 'Monday',
  '周二': 'Tuesday', '星期二': 'Tuesday', '礼拜二': 'Tuesday',
  '周三': 'Wednesday', '星期三': 'Wednesday', '礼拜三': 'Wednesday',
  '周四': 'Thursday', '星期四': 'Thursday', '礼拜四': 'Thursday',
  '周五': 'Friday', '星期五': 'Friday', '礼拜五': 'Friday',
  '周六': 'Saturday', '星期六': 'Saturday', '礼拜六': 'Saturday',
  '周日': 'Sunday', '星期日': 'Sunday', '周天': 'Sunday', '星期天': 'Sunday', '礼拜天': 'Sunday', '礼拜日': 'Sunday'
};
function expectedNormalizeWeekday(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return EXPECTED_DAY_NUMBER_TO_NAME[raw] || null;
  const original = String(raw).trim().toLowerCase();
  if (EXPECTED_DAY_ALIASES[original]) return EXPECTED_DAY_ALIASES[original];
  const cleaned = original.replace(/[^\p{L}\p{N}]+/gu, '');
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) return EXPECTED_DAY_NUMBER_TO_NAME[Number(cleaned)] || null;
  return EXPECTED_DAY_ALIASES[cleaned] || EXPECTED_DAY_ALIASES[cleaned.slice(0, 3)] || null;
}

// ---- Ported from timetable.js: robust time normalization ----
function expectedNormalizeTime(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  let value = String(raw).trim();
  if (/^\d{4}$/.test(value)) value = `${value.slice(0, 2)}:${value.slice(2)}`;
  if (/^\d{3}$/.test(value)) value = `0${value.slice(0, 1)}:${value.slice(1)}`;
  const match = value.match(/^(\d{1,2}):([0-5]?\d)$/);
  if (!match) return '';
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---- Ported from timetable.js: isSubjectActiveOnDate ----
function expectedIsSubjectActiveOnDate(sub, targetDate) {
  if (!sub || !targetDate) return false;
  const tM = targetDate.getMonth() + 1;
  const tY = targetDate.getFullYear();

  // 1. Resume request brings the student back
  if (sub.resumeRequest && sub.resumeRequest.returnMonth && sub.resumeRequest.returnYear) {
    const rM = parseInt(sub.resumeRequest.returnMonth);
    const rY = parseInt(sub.resumeRequest.returnYear);
    if (rY < tY || (rY === tY && rM <= tM)) return true;
  }

  // 2. Current status: drop / pause / inquiry
  if (sub.status === 'drop') {
    const dM = parseInt(sub.dropMonth);
    const dY = parseInt(sub.dropYear);
    if (dY < tY || (dY === tY && dM <= tM)) return false;
  } else if (sub.status === 'pause') {
    const pfM = parseInt(sub.pauseFromMonth);
    const pfY = parseInt(sub.pauseFromYear);
    const ptM = sub.pauseToMonth ? parseInt(sub.pauseToMonth) : null;
    const ptY = sub.pauseToYear ? parseInt(sub.pauseToYear) : null;
    const isAfterFrom = (pfY < tY || (pfY === tY && pfM <= tM));
    const isBeforeTo = !ptM || !ptY || (ptY > tY || (ptY === tY && ptM >= tM));
    if (isAfterFrom && isBeforeTo) return false;
  } else if (sub.status === 'inquiry') {
    return false;
  }

  // 3. Pending request
  if (sub.pendingRequest && !sub.pendingRequest.cancelled) {
    const pr = sub.pendingRequest;
    if (pr.type === 'drop') {
      const dM = parseInt(pr.dropMonth);
      const dY = parseInt(pr.dropYear);
      if (dY < tY || (dY === tY && dM <= tM)) return false;
    } else if (pr.type === 'pause') {
      const pfM = parseInt(pr.pauseFromMonth);
      const pfY = parseInt(pr.pauseFromYear);
      const ptM = pr.pauseToMonth ? parseInt(pr.pauseToMonth) : null;
      const ptY = pr.pauseToYear ? parseInt(pr.pauseToYear) : null;
      const isAfterFrom = (pfY < tY || (pfY === tY && pfM <= tM));
      const isBeforeTo = !ptM || !ptY || (ptY > tY || (ptY === tY && ptM >= tM));
      if (isAfterFrom && isBeforeTo) return false;
    }
  }

  if (sub.status === 'current') return true;
  return false;
}

// Multi-slot aware: Late only once the LAST slot of the day has passed
function expectedSlotStatus(sortedTimes, now) {
  for (const tm of sortedTimes) {
    if (calculateDashAttendanceStatus(tm, now) === 'On Time') return 'On Time';
  }
  const last = sortedTimes[sortedTimes.length - 1];
  if (calculateDashAttendanceStatus(last, now) === 'Early') return 'Early';
  return 'Late';
}

function computeExpectedNotArrived() {
  const groups = new Map();
  const now = new Date();
  const todayName = getTodayDayName(now);
  const todayUtc = dashAttendanceTodayISO();
  const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const validDates = new Set([todayUtc, todayLocal]);

  const isRecordToday = (r) => {
    if (r.checkInTime) {
      const d = new Date(r.checkInTime);
      if (!isNaN(d.getTime())) {
        return d.getFullYear() === now.getFullYear() &&
          d.getMonth() === now.getMonth() &&
          d.getDate() === now.getDate();
      }
    }
    return validDates.has(r.date);
  };

  // Arrived index
  const arrivedSubjects = new Map();

  const markArrived = (key, subj) => {
    if (!key) return;
    if (!arrivedSubjects.has(key)) arrivedSubjects.set(key, new Set());
    arrivedSubjects.get(key).add(subj);
  };

  attendanceRecordsCache.forEach(r => {
    if (!isRecordToday(r)) return;

    const subj = dashAttendanceNormalizeText(r.subject);
    if (!subj) return;

    if (r.studentId) markArrived(`id:${r.studentId}`, subj);

    if (
      r.studentNumber !== undefined &&
      r.studentNumber !== null &&
      String(r.studentNumber).trim() !== ''
    ) {
      markArrived(`num:${String(r.studentNumber)}`, subj);
    }

    const recNameCn = dashAttendanceNormalizeText(r.nameCn || '');
    if (recNameCn && recNameCn !== '-') markArrived(`name:${recNameCn}`, subj);

    const recNameEn = dashAttendanceNormalizeText(r.nameEn || r.name || '');
    if (recNameEn && recNameEn !== '-' && recNameEn !== recNameCn) {
      markArrived(`name:${recNameEn}`, subj);
    }
  });

  // Class change indexes
  const classChangeAbsent = new Set();
  const classChangeDue = [];
  const classChangeDueSet = new Set();

  classChangesCache.forEach((cc) => {
    if (!cc) return;

    const ccSubjectKey = dashAttendanceNormalizeText(cc.subject);
    const studentKey = `${String(cc.studentId || '')}|${ccSubjectKey}`;

    // If student is marked CC/MC for today, remove from expected list.
    if (
      cc.absenceDate === todayLocal &&
      cc.replacementStatus !== 'cancelled'
    ) {
      classChangeAbsent.add(studentKey);
    }

    // If replacement class is due today, show it as CC expected item.
    if (
      cc.replacementDate === todayLocal &&
      cc.replacementStatus === 'scheduled'
    ) {
      classChangeDue.push(cc);
      classChangeDueSet.add(studentKey);
    }
  });

  const hasArrived = (student, subjKey) => {
    const keys = [];

    if (student.id) keys.push(`id:${student.id}`);

    if (
      student.studentNumber !== undefined &&
      student.studentNumber !== null &&
      String(student.studentNumber).trim() !== ''
    ) {
      keys.push(`num:${String(student.studentNumber)}`);
    }

    const nameCn = dashAttendanceNormalizeText(student.nameCn || '');
    if (nameCn && nameCn !== '-') keys.push(`name:${nameCn}`);

    const nameEn = dashAttendanceNormalizeText(student.name || '');
    if (nameEn && nameEn !== '-' && nameEn !== nameCn) {
      keys.push(`name:${nameEn}`);
    }

    return keys.some(k => arrivedSubjects.get(k)?.has(subjKey));
  };

  const roster = (allStudentsGlobalLoaded && allStudentsGlobal.length)
    ? allStudentsGlobal
    : allStudentsForAttendance;

  roster.forEach(student => {
    normalizeDashAttendanceSubjects(student).forEach(sub => {
      if (!sub || !sub.name || !sub.timeslots) return;
      if (!expectedIsSubjectActiveOnDate(sub, now)) return;

      const subjectKey = dashAttendanceNormalizeText(sub.name);
      const classKey = `${String(student.id || '')}|${subjectKey}`;

      // Hidden because CC/MC marked for today.
      if (classChangeAbsent.has(classKey)) return;

      // Avoid duplicate if replacement due today.
      if (classChangeDueSet.has(classKey)) return;

      const tsList = Array.isArray(sub.timeslots)
        ? sub.timeslots
        : Object.values(sub.timeslots);

      const todaysSlots = [];

      tsList.forEach(ts => {
        if (!ts) return;

        const tsCenter = ts.center || student.homeCenterId || centerId;
        if (tsCenter !== centerId) return;

        if (expectedNormalizeWeekday(ts.day) !== todayName) return;

        const time = expectedNormalizeTime(ts.time);
        if (!time) return;

        todaysSlots.push(time);
      });

      if (!todaysSlots.length) return;

      if (hasArrived(student, subjectKey)) return;

      const sorted = todaysSlots.sort();

      if (!groups.has(sub.name)) groups.set(sub.name, []);

      groups.get(sub.name).push({
        student,
        subjectName: sub.name,
        time: sorted[0],
        allTimes: sorted,
        status: expectedSlotStatus(sorted, now)
      });
    });
  });

  // Add scheduled CC replacements due today.
  classChangeDue.forEach((cc) => {
    const subjectKey = dashAttendanceNormalizeText(cc.subject);

    const student = allStudentsByIdGlobal.get(String(cc.studentId)) ||
      attendanceStudentById.get(String(cc.studentId)) ||
      {
        id: cc.studentId,
        studentNumber: cc.studentNumber,
        nameCn: cc.nameCn,
        nickname: cc.nickname,
        grade: cc.grade,
        homeCenterId: cc.homeCenterId,
        homeCenterName: cc.homeCenterName
      };

    if (hasArrived(student, subjectKey)) return;

    if (!groups.has(cc.subject)) groups.set(cc.subject, []);

    const time = expectedNormalizeTime(cc.replacementTime) || '--:--';

    groups.get(cc.subject).push({
      student,
      subjectName: cc.subject,
      time,
      allTimes: [time],
      status: 'CC',
      isClassChange: true,
      classChangeId: cc.id,
      absenceDate: cc.absenceDate,
      type: cc.type
    });
  });

  groups.forEach(list => list.sort((a, b) => {
    if (!!a.isClassChange !== !!b.isClassChange) {
      return a.isClassChange ? -1 : 1;
    }

    const aLate = a.status === 'Late';
    const bLate = b.status === 'Late';

    if (aLate !== bLate) return aLate ? -1 : 1;

    return (a.time || '99:99').localeCompare(b.time || '99:99');
  }));

  return groups;
}

function buildExpectedStudentRow({ student, time, allTimes, status, isClassChange, absenceDate }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'expected-student-row';

  if (isClassChange) {
    btn.classList.add('class-change');
  }

  const visiting = student.homeCenterId && student.homeCenterId !== centerId;
  if (visiting) btn.classList.add('visiting');

  const pinyin = getDashAttendancePinyin(student);
  const displayName = student.nameCn || student.name || pinyin || student.nickname || t('common.unknown');

  const metaParts = [
    pinyin,
    student.grade ? t('dashboard.attendance.gradeLabel', { grade: student.grade }) : '',
    student.studentNumber ? t('dashboard.attendance.noLabel', { number: student.studentNumber }) : ''
  ].filter(Boolean);

  if (isClassChange && absenceDate) {
    metaParts.push(`⟲ ${absenceDate}`);
  }

  const meta = metaParts.join(' • ');

  let chipClass = 'chip-scheduled';
  let chipText = expectedT('dashboard.attendance.scheduled', 'Scheduled');

  if (isClassChange) {
    chipClass = 'chip-cc';
    chipText = t('dashboard.attendance.classChangeBadge');
  } else if (status === 'Late') {
    chipClass = 'chip-late';
    chipText = expectedT('dashboard.attendance.late', 'Late');
  } else if (status === 'On Time') {
    chipClass = 'chip-due';
    chipText = expectedT('dashboard.attendance.dueNow', 'Due now');
  }

  btn.innerHTML = `
    <span class="expected-student-main">
      <span class="expected-student-name">
        ${isClassChange ? '🔄 ' : ''}${dashAttendanceEscapeHtml(displayName)}
      </span>

      ${meta ? `<span class="expected-student-sub">${dashAttendanceEscapeHtml(meta)}</span>` : ''}
    </span>

    ${visiting ? `
      <span class="expected-student-center">
        🏫 ${dashAttendanceEscapeHtml(student.homeCenterName || '')}
      </span>
    ` : ''}

    <span class="expected-student-time" title="${dashAttendanceEscapeHtml(allTimes.join(', '))}">
      🕒 ${dashAttendanceEscapeHtml(time || '--:--')}
    </span>

    <span class="expected-status-chip ${chipClass}">
      ${chipText}
    </span>
  `;

  btn.addEventListener('click', () => selectDashboardAttendanceStudent(student, 'manual'));

  return btn;
}

function renderExpectedNotArrived() {
const section = document.getElementById('dashAttendanceExpectedSection');
const container = document.getElementById('expectedSubjectsContainer');
const totalBadge = document.getElementById('expectedTotalBadge');
if (!section || !container) return;

// ✅ 'now' MUST be declared before the debug line uses it
const now = new Date();
console.info('[Expected] cache:', attendanceRecordsCache.length,
  '| today:', attendanceRecordsCache.filter(r => {
      if (r.checkInTime) {
        const d = new Date(r.checkInTime);
        return d.toDateString() === now.toDateString();
      }
      return r.date === dashAttendanceTodayISO();
  }).length);

if (!attendanceRecordsLoaded) { section.classList.add('hidden'); return; }

const groups = computeExpectedNotArrived();
let total = 0;
groups.forEach(list => total += list.length);
if (totalBadge) totalBadge.textContent = total;

container.innerHTML = '';
section.classList.remove('hidden');

if (total === 0) {
  container.innerHTML = `<div class="expected-all-done">✅ ${expectedT('dashboard.attendance.allArrived', 'All expected students have arrived!')}</div>`;
  return;
}

groups.forEach((list, subjectName) => {
  const group = document.createElement('div');
  group.className = 'expected-subject-group';
  group.innerHTML = `
    <div class="expected-subject-header">
      <span class="expected-subject-name">${dashAttendanceEscapeHtml(subjectName)}</span>
      <span class="expected-subject-count">${list.length}</span>
    </div>`;
  const listEl = document.createElement('div');
  listEl.className = 'expected-student-list';
  list.forEach(entry => listEl.appendChild(buildExpectedStudentRow(entry)));
  group.appendChild(listEl);
  container.appendChild(group);
});
}

// ✅ FIX: Use child listeners instead of onValue to prevent the "cache drops to 1" bug
function startExpectedRealtimeSync() {
  if (!centerId || expectedRealtimeRef) return;
  expectedRealtimeRef = ref(db, `centers/${centerId}/attendance`);
  
  // 1. Listen for NEW attendance records (Real-time check-ins)
  onChildAdded(expectedRealtimeRef, (snap) => {
    const newRecord = { ...snap.val(), id: snap.key };
    // Avoid duplicates (in case it was already added locally by push())
    if (!attendanceRecordsCache.some(r => r.id === snap.key)) {
      attendanceRecordsCache.push(newRecord);
      if (!isDashModalHidden('dashAttendanceManualModal')) {
        renderExpectedNotArrived();
      }
    }
  }, (err) => console.error('Expected-list realtime sync (added) error:', err));
  
  // 2. Listen for DELETED records (if someone deletes a record from the attendance page)
  onChildRemoved(expectedRealtimeRef, (snap) => {
    const removedId = snap.key;
    const initialLength = attendanceRecordsCache.length;
    attendanceRecordsCache = attendanceRecordsCache.filter(r => r.id !== removedId);
    if (attendanceRecordsCache.length !== initialLength && !isDashModalHidden('dashAttendanceManualModal')) {
      renderExpectedNotArrived();
    }
  }, (err) => console.error('Expected-list realtime sync (removed) error:', err));
}

function stopExpectedRealtimeSync() {
  if (!expectedRealtimeRef) return;
  off(expectedRealtimeRef); // Removes ALL listeners (onChildAdded, onChildRemoved, etc.)
  expectedRealtimeRef = null;
}

// ✅ Short, lightweight re-sync after a check-in (not a long loader)
function refreshExpectedSoon() {
  [500, 1200].forEach(ms => {
    setTimeout(async () => {
      try {
        await loadDashboardAttendanceRecords(true);
        if (!isDashModalHidden('dashAttendanceManualModal')) renderExpectedNotArrived();
      } catch (e) { console.warn('refreshExpectedSoon:', e); }
    }, ms);
  });
}

// Keeps Late / Due-now chips accurate while the modal stays open
function startExpectedTicker() {
  if (expectedTickerTimer) return;
  expectedTickerTimer = setInterval(() => {
    if (!isDashModalHidden('dashAttendanceManualModal')) renderExpectedNotArrived();
  }, 5000);
}
function stopExpectedTicker() {
  if (expectedTickerTimer) { clearInterval(expectedTickerTimer); expectedTickerTimer = null; }
}

function stopExpectedSync() {
  stopExpectedRealtimeSync();
  stopExpectedTicker();
  stopClassChangesRealtimeSync();
}

// ============================================
// 🔄 CLASS CHANGE / MISSED CLASS FUNCTIONS
// ============================================

function dashAttendanceToISODate(dateObj) {
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
}

function dashAttendanceRecordMatchesDate(record, dateStr) {
  if (!record || !dateStr) return false;

  if (record.date === dateStr) return true;

  if (record.checkInTime) {
    const d = new Date(record.checkInTime);
    if (!isNaN(d.getTime())) {
      return dashAttendanceToISODate(d) === dateStr;
    }
  }

  return false;
}

function getClassChangeTypeLabel(type) {
  switch (type) {
    case 'CC_PU': return t('dashboard.attendance.typeCCPU');
    case 'CC_NO_PU': return t('dashboard.attendance.typeCCNoPU');
    case 'MC': return t('dashboard.attendance.typeMC');
    case 'MC_PU': return t('dashboard.attendance.typeMCPU');
    default: return type || '-';
  }
}

function dashAttendanceTypeIsCC(type) {
  return String(type || '').startsWith('CC');
}

async function loadDashboardClassChanges(force = false) {
  if (!centerId) return [];

  if (classChangesLoaded && !force) {
    return classChangesCache;
  }

  const snap = await get(ref(db, `centers/${centerId}/classChanges`));
  classChangesCache = [];

  if (snap.exists()) {
    snap.forEach((child) => {
      classChangesCache.push({
        ...child.val(),
        id: child.key
      });
    });
  }

  classChangesLoaded = true;
  return classChangesCache;
}

function startClassChangesRealtimeSync() {
  if (!centerId || classChangesRealtimeRef) return;

  classChangesRealtimeRef = ref(db, `centers/${centerId}/classChanges`);

  const upsertLocalClassChange = (snap) => {
    const record = { ...snap.val(), id: snap.key };
    const index = classChangesCache.findIndex((r) => r.id === record.id);

    if (index >= 0) {
      classChangesCache[index] = record;
    } else {
      classChangesCache.push(record);
    }

    if (!isDashModalHidden('dashAttendanceManualModal')) {
      renderExpectedNotArrived();
    }

    if (!isDashModalHidden('dashAttendanceConfirmModal')) {
      renderAbsenceExistingRecords();
    }
  };

  onChildAdded(classChangesRealtimeRef, upsertLocalClassChange);
  onChildChanged(classChangesRealtimeRef, upsertLocalClassChange);

  onChildRemoved(classChangesRealtimeRef, (snap) => {
    classChangesCache = classChangesCache.filter((r) => r.id !== snap.key);

    if (!isDashModalHidden('dashAttendanceManualModal')) {
      renderExpectedNotArrived();
    }

    if (!isDashModalHidden('dashAttendanceConfirmModal')) {
      renderAbsenceExistingRecords();
    }
  });
}

function stopClassChangesRealtimeSync() {
  if (!classChangesRealtimeRef) return;

  off(classChangesRealtimeRef);
  classChangesRealtimeRef = null;
}

function confirmAbsenceDateWarnings(dates = []) {
  const uniqueWarnings = [
    ...new Set(
      dates
        .filter(Boolean)
        .flatMap((date) => getDashAttendanceDateWarnings(date))
    )
  ];

  if (uniqueWarnings.length === 0) return true;

  return confirm(
    `${t('dashboard.dtWarning.continueAnyway')}\n\n${uniqueWarnings.join('\n')}`
  );
}

function getAbsenceSlotForDate(student, subject, dateStr) {
  const result = {
    day: '',
    time: '',
    fullSchedule: t('dashboard.attendance.noSchedule')
  };

  if (!subject || !dateStr) return result;

  const tsList = Array.isArray(subject.timeslots)
    ? subject.timeslots
    : Object.values(subject.timeslots || {});

  if (tsList.length) {
    result.fullSchedule = tsList
      .map((slot) => `${String(slot.day || '').substring(0, 3)} ${slot.time || '--:--'}`)
      .join(', ');
  }

  const dateObj = new Date(`${dateStr}T00:00:00`);
  if (isNaN(dateObj.getTime())) return result;

  const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'long' });

  const matchingTimes = tsList
    .filter((ts) => {
      if (!ts) return false;
      const tsCenter = ts.center || student.homeCenterId || centerId;
      if (tsCenter !== centerId) return false;
      return expectedNormalizeWeekday(ts.day) === dayName;
    })
    .map((ts) => expectedNormalizeTime(ts.time))
    .filter(Boolean)
    .sort();

  result.day = dayName;
  result.time = matchingTimes[0] || '';

  return result;
}

function setDashAttendanceConfirmMode(mode) {
  attendanceConfirmMode = mode;

  const attendanceBtn = document.getElementById('dashAttendanceModeAttendanceBtn');
  const absenceBtn = document.getElementById('dashAttendanceModeAbsenceBtn');
  const attendancePane = document.getElementById('dashAttendanceAttendancePane');
  const absencePane = document.getElementById('dashAttendanceAbsencePane');
  const confirmBtn = document.getElementById('dashAttendanceConfirmBtn');
  const title = document.getElementById('dashAttendanceConfirmTitle');

  if (!attendanceBtn || !absenceBtn || !attendancePane || !absencePane || !confirmBtn) return;

  if (mode === 'absence') {
    attendanceBtn.classList.remove('active');
    absenceBtn.classList.add('active');

    attendancePane.classList.add('hidden');
    absencePane.classList.remove('hidden');

    if (title) title.textContent = t('dashboard.attendance.absenceTitle');
    confirmBtn.textContent = t('dashboard.attendance.saveAbsence');

    renderDashboardAbsencePane();
  } else {
    attendanceBtn.classList.add('active');
    absenceBtn.classList.remove('active');

    attendancePane.classList.remove('hidden');
    absencePane.classList.add('hidden');

    if (title) title.textContent = t('dashboard.attendance.confirmTitle');
    confirmBtn.textContent = t('dashboard.attendance.confirm');
  }
}

function renderDashboardAbsencePane() {
  const infoDiv = document.getElementById('dashAbsenceStudentInfo');
  const dateInput = document.getElementById('dashAbsenceDateInput');
  const dateLabel = document.getElementById('dashAbsenceDateLabel');
  const noteLabel = document.getElementById('dashAbsenceNoteLabel');
  const noteInput = document.getElementById('dashAbsenceNote');

  if (!infoDiv || !dateInput) return;

  const student = attendanceSelectedStudent;

  if (dateLabel) dateLabel.textContent = t('dashboard.attendance.absenceDate');
  if (noteLabel) noteLabel.textContent = t('dashboard.attendance.absenceNote');

  if (!student) {
    infoDiv.innerHTML = `<span style="color:#dc3545;">❌ ${dashAttendanceEscapeHtml(t('dashboard.attendance.noStudentSelected'))}</span>`;
    document.getElementById('dashAbsenceSubjectRows').innerHTML = '';
    document.getElementById('dashAbsenceExistingList').innerHTML = '';
    return;
  }

  if (!dateInput.value) {
    dateInput.value = dashAttendanceTodayISO();
  }

  if (noteInput && noteInput.value === undefined) {
    noteInput.value = '';
  }

  const pinyin = getDashAttendancePinyin(student);
  const visiting = isVisitingStudent(student);

  infoDiv.innerHTML = `
    ${visiting ? `
      <div style="background:#fef3c7; color:#92400e; padding:0.55rem 0.75rem; border-radius:6px; margin-bottom:0.75rem; font-size:0.85rem; font-weight:600; border:1px solid #fcd34d;">
        🏫 ${dashAttendanceEscapeHtml(t('dashboard.attendance.visitingFrom'))} <strong>${dashAttendanceEscapeHtml(student.homeCenterName || '')}</strong>
      </div>
    ` : ''}

    <div style="background:#f8fafc; padding:0.75rem; border-radius:10px; border:1px solid #e2e8f0;">
      <h3 style="margin:0 0 0.3rem; font-size:1.1rem; font-weight:800;">
        ${dashAttendanceEscapeHtml(student.nameCn || student.name || pinyin || 'N/A')}
      </h3>

      <div style="display:flex; flex-wrap:wrap; gap:0.25rem 0.75rem; font-size:0.85rem; color:#475569;">
        <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.pinyin'))}</strong> ${dashAttendanceEscapeHtml(pinyin || '-')}</span>
        <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.nickname'))}</strong> ${dashAttendanceEscapeHtml(student.nickname || '-')}</span>
        <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.grade'))}</strong> ${dashAttendanceEscapeHtml(student.grade || '-')}</span>
        <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.school'))}</strong> ${dashAttendanceEscapeHtml(student.school || '-')}</span>
      </div>
    </div>
  `;

  renderAbsenceSubjectRows();
  renderAbsenceExistingRecords();
}

function renderAbsenceSubjectRows() {
  const container = document.getElementById('dashAbsenceSubjectRows');
  const dateInput = document.getElementById('dashAbsenceDateInput');
  if (!container || !dateInput) return;
  const student = attendanceSelectedStudent;
  const dateStr = dateInput.value || dashAttendanceTodayISO();
  container.innerHTML = '';
  if (!student) return;
  const subjects = getDashAttendanceCurrentSubjects(student);
  if (!subjects.length) {
    container.innerHTML = `<div style="padding:0.8rem; border:1px solid #fecaca; background:#fee2e2; color:#b91c1c; border-radius:10px;"> ${dashAttendanceEscapeHtml(t('dashboard.attendance.noActiveSubjects'))} </div>`;
    return;
  }

  // 🆕 Build center options from global cache
  let centerOptionsHtml = '';
  centerNamesCache.forEach((name, id) => {
    const selected = id === centerId ? 'selected' : '';
    const label = id === centerId ? `${dashAttendanceEscapeHtml(name)} ${dashAttendanceEscapeHtml(t('dashboard.attendance.thisCenter'))}` : dashAttendanceEscapeHtml(name);
    centerOptionsHtml += `<option value="${dashAttendanceEscapeHtml(id)}" ${selected}>${label}</option>`;
  });
  if (!centerOptionsHtml) {
    centerOptionsHtml = `<option value="${dashAttendanceEscapeHtml(centerId)}" selected>${dashAttendanceEscapeHtml(t('dashboard.attendance.currentCenter'))}</option>`;
  }

  subjects.forEach((subject) => {
    const slot = getAbsenceSlotForDate(student, subject, dateStr);
    const row = document.createElement('div');
    row.className = 'dash-absence-subject-row';
    row.innerHTML = `
      <div class="dash-absence-subject-top">
        <input type="checkbox" class="absence-subject-check" value="${dashAttendanceEscapeHtml(subject.name)}" data-level="${dashAttendanceEscapeHtml(subject.currentLevel || subject.startLevel || '')}" data-day="${dashAttendanceEscapeHtml(slot.day)}" data-time="${dashAttendanceEscapeHtml(slot.time)}" checked>
        <div class="dash-absence-subject-body">
          <div class="dash-absence-subject-name">
            ${dashAttendanceEscapeHtml(subject.name)}
            <span style="color:#64748b; font-weight:600;">(${dashAttendanceEscapeHtml(subject.currentLevel || subject.startLevel || '?')})</span>
          </div>
          <div class="dash-absence-subject-meta">
            🕒 ${dashAttendanceEscapeHtml(slot.fullSchedule)}<br>
            ${dashAttendanceEscapeHtml(dateStr)}: ${dashAttendanceEscapeHtml(slot.day || t('dashboard.attendance.noDay'))} ${dashAttendanceEscapeHtml(slot.time || '--:--')}
          </div>
        </div>
      </div>
      <div class="dash-absence-controls">
        <select class="absence-type-select">
          <option value="CC_PU" selected>${dashAttendanceEscapeHtml(t('dashboard.attendance.typeCCPU'))}</option>
          <option value="CC_NO_PU">${dashAttendanceEscapeHtml(t('dashboard.attendance.typeCCNoPU'))}</option>
          <option value="MC">${dashAttendanceEscapeHtml(t('dashboard.attendance.typeMC'))}</option>
          <option value="MC_PU">${dashAttendanceEscapeHtml(t('dashboard.attendance.typeMCPU'))}</option>
        </select>
        <div class="dash-absence-replacement">
          <input type="date" class="absence-replacement-date">
          <input type="time" class="absence-replacement-time" step="900">
          <select class="absence-replacement-center">
            ${centerOptionsHtml}
          </select>
          <div class="absence-class-count-wrapper">
            <label class="absence-class-count-label">${dashAttendanceEscapeHtml(t('dashboard.attendance.classesLabel'))}</label>
            <input type="number" class="absence-class-count" min="1" max="9" step="1" value="1">
          </div>
        </div>
      </div>
    `;
    const typeSelect = row.querySelector('.absence-type-select');
    const replacementDiv = row.querySelector('.dash-absence-replacement');
    const toggleReplacement = () => {
      replacementDiv.classList.toggle('hidden', !dashAttendanceTypeIsCC(typeSelect.value));
    };
    typeSelect.addEventListener('change', toggleReplacement);
    toggleReplacement();
    container.appendChild(row);
  });
}

function renderAbsenceExistingRecords() {
  const container = document.getElementById('dashAbsenceExistingList');
  const dateInput = document.getElementById('dashAbsenceDateInput');

  if (!container || !dateInput) return;

  const student = attendanceSelectedStudent;
  const dateStr = dateInput.value || dashAttendanceTodayISO();

  container.innerHTML = '';

  if (!student) return;

  const records = classChangesCache
    .filter((cc) => {
      return String(cc.studentId || '') === String(student.id || '') && (
        cc.absenceDate === dateStr ||
        cc.replacementDate === dateStr
      );
    })
    .sort((a, b) => String(a.subject || '').localeCompare(String(b.subject || '')));

  const box = document.createElement('div');
  box.className = 'dash-absence-existing';

  box.innerHTML = `
    <div class="dash-absence-existing-header">
      ${dashAttendanceEscapeHtml(t('dashboard.attendance.absenceExistingTitle'))}
    </div>
  `;

  if (!records.length) {
    box.insertAdjacentHTML(
      'beforeend',
      `<div class="dash-absence-existing-row">${dashAttendanceEscapeHtml(t('dashboard.attendance.absenceNoExisting'))}</div>`
    );
    container.appendChild(box);
    return;
  }

  records.forEach((record) => {
    const row = document.createElement('div');
    row.className = 'dash-absence-existing-row';
    const replacementText = record.replacementDate
      ? `${t('dashboard.attendance.replacementLabel')}: ${record.replacementDate} ${record.replacementTime || ''}`
      : t('dashboard.attendance.absentLabel');
      
    // 🆕 Badges for Cross-Center and Class Count
    let extraBadges = '';
    if (record.replacementDate) {
        const recCenterId = record.replacementCenterId || centerId;
        const recCenterName = record.replacementCenterName || centerNamesCache.get(recCenterId) || '';
        if (recCenterId !== centerId && recCenterName) {
            extraBadges += ` <span style="background:#ffedd5;color:#c2410c;padding:0.1rem 0.4rem;border-radius:999px;font-size:0.75rem;font-weight:700;">🏫 ${dashAttendanceEscapeHtml(recCenterName)}</span>`;
        }
        if (record.classCount > 1) {
            extraBadges += ` <span style="background:#e0f2fe;color:#0369a1;padding:0.1rem 0.4rem;border-radius:999px;font-size:0.75rem;font-weight:700;">×${record.classCount}</span>`;
        }
    }

    row.innerHTML = `
      <div class="dash-absence-existing-info">
        <div class="dash-absence-existing-title">
          ${dashAttendanceEscapeHtml(record.subject || '-')} • ${dashAttendanceEscapeHtml(getClassChangeTypeLabel(record.type))}
        </div>
        <div class="dash-absence-existing-sub">
          ${dashAttendanceEscapeHtml(replacementText)} ${extraBadges}
          ${record.homeworkPickedUp ? ' • PU' : ''}
        </div>
      </div>
      <button type="button" class="dash-absence-delete-btn">🗑</button>
    `;
    row.querySelector('.dash-absence-delete-btn').addEventListener('click', async () => {
      await deleteClassChangeRecord(record.id);
    });
    box.appendChild(row);
  });

  container.appendChild(box);
}

async function deleteClassChangeRecord(classChangeId) {
  if (!classChangeId || !centerId) return;

  if (!confirm(t('dashboard.attendance.deleteClassChangeConfirm'))) return;

  try {
    await remove(ref(db, `centers/${centerId}/classChanges/${classChangeId}`));

    classChangesCache = classChangesCache.filter((r) => r.id !== classChangeId);

    renderExpectedNotArrived();
    renderAbsenceExistingRecords();

    showDashboardToast(t('dashboard.attendance.classChangeDeleted'));
  } catch (err) {
    console.error('Delete class change failed:', err);
    showDashboardToast(t('dashboard.attendance.classChangeDeleteFailed'), true);
  }
}

async function saveDashboardAbsence() {
  const student = attendanceSelectedStudent;
  if (!student || !student.id) {
    showDashboardToast(t('dashboard.attendance.studentNotFound'), true);
    return;
  }

  const dateInput = document.getElementById('dashAbsenceDateInput');
  const noteInput = document.getElementById('dashAbsenceNote');
  const absenceDate = dateInput?.value || '';
  const note = noteInput?.value?.trim() || '';

  if (!absenceDate) {
    showDashboardToast(t('dashboard.attendance.absenceDate'), true);
    return;
  }

    const rows = Array.from(document.querySelectorAll('#dashAbsenceSubjectRows .dash-absence-subject-row'));
    const selected = [];
    for (const row of rows) {
      const checkbox = row.querySelector('.absence-subject-check');
      if (!checkbox || !checkbox.checked) continue;
      const type = row.querySelector('.absence-type-select')?.value || '';
      const isCC = dashAttendanceTypeIsCC(type);
      const replacementDate = row.querySelector('.absence-replacement-date')?.value || '';
      const replacementTime = row.querySelector('.absence-replacement-time')?.value || '';
      
      // 🆕 Read Center and Class Count
      const repCenterId = row.querySelector('.absence-replacement-center')?.value || centerId;
      const repCenterName = centerNamesCache.get(repCenterId) || '';
      const classCount = Math.max(1, parseInt(row.querySelector('.absence-class-count')?.value, 10) || 1);

      if (isCC && (!replacementDate || !replacementTime)) {
        showDashboardToast(t('dashboard.attendance.absenceReplacementMissing'), true);
        return;
      }
      selected.push({
        subject: checkbox.value,
        level: checkbox.dataset.level || '',
        originalDay: checkbox.dataset.day || '',
        originalTime: checkbox.dataset.time || '',
        type,
        isCC,
        replacementDate,
        replacementTime,
        homeworkPickedUp: type === 'CC_PU' || type === 'MC_PU',
        replacementCenterId: isCC ? repCenterId : centerId,
        replacementCenterName: isCC ? repCenterName : (centerNamesCache.get(centerId) || ''),
        classCount: isCC ? classCount : 1
      });
    }

  if (!selected.length) {
    showDashboardToast(t('dashboard.attendance.absenceSelectSubject'), true);
    return;
  }

  // Warn if attendance already exists on that date.
  const attendanceConflicts = attendanceRecordsCache.filter((record) => {
    return dashAttendanceRecordMatchesDate(record, absenceDate) &&
      String(record.studentId || '') === String(student.id || '') &&
      selected.some((item) => (
        dashAttendanceNormalizeText(item.subject) === dashAttendanceNormalizeText(record.subject)
      ));
  });

  if (attendanceConflicts.length > 0) {
    const proceed = await showDashAttendanceWarning({
      title: t('dashboard.attendance.existingAttendanceTitle'),
      message: t('dashboard.attendance.existingAttendanceText'),
      items: attendanceConflicts.map(formatDashAttendanceRecordLabel),
      proceedText: t('dashboard.attendance.proceed'),
      cancelText: t('dashboard.attendance.cancel')
    });

    if (!proceed) return;
  }

  // Warn for holidays/closed days.
  const warningDates = [
    absenceDate,
    ...selected
      .filter((item) => item.isCC)
      .map((item) => item.replacementDate)
  ];

  if (!confirmAbsenceDateWarnings(warningDates)) return;

  const btn = document.getElementById('dashAttendanceConfirmBtn');
  const originalText = btn?.textContent || t('dashboard.attendance.saveAbsence');

  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ ${t('common.saving')}`;
  }

  try {
    await loadDashboardClassChanges(true);

    const updates = {};

    for (const item of selected) {
      const subjectNorm = dashAttendanceNormalizeText(item.subject);

      // If this absence date is actually a scheduled replacement day,
      // update that existing CC instead of creating a duplicate.
      const existingDue = classChangesCache.find((cc) => {
        return cc &&
          String(cc.studentId || '') === String(student.id || '') &&
          dashAttendanceNormalizeText(cc.subject) === subjectNorm &&
          cc.replacementDate === absenceDate &&
          cc.replacementStatus === 'scheduled';
      });

      if (existingDue) {
        if (item.isCC) {
          const history = Array.isArray(existingDue.history) ? [...existingDue.history] : [];

          history.push({
            replacementDate: existingDue.replacementDate || '',
            replacementTime: existingDue.replacementTime || '',
            type: existingDue.type || '',
            updatedAt: Date.now(),
            reason: 'CC again'
          });

          updates[`${existingDue.id}/absenceDate`] = absenceDate;
          updates[`${existingDue.id}/type`] = item.type;
          updates[`${existingDue.id}/replacementDate`] = item.replacementDate;
          updates[`${existingDue.id}/replacementTime`] = item.replacementTime;
          updates[`${existingDue.id}/replacementCenterId`] = item.replacementCenterId; // 🆕
          updates[`${existingDue.id}/replacementCenterName`] = item.replacementCenterName; // 🆕
          updates[`${existingDue.id}/classCount`] = item.classCount; // 🆕
          updates[`${existingDue.id}/replacementStatus`] = 'scheduled';
          updates[`${existingDue.id}/homeworkPickedUp`] = item.homeworkPickedUp;
          updates[`${existingDue.id}/note`] = note || existingDue.note || '';
          updates[`${existingDue.id}/history`] = history;
          updates[`${existingDue.id}/updatedAt`] = Date.now();
        } else {
          updates[`${existingDue.id}/type`] = item.type;
          updates[`${existingDue.id}/replacementStatus`] = 'missed';
          updates[`${existingDue.id}/homeworkPickedUp`] = item.homeworkPickedUp;
          updates[`${existingDue.id}/note`] = note || existingDue.note || '';
          updates[`${existingDue.id}/updatedAt`] = Date.now();
        }

        continue;
      }

const payload = {
  studentId: String(student.id || ''),
  studentNumber: String(student.studentNumber || ''),
  nameCn: String(student.nameCn || student.name || '-'),
  nickname: String(student.nickname || '-'),
  grade: String(student.grade || '-'),
  school: String(student.school || '-'),
  pinyin: String(getDashAttendancePinyin(student) || ''),
  nameEn: String(student.nameEn || student.englishName || ''),
  subject: String(item.subject || ''),
  subjectLevel: String(item.level || ''),
  type: item.type,
  absenceDate,
  originalDay: item.originalDay || '',
  originalTime: item.originalTime || '',
  replacementDate: item.isCC ? item.replacementDate : '',
  replacementTime: item.isCC ? item.replacementTime : '',
  replacementCenterId: item.replacementCenterId, // 🆕
  replacementCenterName: item.replacementCenterName, // 🆕
  classCount: item.classCount, // 🆕

  // ✅ FIX:
  // CC = scheduled replacement class
  // MC / MC_PU = missed class, should show as "missed"
  replacementStatus: item.isCC ? 'scheduled' : 'missed',

  homeworkPickedUp: item.homeworkPickedUp,
  note,
  history: [],
  homeCenterId: String(student.homeCenterId || ''),
  homeCenterName: String(student.homeCenterName || ''),
  isVisiting: isVisitingStudent(student),

  // ✅ Useful so you can distinguish staff-created records
  source: 'staff',

  createdAt: Date.now(),
  createdBy: auth.currentUser?.uid || '',
  updatedAt: Date.now()
};

// ✅ FIX: safer Firebase write
const classChangeRef = ref(db, `centers/${centerId}/classChanges`);
const newRef = push(classChangeRef);

await update(newRef, payload);

classChangesCache.push({
  ...payload,
  id: newRef.key
});

console.log('[CC/MC] Saved class change record:', newRef.key, payload);
    }

    if (Object.keys(updates).length > 0) {
      await update(ref(db, `centers/${centerId}/classChanges`), updates);
    }

    await loadDashboardClassChanges(true);

    if (!isDashModalHidden('dashAttendanceManualModal')) {
      renderExpectedNotArrived();
    }

    hideDashModal('dashAttendanceConfirmModal');

    const studentName =
      student.nameCn ||
      student.name ||
      getDashAttendancePinyin(student) ||
      student.nickname ||
      'student';

    showDashboardToast(t('dashboard.attendance.absenceSaveSuccess', {
      name: studentName
    }));

    setTimeout(() => {
      openDashboardAttendanceManualModal();
    }, 700);
  } catch (err) {
    console.error('Save absence failed:', err);
    showDashboardToast(t('dashboard.attendance.absenceSaveFailed'), true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }
}

function closeAttendanceConfirmModal() {
  hideDashModal('dashAttendanceConfirmModal');
  attendanceSelectedStudent = null;
  if (attendanceLastMethod === 'manual') openDashboardAttendanceManualModal();
}

function getDashAttendanceStatusColor(status) {
  return {
    'On Time': '#10b981',
    'Early': '#f59e0b',
    'Late': '#ef4444',
    'Not Today': '#6b7280'
  }[status] || '#666';
}

function getDashAttendanceStatusDisplay(status) {
  switch (status) {
    case 'On Time': return t('dashboard.attendance.statusOnTime');
    case 'Early': return t('dashboard.attendance.statusEarly');
    case 'Late': return t('dashboard.attendance.late');
    case 'Not Today': return t('dashboard.attendance.notToday');
    default: return status || '';
  }
}

function getDashAttendanceDateWarnings(dateStr) {
    const warnings = [];
    if (!dateStr) return warnings;
    const event = calendarEventsMap[dateStr];
    const nameSuffix = event?.name ? `: ${event.name}` : '';
    if (event?.type === 'public') {
        warnings.push(t('dashboard.dtWarning.publicHoliday', {
            date: dateStr,
            name: nameSuffix
        }));
    }
    if (event?.type === 'center') {
        warnings.push(t('dashboard.dtWarning.centerHoliday', {
            date: dateStr,
            name: nameSuffix
        }));
    }
    const dateObj = new Date(`${dateStr}T00:00:00`);
    if (!isNaN(dateObj.getTime())) {
        const closedDays = getClosedDaysForCenter(centerName);
        if (closedDays.includes(dateObj.getDay())) {
            warnings.push(t('dashboard.dtWarning.closedDay', { date: dateStr }));
        }
    }
    return warnings;
}

// ===============================
// Cross-Center: Load ALL students from ALL centers
// ===============================
async function loadAllStudentsGlobal(force = false) {
    if (allStudentsGlobalLoaded && !force) return allStudentsGlobal;

    try {
        const centersSnap = await get(ref(db, 'centers'));
        allStudentsGlobal = [];
        allStudentsByIdGlobal = new Map();
        allStudentsByNumberGlobal = new Map();
        centerNamesCache = new Map();

        if (centersSnap.exists()) {
            centersSnap.forEach((centerSnap) => {
                const cId = centerSnap.key;
                const centerData = centerSnap.val() || {};
                const centerName = centerData.name || centerData.centerName || cId;
                centerNamesCache.set(cId, centerName);

                const students = centerData.students || {};
                Object.keys(students).forEach((studentId) => {
                    const student = {
                        ...students[studentId],
                        id: studentId,
                        homeCenterId: cId,
                        homeCenterName: centerName
                    };
                    allStudentsGlobal.push(student);
                    allStudentsByIdGlobal.set(String(studentId), student);

                    if (
                        student.studentNumber !== undefined &&
                        student.studentNumber !== null &&
                        String(student.studentNumber).trim() !== ''
                    ) {
                        allStudentsByNumberGlobal.set(String(student.studentNumber), student);
                    }
                });
            });
        }
        allStudentsGlobalLoaded = true;
    } catch (err) {
        console.error('❌ Failed to load all students globally:', err);
    }
    return allStudentsGlobal;
}

// Helper: is this student visiting from another center?
function isVisitingStudent(student) {
    if (!student || !student.homeCenterId) return false;
    return student.homeCenterId !== centerId;
}

async function confirmDashAttendanceDateWarnings() {
  const today = dashAttendanceTodayISO();
  const warnings = getDashAttendanceDateWarnings(today);

  if (warnings.length === 0) return true;

  return confirm(
    `${t('dashboard.attendance.holidayContinue')}\n\n${warnings.join('\n')}`
  );
}

function showDashboardToast(message, isError = false) {
  const toast = document.getElementById('dashboardToast');

  if (!toast) {
    alert(message);
    return;
  }

  toast.textContent = message;
  toast.className = `dashboard-toast${isError ? ' error' : ''}`;

  clearTimeout(toast._timer);

  toast._timer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3500);
}

function showDashModal(id) {
  document.getElementById(id)?.classList.remove('hidden');
}

function hideDashModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function isDashModalHidden(id) {
  const el = document.getElementById(id);
  return !el || el.classList.contains('hidden');
}

function setupDashboardAttendanceModals() {
  // Choice modal
  document.getElementById('closeDashAttendanceChoiceModal')?.addEventListener('click', () => {
    hideDashModal('dashAttendanceChoiceModal');
  });

  document.getElementById('dashAttendanceChoiceModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'dashAttendanceChoiceModal') {
      hideDashModal('dashAttendanceChoiceModal');
    }
  });

  // Manual modal — stop live sync when it closes
  document.getElementById('closeDashAttendanceManualModal')?.addEventListener('click', () => {
    hideDashModal('dashAttendanceManualModal');
    stopExpectedSync();
  });
  document.getElementById('dashAttendanceManualModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'dashAttendanceManualModal') {
      hideDashModal('dashAttendanceManualModal');
      stopExpectedSync();
    }
  });

  // Confirm modal — cancelling returns to the manual modal (and its live list)
  document.getElementById('closeDashAttendanceConfirmModal')?.addEventListener('click', closeAttendanceConfirmModal);
  document.getElementById('dashAttendanceConfirmModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'dashAttendanceConfirmModal') closeAttendanceConfirmModal();
  });
  document.getElementById('dashAttendanceCancelBtn')?.addEventListener('click', closeAttendanceConfirmModal);

  document.getElementById('dashAttendanceConfirmBtn')?.addEventListener('click', async () => {
    if (attendanceConfirmMode === 'absence') {
      await saveDashboardAbsence();
    } else {
      await recordDashboardAttendance();
    }
  });

  // Scan modal
  document.getElementById('closeDashAttendanceScanModal')?.addEventListener('click', async () => {
    await stopDashboardAttendanceScanner();
  });

  document.getElementById('dashAttendanceScanModal')?.addEventListener('click', async (e) => {
    if (e.target.id === 'dashAttendanceScanModal') {
      await stopDashboardAttendanceScanner();
    }
  });

  document.getElementById('dashAttendanceModeAttendanceBtn')?.addEventListener('click', () => {
  setDashAttendanceConfirmMode('attendance');
  });

  document.getElementById('dashAttendanceModeAbsenceBtn')?.addEventListener('click', () => {
    setDashAttendanceConfirmMode('absence');
  });

  document.getElementById('dashAbsenceDateInput')?.addEventListener('change', () => {
    renderAbsenceSubjectRows();
    renderAbsenceExistingRecords();
  });

  // Attendance method options
  document.getElementById('dashAttendanceManualOption')?.addEventListener('click', () => {
    hideDashModal('dashAttendanceChoiceModal');
    openDashboardAttendanceManualModal();
  });

  document.getElementById('dashAttendanceScanOption')?.addEventListener('click', async () => {
    hideDashModal('dashAttendanceChoiceModal');
    await startDashboardAttendanceScanner();
  });

  // Manual search
  const manualSearch = document.getElementById('dashAttendanceManualSearch');

  if (manualSearch) {
    manualSearch.addEventListener('input', handleDashboardAttendanceManualSearch);
    manualSearch.addEventListener('focus', handleDashboardAttendanceManualSearch);
  }

  // Close manual results when clicking outside
  document.addEventListener('click', (event) => {
    const results = document.getElementById('dashAttendanceManualResults');
    const manualModal = document.getElementById('dashAttendanceManualModal');

    if (
      results &&
      manualModal &&
      !manualModal.classList.contains('hidden') &&
      !event.target.closest('#dashAttendanceManualSearch') &&
      !event.target.closest('#dashAttendanceManualResults')
    ) {
      results.classList.add('hidden');
    }
  });

  // Escape handling
  document.addEventListener('keydown', async (e) => {
    if (e.key !== 'Escape') return;
    // Warning modal handles its own Escape inside the Promise
    if (!isDashModalHidden('dashAttendanceWarningModal')) return;
    if (!isDashModalHidden('dashAttendanceScanModal')) {
      await stopDashboardAttendanceScanner();
      return;
    }
    if (!isDashModalHidden('dashAttendanceConfirmModal')) {
      closeAttendanceConfirmModal();
      return;
    }
    hideDashModal('dashAttendanceChoiceModal');
    hideDashModal('dashAttendanceManualModal');
    stopExpectedSync();
  });
}

function showDashAttendanceWarning({
  title = t('dashboard.attendance.warningTitle'),
  message = '',
  items = [],
  proceedText = t('dashboard.attendance.proceed'),
  cancelText = t('dashboard.attendance.cancel')
}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('dashAttendanceWarningModal');
    const titleEl = document.getElementById('dashAttendanceWarningTitle');
    const textEl = document.getElementById('dashAttendanceWarningText');
    const listEl = document.getElementById('dashAttendanceWarningList');
    const proceedBtn = document.getElementById('dashAttendanceWarningProceedBtn');
    const cancelBtn = document.getElementById('dashAttendanceWarningCancelBtn');
    const closeBtn = document.getElementById('closeDashAttendanceWarningModal');

    if (!modal || !proceedBtn || !cancelBtn) {
      const fullMessage = items.length
        ? `${message}\n\n${items.join('\n')}`
        : message;

      resolve(window.confirm(fullMessage));
      return;
    }

    if (titleEl) titleEl.textContent = title;
    if (textEl) textEl.textContent = message;

    if (listEl) {
      listEl.innerHTML = '';

      if (items.length) {
        const ul = document.createElement('ul');
        ul.className = 'duplicate-warning-list';

        items.forEach((item) => {
          const li = document.createElement('li');
          li.textContent = item;
          ul.appendChild(li);
        });

        listEl.appendChild(ul);
      }
    }

    proceedBtn.textContent = proceedText;
    cancelBtn.textContent = cancelText;

    const cleanup = () => {
      hideDashModal('dashAttendanceWarningModal');

      proceedBtn.onclick = null;
      cancelBtn.onclick = null;

      if (closeBtn) closeBtn.onclick = null;

      modal.onclick = null;

      document.removeEventListener('keydown', keyHandler, true);
    };

    const keyHandler = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();

        cleanup();
        resolve(false);
      }
    };

    proceedBtn.onclick = () => {
      cleanup();
      resolve(true);
    };

    cancelBtn.onclick = () => {
      cleanup();
      resolve(false);
    };

    if (closeBtn) {
      closeBtn.onclick = () => {
        cleanup();
        resolve(false);
      };
    }

    modal.onclick = (event) => {
      if (event.target === modal) {
        cleanup();
        resolve(false);
      }
    };

    document.addEventListener('keydown', keyHandler, true);

    showDashModal('dashAttendanceWarningModal');
  });
}

async function openDashboardAttendanceEntry() {
    if (!centerId) {
        alert(t('dashboard.attendance.noCenterSelected'));
        return;
    }
    const canContinue = await confirmDashAttendanceDateWarnings();
    if (!canContinue) return;
    
    // Preload in background (Added loadAllStudentsGlobal)
    loadDashboardAttendanceStudents().catch(console.error);
    loadAllStudentsGlobal().catch(console.error);
    loadDashboardAttendanceRecords().catch(console.error);
    
    showDashModal('dashAttendanceChoiceModal');
}

async function openDashboardAttendanceManualModal() {
  const input = document.getElementById('dashAttendanceManualSearch');
  const results = document.getElementById('dashAttendanceManualResults');
  
  if (input) {
    input.value = '';
    input.placeholder = t('dashboard.attendance.manualPlaceholder');
  }
  if (results) {
    results.innerHTML = '';
    results.classList.add('hidden');
  }
  
  showDashModal('dashAttendanceManualModal');
  
  setTimeout(() => {
    input?.focus();
  }, 100);
  
  try {
    // ✅ Ensure we force reload attendance records
    await Promise.all([
      loadDashboardAttendanceStudents(),
      loadAllStudentsGlobal(),
      loadDashboardAttendanceRecords(true),
      loadDashboardClassChanges(true)
    ]);
  } catch (err) { 
    console.error('Expected list preload failed:', err); 
  }
  
    renderExpectedNotArrived();
    startExpectedRealtimeSync();
    startExpectedTicker();
    startClassChangesRealtimeSync();
}

async function handleDashboardAttendanceManualSearch() {
    const input = document.getElementById('dashAttendanceManualSearch');
    const results = document.getElementById('dashAttendanceManualResults');
    if (!input || !results) return;
    
    const query = dashAttendanceNormalizeText(input.value);
    if (!query) {
        results.innerHTML = '';
        results.classList.add('hidden');
        return;
    }
    
    try {
        // Load both current and global students
        await Promise.all([loadDashboardAttendanceStudents(), loadAllStudentsGlobal()]);
        
        const matches = allStudentsGlobal
            .filter((student) => {
                return hasCurrentDashAttendanceSubjects(student) &&
                       getDashAttendanceSearchText(student).includes(query);
            })
            .slice(0, 20);
            
        renderDashboardAttendanceManualResults(matches);
    } catch (err) {
        console.error('Dashboard attendance manual search failed:', err);
        renderDashboardAttendanceManualResults([]);
    }
}

function renderDashboardAttendanceManualResults(matches) {
    const results = document.getElementById('dashAttendanceManualResults');
    if (!results) return;
    results.innerHTML = '';
    
    if (!matches.length) {
        results.innerHTML = `<div class="dash-attendance-result-empty"> ${dashAttendanceEscapeHtml(t('dashboard.attendance.noMatchingStudents'))} </div>`;
        results.classList.remove('hidden');
        return;
    }
    
    matches.forEach((student) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'dash-attendance-result-item';
        
        const visiting = isVisitingStudent(student);
        if (visiting) item.classList.add('visiting-student');

        const pinyin = getDashAttendancePinyin(student);
        const displayName = student.nameCn || student.name || pinyin || student.nickname || t('dashboard.unknownStudent');
        
        const metaParts = [];
        if (pinyin) metaParts.push(pinyin);
        if (student.nickname) metaParts.push(`${t('dashboard.attendance.nickname')} ${student.nickname}`);
        if (student.studentNumber) metaParts.push(t('dashboard.attendance.noLabel', { number: student.studentNumber }));
        if (student.grade) metaParts.push(t('dashboard.attendance.gradeLabel', { grade: student.grade }));
        if (student.school) metaParts.push(student.school);
        
        // 🏫 Center indicator for visiting students
        if (visiting) {
            metaParts.push(`🏫 ${student.homeCenterName}`);
        }

        item.innerHTML = `
          <span class="dash-attendance-result-name">
            ${dashAttendanceEscapeHtml(displayName)}
          </span>
          <span class="dash-attendance-result-meta">
            ${dashAttendanceEscapeHtml(metaParts.join(' • '))}
          </span>
        `;
        item.addEventListener('click', async () => {
            await selectDashboardAttendanceStudent(student, 'manual');
        });
        results.appendChild(item);
    });
    results.classList.remove('hidden');
}

async function selectDashboardAttendanceStudent(student, method = 'manual') {
  attendanceLastMethod = method;

  hideDashModal('dashAttendanceChoiceModal');
  hideDashModal('dashAttendanceManualModal');
  stopExpectedSync();

  if (!student || !student.id) {
    showDashboardToast(t('dashboard.attendance.studentNotFound'), true);

    if (method === 'qr') {
      dashAttendanceRestartTimer = setTimeout(async () => {
        await startDashboardAttendanceScanner();
      }, 1200);
    }

    return;
  }

  if (!hasCurrentDashAttendanceSubjects(student)) {
    showDashboardToast(t('dashboard.attendance.noActiveSubjects'), true);

    if (method === 'qr') {
      dashAttendanceRestartTimer = setTimeout(async () => {
        await startDashboardAttendanceScanner();
      }, 1600);
    }

    return;
  }

  try {
      await loadDashboardAttendanceRecords(true);   // ✅ always fresh → duplicate warning works

    const existingRecords = getDashAttendanceExistingTodayFromCache(student);

    if (existingRecords.length > 0) {
      const studentDisplayName =
        student.nameCn ||
        student.name ||
        getDashAttendancePinyin(student) ||
        student.nickname ||
        'This student';

      const proceed = await showDashAttendanceWarning({
        title: t('dashboard.attendance.duplicateStudentTitle'),
        message: t('dashboard.attendance.duplicateStudentText', {
          name: studentDisplayName
        }),
        items: existingRecords.map(formatDashAttendanceRecordLabel),
        proceedText: t('dashboard.attendance.proceed'),
        cancelText: t('dashboard.attendance.cancel')
      });

      if (!proceed) {
        if (method === 'qr') {
          dashAttendanceRestartTimer = setTimeout(async () => {
            await startDashboardAttendanceScanner();
          }, 700);
        }

        return;
      }
    }

    attendanceSelectedStudent = student;
    openDashboardAttendanceConfirmModal(existingRecords);
  } catch (err) {
    console.error('Dashboard attendance selection failed:', err);
    showDashboardToast(err.message || t('dashboard.attendance.error'), true);

    if (method === 'qr') {
      dashAttendanceRestartTimer = setTimeout(async () => {
        await startDashboardAttendanceScanner();
      }, 1200);
    }
  }
}

function openDashboardAttendanceConfirmModal(existingRecords = []) {
  renderDashboardAttendanceConfirm(existingRecords);
  renderDashboardAbsencePane();
  setDashAttendanceConfirmMode('attendance');
  showDashModal('dashAttendanceConfirmModal');
}

function renderDashboardAttendanceConfirm(existingRecords = []) {
  const infoDiv = document.getElementById('dashAttendanceStudentInfo');
  const subDiv = document.getElementById('dashAttendanceSubjectCheckboxes');
  const confirmBtn = document.getElementById('dashAttendanceConfirmBtn');

  if (!infoDiv || !subDiv || !confirmBtn) return;

  const student = attendanceSelectedStudent;

  if (!student) {
    infoDiv.innerHTML = `<span style="color:#dc3545;">❌ ${dashAttendanceEscapeHtml(t('dashboard.attendance.noStudentSelected'))}</span>`;
    subDiv.innerHTML = '';
    confirmBtn.style.display = 'none';
    return;
  }

  const currentSubjects = getDashAttendanceCurrentSubjects(student);

  if (!currentSubjects.length) {
    infoDiv.innerHTML = `
      <span style="color:#dc3545;">
        ❌ ${dashAttendanceEscapeHtml(t('dashboard.attendance.noActiveSubjects'))}
      </span>
    `;
    subDiv.innerHTML = '';
    confirmBtn.style.display = 'none';
    return;
  }

  const now = new Date();

  const dayNames = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday'
  ];

  const todayDay = dayNames[now.getDay()];
  const pinyin = getDashAttendancePinyin(student);

  const existingSubjects = new Set(
    existingRecords
      .map((record) => dashAttendanceNormalizeText(record.subject))
      .filter(Boolean)
  );

  const existingSubjectsText = existingRecords
    .map((record) => record.subject)
    .filter(Boolean)
    .join(', ');

  const existingWarningHtml = existingRecords.length > 0
    ? `
      <div style="margin-top:0.5rem; color:#b45309; font-size:0.8rem; font-weight:700;">
        ⚠️ ${dashAttendanceEscapeHtml(t('dashboard.attendance.alreadyRecordedPrefix'))} ${dashAttendanceEscapeHtml(existingSubjectsText)}
      </div>
    `
    : '';

    const visiting = isVisitingStudent(student);
    const visitingBanner = visiting
        ? `<div style="background:#fef3c7; color:#92400e; padding:0.55rem 0.75rem; border-radius:6px; margin-bottom:0.75rem; font-size:0.85rem; font-weight:600; border:1px solid #fcd34d;">
             🏫 ${dashAttendanceEscapeHtml(t('dashboard.attendance.visitingFrom'))} <strong>${dashAttendanceEscapeHtml(student.homeCenterName)}</strong>
           </div>`
        : '';

    infoDiv.innerHTML = `
        ${visitingBanner}
        <div style="background:#f8fafc; padding:0.75rem; border-radius:10px; border:1px solid #e2e8f0;">
            <h3 style="margin:0 0 0.3rem; font-size:1.1rem; font-weight:800;">
                ${dashAttendanceEscapeHtml(student.nameCn || student.name || pinyin || 'N/A')}
            </h3>
            <div style="display:flex; flex-wrap:wrap; gap:0.25rem 0.75rem; font-size:0.85rem; color:#475569;">
                <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.pinyin'))}</strong> ${dashAttendanceEscapeHtml(pinyin || '-')}</span>
                <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.nickname'))}</strong> ${dashAttendanceEscapeHtml(student.nickname || '-')}</span>
                <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.grade'))}</strong> ${dashAttendanceEscapeHtml(student.grade || '-')}</span>
                <span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.school'))}</strong> ${dashAttendanceEscapeHtml(student.school || '-')}</span>
                ${visiting ? `<span><strong>${dashAttendanceEscapeHtml(t('dashboard.attendance.homeCenter'))}</strong> ${dashAttendanceEscapeHtml(student.homeCenterName)}</span>` : ''}
            </div>
            ${existingWarningHtml}
        </div>
    `;

  let html = '';

  currentSubjects.forEach((subject, index) => {
    const slots = Array.isArray(subject.timeslots) ? subject.timeslots : [];

    const fullSchedule = slots.length > 0
      ? slots.map((slot) => {
          return `${String(slot.day || '').substring(0, 3)} ${slot.time || '--:--'}`;
        }).join(', ')
      : t('dashboard.attendance.noSchedule');

    const todaySlot = slots.find((slot) => {
      return expectedNormalizeWeekday(slot.day) === todayDay;
    });

    const todayTime = todaySlot?.time || 'N/A';
    const status = calculateDashAttendanceStatus(todayTime, now);
    const color = getDashAttendanceStatusColor(status);

    const subjectKey = dashAttendanceNormalizeText(subject.name);
    const alreadyRecorded = existingSubjects.has(subjectKey);

    const alreadyBadge = alreadyRecorded
      ? `<span class="dash-attendance-already">${t('dashboard.attendance.alreadyRecordedBadge')}</span>`
      : '';

    const isLast = index === currentSubjects.length - 1;

    html += `
      <label class="dash-attendance-subject-label" style="border-bottom:${isLast ? 'none' : '1px solid #f1f5f9'};">
        <input
          type="checkbox"
          class="att-subject-check"
          value="${dashAttendanceEscapeHtml(subject.name.trim())}"
          data-status="${dashAttendanceEscapeHtml(status)}"
          data-scheduled="${dashAttendanceEscapeHtml(fullSchedule)}"
          data-already-recorded="${alreadyRecorded ? 'true' : 'false'}"
          ${alreadyRecorded ? '' : 'checked'}
        >

        <div class="dash-attendance-subject-body">
          <div class="dash-attendance-subject-name">
            ${dashAttendanceEscapeHtml(subject.name)}
            <span class="dash-attendance-subject-level">
              (${dashAttendanceEscapeHtml(subject.currentLevel || subject.startLevel || '?')})
            </span>
            ${alreadyBadge}
          </div>

          <div class="dash-attendance-subject-meta">
            🕒 ${dashAttendanceEscapeHtml(fullSchedule)}<br>
            ${t('dashboard.attendance.today')}: ${dashAttendanceEscapeHtml(todayDay)} ${dashAttendanceEscapeHtml(todayTime)} |
            ${t('dashboard.attendance.status')}:
            <span style="color:${color}; font-weight:700;">
              ${dashAttendanceEscapeHtml(getDashAttendanceStatusDisplay(status))}
            </span>
          </div>
        </div>
      </label>
    `;
  });

  subDiv.innerHTML = html;

  confirmBtn.disabled = false;
  confirmBtn.style.display = 'inline-flex';
  confirmBtn.textContent = t('dashboard.attendance.confirm');
}

async function recordDashboardAttendance() {
  const checks = document.querySelectorAll('#dashAttendanceSubjectCheckboxes .att-subject-check:checked');

  if (!attendanceSelectedStudent) {
    showDashboardToast(t('dashboard.attendance.noStudentSelected'), true);
    return;
  }

  if (checks.length === 0) {
    showDashboardToast(t('dashboard.attendance.selectSubject'), true);
    return;
  }

  const alreadyRecordedSelected = Array.from(checks)
    .filter((checkbox) => checkbox.dataset.alreadyRecorded === 'true')
    .map((checkbox) => checkbox.value);

  if (alreadyRecordedSelected.length > 0) {
    const proceed = await showDashAttendanceWarning({
      title: t('dashboard.attendance.duplicateSubjectTitle'),
      message: t('dashboard.attendance.duplicateSubjectText'),
      items: alreadyRecordedSelected,
      proceedText: t('dashboard.attendance.proceed'),
      cancelText: t('dashboard.attendance.cancel')
    });

    if (!proceed) return;
  }

  const btn = document.getElementById('dashAttendanceConfirmBtn');
  const originalText = btn?.textContent || 'Confirm';

  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ ${t('common.saving')}`;
  }

  const now = new Date();
  const dateStr = dashAttendanceTodayISO();
  const checkInTime = now.toISOString();

  try {
    const attendanceRef = ref(db, `centers/${centerId}/attendance`);

    const classChangeUpdates = {};

    const saves = Array.from(checks).map(async (checkbox) => {
      const scheduledCC = classChangesCache.find((cc) => {
        return cc &&
          cc.replacementStatus === 'scheduled' &&
          cc.replacementDate === dateStr &&
          String(cc.studentId || '') === String(attendanceSelectedStudent.id || '') &&
          dashAttendanceNormalizeText(cc.subject) === dashAttendanceNormalizeText(checkbox.value);
      });

      const payload = {
      studentId: String(attendanceSelectedStudent.id || ''),
      studentNumber: String(attendanceSelectedStudent.studentNumber || ''),
      nameCn: String(attendanceSelectedStudent.nameCn || attendanceSelectedStudent.name || '-'),
      nickname: String(attendanceSelectedStudent.nickname || '-'),
      grade: String(attendanceSelectedStudent.grade || '-'),
      school: String(attendanceSelectedStudent.school || '-'),
      pinyin: String(getDashAttendancePinyin(attendanceSelectedStudent) || ''),
      nameEn: String(attendanceSelectedStudent.nameEn || attendanceSelectedStudent.englishName || ''),
      subject: String(checkbox.value.trim()),
      scheduledTime: String(checkbox.dataset.scheduled || t('dashboard.attendance.noSchedule')),
      checkInTime: String(checkInTime),
      date: String(dateStr),
      status: String(checkbox.dataset.status || ''),
      // ✅ NEW: cross-center tracking
      homeCenterId: String(attendanceSelectedStudent.homeCenterId || ''),
      homeCenterName: String(attendanceSelectedStudent.homeCenterName || ''),
      isVisiting: isVisitingStudent(attendanceSelectedStudent),
      fromClassChange: scheduledCC ? true : false,
      classChangeId: scheduledCC ? scheduledCC.id : '',
      timestamp: serverTimestamp()
    };

      const newRef = push(attendanceRef, payload);
      await newRef;

      attendanceRecordsCache.push({
        ...payload,
        id: newRef.key
      });

      if (scheduledCC) {
        classChangeUpdates[`${scheduledCC.id}/replacementStatus`] = 'completed';
        classChangeUpdates[`${scheduledCC.id}/completedAt`] = new Date().toISOString();
        classChangeUpdates[`${scheduledCC.id}/updatedAt`] = new Date().toISOString();
      }

    });

    await Promise.all(saves);
    
    if (Object.keys(classChangeUpdates).length > 0) {
      await update(ref(db, `centers/${centerId}/classChanges`), classChangeUpdates);
      await loadDashboardClassChanges(true);
    }
    
    // ✅ INSTANT UPDATE: The records are already in the cache via the .push() above.
    if (!isDashModalHidden('dashAttendanceManualModal')) {
      renderExpectedNotArrived();
    }

    hideDashModal('dashAttendanceConfirmModal');
    
    // ✅ BACKGROUND SYNC (0.5s load): Give Firebase server time to propagate the write, 
    // then force a fresh pull just in case the server data differs from the local push.
    setTimeout(async () => {
      try {
        await loadDashboardAttendanceRecords(true);
        if (!isDashModalHidden('dashAttendanceManualModal')) {
          renderExpectedNotArrived();
        }
      } catch (e) { 
        console.warn('Background attendance sync failed:', e); 
      }
    }, 500);

    const studentName =
      attendanceSelectedStudent.nameCn ||
      attendanceSelectedStudent.name ||
      getDashAttendancePinyin(attendanceSelectedStudent) ||
      attendanceSelectedStudent.nickname ||
      'student';

    showDashboardToast(t('dashboard.attendance.saveSuccess', {
      name: studentName
    }));

    const method = attendanceLastMethod;
    attendanceSelectedStudent = null;

    if (method === 'qr') {
      dashAttendanceRestartTimer = setTimeout(async () => {
        await startDashboardAttendanceScanner();
      }, 700);
    } else {
      setTimeout(() => {
        openDashboardAttendanceManualModal();
      }, 700);
    }
  } catch (err) {
    console.error('Dashboard attendance save failed:', err);
    showDashboardToast(t('dashboard.attendance.saveFailed'), true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }
}

async function cleanupDashboardAttendanceScanner() {
  if (dashAttendanceRestartTimer) {
    clearTimeout(dashAttendanceRestartTimer);
    dashAttendanceRestartTimer = null;
  }

  if (attendanceHtml5QrCode) {
    try {
      await attendanceHtml5QrCode.stop();
    } catch (err) {
      console.warn('Dashboard attendance scanner stop warning:', err);
    }

    try {
      attendanceHtml5QrCode.clear();
    } catch (err) {
      console.warn('Dashboard attendance scanner clear warning:', err);
    }

    attendanceHtml5QrCode = null;
  }

  const readerDiv = document.getElementById('dashAttendanceQrReader');
  if (readerDiv) {
    readerDiv.innerHTML = '';
  }
}

async function stopDashboardAttendanceScanner() {
  await cleanupDashboardAttendanceScanner();
  hideDashModal('dashAttendanceScanModal');
}

function findDashboardAttendanceStudentByScan(scannedValue) {
    let value = String(scannedValue || '').trim();
    if (!value) return null;
    
    try {
        const url = new URL(value);
        const possible =
            url.searchParams.get('studentNumber') ||
            url.searchParams.get('student') ||
            url.searchParams.get('id') ||
            url.searchParams.get('qr') ||
            url.searchParams.get('qrCode');
        if (possible) value = possible.trim();
    } catch {
        // Not a URL, use raw value
    }
    
    // Current center first (fast path)
    if (attendanceStudentById.has(value)) return attendanceStudentById.get(value);
    if (attendanceStudentByNumber.has(value)) return attendanceStudentByNumber.get(value);
    if (attendanceStudentByQr.has(value)) return attendanceStudentByQr.get(value);
    
    // Global (all centers)
    if (allStudentsByIdGlobal.has(value)) return allStudentsByIdGlobal.get(value);
    if (allStudentsByNumberGlobal.has(value)) return allStudentsByNumberGlobal.get(value);
    
    return allStudentsGlobal.find((student) => {
        return (
            String(student.id || '') === value ||
            String(student.studentNumber || '') === value ||
            String(student.qrCode || '') === value
        );
    }) || null;
}

async function startDashboardAttendanceScanner() {
  const modal = document.getElementById('dashAttendanceScanModal');
  const status = document.getElementById('dashAttendanceScanStatus');
  const readerDiv = document.getElementById('dashAttendanceQrReader');

  if (!modal || !status || !readerDiv) {
    console.error('Missing dashboard attendance scanner elements.');
    return;
  }

  if (typeof Html5Qrcode === 'undefined') {
    showDashModal('dashAttendanceScanModal');
    status.textContent = t('dashboard.attendance.libraryMissing');
    return;
  }

  await cleanupDashboardAttendanceScanner();

  showDashModal('dashAttendanceScanModal');
  status.textContent = t('dashboard.attendance.cameraStarting');

  try {
    attendanceHtml5QrCode = new Html5Qrcode('dashAttendanceQrReader');

    await attendanceHtml5QrCode.start(
      { facingMode: 'environment' },
      {
        fps: 10,
        qrbox: {
          width: 250,
          height: 250
        },
        aspectRatio: 1.0
      },
      // Inside the scanner success callback (decodedText):
      async (decodedText) => {
          const cleanValue = decodedText.trim();
          await cleanupDashboardAttendanceScanner();
          hideDashModal('dashAttendanceScanModal');
          try {
              let student = findDashboardAttendanceStudentByScan(cleanValue);
              
              // Fallback: force reload both lists if not found initially
              if (!student) {
                  await Promise.all([loadDashboardAttendanceStudents(true), loadAllStudentsGlobal(true)]);
                  student = findDashboardAttendanceStudentByScan(cleanValue);
              }
              
              if (!student) {
                  throw new Error(t('dashboard.attendance.studentNotFound'));
          }
              await selectDashboardAttendanceStudent(student, 'qr');
          } catch (err) {
              console.error('Dashboard attendance scan processing failed:', err);
              showDashboardToast(err.message || t('dashboard.attendance.scanError'), true);
              dashAttendanceRestartTimer = setTimeout(async () => {
                  await startDashboardAttendanceScanner();
              }, 1200);
          }
      },
      () => {
        // Ignore QR decode frame errors
      }
    );

    status.textContent = t('dashboard.attendance.cameraReady');
  } catch (err) {
    console.error('Dashboard attendance scanner init failed:', err);

    let message = err.message || String(err);

    if (err.name === 'NotAllowedError') {
      message = t('dashboard.attendance.cameraDenied');
    } else if (err.name === 'NotFoundError') {
      message = t('dashboard.attendance.cameraNotFound');
    } else if (err.name === 'NotReadableError') {
      message = t('dashboard.attendance.cameraInUse');
    }

    status.textContent = t('dashboard.attendance.cameraError', {
      message
    });

    attendanceHtml5QrCode = null;
  }
}
// ============================================
// 📣 LOG FOLLOW-UP MODAL LOGIC
// ============================================
let fuSelectedStudents = [];
let fuTeachers = [];
let fuTeachersLoaded = false;

async function loadTeachersForFU() {
  if (fuTeachersLoaded) return;
  try {
    const empSnap = await get(ref(db, 'employees'));
    if (empSnap.exists()) {
      empSnap.forEach(child => {
        const e = child.val();
        if (!e.isDisabled) {
          fuTeachers.push({
            uid: child.key,
            name: String(e.displayName || '').trim() || e.englishName || e.chineseName || 'Unknown'
          });
        }
      });
      fuTeachers.sort((a, b) => a.name.localeCompare(b.name));
    }
    fuTeachersLoaded = true;
  } catch (err) {
    console.error('Error loading teachers:', err);
  }
}

async function openLogFollowUpModal() {
  const modal = document.getElementById('logFollowUpModal');
  if (!modal) return;

  fuSelectedStudents = [];
  const searchInput = document.getElementById('fuStudentSearch');
  const dropdown = document.getElementById('fuStudentDropdown');
  const selectedWrap = document.getElementById('fuSelectedStudents');
  const formArea = document.getElementById('fuFormArea');

  searchInput.value = '';
  dropdown.innerHTML = '';
  dropdown.style.display = 'none';
  selectedWrap.innerHTML = '';
  formArea.style.display = 'none';

  document.getElementById('fuTypeMessage').checked = true;
  toggleFuModalFields();
  document.getElementById('fuMsgEn').value = '';
  document.getElementById('fuMsgZh').value = '';
  document.getElementById('fuCallNotes').value = '';
  document.getElementById('fuSolution').value = '';

  const today = new Date().toISOString().split('T')[0];
  document.getElementById('fuDateCreated').value = today;
  document.getElementById('fuCallDate').value = today;

  await loadAllStudentsGlobal();
  await loadTeachersForFU();

  const teacherSelect = document.getElementById('fuTeacherSelect');
  teacherSelect.innerHTML = `<option value="">${dashAttendanceEscapeHtml(t('dashboard.followUp.selectTeacher'))}</option>` +
    fuTeachers.map(t => `<option value="${t.uid}">${t.name}</option>`).join('');

  const storedUser = sessionStorage.getItem('kumonUser');
  if (storedUser) {
    try {
      const user = JSON.parse(storedUser);
      const match = fuTeachers.find(t => t.uid === user.uid || t.name === user.name);
      if (match) teacherSelect.value = match.uid;
    } catch (e) {}
  }

  modal.classList.remove('hidden');
}

function toggleFuModalFields() {
  const isMsg = document.getElementById('fuTypeMessage').checked;
  const msgFields = document.getElementById('fuMessageFields');
  const callFields = document.getElementById('fuCallFields');
  if (msgFields) msgFields.style.display = isMsg ? 'block' : 'none';
  if (callFields) callFields.style.display = isMsg ? 'none' : 'block';
}

function setupFuStudentSearch() {
  const input = document.getElementById('fuStudentSearch');
  const dropdown = document.getElementById('fuStudentDropdown');

  input.addEventListener('input', () => {
    const term = input.value.toLowerCase().trim();
    if (!term) {
      dropdown.style.display = 'none';
      return;
    }

    const selectedIds = new Set(fuSelectedStudents.map(s => s.id));
    const matches = allStudentsGlobal.filter(s => {
      if (selectedIds.has(s.id)) return false;
      const hay = [s.nameCn, s.namePinyin, s.nickname, s.studentNumber, s.school, s.nameEn, s.englishName].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(term);
    }).slice(0, 20);

    if (matches.length === 0) {
      dropdown.innerHTML = `<li style="padding:0.75rem; color:#999; text-align:center;">${t('dashboard.noStudentsFound')}</li>`;
    } else {
      dropdown.innerHTML = matches.map(s => {
        const name = s.nameCn || s.namePinyin || s.nickname || 'Unknown';
        const pinyin = s.namePinyin ? `(${s.namePinyin})` : '';
        return `<li data-id="${s.id}" style="padding:0.75rem; cursor:pointer; border-bottom:1px solid #f1f5f9;">
          <div style="font-weight:600;">${name} ${pinyin}</div>
          <div style="font-size:0.8rem; color:#666;">${t('dashboard.gradeNo', { grade: s.grade || '-', number: s.studentNumber || '-' })} | ${s.homeCenterName || ''}</div>
        </li>`;
      }).join('');
    }
    dropdown.style.display = 'block';
  });

  dropdown.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li || !li.dataset.id) return;
    const student = allStudentsGlobal.find(s => s.id === li.dataset.id);
    if (student) {
      fuSelectedStudents.push(student);
      renderFuSelectedStudents();
      input.value = '';
      dropdown.innerHTML = '';
      dropdown.style.display = 'none';
    }
  });

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.style.display = 'none';
    }
  });
}

function renderFuSelectedStudents() {
  const container = document.getElementById('fuSelectedStudents');
  const formArea = document.getElementById('fuFormArea');

  if (fuSelectedStudents.length === 0) {
    container.innerHTML = '';
    formArea.style.display = 'none';
    return;
  }

  formArea.style.display = 'block';
  container.innerHTML = fuSelectedStudents.map(s => {
    const name = s.nameCn || s.namePinyin || s.nickname || 'Unknown';
    return `<div style="background:#e3f2fd; color:#1565c0; padding:0.4rem 0.8rem; border-radius:16px; display:flex; align-items:center; gap:0.5rem; font-weight:600;">
      ${name} (${t('dashboard.gradeNo', { grade: s.grade || '-', number: s.studentNumber || '-' })})
      <button type="button" data-remove-id="${s.id}" style="background:none; border:none; color:#1565c0; cursor:pointer; font-size:1.2rem; line-height:1;">×</button>
    </div>`;
  }).join('');

  container.querySelectorAll('[data-remove-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      fuSelectedStudents = fuSelectedStudents.filter(s => s.id !== btn.dataset.removeId);
      renderFuSelectedStudents();
    });
  });

  renderFuSubjectChips();
}

function getSubjectsForLogging(student) {
  const subjects = Array.isArray(student.subjects) ? student.subjects : Object.values(student.subjects || {});
  return subjects.filter(sub => sub && sub.name && ['current', 'pause', 'inquiry'].includes(String(sub.status || '').toLowerCase()));
}

function renderFuSubjectChips() {
  const container = document.getElementById('fuSubjectChips');
  const counts = {};
  
  fuSelectedStudents.forEach(s => {
    getSubjectsForLogging(s).forEach(sub => {
      counts[sub.name] = (counts[sub.name] || 0) + 1;
    });
  });
  
  const names = Object.keys(counts);
  if (names.length === 0) {
    container.innerHTML = `<span style="color:#999;">${t('dashboard.noActiveSubjects')}</span>`;
    return;
  }
  
  container.innerHTML = names.map(n => `
    <label style="display:inline-flex; align-items:center; gap:0.3rem; cursor:pointer; background:#f1f5f9; padding:0.4rem 0.8rem; border-radius:16px; font-size:0.9rem;">
      <input type="checkbox" class="fu-subject-check" value="${n}" checked>
      ${n} (${counts[n]})
    </label>
  `).join('');
}

async function saveFuModal() {
  if (fuSelectedStudents.length === 0) {
    alert(t('dashboard.schedulePO.selectStudent'));
    return;
  }
  
  const selectedSubjects = Array.from(document.querySelectorAll('.fu-subject-check:checked')).map(cb => cb.value);
  if (selectedSubjects.length === 0) {
    alert(t('dashboard.followUp.selectSubject'));
    return;
  }
  
  const isMsg = document.getElementById('fuTypeMessage').checked;
  const type = isMsg ? 'message' : 'call';
  
  let dateSent = '', month = '', sent = false;
  if (type === 'call') {
    dateSent = document.getElementById('fuCallDate').value;
    if (!dateSent) return alert(t('dashboard.followUp.selectCallDate'));
    const callNotes = document.getElementById('fuCallNotes').value.trim();
    if (!callNotes) return alert(t('dashboard.followUp.enterCallNotes'));
    month = dateSent.slice(0, 7);
    sent = true;
  } else {
    const msgEn = document.getElementById('fuMsgEn').value.trim();
    const msgZh = document.getElementById('fuMsgZh').value.trim();
    if (!msgEn && !msgZh) return alert(t('dashboard.followUp.enterMessage'));
    sent = false;
    month = '';
    dateSent = '';
  }
  
  const teacherUid = document.getElementById('fuTeacherSelect').value;
  const teacherName = teacherUid ? (fuTeachers.find(t => t.uid === teacherUid)?.name || 'Unknown') : 'Unknown';
  
  const btn = document.getElementById('fuSaveBtn');
  btn.disabled = true;
  btn.textContent = t('common.saving');
  
  const now = new Date().toISOString();
  const jobs = [];
  
  fuSelectedStudents.forEach(student => {
    const cid = student.homeCenterId || centerId;
    const cname = student.homeCenterName || centerName;
    
    getSubjectsForLogging(student).forEach(sub => {
      if (!selectedSubjects.includes(sub.name)) return;
      
      const timeslots = Array.isArray(sub.timeslots) ? sub.timeslots : Object.values(sub.timeslots || {});
      const schedule = timeslots.filter(t => t && (t.day || t.time)).map(t => `${String(t.day || '').slice(0, 3)} ${t.time || ''}`.trim()).join(', ');
      
      const assignedTeachers = student.assignedTeachers?.[sub.name];
      const assignedTeacher = Array.isArray(assignedTeachers) ? assignedTeachers.map(uid => fuTeachers.find(t => t.uid === uid)?.name || '').filter(Boolean).join(', ') : '';
      
      jobs.push(push(ref(db, `centers/${cid}/followUps`), {
        studentId: student.id,
        studentNumber: student.studentNumber || '',
        nameCn: student.nameCn || '',
        namePinyin: student.namePinyin || '',
        nickname: student.nickname || '',
        grade: student.grade || '',
        school: student.school || '',
        centerId: cid,
        centerName: cname,
        subject: sub.name,
        level: sub.currentLevel || sub.startLevel || '',
        startWS: sub.startWS ?? '',
        enrolDate: sub.enrolDate || '',
        schedule: schedule,
        assignedTeacher: assignedTeacher,
        teacherUid: teacherUid,
        teacherName: teacherName,
        type: type,
        sent: sent,
        messageType: type === 'message' ? (document.getElementById('fuMessageType').value || '') : '',
        messageEn: type === 'message' ? (document.getElementById('fuMsgEn').value || '').trim() : '',
        messageZh: type === 'message' ? (document.getElementById('fuMsgZh').value || '').trim() : '',
        callNotes: type === 'call' ? (document.getElementById('fuCallNotes').value || '').trim() : '',
        solution: type === 'call' ? (document.getElementById('fuSolution').value || '').trim() : '',
        dateCreated: type === 'message' ? (document.getElementById('fuDateCreated').value || '') : '',
        dateSent: dateSent,
        month: month,
        createdBy: auth.currentUser?.uid || '',
        createdAt: now,
        updatedAt: now
      }));
    });
  });
  
  try {
    await Promise.all(jobs);
    showDashboardToast(t('dashboard.followUp.savedCount', { count: jobs.length }));
    document.getElementById('logFollowUpModal').classList.add('hidden');
  } catch (err) {
    console.error('Error saving follow-ups:', err);
    showDashboardToast(t('dashboard.followUp.saveFailed'), true);
  } finally {
    btn.disabled = false;
    btn.textContent = t('dashboard.followUp.save');
  }
}

function setupLogFollowUpModalListeners() {
  const modal = document.getElementById('logFollowUpModal');
  const closeBtn = document.getElementById('closeLogFollowUpModal');
  if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (modal) modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
  
  document.getElementById('fuTypeMessage')?.addEventListener('change', toggleFuModalFields);
  document.getElementById('fuTypeCall')?.addEventListener('change', toggleFuModalFields);
  document.getElementById('fuSaveBtn')?.addEventListener('click', saveFuModal);
  
  setupFuStudentSearch();
}
// ============================================
// 🗓️ CALENDAR ENHANCEMENTS (additive layer)
// - Skeleton loading with reserved height (zero layout shift)
// - Live stats bar for the two viewed months + Today chip
// - Month/year picker on the month titles
// - Keyboard (← → T R) and swipe navigation
// - Direction-aware month transitions
// NOTE: Only ADDS behavior. Existing IDs, handlers, data maps,
// and rendering logic are untouched.
// ============================================

let calShellReady = false;
let calPickerOpen = false;
let calPickerYear = null;
let calPickerEls = null;
let calPickerAnchor = null;
let calEnhLastView = null;

function calEnhT(key, fallback, vars) {
  try {
    const out = t(key, vars);
    return (out && out !== key) ? out : fallback;
  } catch { return fallback; }
}

function calMonthNames() {
  const m = t('dashboard.months', { returnObjects: true });
  return (Array.isArray(m) && m.length === 12) ? m :
    ['January','February','March','April','May','June','July','August','September','October','November','December'];
}

function calTodayLocalISO() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

function calEnhViewedMonths() {
  return [
    { y: viewYear, m: viewMonth },
    viewMonth === 11 ? { y: viewYear + 1, m: 0 } : { y: viewYear, m: viewMonth + 1 }
  ];
}

function calEnhDateInView(dateStr) {
  if (!dateStr) return false;
  return calEnhViewedMonths().some(({ y, m }) =>
    dateStr.startsWith(`${y}-${String(m + 1).padStart(2, '0')}-`)
  );
}

function calEnhModalOpen() {
  return !!document.querySelector('.modal-overlay:not(.hidden)');
}

// --------------------------------------------
// Skeleton shell (runs before any data fetch)
// --------------------------------------------
function buildCalendarSkeleton(container) {
  container.innerHTML = '';
  ['sun','mon','tue','wed','thu','fri','sat'].forEach(k => {
    const h = document.createElement('div');
    h.className = 'calendar-day-header';
    h.textContent = calEnhT('dashboard.days.' + k, k);
    container.appendChild(h);
  });
  for (let i = 0; i < 42; i++) {
    const c = document.createElement('div');
    c.className = 'cal-skeleton-cell';
    container.appendChild(c);
  }
}

function initCalendarShell() {
  if (calShellReady) return;
  const section = document.querySelector('.calendar-section');
  const cur = document.getElementById('calendarCurrent');
  const next = document.getElementById('calendarNext');
  if (!section || !cur || !next) return;
  calShellReady = true;

  section.classList.add('is-loading');
  section.setAttribute('aria-busy', 'true');

  // Show real month titles immediately
  const names = calMonthNames();
  const nm = viewMonth === 11 ? 0 : viewMonth + 1;
  const ny = viewMonth === 11 ? viewYear + 1 : viewYear;
  const curTitle = document.getElementById('currentMonthTitle');
  const nextTitle = document.getElementById('nextMonthTitle');
  if (curTitle) curTitle.textContent = `${names[viewMonth]} ${viewYear}`;
  if (nextTitle) nextTitle.textContent = `${names[nm]} ${ny}`;

  buildCalendarSkeleton(cur);
  buildCalendarSkeleton(next);

  // Stats bar (skeleton chips reserve its height too)
  const wrapper = section.querySelector('.calendar-wrapper');
  if (wrapper && !document.getElementById('calStatsBar')) {
    wrapper.insertAdjacentElement('beforebegin', buildCalendarStatsBar());
  }

  enhanceCalendarMonthTitles();
  enhanceCalendarNavHints();
  bindCalendarKeyboard();
  bindCalendarSwipe();

  // Safety net: if data never arrives, still show a real (empty) calendar
  setTimeout(() => {
    if (section.classList.contains('is-loading')) {
      try { renderDualCalendar(); } catch (e) { console.warn('Calendar fallback render:', e); }
    }
  }, 15000);

  // No center selected → nothing will load; render empty calendar now
  if (!centerId) {
    try { renderDualCalendar(); } catch (e) {}
  }
}

// --------------------------------------------
// Live stats bar
// --------------------------------------------
const CAL_STAT_DEFS = [
  { key: 'po', color: '#1565c0', label: ['dashboard.calendarStats.po', 'PO'],
    tip: ['dashboard.calendarStats.poTip', 'Parent orientations in the two months shown'] },
  { key: 'dt', color: '#e65100', label: ['dashboard.calendarStats.dt', 'DT'],
    tip: ['dashboard.calendarStats.dtTip', 'Diagnostic tests in the two months shown'] },
  { key: 'ch', color: '#2e7d32', label: ['dashboard.calendarStats.centerHoliday', 'Center hol.'],
    tip: ['dashboard.calendarStats.centerHolidayTip', 'Center holidays in the two months shown'] },
  { key: 'ph', color: '#c62828', label: ['dashboard.calendarStats.publicHoliday', 'Public hol.'],
    tip: ['dashboard.calendarStats.publicHolidayTip', 'Public holidays in the two months shown'] },
  { key: 'ot', color: '#f472b6', label: ['dashboard.calendarStats.other', 'Other'],
    tip: ['dashboard.calendarStats.otherTip', 'Other events in the two months shown'] }
];

function buildCalendarStatsBar() {
  const bar = document.createElement('div');
  bar.className = 'cal-stats-bar';
  bar.id = 'calStatsBar';
  bar.setAttribute('aria-live', 'polite');
  CAL_STAT_DEFS.forEach(def => {
    const chip = document.createElement('div');
    chip.className = 'cal-stat-chip is-skeleton';
    chip.dataset.stat = def.key;
    chip.innerHTML = '<span class="cal-stat-skel"></span>';
    bar.appendChild(chip);
  });
  const today = document.createElement('button');
  today.type = 'button';
  today.className = 'cal-stat-chip cal-today-chip is-skeleton';
  today.id = 'calTodayChip';
  today.innerHTML = '<span class="cal-stat-skel"></span>';
  today.addEventListener('click', () => document.getElementById('calTodayBtn')?.click());
  bar.appendChild(today);
  return bar;
}

function computeCalendarStats() {
  let po = 0, dt = 0, ch = 0, ph = 0, ot = 0;
  Object.entries(poDataMap).forEach(([d, list]) => {
    if (calEnhDateInView(d)) po += (list || []).length;
  });
  Object.entries(dtDataMap).forEach(([d, list]) => {
    if (calEnhDateInView(d)) dt += (list || []).length;
  });
  Object.entries(calendarEventsMap).forEach(([d, ev]) => {
    if (!calEnhDateInView(d) || !ev) return;
    if (ev.type === 'center') ch++;
    if (ev.type === 'public') ph++;
    ot += getOtherEventsFromCalendarEvent(ev).length;
  });
  return { po, dt, ch, ph, ot };
}

function updateCalendarStats() {
  const bar = document.getElementById('calStatsBar');
  if (!bar) return;
  const stats = computeCalendarStats();

  CAL_STAT_DEFS.forEach(def => {
    const chip = bar.querySelector(`[data-stat="${def.key}"]`);
    if (!chip) return;
    if (chip.classList.contains('is-skeleton')) {
      chip.classList.remove('is-skeleton');
      chip.innerHTML = '';
      const dot = document.createElement('span');
      dot.className = 'cal-stat-dot';
      dot.style.background = def.color;
      const count = document.createElement('span');
      count.className = 'cal-stat-count';
      const lbl = document.createElement('span');
      lbl.className = 'cal-stat-label';
      chip.append(dot, count, lbl);
    }
    const countEl = chip.querySelector('.cal-stat-count');
    const val = String(stats[def.key]);
    if (countEl.textContent !== val) {
      countEl.textContent = val;
      countEl.classList.remove('cal-bump');
      void countEl.offsetWidth;
      countEl.classList.add('cal-bump');
    }
    chip.querySelector('.cal-stat-label').textContent = calEnhT(def.label[0], def.label[1]);
    chip.title = calEnhT(def.tip[0], def.tip[1]);
  });

  const todayChip = document.getElementById('calTodayChip');
  if (todayChip) {
    const iso = calTodayLocalISO();
    const poToday = (poDataMap[iso] || []).length;
    const dtToday = (dtDataMap[iso] || []).length;
    const ev = calendarEventsMap[iso];
    const others = getOtherEventsFromCalendarEvent(ev);
    if (todayChip.classList.contains('is-skeleton')) {
      todayChip.classList.remove('is-skeleton');
      todayChip.innerHTML = '';
      const icon = document.createElement('img');
      icon.src = 'icons/ui-calendar-white.svg';
      icon.alt = '';
      icon.className = 'ui-icon ui-icon-sm';
      icon.setAttribute('aria-hidden', 'true');
      const lbl = document.createElement('span');
      lbl.className = 'cal-today-label';
      const counts = document.createElement('span');
      counts.className = 'cal-stat-count cal-today-counts';
      todayChip.append(icon, lbl, counts);
    }
    const poLbl = calEnhT('dashboard.calendarStats.po', 'PO');
    const dtLbl = calEnhT('dashboard.calendarStats.dt', 'DT');
    todayChip.querySelector('.cal-today-label').textContent =
      calEnhT('dashboard.calendarStats.today', 'Today');
    todayChip.querySelector('.cal-today-counts').textContent =
      `${poToday} ${poLbl} · ${dtToday} ${dtLbl}`;
    const tips = [new Date().toLocaleDateString(dateLocale(), { weekday: 'long', month: 'long', day: 'numeric' })];
    if (ev?.name && (ev.type === 'center' || ev.type === 'public')) tips.push(ev.name);
    if (others.length) tips.push(others.map(o => o.name).join(', '));
    todayChip.title = tips.join(' · ');
  }
}

// --------------------------------------------
// Month titles → picker, nav hints
// --------------------------------------------
function enhanceCalendarMonthTitles() {
  ['currentMonthTitle', 'nextMonthTitle'].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.calPickerBound) return;
    el.dataset.calPickerBound = '1';
    el.classList.add('cal-month-title-btn');
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-haspopup', 'dialog');
    el.title = calEnhT('dashboard.calendarPicker.openTip', 'Jump to month');
    el.addEventListener('click', () => openCalendarPicker(el));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openCalendarPicker(el);
      }
    });
  });
}

function enhanceCalendarNavHints() {
  const set = (id, key, fb) => {
    const el = document.getElementById(id);
    if (el && !el.title) el.title = calEnhT(key, fb);
  };
  set('calPrevBtn', 'dashboard.calendarNav.prevTip', 'Previous month (←)');
  set('calNextBtn', 'dashboard.calendarNav.nextTip', 'Next month (→)');
  set('calTodayBtn', 'dashboard.calendarNav.todayTip', 'Back to current month (T)');
  set('calReportsBtn', 'dashboard.calendarNav.reportTip', 'DT & PO report (R)');
}

// --------------------------------------------
// Keyboard & swipe (reuse existing buttons — identical behavior)
// --------------------------------------------
function bindCalendarKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (calPickerOpen || calEnhModalOpen()) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
    const fabMenu = document.getElementById('fabMenu');
    if (fabMenu && !fabMenu.classList.contains('hidden')) return;
    const click = (id) => {
      const b = document.getElementById(id);
      if (b) { e.preventDefault(); b.click(); }
    };
    if (e.key === 'ArrowLeft') click('calPrevBtn');
    else if (e.key === 'ArrowRight') click('calNextBtn');
    else if (e.key === 't' || e.key === 'T') click('calTodayBtn');
    else if (e.key === 'r' || e.key === 'R') click('calReportsBtn');
  });
}

function bindCalendarSwipe() {
  const wrapper = document.querySelector('.calendar-wrapper');
  if (!wrapper || wrapper.dataset.calSwipeBound) return;
  wrapper.dataset.calSwipeBound = '1';
  let sx = 0, sy = 0, st = 0;
  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { st = 0; return; }
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    st = Date.now();
  }, { passive: true });
  wrapper.addEventListener('touchend', (e) => {
    if (!st) return;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    const dt = Date.now() - st;
    st = 0;
    if (dt > 600 || Math.abs(dx) < 60 || Math.abs(dy) > 50) return;
    if (calEnhModalOpen() || calPickerOpen) return;
    document.getElementById(dx < 0 ? 'calNextBtn' : 'calPrevBtn')?.click();
  }, { passive: true });
}

// --------------------------------------------
// Month / year picker popover
// --------------------------------------------
function buildCalendarPicker() {
  if (calPickerEls) return calPickerEls;
  const scrim = document.createElement('div');
  scrim.className = 'cal-picker-scrim';
  scrim.style.display = 'none';

  const pop = document.createElement('div');
  pop.className = 'cal-month-picker';
  pop.id = 'calMonthPicker';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-modal', 'true');
  pop.style.display = 'none';

  const head = document.createElement('div');
  head.className = 'cal-picker-head';
  const prev = document.createElement('button');
  prev.type = 'button'; prev.className = 'cal-picker-step'; prev.textContent = '‹';
  prev.setAttribute('aria-label', calEnhT('dashboard.calendarPicker.prevYear', 'Previous year'));
  const year = document.createElement('span');
  year.className = 'cal-picker-year';
  const next = document.createElement('button');
  next.type = 'button'; next.className = 'cal-picker-step'; next.textContent = '›';
  next.setAttribute('aria-label', calEnhT('dashboard.calendarPicker.nextYear', 'Next year'));
  head.append(prev, year, next);

  const grid = document.createElement('div');
  grid.className = 'cal-picker-grid';
  const monthBtns = [];
  for (let i = 0; i < 12; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cal-picker-month';
    b.dataset.month = i;
    b.addEventListener('click', () => {
      viewYear = calPickerYear;
      viewMonth = i;
      closeCalendarPicker();
      renderDualCalendar();
    });
    monthBtns.push(b);
    grid.appendChild(b);
  }

  const todayBtn = document.createElement('button');
  todayBtn.type = 'button';
  todayBtn.className = 'cal-picker-today';
  todayBtn.addEventListener('click', () => {
    closeCalendarPicker();
    document.getElementById('calTodayBtn')?.click();
  });

  prev.addEventListener('click', () => { calPickerYear = Math.max(2000, calPickerYear - 1); syncCalendarPicker(); });
  next.addEventListener('click', () => { calPickerYear = Math.min(2100, calPickerYear + 1); syncCalendarPicker(); });
  scrim.addEventListener('click', closeCalendarPicker);

  pop.append(head, grid, todayBtn);
  document.body.append(scrim, pop);
  calPickerEls = { scrim, pop, year, monthBtns, todayBtn };
  return calPickerEls;
}

function syncCalendarPicker() {
  if (!calPickerEls) return;
  const { pop, year, monthBtns, todayBtn } = calPickerEls;
  year.textContent = calPickerYear;
  pop.setAttribute('aria-label', calEnhT('dashboard.calendarPicker.title', 'Jump to month'));
  const names = calMonthNames();
  const now = new Date();
  monthBtns.forEach((b, i) => {
    b.textContent = names[i];
    b.classList.toggle('is-active', calPickerYear === viewYear && i === viewMonth);
    b.classList.toggle('is-today', calPickerYear === now.getFullYear() && i === now.getMonth());
  });
  todayBtn.textContent = calEnhT('dashboard.calendarPicker.today', '🗓️ Back to today');
}

function openCalendarPicker(anchor) {
  if (calPickerOpen) closeCalendarPicker();
  const els = buildCalendarPicker();
  calPickerAnchor = anchor;
  calPickerYear = viewYear;
  syncCalendarPicker();
  els.scrim.style.display = 'block';
  els.pop.style.display = 'block';
  calPickerOpen = true;

  const r = anchor.getBoundingClientRect();
  const w = Math.min(288, window.innerWidth - 16);
  const h = els.pop.offsetHeight || 320;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
  let top = r.bottom + 8;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
  els.pop.style.left = `${left}px`;
  els.pop.style.top = `${top}px`;
  els.monthBtns[viewMonth]?.focus({ preventScroll: true });

  document.addEventListener('keydown', calPickerKeyHandler, true);
  window.addEventListener('resize', closeCalendarPicker);
  window.addEventListener('scroll', closeCalendarPicker, { capture: true, passive: true });
}

function calPickerKeyHandler(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeCalendarPicker();
  }
}

function closeCalendarPicker() {
  if (!calPickerEls || !calPickerOpen) return;
  calPickerOpen = false;
  calPickerEls.scrim.style.display = 'none';
  calPickerEls.pop.style.display = 'none';
  document.removeEventListener('keydown', calPickerKeyHandler, true);
  window.removeEventListener('resize', closeCalendarPicker);
  window.removeEventListener('scroll', closeCalendarPicker, { capture: true });
  calPickerAnchor?.focus({ preventScroll: true });
  calPickerAnchor = null;
}

// --------------------------------------------
// Hook: runs after every existing renderDualCalendar()
// --------------------------------------------
function onCalendarRendered() {
  const section = document.querySelector('.calendar-section');
  if (section) {
    section.classList.remove('is-loading');
    section.setAttribute('aria-busy', 'false');
  }
  updateCalendarStats();
  if (calPickerOpen) syncCalendarPicker();

  const cur = viewYear * 12 + viewMonth;
  let cls = 'cal-anim-fade';
  if (calEnhLastView !== null && cur !== calEnhLastView) {
    cls = cur > calEnhLastView ? 'cal-anim-next' : 'cal-anim-prev';
  }
  calEnhLastView = cur;
  ['calendarCurrent', 'calendarNext'].forEach(id => {
    const g = document.getElementById(id);
    if (!g) return;
    g.classList.remove('cal-anim-fade', 'cal-anim-next', 'cal-anim-prev');
    void g.offsetWidth;
    g.classList.add(cls);
  });
}