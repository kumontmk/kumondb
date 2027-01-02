import { auth, db, logout } from './auth.js';
import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t } from './reports-i18n.js';
import { syncAcademicProgressOnly } from './audio-portal-shared.js';


// ============================================
// 🔔 TOAST NOTIFICATION SYSTEM
// ============================================
let toastTimeout = null;

function showToast(message, type = 'success', duration = 3000) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    if (toastTimeout) clearTimeout(toastTimeout);
    toast.className = 'toast';
    if (type) toast.classList.add(type);
    toast.textContent = message;
    toast.classList.remove('hidden');
    toastTimeout = setTimeout(() => {
        toast.classList.add('hidden');
    }, duration);
}

// ============================================
// 🪟 CONFIRM MODAL SYSTEM (replaces window.confirm)
// ============================================
function showConfirm(title, message, options = {}) {
    return new Promise((resolve) => {
        const overlay = document.getElementById('confirmOverlay');
        const titleEl = document.getElementById('confirmTitle');
        const msgEl = document.getElementById('confirmMessage');
        const okBtn = document.getElementById('confirmOkBtn');
        const cancelBtn = document.getElementById('confirmCancelBtn');

        if (!overlay) {
            resolve(confirm(message));
            return;
        }

        titleEl.textContent = title || t('reports.confirmDefaultTitle');
        msgEl.textContent = message || '';
        okBtn.textContent = options.okText || t('reports.confirmDefaultOk');
        cancelBtn.textContent = options.cancelText || t('common.cancel');
        okBtn.classList.toggle('danger', options.danger === true);
        overlay.classList.remove('hidden');

        function cleanup() {
            overlay.classList.add('hidden');
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            overlay.removeEventListener('click', onOverlayClick);
            document.removeEventListener('keydown', onKeydown);
        }

        function onOk() { cleanup(); resolve(true); }
        function onCancel() { cleanup(); resolve(false); }
        function onOverlayClick(e) { if (e.target === overlay) { cleanup(); resolve(false); } }
        function onKeydown(e) { if (e.key === 'Escape') { cleanup(); resolve(false); } }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        overlay.addEventListener('click', onOverlayClick);
        document.addEventListener('keydown', onKeydown);
        okBtn.focus();
    });
}

await i18nReady.catch(() => {});

const REQUIRED_PERMISSION = 'monthlyReports';

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.href = 'index.html';
        return;
    }

    try {
        const userSnap = await get(ref(db, `users/${user.uid}`));

        if (!userSnap.exists()) {
            window.location.href = 'index.html';
            return;
        }

        const userData = userSnap.val();
        const isAdmin = user.email?.toLowerCase() === 'kumonchamps@gmail.com';
        const dashPerms = userData.permissions?.dashboardCards || {};
        const hasAccess = isAdmin || dashPerms[REQUIRED_PERMISSION] === true;

        if (hasAccess) {
            document.getElementById('accessDenied')?.classList.add('hidden');
            document.getElementById('mainContent')?.classList.remove('hidden');
            initializeReports();
        } else {
            document.getElementById('accessDenied')?.classList.remove('hidden');
            document.getElementById('mainContent')?.classList.add('hidden');
            document.getElementById('page-loader')?.classList.add('hidden');

            document.getElementById('backToDashboardBtn')?.addEventListener('click', () => {
                window.location.href = 'dashboard.html';
            });
        }
    } catch (err) {
        console.error("Permission check error:", err);
        window.location.href = 'index.html';
    }
});

function initializeReports() {
    const centerId = sessionStorage.getItem('selectedCenter');
    if (!centerId) window.location.href = 'centers.html';

    const studentsRef = ref(db, `centers/${centerId}/students`);

    //  Students/subjects with these statuses must NOT appear in monthly reports
    const HIDDEN_STUDENT_STATUSES = ['drop', 'pause', 'completer', 'completed', 'complete'];
    const HIDDEN_SUBJECT_STATUSES = ['drop', 'pause', 'inquiry', 'completer', 'completed', 'complete'];
    const isHiddenStudent = (data) => HIDDEN_STUDENT_STATUSES.includes(String(data?.status || '').toLowerCase());
    const isHiddenSubject = (sub) => HIDDEN_SUBJECT_STATUSES.includes(String(sub?.status || '').toLowerCase());

    let cachedStudents = [];
    let isDataLoaded = false;
    let activeSubject = 'all';
    let draftEdits = {};      // month -> studentId -> subjectName -> edited values
    let renderedMonth = null; // month the currently-visible DOM was rendered for
    const dirtyRecords = new Set(); // Tracks which specific records have been modified

    function makeDirtyKey(month, studentId, subjectName) {
        return `${month}|${studentId}|${subjectName}`;
    }

    function markRecordDirty(el) {
        const record = el.closest('[data-student-id][data-subject-name]');
        if (!record || !renderedMonth) return;

        const studentId = record.dataset.studentId;
        const subjectName = record.dataset.subjectName;

        if (!studentId || !subjectName) return;

        const key = makeDirtyKey(renderedMonth, studentId, subjectName);
        dirtyRecords.add(key);
        record.classList.add('dirty');
    }

    const CACHE_VERSION = 'v2'; // bump whenever filtering rules change
    const CACHE_KEY = `students_cache_${CACHE_VERSION}_${centerId}`;
    const CACHE_TIME_KEY = `students_cache_time_${CACHE_VERSION}_${centerId}`;
    const CACHE_DURATION = 5 * 60 * 1000;

    function getCachedStudents() {
        const cached = localStorage.getItem(CACHE_KEY);
        const timestamp = localStorage.getItem(CACHE_TIME_KEY);

        if (cached && timestamp && (Date.now() - parseInt(timestamp)) < CACHE_DURATION) {
            try {
                return JSON.parse(cached);
            } catch (e) {
                return null;
            }
        }

        return null;
    }

    function cacheStudents(students) {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(students));
            localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
        } catch (e) {
            console.warn('LocalStorage quota exceeded or unavailable');
        }
    }

    const reportMonthInput = document.getElementById('reportMonth');
    const generateBtn = document.getElementById('generateReport');
    const saveBtn = document.getElementById('saveReportBtn');
    const saveBar = document.getElementById('saveBar');
    const reportOutput = document.getElementById('reportOutput');
    const monthlyReportContainer = document.getElementById('monthlyReport');
    const printBtn = document.getElementById('printReport');
    const searchInput = document.getElementById('studentSearch');
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    let searchQuery = '';
    let searchDebounce = null;

    // 🔥 Dirty tracking event listeners
    if (reportOutput) {
        reportOutput.addEventListener('input', (e) => {
            if (e.target.matches('.report-input')) {
                markRecordDirty(e.target);
            }
        });

        reportOutput.addEventListener('click', (e) => {
            if (
                e.target.matches('.add-at-btn') ||
                e.target.matches('.remove-at-btn')
            ) {
                markRecordDirty(e.target);
            }
        });
    }

    function showLoader() {
        document.getElementById('page-loader')?.classList.remove('hidden');
    }

    function syncSaveBarState() {
        const visible = !!saveBar && !saveBar.classList.contains('hidden');
        document.body.classList.toggle('has-save-bar', visible);
        if (visible) {
            document.documentElement.style.setProperty('--save-bar-h', `${saveBar.offsetHeight}px`);
        }
    }

    function hideLoader() {
        document.getElementById('page-loader')?.classList.add('hidden');
    }

    function isMobileLayout() {
        return window.matchMedia('(max-width: 768px)').matches;
    }
    function escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function subjectLabel(name) {
        const map = {
            'Math': 'reports.subjMath',
            'Chinese': 'reports.subjChinese',
            'Chinese (Trad)': 'reports.subjChineseTrad',
            'Chinese (Simp)': 'reports.subjChineseSimp',
            'English ERP': 'reports.subjEnglishErp',
            'English EFL': 'reports.subjEnglishEfl',
            'Pencil': 'reports.subjPencil'
        };
        return map[name] ? t(map[name]) : (name || '-');
    }

    function studentMatchesQuery(s, query) {
        const q = query.toLowerCase();
        return [s.studentNumber, s.nameCn, s.namePinyin, s.nickname, s.grade]
            .some(field => String(field ?? '').toLowerCase().includes(q));
    }

    function syncStickyHeaderOffsets() {
        reportOutput.querySelectorAll('table.report-sticky-table').forEach(table => {
            const firstRow = table.querySelector('thead tr');
            if (!firstRow) return;
            const h = firstRow.getBoundingClientRect().height;
            if (h > 0) table.style.setProperty('--sticky-header-offset', `${h}px`);
        });
    }
    window.addEventListener('resize', () => requestAnimationFrame(syncStickyHeaderOffsets));

    document.querySelectorAll('.subject-card').forEach(card => {
        card.addEventListener('click', () => {
            document.querySelectorAll('.subject-card').forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            activeSubject = card.dataset.subject;

            if (isDataLoaded) buildReport();
        });
    });

    const searchLabel = document.getElementById('searchLabel');
    if (searchLabel) searchLabel.textContent = t('reports.searchLabel');

    if (searchInput) {
        searchInput.placeholder = t('reports.searchPlaceholder');
        searchInput.addEventListener('input', () => {
            if (clearSearchBtn) clearSearchBtn.hidden = searchInput.value.length === 0;
            clearTimeout(searchDebounce);
            searchDebounce = setTimeout(() => {
                searchQuery = searchInput.value;
                if (isDataLoaded) buildReport();
            }, 250);
        });
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                clearTimeout(searchDebounce);
                searchQuery = searchInput.value;
                if (isDataLoaded) buildReport();
            }
        });
    }
    if (clearSearchBtn) {
        clearSearchBtn.title = t('reports.clearSearch');
        clearSearchBtn.addEventListener('click', () => {
            if (!searchInput) return;
            searchInput.value = '';
            searchQuery = '';
            clearSearchBtn.hidden = true;
            searchInput.focus();
            if (isDataLoaded) buildReport();
        });
    }

    const now = new Date();
    const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (reportMonthInput) {
        reportMonthInput.max = currentMonthStr;
        reportMonthInput.value = currentMonthStr;

        const blockFuture = (e) => {
            if (e.target.value > currentMonthStr) e.target.value = currentMonthStr;
        };

        reportMonthInput.addEventListener('change', (e) => {
            blockFuture(e);
            buildReport();
        });

        reportMonthInput.addEventListener('input', blockFuture);
    }

    async function loadStudents(forceRefresh = false) {
        if (isDataLoaded && !forceRefresh) return;
        if (forceRefresh) {
            localStorage.removeItem(CACHE_KEY);
            localStorage.removeItem(CACHE_TIME_KEY);
        } else {
            const cached = getCachedStudents();
            if (cached) {
                // ✅ Re-apply status filters so changes made elsewhere (e.g. marking
                // a student as completer) take effect immediately, even from stale cache
                cachedStudents = cached
                    .filter(({ data }) => !isHiddenStudent(data))
                    .map(({ id, data }) => ({
                        id,
                        data: {
                            ...data,
                            subjects: (Array.isArray(data.subjects)
                                ? data.subjects
                                : Object.values(data.subjects || {})
                            ).filter(sub => sub && !isHiddenSubject(sub))
                        }
                    }));
                isDataLoaded = true;
                console.log('✅ Loaded from cache (0 Firebase bandwidth used)');
                return;
            }
        }
        showLoader();
        cachedStudents = [];
        try {
            const snap = await get(studentsRef);
            if (snap.exists()) {
                snap.forEach(child => {
                    const data = child.val();
                    if (isHiddenStudent(data)) return;   // ← completer now excluded
                    const rawSubjects = Array.isArray(data.subjects)
                        ? data.subjects
                        : Object.values(data.subjects || {});
                    const rawKeys = Array.isArray(data.subjects)
                        ? data.subjects.map((_, i) => i)
                        : Object.keys(data.subjects || {});
                    // Tag each subject with its REAL DB index/key before filtering
                    data.subjects = rawSubjects
                        .map((sub, i) => {
                            if (sub && typeof sub === 'object') sub.__dbKey = rawKeys[i];
                            return sub;
                        })
                        .filter(sub => sub && !isHiddenSubject(sub));  // ← completer now excluded
                    cachedStudents.push({ id: child.key, data });
                });
            }
            cacheStudents(cachedStudents);
            isDataLoaded = true;
        } catch (err) {
            console.error('❌ Load failed:', err);
            showToast(t('reports.loadFailed'), 'error', 4000);
        }
        hideLoader();
    }

    function getGradeOrder(grade) {
        if (!grade) return 999;

        const g = String(grade).trim().toUpperCase();

        if (/^K\d+$/.test(g)) {
            const n = parseInt(g.slice(1), 10);
            return (n >= 0 && n <= 3) ? n : 998;
        }

        const n = parseInt(g, 10);
        return (n >= 1 && n <= 13) ? n + 4 : 998;
    }

    function getTheadHTML(isPencil) {
        if (isPencil) {
            return `
                <thead>
                    <tr>
                        <th>${t('reports.thStudentNo')}</th>
                        <th>${t('reports.thChineseName')}</th>
                        <th>${t('reports.thPinyin')}</th>
                        <th>${t('reports.thGrade')}</th>
                        <th>${t('reports.thSubject')}</th>
                        <th>${t('reports.thPrevLevel')}</th>
                        <th>${t('reports.thPrevWS')}</th>
                        <th>${t('reports.thPencilLevel')}</th>
                        <th>${t('reports.thPencilWS')}</th>
                    </tr>
                </thead>
            `;
        }

        return `
            <thead>
                <tr>
                    <th rowspan="2">${t('reports.thStudentNo')}</th>
                    <th rowspan="2">${t('reports.thChineseName')}</th>
                    <th rowspan="2">${t('reports.thPinyin')}</th>
                    <th rowspan="2">${t('reports.thGrade')}</th>
                    <th rowspan="2">${t('reports.thPrevLevel')}</th>
                    <th rowspan="2">${t('reports.thPrevWS')}</th>
                    <th rowspan="2">${t('reports.thCurrentLevel')}</th>
                    <th rowspan="2">${t('reports.thNoWS')}</th>
                    <th colspan="5" style="text-align:center; background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.28),rgba(135,206,235,0.28));">
                        ${t('reports.thAT')}
                    </th>
                    </tr>
                    <tr>
                        <th style="background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.2),rgba(135,206,235,0.2));">${t('reports.thDate')}</th>
                        <th style="background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.2),rgba(135,206,235,0.2));">${t('reports.thLevel')}</th>
                        <th style="background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.2),rgba(135,206,235,0.2));">${t('reports.thScore')}</th>
                        <th style="background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.2),rgba(135,206,235,0.2));">${t('reports.thTime')}</th>
                        <th style="background-color:var(--dm-surface-2, #fff); background-image:linear-gradient(rgba(135,206,235,0.2),rgba(135,206,235,0.2));">${t('reports.thGroup')}</th>
                    </tr>
            </thead>
        `;
    }

    function createInput(val, cls, readonly = false, type = 'text') {
        return `<input type="${type}" value="${val ?? ''}" class="report-input ${cls}" ${readonly ? 'readonly' : ''} autocomplete="off">`;
    }

    function createPrintInput(val, cls = '', type = 'text') {
        return `<input type="${type}" value="${val ?? ''}" class="report-input ${cls}" readonly autocomplete="off">`;
    }

    function createATBlock(test = {}) {
        const dateVal = test.date || '';
        const levelVal = test.level || '';
        const scoreVal = test.score || '';
        const timeVal = test.time || '';
        const groupVal = test.group || '';

        return `
            <div class="at-block">
                <input type="date" class="report-input test-date" value="${dateVal}" title="${t('reports.thDate')}">
                <input type="text" class="report-input test-level" value="${levelVal}" placeholder="${t('reports.phLevel')}" title="${t('reports.phLevel')}">
                <input type="text" class="report-input test-score" value="${scoreVal}" placeholder="${t('reports.phScore')}" title="${t('reports.phScore')}">
                <input type="text" class="report-input test-time" value="${timeVal ?? ''}" placeholder="${t('reports.phTime')}" title="${t('reports.phTime')}" inputmode="text">
                <input type="text" class="report-input test-group" value="${groupVal}" placeholder="${t('reports.phGroup')}" title="${t('reports.phGroup')}">
                <button type="button" class="remove-at-btn" title="${t('reports.removeATTitle')}">✕</button>
            </div>
        `;
    }

    function createMobileField(labelText, inputHtml, extraClass = '') {
        return `
            <div class="report-field ${extraClass}">
                <label>${labelText}</label>
                ${inputHtml}
            </div>
        `;
    }

    function forEachSubjectRecord(subName, sortedStudents, month, callback) {
        sortedStudents.forEach(({ id, data: s }) => {
            if (!s?.subjects) return;

            s.subjects.forEach(sub => {
                if (!sub) return;

                const isPencil = subName === 'Pencil';

                if (isPencil) {
                    if (!sub.pencilSkill || !sub.pencilSkill.level) return;
                } else {
                    const dbName = (sub.name || '').trim();

                    if (subName === 'Chinese') {
                        if (
                            dbName !== 'Chinese (Trad)' &&
                            dbName !== 'Chinese (Simp)' &&
                            dbName !== 'Chinese'
                        ) {
                            return;
                        }
                    } else {
                        if (dbName !== subName) return;
                    }
                }

                let progress = Array.isArray(sub.progress)
                    ? sub.progress
                    : Object.values(sub.progress || {});

                const prog = progress.find(p => p?.month === month);

                const sorted = [...progress].sort((a, b) =>
                    (a?.month || '').localeCompare(b?.month || '')
                );

                const prev = sorted.filter(p => p?.month && p.month < month).pop();

                let prevLevel, prevWS, currLevel, currWS;
                if (isPencil) {
                    // ✏️ Pencil now tracks monthly history like the other subjects.
                    // pencilSkill.level/ws stays the live "current" source used by other pages.
                    prevLevel = prev?.currLevel || '';
                    prevWS = prev?.currWS ?? '';
                    currLevel = prog?.currLevel || sub.pencilSkill?.level || '';
                    currWS = prog?.currWS ?? sub.pencilSkill?.ws ?? '';
                } else {
                    prevLevel = prev?.currLevel || sub.startLevel || '';
                    prevWS = prev?.currWS ?? sub.startWS ?? 0;
                    currLevel = prog?.currLevel || sub.currentLevel || '';
                    currWS = prog?.currWS ?? sub.currentWS ?? 0;
                }
                const tests = isPencil ? [] : (prog?.tests || (prog?.test ? [prog.test] : []));
                callback({
                    studentId: id,
                    studentData: s,
                    sub,
                    isPencil,
                    prog,
                    prevLevel,
                    prevWS,
                    currLevel,
                    currWS,
                    tests
                });
            });
        });
    }

    function attachProgressTestControls(recordContainer) {
        const currInput = recordContainer.querySelector('.curr-level');
        const prevInput = recordContainer.querySelector('.prev-level');
        const container = recordContainer.querySelector('.tests-container');

        if (!currInput || !container) return;

        const toggleTests = () => {
            const curr = (currInput?.value || '').trim();
            const prevVal = (prevInput?.value || '').trim();
            const changed = curr !== '' && prevVal !== '' && curr !== prevVal;

            const testInputs = container.querySelectorAll(
                '.test-date, .test-level, .test-score, .test-time, .test-group'
            );

            testInputs.forEach(input => {
                input.readOnly = !changed;
                input.style.background = changed ? '#fff' : '#f8f9fa';
                input.style.color = changed ? 'inherit' : '#999';
                input.style.cursor = changed ? 'text' : 'not-allowed';
                // Keep existing saved AT values visible even when fields are locked.
            });
        };

        currInput.addEventListener('input', toggleTests);

        recordContainer.querySelector('.add-at-btn')?.addEventListener('click', () => {
            container.insertAdjacentHTML('beforeend', createATBlock({}));
            toggleTests();
        });

        container.addEventListener('click', async (e) => {
            if (e.target.classList.contains('remove-at-btn')) {
                if (container.children.length > 1) {
    e.target.closest('.at-block').remove();
    } else {
        const confirmed = await showConfirm(
            t('reports.removeATTitle') || '🗑️ Remove AT',
            t('reports.removeATBlock'),
            { danger: true, okText: t('reports.remove') || 'Remove' }
        );
        if (confirmed) e.target.closest('.at-block').remove();
    }
            }
        });

        toggleTests();
    }
    
    function setDraft(month, studentId, subjectName, patch) {
        const m = (draftEdits[month] ||= {});
        const s = (m[studentId] ||= {});
        s[subjectName] = { ...s[subjectName], ...patch };
    }
    
    function getDraft(month, studentId, subjectName) {
        return draftEdits[month]?.[studentId]?.[subjectName];
    }
    
    function captureDraftsFromDOM() {
        if (!renderedMonth || !reportOutput) return;
        // 🔥 Only capture records that are explicitly marked as dirty
        const records = reportOutput.querySelectorAll('[data-student-id][data-subject-name].dirty');
        records.forEach(row => {
            const studentId = row.dataset.studentId;
            const subjectName = row.dataset.subjectName;
            if (!studentId || !subjectName) return;
            const pencilLevelEl = row.querySelector('.pencil-level');
            const pencilWSEl = row.querySelector('.pencil-ws');
            if (pencilLevelEl || pencilWSEl) {
                setDraft(renderedMonth, studentId, subjectName, {
                    pencilLevel: pencilLevelEl?.value?.trim() || '',
                    pencilWS: pencilWSEl?.value?.trim() || ''
                });
                return;
            }
            const patch = {
                prevLevel: row.querySelector('.prev-level')?.value?.trim() || '',
                prevWS: row.querySelector('.prev-ws')?.value?.trim() || '',
                currLevel: row.querySelector('.curr-level')?.value?.trim() || '',
                currWS: row.querySelector('.curr-ws')?.value?.trim() || ''
            };
            // Only capture AT values when they are editable (level changed).
            // When locked, empty inputs are a UI artifact — don't overwrite stored tests.
            const firstDate = row.querySelector('.at-block .test-date');
            if (firstDate && !firstDate.readOnly) {
                const tests = [];
                row.querySelectorAll('.at-block').forEach(block => {
                    const tDate = block.querySelector('.test-date')?.value?.trim() || '';
                    const tLevel = block.querySelector('.test-level')?.value?.trim() || '';
                    const tScore = block.querySelector('.test-score')?.value?.trim() || '';
                    const tTime = block.querySelector('.test-time')?.value?.trim() || '';
                    const tGroup = block.querySelector('.test-group')?.value?.trim() || '';
                    if (tDate || tLevel || tScore || tTime || tGroup) {
                        tests.push({ date: tDate, level: tLevel, score: tScore, time: tTime, group: tGroup });
                    }
                });
                patch.tests = tests;
            }
            setDraft(renderedMonth, studentId, subjectName, patch);
        });
    }
    
    function buildReport() {
        if (!isDataLoaded) return;
        captureDraftsFromDOM();          // ← save what the user typed BEFORE re-rendering
        const month = reportMonthInput?.value;
        renderedMonth = month || null;   // ← track which month the new DOM belongs to
        reportOutput.innerHTML = '';
        monthlyReportContainer?.classList.add('hidden');

        if (saveBar) saveBar.classList.add('hidden');
        syncSaveBarState();

        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = t('reports.saveChanges');
        }

        if (!month) {
            reportOutput.innerHTML = `<div class="empty-state">${t('reports.selectMonth')}</div>`;
            monthlyReportContainer?.classList.remove('hidden');
            return;
        }

        const sortedStudents = [...cachedStudents].sort((a, b) => {
            const orderA = getGradeOrder(a.data.grade);
            const orderB = getGradeOrder(b.data.grade);

            if (orderA !== orderB) return orderA - orderB;

            const nameA = (a.data.namePinyin || a.data.nickname || a.data.nameCn || '').trim().toUpperCase();
            const nameB = (b.data.namePinyin || b.data.nickname || b.data.nameCn || '').trim().toUpperCase();

            return nameA.localeCompare(nameB, 'en', { sensitivity: 'base' });
        });

            // 🔍 Apply search filter (feeds BOTH desktop tables and mobile cards)
        const query = (searchQuery || '').trim();
        const visibleStudents = query
            ? sortedStudents.filter(({ data }) => studentMatchesQuery(data, query))
            : sortedStudents;

        let totalRows = 0;
        const subjectsToRender = activeSubject === 'all'
            ? ['Math', 'Chinese', 'English ERP', 'English EFL']
            : activeSubject === 'Pencil'
                ? ['Pencil']
                : [activeSubject];
        if (isMobileLayout()) {
            subjectsToRender.forEach(subName => {
                totalRows += buildMobileSubjectSection(subName, visibleStudents, month);
            });
        } else {
            subjectsToRender.forEach(subName => {
                totalRows += buildDesktopSubjectTable(subName, visibleStudents, month);
            });
        }
        if (totalRows > 0) {
            monthlyReportContainer?.classList.remove('hidden');
            if (saveBar) saveBar.classList.remove('hidden');
            syncSaveBarState();     
        } else {
            const msg = query
                ? t('reports.noSearchResults', { query: escapeHtml(query), month })
                : t('reports.noMatchingStudents', { month });
            reportOutput.innerHTML = `<div class="empty-state">${msg}</div>`;
            monthlyReportContainer?.classList.remove('hidden');
        }

        syncStickyHeaderOffsets();
    }

    function buildDesktopSubjectTable(subName, sortedStudents, month) {
    const rowsForSubject = [];
    forEachSubjectRecord(
        subName,
        sortedStudents,
        month,
        ({
            studentId,
            studentData: s,
            sub,
            isPencil,
            prevLevel,
            prevWS,
            currLevel,
            currWS,
            tests
        }) => {
            // 🔄 Re-apply unsaved edits (survives search / subject / month re-renders)
            const subjectKey = sub.name || (isPencil ? 'Pencil' : '');
            let pencilLevel = sub.pencilSkill?.level || '';
            let pencilWS = sub.pencilSkill?.ws || '';
            const draft = getDraft(month, studentId, subjectKey);
            if (draft) {
                if (isPencil) {
                    pencilLevel = draft.pencilLevel ?? pencilLevel;
                    pencilWS = draft.pencilWS ?? pencilWS;
                } else {
                    currLevel = draft.currLevel ?? currLevel;
                    currWS = draft.currWS ?? currWS;
                    tests = draft.tests ?? tests;
                }
            }

            const row = document.createElement('tr');
            row.dataset.studentId = studentId;
            row.dataset.subjectName = subjectKey;
            
            // 🔥 Re-apply dirty class if the record was previously modified
            const key = makeDirtyKey(month, studentId, subjectKey);
            if (dirtyRecords.has(key)) {
                row.classList.add('dirty');
            }
            
            let rowHTML = '';
                if (isPencil) {
                    rowHTML = `
                        <td>${s.studentNumber || '-'}</td>
                        <td>${s.nameCn || '-'}</td>
                        <td>${s.namePinyin || s.nickname || '-'}</td>
                        <td>${s.grade || '-'}</td>
                        <td>${sub.name ? subjectLabel(sub.name) : '-'}</td>
                        <td>${createInput(prevLevel, 'pencil-prev-level', true)}</td>
                        <td>${createInput(prevWS, 'pencil-prev-ws', true, 'number')}</td>
                        <td>${createInput(pencilLevel, 'pencil-level')}</td>
                        <td>${createInput(pencilWS, 'pencil-ws', false, 'number')}</td>
                    `;
                } else {
                rowHTML = `
                    <td>${s.studentNumber || '-'}</td>
                    <td>${s.nameCn || '-'}</td>
                    <td>${s.namePinyin || s.nickname || '-'}</td>
                    <td>${s.grade || '-'}</td>
                    <td>${createInput(prevLevel, 'prev-level', true)}</td>
                    <td>${createInput(prevWS, 'prev-ws', true, 'number')}</td>
                    <td>${createInput(currLevel, 'curr-level')}</td>
                    <td>${createInput(currWS, 'curr-ws', false, 'number')}</td>
                    <td colspan="5" style="padding: 0.5rem; min-width: 420px;">
                        <div class="tests-container"></div>
                        <button type="button" class="add-at-btn">${t('reports.addAT')}</button>
                    </td>
                `;
            }
            row.innerHTML = rowHTML;
            rowsForSubject.push(row);
            if (!isPencil) {
                const container = row.querySelector('.tests-container');
                if (tests.length > 0) {
                    tests.forEach(tst => container.insertAdjacentHTML('beforeend', createATBlock(tst)));
                } else {
                    container.insertAdjacentHTML('beforeend', createATBlock({}));
                }
                attachProgressTestControls(row);
            }
        }
    );
    if (rowsForSubject.length > 0) {
        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrapper';
        const table = document.createElement('table');
        table.className = 'subject-table report-table report-sticky-table';
        const isPencil = subName === 'Pencil';
        table.dataset.subject = isPencil ? 'Pencil' : subName;
        const captionText = isPencil
            ? t('reports.pencilReportCaption', { month })
            : t('reports.progressReportCaption', { subject: subjectLabel(subName), month });
        table.innerHTML = `
            <caption>${captionText}</caption>
            ${getTheadHTML(isPencil)}
            <tbody></tbody>
        `;
        const tbody = table.querySelector('tbody');
        rowsForSubject.forEach(r => tbody.appendChild(r));
        wrapper.appendChild(table);
        reportOutput.appendChild(wrapper);
    }
    return rowsForSubject.length;
}

    function buildMobileSubjectSection(subName, sortedStudents, month) {
    const cards = [];
    forEachSubjectRecord(
        subName,
        sortedStudents,
        month,
        ({
            studentId,
            studentData: s,
            sub,
            isPencil,
            prevLevel,
            prevWS,
            currLevel,
            currWS,
            tests
        }) => {
            // 🔄 Re-apply unsaved edits (survives search / subject / month re-renders)
            const subjectKey = sub.name || (isPencil ? 'Pencil' : '');
            let pencilLevel = sub.pencilSkill?.level || '';
            let pencilWS = sub.pencilSkill?.ws || '';
            const draft = getDraft(month, studentId, subjectKey);
            if (draft) {
                if (isPencil) {
                    pencilLevel = draft.pencilLevel ?? pencilLevel;
                    pencilWS = draft.pencilWS ?? pencilWS;
                } else {
                    currLevel = draft.currLevel ?? currLevel;
                    currWS = draft.currWS ?? currWS;
                    tests = draft.tests ?? tests;
                }
            }

            const card = document.createElement('article');
            card.className = 'report-card';
            card.dataset.studentId = studentId;
            card.dataset.subjectName = subjectKey;
            
            // 🔥 Re-apply dirty class if the record was previously modified
            const key = makeDirtyKey(month, studentId, subjectKey);
            if (dirtyRecords.has(key)) {
                card.classList.add('dirty');
            }
            
            // Extra data used only for desktop-format printing
            card.dataset.subjectKey = subName;
            card.dataset.isPencil = isPencil ? 'true' : '';
            card.dataset.studentNumber = s.studentNumber || '-';
            card.dataset.nameCn = s.nameCn || '-';
            card.dataset.namePinyin = s.namePinyin || s.nickname || '-';
            card.dataset.grade = s.grade || '-';
            card.dataset.subjectLabel = subjectLabel(sub.name || subName);
            const nameCn = s.nameCn || '-';
            const namePinyin = s.namePinyin || s.nickname || '-';
            const studentNumber = s.studentNumber || '-';
            const grade = s.grade || '-';
            const displaySubject = subjectLabel(sub.name || subName);
            const headerHTML = `
                <div class="report-card-header">
                    <div class="report-card-title">
                        <span class="report-card-name">${nameCn}</span>
                        <span class="report-card-subject">${displaySubject}</span>
                    </div>
                    <div class="report-card-meta">
                        <span>${t('reports.thStudentNo')}: ${studentNumber}</span>
                        <span>${t('reports.thGrade')}: ${grade}</span>
                        <span>${t('reports.thPinyin')}: ${namePinyin}</span>
                    </div>
                </div>
            `;
            let bodyHTML = '';
                if (isPencil) {
                    bodyHTML = `
                        <div class="report-card-body">
                            ${createMobileField(
                                t('reports.thPrevLevel'),
                                createInput(prevLevel, 'pencil-prev-level', true),
                                'readonly-field'
                            )}
                            ${createMobileField(
                                t('reports.thPrevWS'),
                                createInput(prevWS, 'pencil-prev-ws', true, 'number'),
                                'readonly-field'
                            )}
                            ${createMobileField(
                                t('reports.thPencilLevel'),
                                createInput(pencilLevel, 'pencil-level', false)
                            )}
                            ${createMobileField(
                                t('reports.thPencilWS'),
                                createInput(pencilWS, 'pencil-ws', false, 'number')
                            )}
                        </div>
                    `;
                } else {
                bodyHTML = `
                    <div class="report-card-body">
                        ${createMobileField(
                            t('reports.thPrevLevel'),
                            createInput(prevLevel, 'prev-level', true),
                            'readonly-field'
                        )}
                        ${createMobileField(
                            t('reports.thPrevWS'),
                            createInput(prevWS, 'prev-ws', true, 'number'),
                            'readonly-field'
                        )}
                        ${createMobileField(
                            t('reports.thCurrentLevel'),
                            createInput(currLevel, 'curr-level')
                        )}
                        ${createMobileField(
                            t('reports.thNoWS'),
                            createInput(currWS, 'curr-ws', false, 'number')
                        )}
                    </div>
                    <details class="at-section" ${tests.length ? 'open' : ''}>
                        <summary>${t('reports.thAT')}</summary>
                        <div class="tests-container"></div>
                        <button type="button" class="add-at-btn">${t('reports.addAT')}</button>
                    </details>
                `;
            }
            card.innerHTML = headerHTML + bodyHTML;
            cards.push(card);
            if (!isPencil) {
                const container = card.querySelector('.tests-container');
                if (tests.length > 0) {
                    tests.forEach(tst => container.insertAdjacentHTML('beforeend', createATBlock(tst)));
                } else {
                    container.insertAdjacentHTML('beforeend', createATBlock({}));
                }
                attachProgressTestControls(card);
            }
        }
    );
    if (cards.length > 0) {
        const section = document.createElement('section');
        section.className = 'mobile-report-section';
        const isPencilSection = subName === 'Pencil';
        const captionText = isPencilSection
            ? t('reports.pencilReportCaption', { month })
            : t('reports.progressReportCaption', { subject: subjectLabel(subName), month });
        const heading = document.createElement('h2');
        heading.className = 'mobile-report-caption';
        heading.textContent = captionText;
        section.appendChild(heading);
        cards.forEach(card => section.appendChild(card));
        reportOutput.appendChild(section);
    }
    return cards.length;
}

    function buildDesktopPrintContainerFromCards() {
        const container = document.createElement('div');
        container.className = 'print-desktop-container';

        const month = reportMonthInput?.value || '';
        const groups = new Map();

        const cards = Array.from(reportOutput.querySelectorAll('.report-card'));

        cards.forEach(card => {
            const subjectKey = card.dataset.subjectKey || card.dataset.subjectName || 'Report';

            if (!groups.has(subjectKey)) {
                groups.set(subjectKey, {
                    subjectKey,
                    isPencil: card.dataset.isPencil === 'true',
                    cards: []
                });
            }

            groups.get(subjectKey).cards.push(card);
        });

        groups.forEach(group => {
            const wrapper = document.createElement('div');
            wrapper.className = 'table-wrapper';

            const table = document.createElement('table');
            table.className = 'subject-table report-table report-sticky-table';
            table.dataset.subject = group.subjectKey;

            const captionText = group.isPencil
                ? t('reports.pencilReportCaption', { month })
                : t('reports.progressReportCaption', { subject: subjectLabel(group.subjectKey), month });

            table.innerHTML = `
                <caption>${captionText}</caption>
                ${getTheadHTML(group.isPencil)}
                <tbody></tbody>
            `;

            const tbody = table.querySelector('tbody');

            group.cards.forEach(card => {
                const tr = document.createElement('tr');

                    if (group.isPencil) {
                        const pencilPrevLevel = card.querySelector('.pencil-prev-level')?.value || '';
                        const pencilPrevWS = card.querySelector('.pencil-prev-ws')?.value || '';
                        const pencilLevel = card.querySelector('.pencil-level')?.value || '';
                        const pencilWS = card.querySelector('.pencil-ws')?.value || '';
                        tr.innerHTML = `
                            <td>${card.dataset.studentNumber || '-'}</td>
                            <td>${card.dataset.nameCn || '-'}</td>
                            <td>${card.dataset.namePinyin || '-'}</td>
                            <td>${card.dataset.grade || '-'}</td>
                            <td>${card.dataset.subjectLabel || subjectLabel('Pencil')}</td>
                            <td>${createPrintInput(pencilPrevLevel, 'pencil-prev-level')}</td>
                            <td>${createPrintInput(pencilPrevWS, 'pencil-prev-ws', 'number')}</td>
                            <td>${createPrintInput(pencilLevel, 'pencil-level')}</td>
                            <td>${createPrintInput(pencilWS, 'pencil-ws', 'number')}</td>
                        `;
                    } else {
                    const prevLevel = card.querySelector('.prev-level')?.value || '';
                    const prevWS = card.querySelector('.prev-ws')?.value || '';
                    const currLevel = card.querySelector('.curr-level')?.value || '';
                    const currWS = card.querySelector('.curr-ws')?.value || '';

                    const testsContainer = document.createElement('div');
                    testsContainer.className = 'tests-container';

                    card.querySelectorAll('.at-block').forEach(block => {
                        const clone = block.cloneNode(true);

                        clone.querySelector('.remove-at-btn')?.remove();

                        clone.querySelectorAll('input').forEach(input => {
                            input.readOnly = true;
                        });

                        testsContainer.appendChild(clone);
                    });

                    tr.innerHTML = `
                        <td>${card.dataset.studentNumber || '-'}</td>
                        <td>${card.dataset.nameCn || '-'}</td>
                        <td>${card.dataset.namePinyin || '-'}</td>
                        <td>${card.dataset.grade || '-'}</td>
                        <td>${createPrintInput(prevLevel, 'prev-level')}</td>
                        <td>${createPrintInput(prevWS, 'prev-ws', 'number')}</td>
                        <td>${createPrintInput(currLevel, 'curr-level')}</td>
                        <td>${createPrintInput(currWS, 'curr-ws', 'number')}</td>
                        <td colspan="5" style="padding: 0.5rem; min-width: 420px;"></td>
                    `;

                    const atCell = tr.lastElementChild;
                    atCell.innerHTML = '';
                    atCell.appendChild(testsContainer);
                }

                tbody.appendChild(tr);
            });

            wrapper.appendChild(table);
            container.appendChild(wrapper);
        });

        return container;
    }

    if (generateBtn) {
        generateBtn.addEventListener('click', buildReport);
    }

    if (printBtn) {
        printBtn.addEventListener('click', () => {
            let printContainer = null;

            const hasMobileCards = reportOutput.querySelector('.report-card') !== null;

            let details = [];
            let detailsStates = [];

            if (hasMobileCards) {
                printContainer = buildDesktopPrintContainerFromCards();
                document.body.appendChild(printContainer);
                document.body.classList.add('print-desktop-mode');
            } else {
                details = Array.from(document.querySelectorAll('details.at-section'));
                detailsStates = details.map(d => d.open);

                details.forEach(d => {
                    d.open = true;
                });
            }

            const printRoot = printContainer || document;

            const allATBlocks = printRoot.querySelectorAll('.at-block');

            allATBlocks.forEach(block => {
                const dateInput = block.querySelector('.test-date');

                const hasAnyData = Array.from(block.querySelectorAll('input')).some(input => {
                    return input.value && input.value.trim() !== '';
                });

                if (!hasAnyData && dateInput) {
                    block.classList.add('hide-on-print');
                }
            });

            const emptyDates = printRoot.querySelectorAll('.test-date');

            emptyDates.forEach(input => {
                if (!input.value || input.value.trim() === '') {
                    input.classList.add('hide-on-print');
                }
            });

            window.print();

            setTimeout(() => {
                allATBlocks.forEach(block => block.classList.remove('hide-on-print'));
                emptyDates.forEach(input => input.classList.remove('hide-on-print'));

                details.forEach((d, index) => {
                    d.open = detailsStates[index];
                });

                if (printContainer) {
                    printContainer.remove();
                    document.body.classList.remove('print-desktop-mode');
                }
            }, 1000);
        });
    }

    if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
            captureDraftsFromDOM();
            const month = renderedMonth || reportMonthInput?.value;
            const monthDrafts = draftEdits[month] || {};
            const pending = [];
            
            // 🔥 Only process drafts that are explicitly marked as dirty
            Object.entries(monthDrafts).forEach(([studentId, subs]) =>
                Object.entries(subs).forEach(([subjectName, draft]) => {
                    const key = makeDirtyKey(month, studentId, subjectName);
                    if (dirtyRecords.has(key)) {
                        pending.push({ studentId, subjectName, draft });
                    }
                })
            );
            
            if (pending.length === 0) {
                showToast(t('reports.noDataToSave'), 'warning');
                return;
            }
            const saveConfirmed = await showConfirm(
                t('reports.confirmSaveTitle') || '💾 Save Changes',
                t('reports.confirmSave'),
                { okText: t('reports.save') || 'Save' }
            );
            if (!saveConfirmed) return;
            
            showLoader();
            saveBtn.disabled = true;
            saveBtn.textContent = t('reports.saving');
            const batchUpdates = {};
            
            try {
                for (const { studentId, subjectName, draft } of pending) {
                    const cachedStudent = cachedStudents.find(s => s.id === studentId);
                    if (!cachedStudent) continue;
                    const student = cachedStudent.data;
                    const subjects = student.subjects || {};
                    let subjectKey = null, subjectData = null;
                    const matchSubject = (dbName) => subjectName === 'Chinese'
                        ? ['Chinese (Trad)', 'Chinese (Simp)', 'Chinese'].includes(dbName)
                        : dbName === subjectName;
                    if (Array.isArray(subjects)) {
                        const filteredIdx = subjects.findIndex(s => matchSubject((s.name || '').trim()));
                        subjectData = filteredIdx !== -1 ? subjects[filteredIdx] : null;
                        // Use the ORIGINAL DB index, not the filtered-array index
                        subjectKey = subjectData ? (subjectData.__dbKey ?? filteredIdx) : null;
                    } else {
                        for (const key in subjects) {
                            if (matchSubject((subjects[key]?.name || '').trim())) { subjectKey = key; subjectData = subjects[key]; break; }
                        }
                    }
                    if (!subjectData) continue;
                    const basePath = `centers/${centerId}/students/${studentId}/subjects/${subjectKey}`;
                    const isPencilDraft = 'pencilLevel' in draft;
                    if (!isPencilDraft) {
                        if (draft.currLevel && draft.currLevel !== subjectData.currentLevel) {
                            batchUpdates[`${basePath}/currentLevel`] = draft.currLevel;
                            subjectData.currentLevel = draft.currLevel;
                        }
                        const newWS = (draft.currWS || '').trim() !== '' ? parseInt(draft.currWS) : 0;
                        if (newWS !== subjectData.currentWS) {
                            batchUpdates[`${basePath}/currentWS`] = newWS;
                            subjectData.currentWS = newWS;
                        }
                    } else {
                        const pLevel = draft.pencilLevel || '', pWS = draft.pencilWS || '';
                        const oldPencil = subjectData.pencilSkill || {};
                        if (pLevel !== '' || pWS !== '') {
                            if (pLevel !== oldPencil.level) batchUpdates[`${basePath}/pencilSkill/level`] = pLevel;
                            const newPWS = pWS !== '' ? (parseInt(pWS) || 0) : '';
                            if (newPWS !== oldPencil.ws) batchUpdates[`${basePath}/pencilSkill/ws`] = newPWS;
                            subjectData.pencilSkill = { level: pLevel, ws: newPWS };
                        } else if (subjectData.pencilSkill) {
                            batchUpdates[`${basePath}/pencilSkill`] = null;
                            delete subjectData.pencilSkill;
                        }
                        // ✏️ Both fields cleared → don't record an empty month
                        if (pLevel === '' && (pWS || '').trim() === '') continue;
                    }
                        let progArr = Array.isArray(subjectData.progress) ? subjectData.progress : Object.values(subjectData.progress || {});
                        const existing = progArr.find(p => p?.month === month);
                        const entry = { month };

                        if (isPencilDraft) {
                            if (draft.pencilLevel) entry.currLevel = draft.pencilLevel;
                            if ((draft.pencilWS || '').trim() !== '') entry.currWS = parseInt(draft.pencilWS) || 0;
                        } else {
                            if (draft.prevLevel) entry.prevLevel = draft.prevLevel;
                            if (draft.prevWS) entry.prevWS = parseInt(draft.prevWS);
                            if (draft.currLevel) entry.currLevel = draft.currLevel;
                            if ((draft.currWS || '').trim() !== '') entry.currWS = parseInt(draft.currWS) || 0;
                            entry.tests = draft.tests !== undefined ? draft.tests : (existing?.tests || []);
                        }

                        const idx = progArr.findIndex(p => p?.month === month);
                    if (idx >= 0) {
                        const changed = Object.keys(entry).some(k => JSON.stringify(progArr[idx][k]) !== JSON.stringify(entry[k]));
                        if (changed) {
                            progArr[idx] = { ...progArr[idx], ...entry };
                            batchUpdates[`${basePath}/progress/${idx}`] = progArr[idx];
                        }
                    } else {
                        progArr.push(entry);
                        batchUpdates[`${basePath}/progress/${progArr.length - 1}`] = entry;
                    }
                    subjectData.progress = progArr;
                }
                console.log('🧾 REPORT SAVE batchUpdates:', JSON.parse(JSON.stringify(batchUpdates)));
                if (Object.keys(batchUpdates).length > 0) {
                    await update(ref(db), batchUpdates);
                    // 📊 Sync academic progress snapshot ONLY to Student Portal (NEVER touches Audio Levels!)
                    try {
                        const touchedIds = [...new Set(pending.map(p => p.studentId))];
                        const cName = sessionStorage.getItem('selectedCenterName') || '';
                        await Promise.allSettled(touchedIds.map(sid => {
                            const cs = cachedStudents.find(x => x.id === sid);
                            return cs?.data ? syncAcademicProgressOnly(db, sid, cName, cs.data) : null;
                        }));
                    } catch (portalErr) {
                        console.warn('Student Portal progress sync skipped:', portalErr);
                    }
                    showToast(t('reports.savedSuccess'), 'success');
                    
                    // 🔥 Clear dirty state only for the records that were actually saved
                    pending.forEach(({ studentId, subjectName }) => {
                        const key = makeDirtyKey(month, studentId, subjectName);
                        dirtyRecords.delete(key);
                        
                        if (draftEdits[month]?.[studentId]) {
                            delete draftEdits[month][studentId][subjectName];
                            if (Object.keys(draftEdits[month][studentId]).length === 0) {
                                delete draftEdits[month][studentId];
                            }
                        }
                    });
                    
                    if (draftEdits[month] && Object.keys(draftEdits[month]).length === 0) {
                        delete draftEdits[month];
                    }

                    reportOutput.querySelectorAll('[data-student-id][data-subject-name].dirty').forEach(el => {
                        el.classList.remove('dirty');
                    });

                    cacheStudents(cachedStudents);
                    setTimeout(buildReport, 300);
                } else {
                    showToast(t('reports.noChanges'), 'warning');
                    
                    // 🔥 If nothing actually changed in DB, still clear the dirty flags
                    pending.forEach(({ studentId, subjectName }) => {
                        const key = makeDirtyKey(month, studentId, subjectName);
                        dirtyRecords.delete(key);
                    });
                    
                    reportOutput.querySelectorAll('[data-student-id][data-subject-name].dirty').forEach(el => {
                        el.classList.remove('dirty');
                    });
                }
            } catch (err) {
                console.error('Save error:', err);
                showToast(t('reports.saveFailed', { message: err.message }), 'error', 4000);
            } finally {
                hideLoader();
                saveBtn.disabled = false;
                saveBtn.textContent = t('reports.saveChanges');
            }
        });
    }

    setTimeout(() => loadStudents().then(buildReport), 200);
}