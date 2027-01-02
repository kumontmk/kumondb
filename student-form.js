import { auth, db, logout, syncPendingRequests, getCentersMeta } from './auth.js';
import { ref, push, set, get, remove, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t } from './student-form-i18n.js';
import { OVER_F6 } from './grade-rollover.js';
import { getAcademicYearSafe } from './academic-year.js';
import { ensurePoLangStyles, ensurePoLangField, applyPoLangs, readPoLangs, updatePoLangHint, normalizePoLanguages, poLangRequiredMsg } from './po-language.js';
import {
    AUDIO_SUBJECTS,
    evaluateStudentAudioStatus,
    syncStudentAudioPortal,
    removeStudentAudioPortal,
    buildParentShareMessage,
    getUnlockedLevels,
    normalizeAudioLevel
} from './audio-portal-shared.js';


const REQUIRED_PERMISSION = 'editStudent';

// Wait for i18n to be ready
await i18nReady.catch(() => {});

// 🔐 PERMISSION CHECK
const PERM_CACHE_TTL = 5 * 60000;
function readPermCache(uid) {
    try {
        const c = JSON.parse(sessionStorage.getItem('kumonPermCache:' + uid) || 'null');
        if (c && c.ts && (Date.now() - c.ts) < PERM_CACHE_TTL && c.permissions) return c.permissions;
    } catch (e) {}
    return null;
}
function writePermCache(uid, permissions) {
    try {
        sessionStorage.setItem('kumonPermCache:' + uid, JSON.stringify({ ts: Date.now(), permissions: permissions || {} }));
    } catch (e) {}
}
function formPermissionGranted(isAdmin, permissions) {
    const dashPerms = permissions?.dashboardCards || {};
    return isAdmin || dashPerms[REQUIRED_PERMISSION] === true || dashPerms['editStudentDetails'] === true;
}
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.href = 'index.html';
        return;
    }
    const isAdmin = user.email?.toLowerCase() === 'kumonchamps@gmail.com';
    let booted = false;
    const grantAccess = () => {
        if (booted) return;
        booted = true;
        document.getElementById('accessDenied')?.classList.add('hidden');
        document.getElementById('mainContent')?.classList.remove('hidden');
        document.getElementById('page-loader')?.classList.add('hidden');
        initApp();
    };
    const denyAccess = () => {
        document.getElementById('mainContent')?.classList.add('hidden');
        document.getElementById('accessDenied')?.classList.remove('hidden');
        document.getElementById('page-loader')?.classList.add('hidden');
        document.getElementById('backToStudentsBtn')?.addEventListener('click', () => {
            window.location.href = 'students.html';
        });
    };
    // ⚡ Warm boot: trust this session's permission snapshot for instant paint.
    // Firebase Security Rules remain the real enforcement; we revalidate below.
    const cachedPerms = readPermCache(user.uid);
    if (cachedPerms && formPermissionGranted(isAdmin, cachedPerms)) {
        grantAccess();
    }
    try {
        let userData = null;
        const userSnap = await get(ref(db, `users/${user.uid}`));
        if (userSnap.exists()) {
            userData = userSnap.val();
        }
        if (!userData || !userData.permissions) {
            const empSnap = await get(ref(db, 'employees'));
            const empData = empSnap.val();
            if (empData) {
                const matchingEmp = Object.values(empData).find(e => e.email?.toLowerCase() === user.email?.toLowerCase());
                if (matchingEmp) {
                    userData = matchingEmp;
                }
            }
        }
        writePermCache(user.uid, userData?.permissions || {});
        if (formPermissionGranted(isAdmin, userData?.permissions)) {
            grantAccess();
        } else {
            denyAccess();
        }
    } catch (err) {
        console.error("Permission check error:", err);
        if (!booted) window.location.href = 'index.html';
    }
});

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
            // Fallback if modal doesn't exist
            resolve(confirm(message));
            return;
        }

        titleEl.textContent = title || t('studentForm.confirmDefaultTitle');
        msgEl.textContent = message || '';
        okBtn.textContent = options.okText || t('studentForm.confirmDefaultOk');
        cancelBtn.textContent = options.cancelText || t('common.cancel');

        // Style the OK button
        okBtn.classList.toggle('danger', options.danger === true);

        overlay.classList.remove('hidden');

        function cleanup() {
            overlay.classList.add('hidden');
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            overlay.removeEventListener('click', onOverlayClick);
            document.removeEventListener('keydown', onKeydown);
        }

        function onOk() {
            cleanup();
            resolve(true);
        }

        function onCancel() {
            cleanup();
            resolve(false);
        }

        function onOverlayClick(e) {
            if (e.target === overlay) {
                cleanup();
                resolve(false);
            }
        }

        function onKeydown(e) {
            if (e.key === 'Escape') {
                cleanup();
                resolve(false);
            }
        }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        overlay.addEventListener('click', onOverlayClick);
        document.addEventListener('keydown', onKeydown);

        // Focus the OK button for accessibility
        okBtn.focus();
    });
}

function initApp() {
    const SUBJECTS = ['Math', 'Chinese (Trad)', 'Chinese (Simp)', 'English ERP', 'English EFL'];
    const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const SUBJECT_KEY_MAP = {
        'Math': 'studentForm.subjects.math',
        'Chinese (Trad)': 'studentForm.subjects.chineseTrad',
        'Chinese (Simp)': 'studentForm.subjects.chineseSimp',
        'English ERP': 'studentForm.subjects.englishErp',
        'English EFL': 'studentForm.subjects.englishEfl'
    };
    const DAY_FULL_KEY_MAP = {
        'Monday': 'studentForm.daysFull.mon',
        'Tuesday': 'studentForm.daysFull.tue',
        'Wednesday': 'studentForm.daysFull.wed',
        'Thursday': 'studentForm.daysFull.thu',
        'Friday': 'studentForm.daysFull.fri',
        'Saturday': 'studentForm.daysFull.sat',
        'Sunday': 'studentForm.daysFull.sun'
    };
    const STATUS_KEY_MAP = {
        'current': 'studentForm.current',
        'inquiry': 'studentForm.inquiry',
        'pause': 'studentForm.pause',
        'drop': 'studentForm.drop',
        'completer': 'studentForm.completer'
    };
    function subjectLabel(name) {
        const key = SUBJECT_KEY_MAP[name];
        return key ? t(key) : (name || '');
    }
    function dayLabel(day) {
        const key = DAY_FULL_KEY_MAP[day];
        return key ? t(key) : (day || '');
    }
    function statusLabel(st) {
        const key = STATUS_KEY_MAP[String(st || '').toLowerCase()];
        return key ? t(key) : (st || '');
    }
    const SUBJECT_COLORS = {
        'Math': 'subj-Math', 'Chinese (Trad)': 'subj-Chinese', 'Chinese (Simp)': 'subj-Chinese',
        'English ERP': 'subj-ERP', 'English EFL': 'subj-EFL'
    };
    // 🏫 System-wide center abbreviation rules
    const CENTER_ABBREVIATIONS = [
        { match: 'pac tat',  abbr: 'PT' },
        { match: 'mei keng', abbr: 'MK' },
        { match: 'tap siac', abbr: 'TS' },
        { match: 'champs',   abbr: 'C'  }
    ];

    function getCenterAbbr(name) {
        if (!name) return '';
        const lower = name.toLowerCase();
        const rule = CENTER_ABBREVIATIONS.find(r => lower.includes(r.match));
        if (rule) return rule.abbr;
        // Fallback for any future center: strip leading "Kumon" then first 2 chars
        const stripped = name.replace(/^kumon[\s.-]*/i, '').trim();
        return (stripped || name).substring(0, 2).toUpperCase();
    }

    document.getElementById('studentForm')?.setAttribute('novalidate', '');

    const GRADE_ORDER = ['K0', 'K1', 'K2', 'K3', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13'];
    let currentStudentData = null;

    function processPendingRequests(studentData) {
        if (!studentData.subjects) return false;
        const subjects = Array.isArray(studentData.subjects) ? studentData.subjects : Object.values(studentData.subjects);
        const now = new Date();
        const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
        const currentYear = String(now.getFullYear());
        let changed = false;
        subjects.forEach(sub => {
            if (sub.pendingRequest && (sub.status === 'current' || sub.status === 'inquiry')) {
                if (sub.pendingRequest.cancelled) return;
                const pr = sub.pendingRequest;
                let triggerMonth = '', triggerYear = '';
                if (pr.type === 'drop') { triggerMonth = pr.dropMonth; triggerYear = pr.dropYear; } 
                else if (pr.type === 'pause') { triggerMonth = pr.pauseFromMonth; triggerYear = pr.pauseFromYear; }
                if (triggerYear && triggerMonth) {
                    if (triggerYear < currentYear || (triggerYear === currentYear && triggerMonth <= currentMonth)) {
                        if (sub.resumeRequest && !sub.resumeRequest.processed) {
                            sub.status = 'current';
                            sub.resumed = true;
                            sub.resumedAt = new Date().toISOString();
                            delete sub.resumeRequest;
                        } else {
                            sub.status = pr.type;
                            if (pr.type === 'drop') { sub.dropMonth = pr.dropMonth; sub.dropYear = pr.dropYear; sub.dropReason = pr.reason; } 
                            else { sub.pauseFromMonth = pr.pauseFromMonth; sub.pauseFromYear = pr.pauseFromYear; sub.pauseToMonth = pr.pauseToMonth; sub.pauseToYear = pr.pauseToYear; sub.pauseReason = pr.reason; }
                            if (!sub.dropBook) sub.dropBook = {};
                            sub.dropBook.confirmed = true;
                            sub.dropBook.confirmedAt = new Date().toISOString();
                            delete sub.pendingRequest;
                        }
                        changed = true;
                    }
                }
            }
        });
        return changed;
    }

    function processResumeRequests(studentData) {
        if (!studentData.subjects) return false;
        const subjects = Array.isArray(studentData.subjects) ? studentData.subjects : Object.values(studentData.subjects);
        const now = new Date();
        const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
        const currentYear = String(now.getFullYear());
        let changed = false;
        subjects.forEach(sub => {
            if (sub.resumeRequest && !sub.resumeRequest.processed) {
                const { returnMonth, returnYear } = sub.resumeRequest;
                if (returnYear && returnMonth) {
                    if (parseInt(returnYear) < parseInt(currentYear) || 
                        (parseInt(returnYear) === parseInt(currentYear) && parseInt(returnMonth) <= parseInt(currentMonth))) {
                        sub.status = 'current';
                        sub.resumed = true; 
                        sub.resumedAt = now.toISOString();
                        delete sub.resumeRequest;
                        changed = true;
                    }
                }
            }
        });
        return changed;
    }

    let subjectCount = 0;
    let html5QrCode = null;
    let scannerActive = false;
    let originalFormData = null;

    // ============================================
    // 👨‍👩‍👧 FAMILY / SIBLINGS
    // ============================================
    let familyStudentsCache = [];
    let pendingSiblingLinks = {};      // siblingId -> relationship key
    let originalSiblingLinks = {};     // siblingId -> relationship key
    let familySelectedSiblingId = '';

    const tr = (key, fallback) => {
    const val = t(key);
        return (val && val !== key) ? val : fallback;
    };


    function normalizeRelationshipKey(rel) {
        const r = String(rel || '').toLowerCase().trim();
        if (r === 'brother' || r === 'sister' || r === 'sibling') return r;
        return 'sibling';
    }

    function relationshipLabel(relKey) {
        const key = normalizeRelationshipKey(relKey);

        if (key === 'brother') return tr('studentForm.brother', 'Brother');
        if (key === 'sister') return tr('studentForm.sister', 'Sister');

        return tr('studentForm.sibling', 'Sibling');
    }

    function getSiblingKeyFromGender(gender) {
        if (gender === 'Male') return 'brother';
        if (gender === 'Female') return 'sister';
        return 'sibling';
    }

    function computeFamilyStudentStatus(subjects) {
        const list = Array.isArray(subjects)
            ? subjects
            : Object.values(subjects || {});

        if (!list.length) return '';

        const statuses = list.map(s => s?.status || '');

        if (statuses.includes('current')) return 'Current';
        if (statuses.includes('inquiry')) return 'Inquiry';

        if (statuses.every(s => s === 'drop')) return 'Drop';

        if (
            statuses.every(s => ['drop', 'completer'].includes(s)) &&
            statuses.includes('completer')
        ) {
            return 'Completer';
        }

        return 'Pause';
    }
    // ⚡ One shared download of /centers, reused by the center list and family cache
    let rawCentersPromise = null;
    function getRawCenters() {
        if (!rawCentersPromise) {
            rawCentersPromise = get(ref(db, 'centers')).catch(err => {
                rawCentersPromise = null; // allow retry on failure
                throw err;
            });
        }
        return rawCentersPromise;
    }
    async function fetchFamilyStudents() {
    try {
        const snap = await getRawCenters();

        familyStudentsCache = [];
        if (!snap.exists()) return;

        snap.forEach(centerChild => {
            const cId = centerChild.key;
            const cVal = centerChild.val() || {};
            const centerName = cVal.name || cId;
            const students = cVal.students || {};

            Object.entries(students).forEach(([sId, v]) => {
                v = v || {};
                familyStudentsCache.push({
                    id: sId,
                    centerId: cId,
                    centerName: centerName,
                    nameCn: v.nameCn || '',
                    namePinyin: v.namePinyin || '',
                    studentNumber: v.studentNumber || '',
                    grade: v.grade || '',
                    gender: v.gender || '',
                    status: computeFamilyStudentStatus(v.subjects)
                });
            });
        });

        familyStudentsCache.sort((a, b) => {
            const nameA = (a.namePinyin || a.nameCn || '').toLowerCase();
            const nameB = (b.namePinyin || b.nameCn || '').toLowerCase();
            if (nameA < nameB) return -1;
            if (nameA > nameB) return 1;
            return 0;
        });

    } catch (err) {
        console.error('Error fetching family students:', err);
    }
}

    function getFamilyStudent(id) {
        return familyStudentsCache.find(s => s.id === id) || null;
    }

    function isFamilyStudentLinkable(s) {
        if (!s) return false;

        // Cannot link self
        if (studentId && s.id === studentId) return false;

        // Already pending
        if (pendingSiblingLinks[s.id]) return false;

        // For now, hide fully dropped / completed students by default.
        // You can relax this later if you want former students too.
        if (['Drop', 'Completer'].includes(s.status)) return false;

        return true;
    }

    async function loadStudentSiblingLinks(id) {
        pendingSiblingLinks = {};
        originalSiblingLinks = {};

        if (!centerId || !id) return;

        try {
            const snap = await get(ref(db, `centers/${centerId}/studentSiblingLinks/${id}`));
            if (!snap.exists()) return;

            snap.forEach(child => {
                const val = child.val();
                const isObj = val && typeof val === 'object';

                pendingSiblingLinks[child.key] = {
                    relationship: normalizeRelationshipKey(isObj ? val.relationship : val),
                    // Old same-center links don't have siblingCenterId → default to current center
                    centerId: (isObj && val.siblingCenterId) ? val.siblingCenterId : centerId
                };
            });

            originalSiblingLinks = JSON.parse(JSON.stringify(pendingSiblingLinks));

        } catch (err) {
            console.error('Error loading sibling links:', err);
        }
    }

    function resolveFamilyRelationship(siblingId, choice) {
        if (choice && choice !== 'auto') {
            return normalizeRelationshipKey(choice);
        }

        const sibling = getFamilyStudent(siblingId);
        return getSiblingKeyFromGender(sibling?.gender || '');
    }

    function hideFamilySearchDropdown() {
        const dropdown = document.getElementById('familySiblingSearchDropdown');
        if (dropdown) dropdown.classList.add('hidden');
    }

    function renderFamilySelectedChip() {
        const chip = document.getElementById('familySelectedSibling');
        if (!chip) return;

        if (!familySelectedSiblingId) {
            chip.classList.add('hidden');
            chip.innerHTML = '';
            return;
        }

        const s = getFamilyStudent(familySelectedSiblingId);
        const name = s?.nameCn || s?.namePinyin || tr('studentForm.unknown', 'Unknown');

        chip.classList.remove('hidden');
        chip.innerHTML = `
            <span class="family-selected-chip">
                ${tr('studentForm.selectedSibling', 'Selected')}:
                <strong>${name}</strong>
                <button type="button" id="clearFamilySelectionBtn">×</button>
            </span>
        `;

        chip.querySelector('#clearFamilySelectionBtn')?.addEventListener('click', () => {
            familySelectedSiblingId = '';
            renderFamilySelectedChip();
        });
    }

    function renderFamilyTab() {
    const list = document.getElementById('familySiblingsList');
    const noSiblings = document.getElementById('familyNoSiblings');
    if (!list) return;

    list.innerHTML = '';

    const entries = Object.entries(pendingSiblingLinks).sort((a, b) => {
        const sa = getFamilyStudent(a[0]);
        const sb = getFamilyStudent(b[0]);
        const nameA = (sa?.namePinyin || sa?.nameCn || '').toLowerCase();
        const nameB = (sb?.namePinyin || sb?.nameCn || '').toLowerCase();
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
        return 0;
    });

    if (noSiblings) noSiblings.classList.toggle('hidden', entries.length > 0);

    entries.forEach(([siblingId, info]) => {
        const s = getFamilyStudent(siblingId);
        const card = document.createElement('div');
        card.className = 'sibling-card';

        const name = s?.nameCn || s?.namePinyin || tr('studentForm.unknown', 'Unknown');
        const pinyin = s?.namePinyin || '';
        const grade = s?.grade || '';
        const studentNumber = s?.studentNumber || '';
        const status = s?.status || '';
        const isOtherCenter = (info.centerId || centerId) !== centerId;
        const centerAbbr = isOtherCenter ? getCenterAbbr(s?.centerName || '') : '';

        card.innerHTML = `
            <div>
                <div class="sibling-name">${name}</div>
                <div class="sibling-meta">
                    ${[pinyin, grade, studentNumber].filter(Boolean).join(' • ')}
                </div>
                <div class="sibling-tags">
                    <span class="sibling-relationship">${relationshipLabel(info.relationship)}</span>
                    ${status ? `<span class="sibling-status">${statusLabel(status)}</span>` : ''}
                    ${centerAbbr ? `<span class="sibling-status" title="${(s?.centerName || '').replace(/"/g, '&quot;')}">🏫 ${centerAbbr}</span>` : ''}
                </div>
            </div>
            <button type="button" class="danger remove-sibling-btn">
                ${tr('studentForm.remove', 'Remove')}
            </button>
        `;

        card.querySelector('.remove-sibling-btn')?.addEventListener('click', async () => {
            const ok = await showConfirm(
                tr('studentForm.removeSiblingTitle', '👨‍👩‍👧 Remove Sibling'),
                tr('studentForm.removeSiblingConfirm', 'Remove this sibling link?'),
                { danger: true, okText: tr('studentForm.remove', 'Remove') }
            );
            if (!ok) return;
            delete pendingSiblingLinks[siblingId];
            renderFamilyTab();
        });

        list.appendChild(card);
    });

    renderFamilySelectedChip();
}

    function updateFamilySearchDropdown() {
        const input = document.getElementById('familySiblingSearchInput');
        const dropdown = document.getElementById('familySiblingSearchDropdown');

        if (!input || !dropdown) return;

        const term = input.value.trim().toLowerCase();

        dropdown.innerHTML = '';

        if (!term) {
            dropdown.classList.add('hidden');
            return;
        }

        const matches = familyStudentsCache.filter(s => {
            if (!isFamilyStudentLinkable(s)) return false;

            const text = `${s.nameCn || ''} ${s.namePinyin || ''} ${s.studentNumber || ''}`.toLowerCase();
            return text.includes(term);
        }).slice(0, 50);

        if (!matches.length) {
            dropdown.innerHTML = `<li class="no-results">${tr('studentForm.noStudentsFound', 'No students found')}</li>`;
            dropdown.classList.remove('hidden');
            return;
        }

        matches.forEach(s => {
            const li = document.createElement('li');
            li.setAttribute('data-id', s.id);

            const nameContainer = document.createElement('span');
            nameContainer.className = 'student-name-container';

            const cn = document.createElement('span');
            cn.className = 'student-name-cn';
            cn.textContent = s.nameCn || t('studentForm.na');

            const py = document.createElement('span');
            py.className = 'student-name-pinyin';
            py.textContent = s.namePinyin || '';

            nameContainer.appendChild(cn);
            nameContainer.appendChild(py);

            const right = document.createElement('span');
            right.className = 'student-grade';
            const centerAbbr = s.centerId !== centerId ? getCenterAbbr(s.centerName) : '';
            right.textContent = [s.grade, centerAbbr, statusLabel(s.status)].filter(Boolean).join(' • ');

            li.appendChild(nameContainer);
            li.appendChild(right);

            li.addEventListener('mousedown', (e) => {
                e.preventDefault();
                selectFamilySiblingCandidate(s);
            });

            dropdown.appendChild(li);
        });

        dropdown.classList.remove('hidden');
    }

    function selectFamilySiblingCandidate(s) {
        familySelectedSiblingId = s.id;

        const input = document.getElementById('familySiblingSearchInput');
        if (input) input.value = '';

        hideFamilySearchDropdown();
        renderFamilySelectedChip();
    }

    function addSelectedFamilySibling() {
        if (!familySelectedSiblingId) {
            return showError(tr('studentForm.selectSiblingFirst', '⚠️ Please choose a sibling from the search list.'));
        }
        if (studentId && familySelectedSiblingId === studentId) {
            return showError(tr('studentForm.cannotAddSelf', '⚠️ A student cannot be their own sibling.'));
        }
        if (pendingSiblingLinks[familySelectedSiblingId]) {
            return showError(tr('studentForm.siblingAlreadyAdded', '⚠️ This sibling is already added.'));
        }

        const choice = document.getElementById('familyRelationshipSelect')?.value || 'auto';

        const sibling = getFamilyStudent(familySelectedSiblingId);

        pendingSiblingLinks[familySelectedSiblingId] = {
            relationship: resolveFamilyRelationship(familySelectedSiblingId, choice),
            centerId: sibling?.centerId || centerId
        };

        familySelectedSiblingId = '';

        renderFamilyTab();
    }

    function initFamilyTab() {
        const searchInput = document.getElementById('familySiblingSearchInput');
        const addBtn = document.getElementById('addFamilySiblingBtn');

        // Fallback for placeholder in case data-i18n-placeholder isn't parsed by your core
        if (searchInput) {
            searchInput.placeholder = tr('studentForm.searchSiblingPlaceholder', 'Search sibling by name / student number');
            searchInput.addEventListener('input', updateFamilySearchDropdown);
            searchInput.addEventListener('focus', updateFamilySearchDropdown);
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') hideFamilySearchDropdown();
            });
        }

        if (addBtn) addBtn.addEventListener('click', addSelectedFamilySibling);

        document.addEventListener('click', (e) => {
            if (!e.target.closest('.family-search-wrapper')) hideFamilySearchDropdown();
        });
    }

    async function syncStudentSiblingLinks(savedStudentId) {
    if (!centerId || !savedStudentId) return;

    const updates = {};
    const now = new Date().toISOString();
    const uid = auth.currentUser?.uid || '';

    const currentGender = document.getElementById('gender')?.value || '';
    const reverseRelKey = getSiblingKeyFromGender(currentGender);

    const desired = pendingSiblingLinks || {};
    const original = originalSiblingLinks || {};

    // Remove old links no longer in the form
    Object.keys(original).forEach(siblingId => {
        if (!(siblingId in desired)) {
            const oldCenter = original[siblingId]?.centerId || centerId;
            updates[`centers/${centerId}/studentSiblingLinks/${savedStudentId}/${siblingId}`] = null;
            updates[`centers/${oldCenter}/studentSiblingLinks/${siblingId}/${savedStudentId}`] = null;
        }
    });

    // Add / update links (each side stored in its own center)
    Object.entries(desired).forEach(([siblingId, info]) => {
        const relationship = normalizeRelationshipKey(info.relationship);
        const sibCenter = info.centerId || centerId;

        updates[`centers/${centerId}/studentSiblingLinks/${savedStudentId}/${siblingId}`] = {
            relationship,
            reverseRelationship: reverseRelKey,
            siblingCenterId: sibCenter,
            updatedAt: now,
            updatedBy: uid
        };

        updates[`centers/${sibCenter}/studentSiblingLinks/${siblingId}/${savedStudentId}`] = {
            relationship: reverseRelKey,
            reverseRelationship: relationship,
            siblingCenterId: centerId,
            updatedAt: now,
            updatedBy: uid
        };
    });

    if (Object.keys(updates).length) {
        await update(ref(db), updates);
    }

    originalSiblingLinks = JSON.parse(JSON.stringify(desired));
    }

      // ============================================
  // 🔗 AUTO-SYNC FAMILY PORTAL SNAPSHOT
  //    Keeps parent request links up-to-date every time a student is saved
  // ============================================
  function buildPortalStudentSnapshot(sid, s) {
    const subjects = (Array.isArray(s.subjects) ? s.subjects : Object.values(s.subjects || {}))
      .filter(x => x && x.status === 'current' && x.name)
      .map(x => ({
        name: x.name,
        level: x.currentLevel || x.startLevel || '',
        timeslots: (Array.isArray(x.timeslots) ? x.timeslots : Object.values(x.timeslots || {})).map(ts => ({
          center: ts.center || '',
          centerName: (allCenters.find(c => c.id === ts.center) || {}).name || '',
          day: ts.day || '',
          time: ts.time || ''
        }))
      }));
      return {
        v: 2,
        centerId: centerId,
      centerName: (allCenters.find(c => c.id === centerId) || {}).name || '',
      nameCn: s.nameCn || '',
      namePinyin: s.namePinyin || '',
      nickname: s.nickname || '',
      grade: s.grade || '',
      school: s.school || '',
      studentNumber: s.studentNumber || '',
      subjects
    };
  }

  async function syncFamilyPortalsSnapshot(savedStudentId, studentData) {
    if (!savedStudentId || !studentData) return;
    try {
      const snap = await get(ref(db, 'publicFamilyLinks'));
      if (!snap.exists()) return;
      const updates = {};
      const snapshot = buildPortalStudentSnapshot(savedStudentId, studentData);
      snap.forEach(centerChild => {
        const cid = centerChild.key;
        const tokens = centerChild.val() || {};
        Object.entries(tokens).forEach(([token, p]) => {
          if (p?.students?.[savedStudentId]) {
            updates[`publicFamilyLinks/${cid}/${token}/students/${savedStudentId}`] = snapshot;
          }
        });
      });
      if (Object.keys(updates).length) {
        await update(ref(db), updates);
        console.log(`🔗 Synced student snapshot to ${Object.keys(updates).length} family portal(s).`);
      }
    } catch (err) {
      console.error('Family portal snapshot sync error:', err);
    }
  }

    async function cleanupStudentSiblingLinks(id) {
    if (!centerId || !id) return;

    try {
        const snap = await get(ref(db, `centers/${centerId}/studentSiblingLinks/${id}`));

        const updates = {};
        updates[`centers/${centerId}/studentSiblingLinks/${id}`] = null;

        if (snap.exists()) {
            snap.forEach(child => {
                const val = child.val();
                const sibCenter = (val && typeof val === 'object' && val.siblingCenterId)
                    ? val.siblingCenterId
                    : centerId;
                updates[`centers/${sibCenter}/studentSiblingLinks/${child.key}/${id}`] = null;
            });
        }

        await update(ref(db), updates);

    } catch (err) {
        console.error('Error cleaning up sibling links:', err);
    }
    }

    async function moveStudentSiblingLinks(id, targetCenterId) {
    if (!centerId || !id || !targetCenterId) return;

    try {
        const snap = await get(ref(db, `centers/${centerId}/studentSiblingLinks/${id}`));

        const updates = {};
        const now = new Date().toISOString();
        const uid = auth.currentUser?.uid || '';

        updates[`centers/${centerId}/studentSiblingLinks/${id}`] = null;

        if (snap.exists()) {
            snap.forEach(child => {
                const sibId = child.key;
                const raw = child.val();
                const val = (raw && typeof raw === 'object') ? raw : {};
                const sibCenter = val.siblingCenterId || centerId;

                // Forward link moves to the new center
                updates[`centers/${targetCenterId}/studentSiblingLinks/${id}/${sibId}`] = {
                    relationship: val.relationship || 'sibling',
                    reverseRelationship: val.reverseRelationship || 'sibling',
                    siblingCenterId: sibCenter,
                    updatedAt: now,
                    updatedBy: uid
                };

                // Reverse link on the sibling's side now points to the new center
                updates[`centers/${sibCenter}/studentSiblingLinks/${sibId}/${id}`] = {
                    relationship: val.reverseRelationship || 'sibling',
                    reverseRelationship: val.relationship || 'sibling',
                    siblingCenterId: targetCenterId,
                    updatedAt: now,
                    updatedBy: uid
                };
            });
        }

        await update(ref(db), updates);

    } catch (err) {
        console.error('Error moving sibling links:', err);
    }
}

    initFamilyTab();

    const centerId = sessionStorage.getItem('selectedCenter');
    const urlParams = new URLSearchParams(window.location.search);
    const studentId = urlParams.get('id');
    const isEdit = !!studentId;
    const formTitleEl = document.getElementById('formTitle');
    if (formTitleEl) formTitleEl.textContent = isEdit ? t('studentForm.editStudent') : t('studentForm.addStudent');

    const returnUrl = urlParams.get('returnUrl') || 'students.html';

    function navigateBack() {
        window.location.href = returnUrl;
    }

    let allStudentsList = [];
    let filteredStudentsList = [];
    let currentListIndex = -1;
    const searchParam = urlParams.get('search') || '';
    const searchInput = document.getElementById('studentSearchInput');
    const searchDropdown = document.getElementById('searchDropdown');
    let activeDropdownIndex = -1;

    async function fetchStudentList() {
        try {
            const snap = await get(ref(db, `centers/${centerId}/students`));
            if (!snap.exists()) return [];
            const list = [];
            snap.forEach(child => {
                const val = child.val();
                list.push({
                    id: child.key,
                    namePinyin: val.namePinyin || '',
                    nameCn: val.nameCn || '',
                    grade: val.grade || '',
                    studentNumber: val.studentNumber || ''
                });
            });
            return list;
        } catch (err) {
            console.error("Error fetching student list:", err);
            return [];
        }
    }

    function sortStudentList(list) {
        return list.sort((a, b) => {
            const nameA = (a.namePinyin || a.nameCn || '').toLowerCase();
            const nameB = (b.namePinyin || b.nameCn || '').toLowerCase();
            if (nameA < nameB) return -1;
            if (nameA > nameB) return 1;
            const gradeA = GRADE_ORDER.indexOf(a.grade);
            const gradeB = GRADE_ORDER.indexOf(b.grade);
            const gA = gradeA === -1 ? 999 : gradeA;
            const gB = gradeB === -1 ? 999 : gradeB;
            if (gA < gB) return -1;
            if (gA > gB) return 1;
            const numA = a.studentNumber || '';
            const numB = b.studentNumber || '';
            if (numA < numB) return -1;
            if (numA > numB) return 1;
            return 0;
        });
    }

    function updateNavUI() {
        const prevBtn = document.getElementById('prevStudentBtn');
        const nextBtn = document.getElementById('nextStudentBtn');
        const indicator = document.getElementById('studentPositionIndicator');
        if (currentListIndex === -1) {
            if (prevBtn) prevBtn.disabled = true;
            if (nextBtn) nextBtn.disabled = true;
            if (indicator) indicator.textContent = t('studentForm.notInList');
            return;
        }
        if (prevBtn) prevBtn.disabled = currentListIndex === 0;
        if (nextBtn) nextBtn.disabled = currentListIndex >= filteredStudentsList.length - 1;
        if (indicator) indicator.textContent = `${currentListIndex + 1} / ${filteredStudentsList.length}`;
    }

    function navigateToStudent(direction) {
        let newIndex = currentListIndex + direction;
        if (newIndex < 0 || newIndex >= filteredStudentsList.length) return;
        const newStudentId = filteredStudentsList[newIndex].id;
        navigateToStudentById(newStudentId);
    }

    function navigateToStudentById(id) {
        hideSearchDropdown();
        if (id === studentId) return;
        const url = new URL(window.location);
        url.searchParams.set('id', id);
        window.location.href = url.toString(); 
    }

    function updateSearchDropdown(term) {
        if (!searchDropdown) return;
        if (!term) {
            hideSearchDropdown();
            filteredStudentsList = [...allStudentsList];
            currentListIndex = filteredStudentsList.findIndex(s => s.id === studentId);
            updateNavUI();
            return;
        }
        const lowerTerm = term.toLowerCase();
        const matches = allStudentsList.filter(s => 
            (s.namePinyin || '').toLowerCase().includes(lowerTerm) ||
            (s.nameCn || '').toLowerCase().includes(lowerTerm) ||
            (s.studentNumber || '').toLowerCase().includes(lowerTerm)
        );
        filteredStudentsList = matches;
        currentListIndex = filteredStudentsList.findIndex(s => s.id === studentId);
        updateNavUI();
        searchDropdown.innerHTML = '';
        activeDropdownIndex = -1;
        if (matches.length === 0) {
            searchDropdown.innerHTML = `<li class="no-results">${t('studentForm.noStudentsFound')}</li>`;
        } else {
            matches.slice(0, 50).forEach(s => { 
                const li = document.createElement('li');
                li.setAttribute('data-id', s.id);
                const nameContainer = document.createElement('span');
                nameContainer.className = 'student-name-container';
                const cnSpan = document.createElement('span');
                cnSpan.className = 'student-name-cn';
                cnSpan.textContent = s.nameCn || t('studentForm.na');
                const pySpan = document.createElement('span');
                pySpan.className = 'student-name-pinyin';
                pySpan.textContent = s.namePinyin || '';
                nameContainer.appendChild(cnSpan);
                nameContainer.appendChild(pySpan);
                const gradeSpan = document.createElement('span');
                gradeSpan.className = 'student-grade';
                gradeSpan.textContent = s.grade || '';
                li.appendChild(nameContainer);
                li.appendChild(gradeSpan);
                li.addEventListener('mousedown', (e) => {
                    e.preventDefault(); 
                    navigateToStudentById(s.id);
                });
                searchDropdown.appendChild(li);
            });
        }
        searchDropdown.classList.remove('hidden');
    }

    function updateActiveDropdownItem(items) {
        items.forEach((item, idx) => {
            if (idx === activeDropdownIndex) {
                item.classList.add('active');
                item.scrollIntoView({ block: 'nearest' });
            } else {
                item.classList.remove('active');
            }
        });
    }

    function hideSearchDropdown() {
        if (searchDropdown) {
            searchDropdown.classList.add('hidden');
            activeDropdownIndex = -1;
        }
    }

    async function initNavigation() {
        const navBar = document.getElementById('student-nav-bar');
        if (!isEdit) {
            if (navBar) navBar.style.display = 'none';
            return;
        }
        const prevBtnInit = document.getElementById('prevStudentBtn');
        const nextBtnInit = document.getElementById('nextStudentBtn');
        const indicatorInit = document.getElementById('studentPositionIndicator');
        if (prevBtnInit) prevBtnInit.disabled = true;
        if (nextBtnInit) nextBtnInit.disabled = true;
        if (indicatorInit) indicatorInit.textContent = '…';
        if (searchInput) {
            searchInput.value = searchParam; 
            searchInput.addEventListener('input', (e) => {
                const term = e.target.value;
                const url = new URL(window.location);
                if (term) {
                    url.searchParams.set('search', term);
                } else {
                    url.searchParams.delete('search');
                }
                window.history.replaceState({}, '', url); 
                updateSearchDropdown(term);
            });
            searchInput.addEventListener('focus', () => {
                if (searchInput.value) {
                    updateSearchDropdown(searchInput.value);
                }
            });
            searchInput.addEventListener('keydown', (e) => {
                if (!searchDropdown || searchDropdown.classList.contains('hidden')) {
                    if (e.key === 'ArrowLeft') navigateToStudent(-1);
                    if (e.key === 'ArrowRight') navigateToStudent(1);
                    return;
                }
                const items = searchDropdown.querySelectorAll('li[data-id]');
                if (items.length === 0) return;
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    activeDropdownIndex = (activeDropdownIndex + 1) % items.length;
                    updateActiveDropdownItem(items);
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    activeDropdownIndex = (activeDropdownIndex - 1 + items.length) % items.length;
                    updateActiveDropdownItem(items);
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (activeDropdownIndex >= 0 && items[activeDropdownIndex]) {
                        const selectedId = items[activeDropdownIndex].getAttribute('data-id');
                        navigateToStudentById(selectedId);
                    }
                } else if (e.key === 'Escape') {
                    hideSearchDropdown();
                    searchInput.blur();
                }
            });
        }
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.search-input-wrapper')) {
                hideSearchDropdown();
            }
        });
        document.getElementById('prevStudentBtn')?.addEventListener('click', () => navigateToStudent(-1));
        document.getElementById('nextStudentBtn')?.addEventListener('click', () => navigateToStudent(1));
        document.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
            if (e.key === 'ArrowLeft') navigateToStudent(-1);
            if (e.key === 'ArrowRight') navigateToStudent(1);
        });
        const loadNavList = async () => {
            allStudentsList = sortStudentList(await fetchStudentList());
            const term = (searchInput?.value || '').trim().toLowerCase();
            filteredStudentsList = term
                ? allStudentsList.filter(s =>
                    (s.namePinyin || '').toLowerCase().includes(term) ||
                    (s.nameCn || '').toLowerCase().includes(term) ||
                    (s.studentNumber || '').toLowerCase().includes(term))
                : [...allStudentsList];
            currentListIndex = filteredStudentsList.findIndex(s => s.id === studentId);
            updateNavUI();
        };
        if ('requestIdleCallback' in window) {
            requestIdleCallback(() => { loadNavList(); }, { timeout: 2500 });
        } else {
            setTimeout(loadNavList, 1200);
        }
    }

    initNavigation();

    function showError(msg) {
        const modal = document.getElementById('errorModal');
        if (modal) {
            const msgEl = document.getElementById('errorMessage');
            if (msgEl) msgEl.textContent = msg;
            modal.classList.remove('hidden');
            modal.style.display = 'flex';
            modal.style.zIndex = '10000';
        } else { 
            showToast(msg, 'error', 4000);
        }
    }

    function hideErrorModal() {
        const modal = document.getElementById('errorModal');
        if (modal) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    }

    document.getElementById('closeErrorBtn')?.addEventListener('click', hideErrorModal);
    document.getElementById('errorModal')?.addEventListener('click', (e) => { if (e.target.id === 'errorModal') hideErrorModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideErrorModal(); });

    function hideLoader() {
        const loader = document.getElementById('page-loader');
        if (loader) setTimeout(() => loader.classList.add('hidden'), 300);
    }
    function showLoader() {
        document.getElementById('page-loader')?.classList.remove('hidden');
    }

    function getWSDropdownOptions(currentValue = '') {
        let opts = `<option value="">${t('studentForm.selectWS')}</option>`;
        const currentStr = String(currentValue);
        for (let i = 1; i <= 191; i += 10) {
            const val = i.toString();
            opts += `<option value="${val}" ${val === currentStr ? 'selected' : ''}>${val}</option>`;
        }
        return opts;
    }

    function initOtherInputs() {
        const fields = ['grade', 'school', 'nationality'];
        fields.forEach(fieldId => {
            const select = document.getElementById(fieldId);
            const otherInput = document.getElementById(fieldId + 'Other');
            if (select && otherInput) {
                if (select.value === 'Other') {
                    otherInput.classList.add('visible');
                    otherInput.required = true;
                    select.required = false;
                } else {
                    otherInput.classList.remove('visible');
                    otherInput.required = false;
                    select.required = true;
                }
                select.addEventListener('change', () => {
                    if (select.value === 'Other') {
                        otherInput.classList.add('visible');
                        otherInput.focus();
                        otherInput.required = true;
                        select.required = false;
                    } else {
                        otherInput.classList.remove('visible');
                        otherInput.required = false;
                        select.required = true;
                    }
                });
            }
        });
    }

    // "Over F6" terminal grade option (set by the Aug 15 rollover, editable if ever needed)
    const gradeSelectEl = document.getElementById('grade');
    if (gradeSelectEl && !gradeSelectEl.querySelector(`option[value="${OVER_F6}"]`)) {
        const opt = document.createElement('option');
        opt.value = OVER_F6;
        opt.textContent = tr('studentForm.overF6', OVER_F6);
        const otherOpt = gradeSelectEl.querySelector('option[value="Other"]');
        gradeSelectEl.insertBefore(opt, otherOpt);
    }

    function updateAgeDisplay() {
        const bdayEl = document.getElementById('birthday');
        const ageEl = document.getElementById('ageDisplay');
        if (!ageEl) return;
        const bday = bdayEl?.value;
        if (!bday) { ageEl.value = ''; return; }
        const today = new Date();
        const birth = new Date(bday);
        let age = today.getFullYear() - birth.getFullYear();
        const m = today.getMonth() - birth.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
        ageEl.value = age >= 0 ? `${age}${t('studentForm.yr')}` : '';
    }

    document.getElementById('birthday')?.addEventListener('input', updateAgeDisplay);
    setInterval(updateAgeDisplay, 60000);

    function updateOverallStatus() {
        const statuses = Array.from(document.querySelectorAll('.subject-entry')).map(e => e.querySelector('.status')?.value || 'drop');
        const overall = document.getElementById('overallStatus');
        if (!overall) return;
        if (statuses.length === 0) { overall.value = statusLabel('drop'); return; }
        const hasCurrent = statuses.some(s => s === 'current');
        const hasInquiry = statuses.some(s => s === 'inquiry');
        const allDrop = statuses.every(s => s === 'drop');
        const allFinished = statuses.every(s => s === 'drop' || s === 'completer');
        const hasCompleter = statuses.some(s => s === 'completer');
        if (hasCurrent) overall.value = statusLabel('current');
        else if (hasInquiry) overall.value = statusLabel('inquiry');
        else if (allDrop) overall.value = statusLabel('drop');
        else if (allFinished && hasCompleter) overall.value = statusLabel('completer');
        else overall.value = statusLabel('pause');
    }

    function updateCurrentLevelsSummary() {
        const summaryContainer = document.getElementById('currentLevelsSummary');
        if (!summaryContainer) return;
        const entries = document.querySelectorAll('.subject-entry');
        let hasSubjects = false;
        let html = '';
        entries.forEach(entry => {
            const status = entry.querySelector('.status')?.value;
            if (status === 'inquiry') return;
            const subjectName = entry.querySelector('.subject-name')?.value || t('studentForm.unknown');
            const currentLevel = entry.querySelector('.current-level-display')?.value || t('studentForm.notSet');
            hasSubjects = true;
            let pillStyle = '';
            let colorClass = 'subj-Math';
            if (status === 'drop' || status === 'pause') {
                pillStyle = 'background: #9ca3af !important; color: #fff !important;';
            } else if (status === 'completer') {
                pillStyle = 'background: #FFD700 !important; color: #333 !important;';
            } else {
                if (subjectName.includes('Chinese')) colorClass = 'subj-Chinese';
                else if (subjectName.includes('ERP')) colorClass = 'subj-ERP';
                else if (subjectName.includes('EFL')) colorClass = 'subj-EFL';
            }
            html += `<div style="background:var(--dm-surface-2, #f8f9fa); padding:0.75rem; border-radius:8px; border-left:4px solid var(--primary);">
                <div style="font-size:0.85rem; color:var(--text-light); margin-bottom:0.25rem;">
                    ${subjectLabel(subjectName)} <span style="font-size:0.75rem; color:#888;">(${statusLabel(status)})</span>
                </div>
                <div class="slot-pill ${colorClass}" style="margin:0; min-width:auto; padding:0.4rem 0.8rem; font-size:0.9rem; display:inline-block; ${pillStyle}">
                    ${currentLevel}
                </div>
            </div>`;
        });
        summaryContainer.innerHTML = hasSubjects ? html : `<p class="hint" style="grid-column: 1 / -1; margin:0;">${t('studentForm.currentLevelsHint')}</p>`;
    }

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            const targetId = `tab-${btn.dataset.tab}`;
            document.getElementById(targetId)?.classList.add('active');
            if (btn.dataset.tab === 'schedule') renderSchedule();
            if (btn.dataset.tab === 'dt-at') renderATTable();
            if (btn.dataset.tab === 'family') renderFamilyTab();
            if (btn.dataset.tab === 'audio') renderAudioPortalTab();
        });
    });

    // ============================================
    // 🎧 AUDIO PORTAL TAB STATE & LIVE PREVIEW
    // ============================================
    let audioPortalState = { enabled: true, customPin: '', levels: {}, levelsInitialized: false };
    let audioPortalLastLoginKey = '';
    let audioPortalSyncedAt = '';
    const apEscapeHtml = (str) => String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function getLiveStudentDraftForAudio() {
        const subjects = [];
        document.querySelectorAll('.subject-entry').forEach(entry => {
            const name = entry.querySelector('.subject-name')?.value || '';
            const status = entry.querySelector('.status')?.value || '';
            const currentLevel = entry.querySelector('.current-level-db')?.value || '';
            const startLevel = entry.querySelector('.start-level')?.value || '';
            if (name) subjects.push({ name, status, currentLevel, startLevel });
        });
        return {
            nickname: document.getElementById('nickname')?.value?.trim() || '',
            nameCn: document.getElementById('nameCn')?.value?.trim() || '',
            namePinyin: document.getElementById('namePinyin')?.value?.trim() || '',
            email: document.getElementById('email')?.value?.trim() || '',
            phone: {
                mom: document.getElementById('phoneMom')?.value?.trim() || '',
                dad: document.getElementById('phoneDad')?.value?.trim() || '',
                own: document.getElementById('phoneOwn')?.value?.trim() || '',
            },
            subjects,
            audioPortal: {
                enabled: audioPortalState.enabled !== false,
                customPin: String(audioPortalState.customPin || '').trim(),
                levels: { ...(audioPortalState.levels || {}) },
                levelsInitialized: !!audioPortalState.levelsInitialized,
                lastLoginKey: audioPortalLastLoginKey,
            },
        };
    }

    function loadAudioPortalStateFromRecord(s) {
        const ap = (s && typeof s.audioPortal === 'object' && s.audioPortal) ? s.audioPortal : {};
        const savedLevels = (ap.levels && typeof ap.levels === 'object') ? { ...ap.levels } : {};
        audioPortalState = {
            enabled: ap.enabled !== false,
            customPin: String(ap.customPin || '').trim(),
            levels: savedLevels,
            levelsInitialized: Boolean(ap.levelsInitialized) || Object.keys(savedLevels).length > 0,
        };
        audioPortalLastLoginKey = String(ap.lastLoginKey || '').trim();
        audioPortalSyncedAt = String(ap.syncedAt || '').trim();

        const enabledEl = document.getElementById('audioPortalEnabled');
        const customPinEl = document.getElementById('audioCustomPin');
        if (enabledEl) enabledEl.checked = audioPortalState.enabled;
        if (customPinEl) customPinEl.value = audioPortalState.customPin;
    }

    function collectAudioPortalData() {
        const enabledEl = document.getElementById('audioPortalEnabled');
        const customPinEl = document.getElementById('audioCustomPin');
        const enabled = enabledEl ? !!enabledEl.checked : audioPortalState.enabled !== false;
        const customPin = customPinEl ? customPinEl.value.trim() : String(audioPortalState.customPin || '').trim();
        const sortedLevels = {};
        Object.keys(audioPortalState.levels || {}).sort().forEach(k => {
            sortedLevels[k] = String(audioPortalState.levels[k] ?? '').trim();
        });
        return {
            enabled,
            customPin,
            levels: sortedLevels,
            levelsInitialized: !!audioPortalState.levelsInitialized,
        };
    }

    let audioActivityLoadedForId = '';
    async function loadAudioActivityForStudent(sid) {
        const card = document.getElementById('audioActivityCard');
        const body = document.getElementById('audioActivityBody');
        const meta = document.getElementById('audioLastSyncMeta');
        if (!card || !body) return;
        if (!sid) {
            card.classList.add('hidden');
            return;
        }
        if (meta) {
            meta.textContent = audioPortalSyncedAt
                ? t('studentForm.audioSyncedAt', { time: new Date(audioPortalSyncedAt).toLocaleString() })
                : t('studentForm.audioNotSynced');
        }
        if (audioActivityLoadedForId === sid) return;
        audioActivityLoadedForId = sid;
        try {
            const snap = await get(ref(db, `publicAudioProgress/${sid}`));
            card.classList.remove('hidden');
            if (!snap.exists()) {
                body.innerHTML = `<p class="hint" style="grid-column:1/-1;margin:0;">${t('studentForm.audioNoActivity')}</p>`;
                return;
            }
            const p = snap.val() || {};
            const completedCount = Object.keys(p.completed || {}).length;
            const totalSec = Object.values(p.dailySeconds || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
            const totalMins = Math.round(totalSec / 60);
            const streak = Number(p.streak?.current || 0);
            const lastLogin = p.lastLoginAt ? new Date(p.lastLoginAt).toLocaleDateString() : '—';
            const lastTrack = p.lastPlayed?.title
                ? `${subjectLabel(p.lastPlayed.subject || '')} ${p.lastPlayed.level || ''} · ${p.lastPlayed.title}`
                : '—';
            body.innerHTML = `
                <div class="ap-stat-tile"><div class="ap-stat-num">${completedCount}</div><div class="ap-stat-lbl">${t('studentForm.audioTracksCompleted')}</div></div>
                <div class="ap-stat-tile"><div class="ap-stat-num">${t('studentForm.audioMinutes', { count: totalMins })}</div><div class="ap-stat-lbl">${t('studentForm.audioTotalListening')}</div></div>
                <div class="ap-stat-tile"><div class="ap-stat-num">🔥 ${t('studentForm.audioStreakDays', { count: streak })}</div><div class="ap-stat-lbl">${t('studentForm.audioPracticeStreak')}</div></div>
                <div class="ap-stat-tile"><div class="ap-stat-num" style="font-size:0.95rem;">${lastLogin}</div><div class="ap-stat-lbl">${t('studentForm.audioLastActive')}</div></div>
                <div class="ap-stat-tile" style="grid-column:1/-1;text-align:left;"><div class="ap-stat-lbl">${t('studentForm.audioLastPlayedTrack')}</div><div style="font-weight:600;color:#0f172a;margin-top:0.2rem;font-size:0.88rem;">${apEscapeHtml(lastTrack)}</div></div>
            `;
        } catch (err) {
            console.warn('Audio progress load skipped:', err);
            card.classList.add('hidden');
        }
    }

    function renderAudioPortalTab() {
        const banner = document.getElementById('audioStatusBanner');
        const userEl = document.getElementById('audioUsernamePreview');
        const pinEl = document.getElementById('audioAutoPinPreview');
        const copyBtn = document.getElementById('audioCopyCredsBtn');
        const levelsBox = document.getElementById('audioLevelsContainer');
        if (!banner || !levelsBox) return;

        const draft = getLiveStudentDraftForAudio();
        const ev = evaluateStudentAudioStatus(draft);

        // Banner
        banner.className = 'ap-banner';
        if (ev.status === 'active') {
            banner.classList.add('ap-banner-ok');
            if (ev.portalOnly) {
                banner.innerHTML = `✅ <span><strong>${t('studentForm.audioBannerPortalOnlyTitle')}</strong> ${t('studentForm.audioBannerPortalOnlyBody')}</span>`;
            } else {
                banner.innerHTML = `✅ <span><strong>${t('studentForm.audioBannerActiveTitle')}</strong> ${t('studentForm.audioBannerActiveBody')}</span>`;
            }
        } else if (ev.status === 'missing_email') {
            banner.classList.add('ap-banner-warn');
            banner.innerHTML = `⚠️ <span><strong>${t('studentForm.audioBannerMissingEmailTitle')}</strong> ${t('studentForm.audioBannerMissingEmailBody')}</span>`;
        } else if (ev.status === 'missing_pin') {
            banner.classList.add('ap-banner-warn');
            banner.innerHTML = `⚠️ <span><strong>${t('studentForm.audioBannerMissingPinTitle')}</strong> ${t('studentForm.audioBannerMissingPinBody')}</span>`;
        } else if (ev.status === 'disabled') {
            banner.classList.add('ap-banner-muted');
            banner.innerHTML = `⏸️ <span><strong>${t('studentForm.audioBannerDisabledTitle')}</strong> ${t('studentForm.audioBannerDisabledBody')}</span>`;
        } else {
            banner.classList.add('ap-banner-muted');
            banner.innerHTML = `ℹ️ <span><strong>${t('studentForm.audioBannerNotEligibleTitle')}</strong> ${t('studentForm.audioBannerNotEligibleBody')}</span>`;
        }

        // Credentials preview
        if (userEl) {
            if (ev.hasEmail) {
                userEl.textContent = ev.email;
                userEl.classList.remove('ap-cred-missing');
            } else {
                userEl.textContent = t('studentForm.audioMissingEmail');
                userEl.classList.add('ap-cred-missing');
            }
        }
        if (pinEl) {
            if (ev.pin) {
                const srcLabel = ev.pinSource === 'custom'
                    ? t('studentForm.audioPinSourceCustom')
                    : (ev.pinSource === 'mom' ? t('studentForm.audioPinSourceMom') : t('studentForm.audioPinSourceDad'));
                pinEl.innerHTML = `${apEscapeHtml(ev.pin)} <span class="ap-pin-source">${srcLabel}</span>`;
                pinEl.classList.remove('ap-cred-missing');
            } else {
                pinEl.textContent = t('studentForm.audioMissingPin');
                pinEl.classList.add('ap-cred-missing');
            }
        }
        if (copyBtn) {
            copyBtn.disabled = !ev.canActivate;
            copyBtn.style.opacity = ev.canActivate ? '1' : '0.5';
        }

        // Subject audio level pickers (strictly locked to audioPortal.levels once initialized)
        if (!ev.eligibleSubjects.length) {
            levelsBox.innerHTML = `<p class="hint" style="margin:0;">${t('studentForm.audioNoEligibleSubjects')}</p>`;
        } else {
            levelsBox.innerHTML = ev.eligibleSubjects.map(sub => {
                const cfg = AUDIO_SUBJECTS[sub.name];
                const rawChosen = audioPortalState.levelsInitialized
                    ? (audioPortalState.levels?.[sub.name] ?? '')
                    : (audioPortalState.levels?.[sub.name] || sub.fallbackLevel || '');
                const chosen = normalizeAudioLevel(sub.name, rawChosen);
                const unlocked = chosen ? getUnlockedLevels(sub.name, chosen) : [];
                const hasCustomChosen = chosen && !cfg.levels.includes(chosen);
                const opts = `<option value="">${t('studentForm.audioSelectLevel')}</option>`
                    + (hasCustomChosen ? `<option value="${apEscapeHtml(chosen)}" selected>${apEscapeHtml(chosen)}</option>` : '')
                    + cfg.levels.map(lv =>
                        `<option value="${lv}" ${lv === chosen ? 'selected' : ''}>${lv}</option>`
                    ).join('');
                const unlockText = unlocked.length
                    ? `${t('studentForm.audioLockedAccess', { count: unlocked.length })} <strong>${unlocked[0]} → ${unlocked[unlocked.length - 1]}</strong>`
                    : t('studentForm.audioSelectLevelWarn');
                return `
                  <div class="ap-subj-card" style="border-left-color:${cfg.color};">
                    <div class="ap-subj-top">
                      <span class="ap-subj-name">${apEscapeHtml(subjectLabel(sub.name))}</span>
                      <span class="ap-subj-cur">${t('studentForm.audioAcademicLevel')} <strong>${apEscapeHtml(sub.currentLevel || sub.startLevel || t('studentForm.notSet'))}</strong></span>
                    </div>
                    <div class="ap-subj-controls">
                      <label>${t('studentForm.audioLevelLabel')}</label>
                      <select class="ap-level-select" data-subject="${apEscapeHtml(sub.name)}">${opts}</select>
                    </div>
                    <div class="ap-unlock-preview">${unlockText}</div>
                  </div>
                `;
            }).join('');

            levelsBox.querySelectorAll('.ap-level-select').forEach(sel => {
                sel.addEventListener('change', () => {
                    const subj = sel.dataset.subject;
                    if (!audioPortalState.levels) audioPortalState.levels = {};
                    audioPortalState.levels[subj] = sel.value;
                    audioPortalState.levelsInitialized = true;
                    renderAudioPortalTab();
                });
            });
        }

        if (studentId) {
            loadAudioActivityForStudent(studentId);
        }
    }

    document.getElementById('audioPortalEnabled')?.addEventListener('change', (e) => {
        audioPortalState.enabled = !!e.target.checked;
        renderAudioPortalTab();
    });

    document.getElementById('audioCustomPin')?.addEventListener('input', (e) => {
        audioPortalState.customPin = e.target.value.trim();
        renderAudioPortalTab();
    });

    document.getElementById('audioClearPinBtn')?.addEventListener('click', () => {
        const input = document.getElementById('audioCustomPin');
        if (input) input.value = '';
        audioPortalState.customPin = '';
        renderAudioPortalTab();
    });

    document.getElementById('audioSyncLevelsBtn')?.addEventListener('click', () => {
        const draft = getLiveStudentDraftForAudio();
        const ev = evaluateStudentAudioStatus(draft);
        if (!audioPortalState.levels) audioPortalState.levels = {};
        let updatedCount = 0;
        ev.eligibleSubjects.forEach(sub => {
            if (sub.fallbackLevel) {
                audioPortalState.levels[sub.name] = normalizeAudioLevel(sub.name, sub.fallbackLevel);
                updatedCount++;
            }
        });
        if (updatedCount) audioPortalState.levelsInitialized = true;
        renderAudioPortalTab();
        showToast(updatedCount ? t('studentForm.audioMatchedLevels') : t('studentForm.audioNoCurrentLevel'), updatedCount ? 'success' : 'info');
    });

    document.getElementById('audioCopyCredsBtn')?.addEventListener('click', async () => {
        const draft = getLiveStudentDraftForAudio();
        const ev = evaluateStudentAudioStatus(draft);
        if (!ev.canActivate) return;
        const msg = buildParentShareMessage(draft, ev);
        try {
            await navigator.clipboard.writeText(msg);
            showToast(t('studentForm.audioCopied'), 'success');
        } catch {
            prompt(t('studentForm.audioCopyPrompt'), msg);
        }
    });

function renderSchedule() {
    const thead = document.getElementById('scheduleHeader');
    const tbody = document.getElementById('scheduleBody');
    if (!thead || !tbody) return;
    
    thead.innerHTML = '';
    
    // ✅ FIX: Map English days to translation keys
    const dayTranslations = {
        'Monday': t('studentForm.days.mon'),
        'Tuesday': t('studentForm.days.tue'),
        'Wednesday': t('studentForm.days.wed'),
        'Thursday': t('studentForm.days.thu'),
        'Friday': t('studentForm.days.fri'),
        'Saturday': t('studentForm.days.sat'),
        'Sunday': t('studentForm.days.sun')
    };

    DAYS.forEach(day => {
        const th = document.createElement('th');
        // ✅ FIX: Use the translation dictionary instead of substring
        th.textContent = dayTranslations[day] || day.substring(0, 3); 
        thead.appendChild(th);
    });
    
    tbody.innerHTML = '';
    const schedule = DAYS.reduce((acc, d) => ({...acc, [d]: []}), {});
    document.querySelectorAll('.subject-entry').forEach(entry => {
        const nameEl = entry.querySelector('.subject-name');
        const statusEl = entry.querySelector('.status');
        const name = nameEl?.value;
        const status = statusEl?.value;
        if (!name || ['drop', 'pause', 'inquiry', 'completer'].includes(status)) return;
        entry.querySelectorAll('.timeslot-row').forEach(row => {
            const day = row.querySelector('.ts-day')?.value;
            const h = row.querySelector('.ts-hour')?.value;
            const m = row.querySelector('.ts-min')?.value;
            const center = row.querySelector('.ts-center')?.value;
            if (day && h && m) schedule[day].push({ name, time: `${h}:${m}`, color: SUBJECT_COLORS[name], center });
        });
    });
    const tr = document.createElement('tr');
    DAYS.forEach(day => {
        const td = document.createElement('td');
        schedule[day].sort((a,b) => a.time.localeCompare(b.time)).forEach(slot => {
            const pill = document.createElement('span');
            pill.className = `slot-pill ${slot.color}`;
            const centerName = allCenters.find(c => c.id === slot.center)?.name || '';
            const centerAbbr = centerName ? ` (${getCenterAbbr(centerName)})` : '';
            pill.textContent = `${slot.name.substring(0,3)} ${slot.time}${centerAbbr}`;
            td.appendChild(pill);
        });
        if (schedule[day].length === 0) td.innerHTML = '<span style="color:#999;">-</span>';
        tr.appendChild(td);
    });
    tbody.appendChild(tr);
}

    const scanBtn = document.getElementById('startScannerBtn');
    const qrModal = document.getElementById('qrModal');
    const closeQrModal = document.getElementById('closeQrModal');
    const qrStatus = document.getElementById('qr-status');
    const qrInput = document.getElementById('qrCodeInput');

    if (scanBtn && qrModal) {
        scanBtn.addEventListener('click', async () => {
            if (scannerActive) { await stopScanner(); return; }
            qrModal.style.display = 'flex';
            qrStatus.textContent = t('studentForm.initCamera');
            try {
                if (!html5QrCode) html5QrCode = new Html5Qrcode("qr-reader");
                await html5QrCode.start(
                    { facingMode: "environment" },
                    { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 },
                    (decodedText) => {
                    if (qrInput) {
                        qrInput.value = decodedText;
                        qrInput.dispatchEvent(new Event('input'));
                    }                        
                    qrStatus.innerHTML = `<span style="color:#28a745;">${t('studentForm.scanned')}<strong>${decodedText}</strong></span>`;
                        stopScanner();
                    },
                    () => {}
                );
                qrStatus.textContent = t('studentForm.pointCamera');
                scannerActive = true;
                scanBtn.textContent = t('studentForm.stop');
            } catch (err) {
                qrStatus.innerHTML = `<span style="color:#dc3545;">${t('studentForm.cameraError')}${err.message}</span>`;
                qrModal.style.display = 'none';
                scannerActive = false;
            }
        });
        
        async function stopScanner() {
            if (html5QrCode && scannerActive) { try { await html5QrCode.stop(); } catch(e) {} }
            scannerActive = false;
            qrModal.style.display = 'none';
            scanBtn.textContent = t('studentForm.scanQR');
            qrStatus.textContent = t('studentForm.pointCamera');
        }
        closeQrModal?.addEventListener('click', stopScanner);
        qrModal?.addEventListener('click', (e) => { if (e.target === qrModal) stopScanner(); });
    }
    window.addEventListener('beforeunload', async () => { if (html5QrCode && scannerActive) await html5QrCode.stop(); });

    // ============================================
    // 📷 QR TAB - REGISTERED / GENERATED QR
    // ============================================

    const qrModeRadios = document.querySelectorAll('input[name="studentQrMode"]');
    const registeredQrCard = document.getElementById('registeredQrCard');
    const generatedQrCard = document.getElementById('generatedQrCard');

    function getQrMode() {
        return document.querySelector('input[name="studentQrMode"]:checked')?.value || 'registered';
    }

    function getStudentNumberForQr() {
        return (document.getElementById('studentNumber')?.value || '')
            .trim()
            .toUpperCase()
            .replace(/\s+/g, '');
    }

    function buildGeneratedStudentQr(studentNumber) {
        return studentNumber ? `STU_${studentNumber}` : '';
    }

    function makeQrDataUrl(text) {
        return new Promise((resolve, reject) => {
            if (!text) {
                reject(new Error('No QR value'));
                return;
            }

            if (typeof window.QRCode === 'undefined') {
                reject(new Error('QRCode library not loaded'));
                return;
            }

            try {
                const tempDiv = document.createElement('div');
                tempDiv.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;';
                document.body.appendChild(tempDiv);

                new window.QRCode(tempDiv, {
                    text: text,
                    width: 200,
                    height: 200,
                    correctLevel: window.QRCode.CorrectLevel.H
                });

                setTimeout(() => {
                    const generated = tempDiv.querySelector('canvas') || tempDiv.querySelector('img');

                    let dataUrl = '';

                    if (generated) {
                        dataUrl = generated.tagName === 'CANVAS'
                            ? generated.toDataURL('image/png')
                            : generated.src;
                    }

                    tempDiv.remove();

                    if (dataUrl) {
                        resolve(dataUrl);
                    } else {
                        reject(new Error('QR not generated'));
                    }
                }, 100);
            } catch (err) {
                reject(err);
            }
        });
    }

    async function renderQrImage(imgEl, text) {
        if (!imgEl) return;

        if (!text) {
            imgEl.removeAttribute('src');
            return;
        }

        try {
            const dataUrl = await makeQrDataUrl(text);
            imgEl.src = dataUrl;
        } catch (err) {
            console.error('QR preview error:', err);
        }
    }

    async function updateStudentQrUI() {
    const generatedInput = document.getElementById('generatedQrCodeInput');
    const generated = generatedInput?.value?.trim() || '';
    const mode = getQrMode();

    // ✅ Show ONLY the card matching the current selection / saved mode
    if (registeredQrCard) {
        registeredQrCard.classList.toggle('hidden', mode !== 'registered');
        registeredQrCard.classList.toggle('active-mode', mode === 'registered');
    }

    if (generatedQrCard) {
        generatedQrCard.classList.toggle('hidden', mode !== 'generated');
        generatedQrCard.classList.toggle('active-mode', mode === 'generated');
    }

    qrModeRadios.forEach(radio => {
        const label = radio.closest('.qr-mode-label');
        if (label) {
            label.classList.toggle('checked', radio.checked);
        }
        // ⚠️ NOTE: generated radio is intentionally NOT disabled anymore,
        // so the user can open the Generate card before a QR exists.
    });

    // Registered QR preview
    const registered = qrInput?.value?.trim() || '';
    const registeredPreview = document.getElementById('registeredQrPreviewContainer');
    const registeredImg = document.getElementById('registeredQrImg');
    const registeredValue = document.getElementById('registeredQrValue');

    if (registered) {
        registeredPreview?.classList.remove('hidden');
        if (registeredValue) registeredValue.textContent = registered;
        if (registeredImg) await renderQrImage(registeredImg, registered);
    } else {
        registeredPreview?.classList.add('hidden');
        if (registeredImg) registeredImg.removeAttribute('src');
        if (registeredValue) registeredValue.textContent = '';
    }

    // Generated QR preview
    const generatedPreview = document.getElementById('generatedQrPreviewContainer');
    const generatedImg = document.getElementById('generatedQrImg');
    const generatedDisplay = document.getElementById('generatedQrDisplay');
    const generateBtn = document.getElementById('generateStudentQrBtn');
    const downloadBtn = document.getElementById('downloadStudentQrBtn');

    if (generated) {
        generatedPreview?.classList.remove('hidden');
        if (generatedDisplay) generatedDisplay.value = generated;
        if (generateBtn) generateBtn.disabled = true;
        if (downloadBtn) downloadBtn.classList.remove('hidden');
        if (generatedImg) await renderQrImage(generatedImg, generated);
    } else {
        generatedPreview?.classList.add('hidden');
        if (generatedDisplay) generatedDisplay.value = '';
        if (generateBtn) generateBtn.disabled = false;
        if (downloadBtn) downloadBtn.classList.add('hidden');
        if (generatedImg) generatedImg.removeAttribute('src');
    }

    const activeHint = document.getElementById('qrActiveHint');
    if (activeHint) {
        if (mode === 'generated' && !generated) {
            activeHint.textContent = t('studentForm.qrGeneratedPendingHint');
        } else if (mode === 'generated') {
            activeHint.textContent = t('studentForm.qrGeneratedActiveHint');
        } else {
            activeHint.textContent = t('studentForm.qrRegisteredActiveHint');
        }
    }
}

    async function isGeneratedQrAlreadyUsedInCenter(proposed) {
        if (!proposed) return false;

        try {
            const centersSnap = await get(ref(db, 'centers'));
            if (!centersSnap.exists()) return false;

            const centers = centersSnap.val() || {};

            for (const [cId, center] of Object.entries(centers)) {
                const students = center.students || {};

                for (const [sId, s] of Object.entries(students)) {
                    if (cId === centerId && sId === studentId) continue;

                    if (s.generatedQrCode === proposed || s.qrCode === proposed) {
                        return true;
                    }
                }
            }

            return false;
        } catch (err) {
            console.error('Global QR duplicate check error:', err);
            return false;
        }
    }

    qrModeRadios.forEach(radio => {
        radio.addEventListener('change', () => {
            updateStudentQrUI().catch(console.error);
        });
    });

    qrInput?.addEventListener('input', () => {
        updateStudentQrUI().catch(console.error);
    });

    document.getElementById('generateStudentQrBtn')?.addEventListener('click', async () => {
        const generatedInput = document.getElementById('generatedQrCodeInput');
        const statusEl = document.getElementById('generatedQrStatus');

        if (!generatedInput) return;

        if (generatedInput.value.trim()) {
            showError(t('studentForm.qrAlreadyGenerated'));
            return;
        }

        const studentNumber = getStudentNumberForQr();

        if (!studentNumber) {
            showError(t('studentForm.qrGenerateStudentNumberRequired'));
            return;
        }

        const proposed = buildGeneratedStudentQr(studentNumber);
        const registered = qrInput?.value?.trim() || '';

        if (registered && registered === proposed) {
            showError(t('studentForm.qrConflictSame'));
            return;
        }

        const alreadyUsed = await isGeneratedQrAlreadyUsedInCenter(proposed);
        if (alreadyUsed) {
            showError(t('studentForm.qrGeneratedDuplicate'));
            return;
        }

        generatedInput.value = proposed;

        const generatedRadio = document.querySelector('input[name="studentQrMode"][value="generated"]');
        if (generatedRadio) generatedRadio.checked = true;

        if (statusEl) {
            statusEl.innerHTML = `<span style="color:#28a745;">${t('studentForm.qrGeneratedSuccess')}</span>`;
        }

        await updateStudentQrUI();
    });

    document.getElementById('downloadStudentQrBtn')?.addEventListener('click', async () => {
        const generated = document.getElementById('generatedQrCodeInput')?.value?.trim();

        if (!generated) {
            showError(t('studentForm.qrGeneratedNotReady'));
            return;
        }

        try {
            const dataUrl = await makeQrDataUrl(generated);

            const link = document.createElement('a');
            link.download = `student_qr_${encodeURIComponent(generated)}.png`;
            link.href = dataUrl;
            link.click();
        } catch (err) {
            console.error(err);
            showError(t('studentForm.qrPreviewError'));
        }
    });

    updateStudentQrUI().catch(console.error);

    function getLevelOptions(subject, currentValue = '') {
        let levels = [];
        if (subject === 'Math') {
            for (let i = 6; i >= 2; i--) levels.push(`${i}A`);
            levels = levels.concat(['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O']);
        } else if (subject === 'English EFL') {
            for (let i = 7; i >= 2; i--) levels.push(`${i}A`);
            levels = levels.concat(['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O']);
        } else if (subject.includes('Chinese') || subject === 'English ERP') {
            for (let i = 7; i >= 2; i--) levels.push(`${i}A`);
            ['A','B','C','D','E','F','G','H'].forEach(l => { levels.push(`${l}I`); levels.push(`${l}II`); });
            levels.push('II', 'III', 'J', 'K', 'L');
        }
        let optionsHTML = `<option value="">${t('studentForm.selectLevel')}</option>`;
        levels.forEach(lvl => { 
            optionsHTML += `<option value="${lvl}" ${lvl === currentValue ? 'selected' : ''}>${lvl}</option>`; 
        });
        return optionsHTML;
    }

    let activePREntry = null;

    function updatePRBanner(entry) {
        const banner = entry.querySelector('.pending-request-banner');
        const btn = entry.querySelector('.add-pr-btn');
        const prType = entry.querySelector('.pr-type')?.value;
        if (!prType) {
            if (banner) banner.classList.add('hidden');
            const status = entry.querySelector('.status')?.value;
            if (btn && status !== 'drop' && status !== 'pause' && status !== 'completer') btn.style.display = 'inline-block';
            return;
        }
        const months = [
            t('studentForm.months.jan'), t('studentForm.months.feb'), t('studentForm.months.mar'),
            t('studentForm.months.apr'), t('studentForm.months.may'), t('studentForm.months.jun'),
            t('studentForm.months.jul'), t('studentForm.months.aug'), t('studentForm.months.sep'),
            t('studentForm.months.oct'), t('studentForm.months.nov'), t('studentForm.months.dec')
        ];
        let text = '';
        if (prType === 'drop') {
            const val = entry.querySelector('.pr-drop-month-year')?.value;
            const reason = entry.querySelector('.pr-reason')?.value;
            if (val) {
                const parts = val.split('-');
                const m = parts[1];
                const y = parts[0];
                text = t('studentForm.prDropBanner', {
                    month: m ? (months[parseInt(m, 10) - 1] || '') : '',
                    year: y,
                    reason: reason || ''
                });
            }
        } else {
            const fmVal = entry.querySelector('.pr-pause-from-month-year')?.value;
            const tmVal = entry.querySelector('.pr-pause-to-month-year')?.value;
            const reason = entry.querySelector('.pr-reason')?.value;
            let fm = '', fy = '', tm = '', ty = '';
            if (fmVal) { const p = fmVal.split('-'); fy = p[0]; fm = months[parseInt(p[1], 10) - 1] || ''; }
            if (tmVal) { const p = tmVal.split('-'); ty = p[0]; tm = months[parseInt(p[1], 10) - 1] || ''; }
            text = t('studentForm.prPauseBanner', {
                fromMonth: fm,
                fromYear: fy,
                toMonth: tm,
                toYear: ty,
                reason: reason || ''
            });
        }
        if (banner) {
            banner.querySelector('.banner-text').textContent = text;
            banner.classList.remove('hidden');
        }
        if (btn) btn.style.display = 'none';
    }

    function openPRModal(entry) {
        activePREntry = entry;
        const type = entry.querySelector('.pr-type')?.value || 'pause';
        document.getElementById('prType').value = type;
        document.getElementById('prType').dispatchEvent(new Event('change'));
        document.getElementById('prReason').value = entry.querySelector('.pr-reason')?.value || '';
        const setMY = (id, m, y) => {
            const el = document.getElementById(id);
            if (el && y && m) el.value = `${y}-${String(m).padStart(2, '0')}`;
        };
        if (type === 'pause') {
            setMY('prPauseFromMonthYear', entry.querySelector('.pr-pause-from-month')?.value, entry.querySelector('.pr-pause-from-year')?.value);
            setMY('prPauseToMonthYear', entry.querySelector('.pr-pause-to-month')?.value, entry.querySelector('.pr-pause-to-year')?.value);
        } else {
            setMY('prDropMonthYear', entry.querySelector('.pr-drop-month')?.value, entry.querySelector('.pr-drop-year')?.value);
        }
        document.getElementById('dropPauseRequestModal').classList.remove('hidden');
    }

    function applySubjectUI(entry) {
        const statusEl = entry.querySelector('.status');
        if (!statusEl) return;
        const status = statusEl.value;
        const completerMonth = entry.querySelector('.fld-completer-month');
        const completerFor = entry.querySelector('.fld-completer-for');
        const completerTest = entry.querySelector('.fld-completer-test');
        const inquiryDate = entry.querySelector('.fld-inquiry-date');
        const startLevel = entry.querySelector('.fld-start-level');
        const startWS = entry.querySelector('.fld-start-ws');
        const enrolDate = entry.querySelector('.fld-enrol-date');
        const timeslots = entry.querySelector('.timeslots-container');
        const pauseFrom = entry.querySelector('.fld-pause-from');
        const pauseTo = entry.querySelector('.fld-pause-to');
        const pauseReason = entry.querySelector('.fld-pause-reason');
        const dropDate = entry.querySelector('.fld-drop-date');
        const dropReason = entry.querySelector('.fld-drop-reason');
        [inquiryDate, enrolDate].forEach(el => { if(el) el.style.display = 'none'; });
        [startLevel, startWS].forEach(el => { if(el) el.style.display = 'none'; });
        [pauseFrom, pauseTo, pauseReason, dropDate, dropReason].forEach(el => {
            if (el) el.style.display = 'none';
        });
        [completerMonth, completerFor, completerTest].forEach(el => { if (el) el.style.display = 'none'; });
        entry.querySelectorAll('.completer-month-year, .completer-test-date, .completer-test-time').forEach(el => { if (el) el.required = false; });
        entry.querySelectorAll('.pause-from-month-year, .pause-to-month-year, .pause-reason').forEach(el => { if(el) el.required = false; });
        entry.querySelectorAll('.drop-month-year, .drop-reason').forEach(el => { if(el) el.required = false; });
        if (status === 'inquiry') {
            if (inquiryDate) { inquiryDate.style.display = 'block'; const input = inquiryDate.querySelector('input'); if (input) input.required = true; }
        } else {
            if (inquiryDate) { inquiryDate.style.display = 'none'; const input = inquiryDate.querySelector('input'); if (input) input.required = false; }
        }
        if (status === 'inquiry') {
            if (enrolDate) { enrolDate.style.display = 'none'; const input = enrolDate.querySelector('input'); if (input) input.required = false; }
            if (timeslots) timeslots.style.display = 'none';
        } else {
            if (enrolDate) { enrolDate.style.display = 'block'; const input = enrolDate.querySelector('input'); if (input) input.required = true; }
            if (timeslots) timeslots.style.display = 'block';
        }
        if (status === 'inquiry') {
            if (startLevel) { startLevel.style.display = 'none'; const sel = startLevel.querySelector('select'); if (sel) sel.required = false; }
            if (startWS) { startWS.style.display = 'none'; const sel = startWS.querySelector('select'); if (sel) sel.required = false; }
        } else {
            if (startLevel) { startLevel.style.display = 'block'; const sel = startLevel.querySelector('select'); if (sel) sel.required = true; }
            if (startWS) { startWS.style.display = 'block'; const sel = startWS.querySelector('select'); if (sel) sel.required = true; }
        }
        if (status === 'pause') {
            if (pauseFrom) {
                pauseFrom.style.display = 'block';
                const input = pauseFrom.querySelector('input');
                if (input) input.required = true;
            }
            if (pauseTo) {
                pauseTo.style.display = 'block';
                const input = pauseTo.querySelector('input');
                if (input) input.required = true;
            }
            if (pauseReason) {
                pauseReason.style.display = 'block';
                const input = pauseReason.querySelector('input');
                if (input) input.required = true;
            }
            if (timeslots) timeslots.style.display = 'none';
            if (enrolDate) { enrolDate.style.display = 'none'; const input = enrolDate.querySelector('input'); if (input) input.required = false; }
            if (startLevel) { startLevel.style.display = 'none'; const sel = startLevel.querySelector('select'); if (sel) sel.required = false; }
            if (startWS) { startWS.style.display = 'none'; const sel = startWS.querySelector('select'); if (sel) sel.required = false; }
        }
        if (status === 'drop') {
            if (dropDate) {
                dropDate.style.display = 'block';
                const input = dropDate.querySelector('input');
                if (input) input.required = true;
            }
            if (dropReason) {
                dropReason.style.display = 'block';
                const input = dropReason.querySelector('input');
                if (input) input.required = true;
            }
            if (timeslots) timeslots.style.display = 'none';
            if (enrolDate) { enrolDate.style.display = 'none'; const input = enrolDate.querySelector('input'); if (input) input.required = false; }
            if (startLevel) { startLevel.style.display = 'none'; const sel = startLevel.querySelector('select'); if (sel) sel.required = false; }
            if (startWS) { startWS.style.display = 'none'; const sel = startWS.querySelector('select'); if (sel) sel.required = false; }
        }
        if (status === 'completer') {
            if (completerMonth) { completerMonth.style.display = 'block'; const input = completerMonth.querySelector('input'); if (input) input.required = true; }
            if (completerFor) completerFor.style.display = 'block';
            if (completerTest) {
                completerTest.style.display = 'block';
                const d = completerTest.querySelector('.completer-test-date'); if (d) d.required = true;
                const tm = completerTest.querySelector('.completer-test-time'); if (tm) tm.required = true;
            }
            if (timeslots) timeslots.style.display = 'none';
            if (enrolDate) { enrolDate.style.display = 'none'; const input = enrolDate.querySelector('input'); if (input) input.required = false; }
            if (startLevel) { startLevel.style.display = 'none'; const sel = startLevel.querySelector('select'); if (sel) sel.required = false; }
            if (startWS) { startWS.style.display = 'none'; const sel = startWS.querySelector('select'); if (sel) sel.required = false; }
        }

        if (status === 'drop') {
            entry.style.opacity = '0.65';
            entry.style.filter = 'grayscale(0.4)';
            entry.style.borderLeftColor = '';
        } else if (status === 'pause') {
            entry.style.opacity = '0.85';
            entry.style.filter = 'none';
            entry.style.borderLeftColor = '';
        } else if (status === 'completer') {
            entry.style.opacity = '0.9';
            entry.style.filter = 'none';
            entry.style.borderLeftColor = '#FFD700';
        } else {
            entry.style.opacity = '1';
            entry.style.filter = 'none';
            entry.style.borderLeftColor = '';
        }

        const statusSelect = entry.querySelector('.status');
        if (statusSelect) statusSelect.disabled = false;
        const addPrBtn = entry.querySelector('.add-pr-btn');
        if (addPrBtn) {
            if (status === 'drop' || status === 'pause' || status === 'completer') {
                addPrBtn.style.display = 'none';
                if (entry.querySelector('.pr-type')?.value || entry.querySelector('.pr-cancelled')?.value === 'true') {
                    entry.querySelector('.pr-cancelled').value = 'true';
                    entry.querySelectorAll('.pr-type, .pr-reason, .pr-pause-from-month-year, .pr-pause-to-month-year, .pr-drop-month-year').forEach(el => el.value = '');
                    updatePRBanner(entry);
                }
            } else {
                updatePRBanner(entry);
            }
        }
        updateOverallStatus();
        renderSchedule();
        updateSubjectEntry(entry); 
        updateCurrentLevelsSummary();
        renderTeachersTab();
    }

    function collectFormData() {
        const subjects = [];
        const parseMonthYear = (val) => {
            if (!val) return { month: '', year: '' };
            const parts = val.split('-');
            return { year: parts[0] || '', month: parts[1] || '' };
        };
        for (const entry of document.querySelectorAll('.subject-entry')) {
            const statusEl = entry.querySelector('.status');
            const status = statusEl?.value || 'drop';
            const timeslots = [];
            if (!['inquiry', 'pause', 'drop', 'completer'].includes(status)) {
                entry.querySelectorAll('.timeslots-list .timeslot-row').forEach(row => {
                    const centerEl = row.querySelector('.ts-center');
                    const dayEl = row.querySelector('.ts-day');
                    const hourEl = row.querySelector('.ts-hour');
                    const minEl = row.querySelector('.ts-min');
                    timeslots.push({ 
                        center: centerEl?.value || centerId, 
                        day: dayEl?.value || '', 
                        time: `${hourEl?.value || '00'}:${minEl?.value || '00'}` 
                    });
                });
            }

            const overallStatus = (() => {
                const statuses = subjects.map(s => s.status);
                if (!statuses.length) return 'Drop';
                if (statuses.includes('current')) return 'Current';
                if (statuses.includes('inquiry')) return 'Inquiry';
                if (statuses.every(st => st === 'drop')) return 'Drop';
                if (statuses.includes('completer') && statuses.every(st => st === 'drop' || st === 'completer')) return 'Completer';
                return 'Pause';
            })();
            const completerMY = parseMonthYear(entry.querySelector('.completer-month-year')?.value);
            const pencilEntry = entry.querySelector('.pencil-skill-entry');
            const pencilVisible = pencilEntry && pencilEntry.style.display !== 'none';
            let pencilData = null;
            if (pencilVisible) {
                const pencilLevel = entry.querySelector('.pencil-level');
                const pencilWs = entry.querySelector('.pencil-ws');
                pencilData = { level: pencilLevel?.value || '', ws: pencilWs?.value || '' };
            }
            const pauseFromMY = parseMonthYear(entry.querySelector('.pause-from-month-year')?.value);
            const pauseToMY = parseMonthYear(entry.querySelector('.pause-to-month-year')?.value);
            const dropMY = parseMonthYear(entry.querySelector('.drop-month-year')?.value);
            subjects.push({
                name: entry.querySelector('.subject-name')?.value || '',
                startLevel: entry.querySelector('.start-level')?.value || '',
                startWS: parseInt(entry.querySelector('.start-ws')?.value) || 0,
                inquiryDate: entry.querySelector('.inquiry-date')?.value || '',
                currentLevel: entry.querySelector('.current-level-db')?.value || '',
                enrolDate: entry.querySelector('.enrol-date')?.value || '',
                status,
                timeslots,
                progress: [],
                pencilSkill: pencilData,
                pauseFromMonth: pauseFromMY.month,
                pauseFromYear: pauseFromMY.year,
                pauseToMonth: pauseToMY.month,
                pauseToYear: pauseToMY.year, 
                pauseReason: entry.querySelector('.pause-reason')?.value?.trim() || '',
                dropMonth: dropMY.month,
                dropYear: dropMY.year,
                dropReason: entry.querySelector('.drop-reason')?.value?.trim() || '',
                completerMonth: completerMY.month,
                completerYear: completerMY.year,
                completerForStudent: entry.querySelector('.completer-for-student')?.checked === true,
                completerForTeacher: entry.querySelector('.completer-for-teacher')?.checked === true,
                completerTestDate: entry.querySelector('.completer-test-date')?.value || '',
                completerTestTime: entry.querySelector('.completer-test-time')?.value || '',
                pendingRequest: (() => {
                    const isCancelled = entry.querySelector('.pr-cancelled')?.value === 'true';
                    if (isCancelled) return { cancelled: true, cancelledAt: new Date().toISOString() };
                    const prType = entry.querySelector('.pr-type')?.value;
                    if (!prType) return null;
                    const prPauseFromMY = parseMonthYear(entry.querySelector('.pr-pause-from-month-year')?.value);
                    const prPauseToMY = parseMonthYear(entry.querySelector('.pr-pause-to-month-year')?.value);
                    const prDropMY = parseMonthYear(entry.querySelector('.pr-drop-month-year')?.value);
                    return {
                        type: prType,
                        pauseFromMonth: prPauseFromMY.month,
                        pauseFromYear: prPauseFromMY.year,
                        pauseToMonth: prPauseToMY.month,
                        pauseToYear: prPauseToMY.year,
                        dropMonth: prDropMY.month,
                        dropYear: prDropMY.year,
                        reason: entry.querySelector('.pr-reason')?.value || ''
                    };
                })(),
                worksheetType: entry.querySelector('.worksheet-type')?.value || 'Paper'
            });
        }
        const diagnosticTests = [];
        document.querySelectorAll('#dtTableBody tr').forEach(row => {
            diagnosticTests.push({
                subject: row.querySelector('.dt-subject')?.value || '',
                date: row.querySelector('.dt-date')?.value || '',
                DTtimeslot: row.querySelector('.dt-timeslot')?.value || '',
                test: row.querySelector('.dt-test')?.value || '',
                score: row.querySelector('.dt-score')?.value || '',
                time: row.querySelector('.dt-time')?.value || '',
                suggestedStart: row.querySelector('.dt-suggested')?.value || '',
                actualStart: row.querySelector('.dt-actual')?.value || ''
            });
        });
        const achievementTests = [];
        document.querySelectorAll('#atTableBody tr.manual-at-row').forEach(row => {
            achievementTests.push({
                subject: row.querySelector('.at-subject')?.value || '',
                level: row.querySelector('.at-level')?.value || '',
                date: row.querySelector('.at-date')?.value || '',
                score: row.querySelector('.at-score')?.value || '',
                time: row.querySelector('.at-time')?.value || '',
                group: row.querySelector('.at-group')?.value?.trim() || ''
            });
        });
        const getVal = (id) => {
            const select = document.getElementById(id);
            const other = document.getElementById(id + 'Other');
            if (!select) return '';
            if (select.value === 'Other' && other) return other.value?.trim() || '';
            return select.value?.trim() || '';
        };
        const assignedTeachers = {};
        document.querySelectorAll('.teacher-checkbox:checked').forEach(cb => {
            const subj = cb.dataset.subject;
            const uid = cb.dataset.uid;
            if (!assignedTeachers[subj]) assignedTeachers[subj] = [];
            assignedTeachers[subj].push(uid);
        });

        const qrMode = document.querySelector('input[name="studentQrMode"]:checked')?.value || 'registered';
        const registeredQrCode = document.getElementById('qrCodeInput')?.value?.trim() || '';
        const generatedQrCode = document.getElementById('generatedQrCodeInput')?.value?.trim() || '';
        const activeQrCode = qrMode === 'generated' ? generatedQrCode : registeredQrCode;

        const familySiblingLinks = Object.entries(pendingSiblingLinks)
            .map(([siblingId, info]) => ({
                studentId: siblingId,
                relationship: normalizeRelationshipKey(info.relationship),
                centerId: info.centerId || centerId
            }))
            .sort((a, b) => a.studentId.localeCompare(b.studentId));

            const overallStatus = (() => {
                const statuses = subjects.map(s => s.status);
                if (!statuses.length) return 'Drop';
                if (statuses.includes('current')) return 'Current';
                if (statuses.includes('inquiry')) return 'Inquiry';
                if (statuses.every(st => st === 'drop')) return 'Drop';
                if (statuses.includes('completer') && statuses.every(st => st === 'drop' || st === 'completer')) return 'Completer';
                return 'Pause';
            })();

        return {
            gender: document.getElementById('gender')?.value || '',
            overallStatus,
            studentNumber: document.getElementById('studentNumber')?.value?.trim() || '',
            nickname: document.getElementById('nickname')?.value?.trim() || '',
            namePinyin: document.getElementById('namePinyin')?.value?.trim() || '',
            nameCn: document.getElementById('nameCn')?.value?.trim() || '',
            grade: getVal('grade'),
            school: getVal('school'),
            address: document.getElementById('address')?.value?.trim() || '',
            nationality: getVal('nationality'),
            email: document.getElementById('email')?.value?.trim() || '',
            birthday: document.getElementById('birthday')?.value || '',
            parentOrientation: document.getElementById('parentOrientation')?.value || '',
            poDate: document.getElementById('poDate')?.value || '',
            poReason: document.getElementById('poReason')?.value?.trim() || '',
            poLanguages: document.getElementById('parentOrientation')?.value === 'Yes' ? readPoLangs('poLangGroup') : [],
            phone: {
                mom: document.getElementById('phoneMom')?.value?.trim() || '',
                dad: document.getElementById('phoneDad')?.value?.trim() || '',
                own: document.getElementById('phoneOwn')?.value?.trim() || ''
            },
            qrCode: activeQrCode,
            registeredQrCode,
            generatedQrCode,
            qrCodeMode: qrMode,
            kcNo: document.getElementById('kcNo')?.value?.trim() || '',
            subjects,
            diagnosticTests,
            achievementTests,
            assignedTeachers, 
            familySiblingLinks,
            familySiblingIds: familySiblingLinks.map(x => x.studentId).join(','),
            audioPortal: collectAudioPortalData(),
        };
    }

    function getActiveSubjectCount(excludeEntry = null) {
        let count = 0;
        document.querySelectorAll('.subject-entry').forEach(entry => {
            if (entry === excludeEntry) return;
            const status = entry.querySelector('.status')?.value;
            if (status && status !== 'drop' && status !== 'completer') count++;
        });
        return count;
    }

    function getUsedSubjects(excludeEntry = null) {
        const used = new Set();
        document.querySelectorAll('.subject-entry').forEach(entry => {
            if (entry === excludeEntry) return;
            const subjectSelect = entry.querySelector('.subject-name');
            const statusSelect = entry.querySelector('.status');
            const subject = subjectSelect?.value;
            const status = statusSelect?.value;
            if (subject && status !== 'drop' && status !== 'completer') used.add(subject);
        });
        return used;
    }

    function refreshSubjectOptions(subjectSelect) {
        if (!subjectSelect) return;
        const currentValue = subjectSelect.value;
        const entry = subjectSelect.closest('.subject-entry');
        const usedSubjects = getUsedSubjects(entry);
        let optionsHTML = `<option value="">${t('studentForm.selectSubject')}</option>`;
        SUBJECTS.forEach(s => {
            const isSelected = s === currentValue;
            const isUsed = usedSubjects.has(s) && !isSelected;
            const disabled = isUsed ? 'disabled' : '';
            const hint = isUsed ? t('studentForm.addedHint') : '';
            optionsHTML += `<option value="${s}" ${isSelected ? 'selected' : ''} ${disabled}>${subjectLabel(s)}${hint}</option>`;
        });
        subjectSelect.innerHTML = optionsHTML;
    }

    function updateSubjectEntry(entry) {
        const subjectSelect = entry.querySelector('.subject-name');
        const subject = subjectSelect?.value;
        entry.classList.remove('subj-Math', 'subj-Chinese', 'subj-ERP', 'subj-EFL');
        if (subject && SUBJECT_COLORS[subject]) entry.classList.add(SUBJECT_COLORS[subject]);
    }

    function addSubjectField(data = {}) {
        if (subjectCount >= 4) return showError(t('studentForm.maxSubjects'));
        const container = document.getElementById('subjectsContainer');
        if (!container) return;
        if (data.pencilSkill) {
            let rawLevel = String(data.pencilSkill.level || '');
            let rawWs = String(data.pencilSkill.ws || '');
            const match = rawLevel.match(/^(ZI|ZII)(\d+)$/i);
            if (match) {
                data.pencilSkill.level = match[1].toUpperCase();
                data.pencilSkill.ws = match[2];
            }
        }
        const div = document.createElement('div');  
        div.className = 'subject-entry';
        const usedSubjects = getUsedSubjects(div);
        const initialSubject = data.name || 'Math';
        const levelOptionsHTML = getLevelOptions(initialSubject, data.startLevel);
        div.innerHTML = `
         <div class="form-grid">
             <div>
                 <label>${t('studentForm.status')}</label>
                 <select class="status">
                     <option value="inquiry" ${data.status === 'inquiry' ? 'selected' : ''}>${t('studentForm.inquiry')}</option>
                     <option value="current" ${data.status === 'current' ? 'selected' : ''} ${!data.status ? 'selected' : ''}>${t('studentForm.current')}</option>
                     <option value="completer" ${data.status === 'completer' ? 'selected' : ''}>${t('studentForm.completer')}</option>
                     <option value="pause" ${data.status === 'pause' ? 'selected' : ''}>${t('studentForm.pause')}</option>
                     <option value="drop" ${data.status === 'drop' ? 'selected' : ''}>${t('studentForm.drop')}</option>
                 </select>
             </div>
             <div class="fld-pause-from" style="display:${data.status === 'pause' ? 'block' : 'none'};">
                 <label>${t('studentForm.pauseFrom')}</label>
                 <input type="month" class="pause-from-month-year" value="${(data.pauseFromYear && data.pauseFromMonth) ? `${data.pauseFromYear}-${String(data.pauseFromMonth).padStart(2, '0')}` : ''}">
             </div>
             <div class="fld-pause-to" style="display:${data.status === 'pause' ? 'block' : 'none'};">
                 <label>${t('studentForm.pauseTo')}</label>
                 <input type="month" class="pause-to-month-year" value="${(data.pauseToYear && data.pauseToMonth) ? `${data.pauseToYear}-${String(data.pauseToMonth).padStart(2, '0')}` : ''}">
             </div>
             <div class="fld-drop-date" style="display:${data.status === 'drop' ? 'block' : 'none'};">
                 <label>${t('studentForm.dropMonth')}</label>
                 <input type="month" class="drop-month-year" value="${(data.dropYear && data.dropMonth) ? `${data.dropYear}-${String(data.dropMonth).padStart(2, '0')}` : ''}">
             </div>
             <div class="fld-completer-month" style="display:${data.status === 'completer' ? 'block' : 'none'};">
                 <label>${t('studentForm.completionMonth')}</label>
                 <input type="month" class="completer-month-year" value="${(data.completerYear && data.completerMonth) ? `${data.completerYear}-${String(data.completerMonth).padStart(2, '0')}` : ''}">
             </div>
             <div class="fld-completer-for pause-drop-reason-field" style="display:${data.status === 'completer' ? 'block' : 'none'}; background:#faf5ff; border-left-color:#9333ea;">
                 <label>${t('studentForm.completerFor')}</label>
                 <div class="completer-checkbox-group">
                     <label class="completer-checkbox-label"><input type="checkbox" class="completer-for-student" ${data.completerForStudent ? 'checked' : ''}> ${t('studentForm.completerStudent')}</label>
                     <label class="completer-checkbox-label"><input type="checkbox" class="completer-for-teacher" ${data.completerForTeacher ? 'checked' : ''}> ${t('studentForm.completerTeacher')}</label>
                 </div>
             </div>
             <div class="fld-completer-test" style="display:${data.status === 'completer' ? 'block' : 'none'};">
                 <label>${t('studentForm.completerTestDate')}</label>
                 <div class="completer-test-group">
                     <input type="date" class="completer-test-date" value="${data.completerTestDate || ''}">
                     <input type="time" class="completer-test-time" value="${data.completerTestTime || ''}">
                 </div>
             </div>
             <div>
                 <label>${t('studentForm.selectSubject')}</label>
                 <select class="subject-name" required>
                     <option value="">${t('studentForm.selectSubject')}</option>
                    ${SUBJECTS.map(s => {
                        const isSelected = data.name === s;
                        const isUsed = usedSubjects.has(s) && !isSelected;
                        return `<option value="${s}" ${isSelected ? 'selected' : ''} ${isUsed ? 'disabled' : ''}>${subjectLabel(s)}${isUsed ? t('studentForm.addedHint') : ''}</option>`;
                    }).join('')}
                 </select>
             </div>
             <div class="fld-inquiry-date" style="display:${data.status === 'inquiry' ? 'block' : 'none'};">
                 <label>${t('studentForm.inquiryDate')}</label>
                 <input type="date" class="inquiry-date" value="${data.inquiryDate || ''}">
             </div>
             <div class="fld-start-level" style="display:${(data.status === 'inquiry' || data.status === 'pause' || data.status === 'drop' || data.status === 'completer') ? 'none' : 'block'};">
                 <label>${t('studentForm.startLevel')}</label>
                 <select class="start-level subject-level-select">${levelOptionsHTML}</select>
             </div>
             <div class="fld-start-ws" style="display:${(data.status === 'inquiry' || data.status === 'pause' || data.status === 'drop' || data.status === 'completer') ? 'none' : 'block'};">
                 <label>${t('studentForm.startWS')}</label>
                 <select class="start-ws">${getWSDropdownOptions(data.startWS)}</select>
             </div>
             <input type="hidden" class="current-level-db" value="${data.currentLevel || ''}">
             <div class="fld-current-level-readonly" style="display:block;">
                 <label>${t('studentForm.currentLevelLabel')}</label>
                 <input type="text" class="current-level-display" readonly value="${data.currentLevel || t('studentForm.notSet')}" style="background:#f1f5f9; color:#64748b; cursor:not-allowed;">
             </div>
             <div class="fld-enrol-date" style="display:${(data.status === 'inquiry' || data.status === 'pause' || data.status === 'drop' || data.status === 'completer') ? 'none' : 'block'};">
                 <label>${t('studentForm.enrolDate')}</label>
                 <input type="date" class="enrol-date" value="${data.enrolDate || ''}">
             </div>
             <div class="fld-worksheet-type">
                 <label>${t('studentForm.worksheetType')}</label>
                 <select class="worksheet-type">
                     <option value="Paper" ${data.worksheetType === 'Paper' || !data.worksheetType ? 'selected' : ''}>${t('studentForm.paper')}</option>
                     <option value="Kumon Connect" ${data.worksheetType === 'Kumon Connect' ? 'selected' : ''}>${t('studentForm.kumonConnect')}</option>
                 </select>
             </div>
         </div>
         <div class="pending-request-banner hidden">
             <div class="banner-content">
                 <span class="banner-icon">⏳</span>
                 <span class="banner-text"></span>
             </div>
             <button type="button" class="cancel-pr-btn danger">${t('studentForm.cancelRequest')}</button>
         </div>
         <input type="hidden" class="pr-cancelled" value="${data.pendingRequest?.cancelled ? 'true' : 'false'}">
         <input type="hidden" class="pr-type" value="${data.pendingRequest?.cancelled ? '' : (data.pendingRequest?.type || '')}">
         <input type="hidden" class="pr-pause-from-month-year" value="${data.pendingRequest?.cancelled ? '' : ((data.pendingRequest?.pauseFromYear && data.pendingRequest?.pauseFromMonth) ? `${data.pendingRequest.pauseFromYear}-${String(data.pendingRequest.pauseFromMonth).padStart(2, '0')}` : '')}">
         <input type="hidden" class="pr-pause-to-month-year" value="${data.pendingRequest?.cancelled ? '' : ((data.pendingRequest?.pauseToYear && data.pendingRequest?.pauseToMonth) ? `${data.pendingRequest.pauseToYear}-${String(data.pendingRequest.pauseToMonth).padStart(2, '0')}` : '')}">
         <input type="hidden" class="pr-drop-month-year" value="${data.pendingRequest?.cancelled ? '' : ((data.pendingRequest?.dropYear && data.pendingRequest?.dropMonth) ? `${data.pendingRequest.dropYear}-${String(data.pendingRequest.dropMonth).padStart(2, '0')}` : '')}">
         <input type="hidden" class="pr-reason" value="${data.pendingRequest?.cancelled ? '' : (data.pendingRequest?.reason || '')}">
         <button type="button" class="add-pr-btn secondary" style="position:absolute; bottom:1rem; right:1rem; background:#fff3cd; color:#856404; border:1px solid #ffeeba; width:auto; padding:0.4rem 0.8rem; font-size:0.85rem; z-index:10;">🗓️ ${t('studentForm.dropPauseRequest')}</button>
         <button type="button" class="add-pencil-btn secondary" style="margin:0.25rem 0 0.75rem; padding:0.3rem 0.7rem; font-size:0.85rem; width:auto; background:#e8f0fe; color:#667eea; border:1px solid #667eea;">➕ ${t('studentForm.addPencilSkill')}</button>
         <div class="pencil-skill-entry" style="display:none; margin-top:0.5rem; margin-bottom:1rem; padding:0.75rem; background:#e8f0fe; border-radius:8px; border-left:4px solid #667eea;">
             <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
                 <h4 style="font-size:0.9rem; margin:0; color:#333;">${t('studentForm.pencilSkillTitle')}</h4>
                 <button type="button" class="remove-pencil-btn" style="background:none; border:none; cursor:pointer; color:#dc3545; font-size:1.2rem; padding:0; line-height:1;">×</button>
             </div>
             <div class="form-grid">
                 <div> <label>${t('studentForm.pencilLevel')}</label> <select class="pencil-level"> <option value="">${t('studentForm.selectLevel')}</option>${['ZI','ZII'].map(l => `<option value="${l}" ${data.pencilSkill?.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select> </div>
                 <div> <label>${t('studentForm.pencilStartWS')}</label> <select class="pencil-ws">${getWSDropdownOptions(data.pencilSkill?.ws)}</select> </div>
             </div>
         </div>
         <div class="fld-pause-reason pause-drop-reason-field" style="display:${data.status === 'pause' ? 'block' : 'none'};">
             <label>${t('studentForm.reasonForPause')}</label>
             <input type="text" class="pause-reason" placeholder="${t('studentForm.enterPauseReason')}" value="${data.pauseReason || ''}">
         </div>
         <div class="fld-drop-reason pause-drop-reason-field" style="display:${data.status === 'drop' ? 'block' : 'none'};">
             <label>${t('studentForm.reasonForDrop')}</label>
             <input type="text" class="drop-reason" placeholder="${t('studentForm.enterDropReason')}" value="${data.dropReason || ''}">
         </div>
      <div class="timeslots-container" style="display:${(data.status === 'inquiry' || data.status === 'pause' || data.status === 'drop' || data.status === 'completer') ? 'none' : 'block'}; margin-bottom:1rem;">
         <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
             <h4 style="font-size:0.9rem; margin:0;">${t('studentForm.timeslotsTitle')}</h4>
             <button type="button" class="add-timeslot-btn secondary" style="margin:0; padding:0.3rem 0.8rem; font-size:0.8rem; width:auto;"> ${t('studentForm.addTimeslot')}</button>
         </div>
         <div class="timeslots-list"></div>
     </div>
     <button type="button" class="remove-subject" style="background:#dc3545; color:white; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; margin-top:1.5rem;">${t('studentForm.removeSubject')}</button>`;  
        const timeslotsList = div.querySelector('.timeslots-list');
        if (data.timeslots?.length) {
            data.timeslots.forEach(ts => addTimeslotField(timeslotsList, ts));
        }
        const addPencilBtn = div.querySelector('.add-pencil-btn');
        const pencilEntry = div.querySelector('.pencil-skill-entry');
        if (data.pencilSkill && (data.pencilSkill.level || data.pencilSkill.ws)) {
            pencilEntry.style.display = 'block';
            addPencilBtn.style.display = 'none';
            const pencilLevel = pencilEntry.querySelector('.pencil-level');
            const pencilWs = pencilEntry.querySelector('.pencil-ws');
            if (pencilLevel) pencilLevel.required = true;
            if (pencilWs) pencilWs.required = true;
        }
        if (addPencilBtn) {
            addPencilBtn.onclick = () => {
                const anyVisible = Array.from(document.querySelectorAll('.pencil-skill-entry')).some(el => el.style.display !== 'none');
                if (anyVisible) return showError(t('studentForm.onePencilSkill'));
                pencilEntry.style.display = 'block';  
                addPencilBtn.style.display = 'inline-block';
                const pencilLevel = pencilEntry.querySelector('.pencil-level');
                const pencilWs = pencilEntry.querySelector('.pencil-ws');
                if (pencilLevel) pencilLevel.required = true;
                if (pencilWs) pencilWs.required = true;
            };
        }
        const removePencilBtn = div.querySelector('.remove-pencil-btn');
        if (removePencilBtn) {
            removePencilBtn.onclick = () => {
                pencilEntry.style.display = 'none';
                if (addPencilBtn) addPencilBtn.style.display = 'inline-block';
                const pencilLevel = pencilEntry.querySelector('.pencil-level');
                const pencilWs = pencilEntry.querySelector('.pencil-ws');
                if (pencilLevel) { pencilLevel.value = ''; pencilLevel.required = false; }
                if (pencilWs) { pencilWs.value = ''; pencilWs.required = false; }
            };
        }

        div.querySelectorAll('.completer-checkbox-label').forEach(lbl => {
            const cb = lbl.querySelector('input');
            lbl.classList.toggle('checked', cb?.checked === true);
            cb?.addEventListener('change', () => lbl.classList.toggle('checked', cb.checked));
        });

        const addPrBtn = div.querySelector('.add-pr-btn');
        if (addPrBtn) addPrBtn.onclick = () => openPRModal(div);
        const cancelPrBtn = div.querySelector('.cancel-pr-btn');
        if (cancelPrBtn) {
            cancelPrBtn.onclick = () => {
                div.querySelector('.pr-cancelled').value = 'true';
                div.querySelectorAll('.pr-type, .pr-reason, .pr-pause-from-month-year, .pr-pause-to-month-year, .pr-drop-month-year').forEach(el => el.value = '');
                updatePRBanner(div);
            };
        }
        updatePRBanner(div); 
        const addTimeslotBtn = div.querySelector('.add-timeslot-btn');
        if (addTimeslotBtn) addTimeslotBtn.onclick = () => addTimeslotField(timeslotsList);
        const removeSubjectBtn = div.querySelector('.remove-subject');
        if (removeSubjectBtn) {
            removeSubjectBtn.onclick = () => {
                div.remove();
                subjectCount--;
                renderTeachersTab();
                updateOverallStatus();
                renderSchedule();
                updateCurrentLevelsSummary();
                document.querySelectorAll('.subject-entry').forEach(entry => {
                    const select = entry.querySelector('.subject-name');
                    if (select) refreshSubjectOptions(select);
                });
            };
        }
        const subjectNameSelect = div.querySelector('.subject-name');
        if (subjectNameSelect) {
            subjectNameSelect.addEventListener('change', (e) => {
                const startLevelSelect = div.querySelector('.start-level');
                if (startLevelSelect) startLevelSelect.innerHTML = getLevelOptions(e.target.value, '');
                validateConflict(e.target);
                renderSchedule();
                updateSubjectEntry(div);
                renderTeachersTab();
                updateCurrentLevelsSummary();
                document.querySelectorAll('.subject-entry').forEach(entry => {
                    const select = entry.querySelector('.subject-name');
                    if (select && select !== e.target) refreshSubjectOptions(select);
                });
            });
        }
        const statusSelect = div.querySelector('.status');
        if (statusSelect) {
            statusSelect.addEventListener('change', () => {
                if (!['drop', 'completer'].includes(statusSelect.value) && getActiveSubjectCount(div) >= 3) {
                    showError(t('studentForm.maxActiveSubjects'));
                    statusSelect.value = 'drop';
                }
                applySubjectUI(div);
            });
        }
        container.appendChild(div);
        subjectCount++;
        applySubjectUI(div);
    }

    function validateConflict(currentSelect) {
        const isInactive = (st) => st === 'drop' || st === 'completer';
        if (!currentSelect) return;
        const selected = currentSelect.value;
        if (!selected) return;
        const entry = currentSelect.closest('.subject-entry');
        const currentStatusEl = entry?.querySelector('.status');
        const currentStatus = currentStatusEl?.value;
        const others = Array.from(document.querySelectorAll('.subject-name')).filter(s => s !== currentSelect);
        for (const s of others) {
            const otherEntry = s.closest('.subject-entry');
            const otherStatusEl = otherEntry?.querySelector('.status');
            const otherStatus = otherStatusEl?.value;
            if (s.value === selected && !isInactive(otherStatus) && !isInactive(currentStatus)) {
                showError(`${subjectLabel(selected)} ${t('studentForm.subjectAlreadyAdded')}`);
                currentSelect.value = ''; return;
            }
            if (['English ERP', 'English EFL'].includes(selected) && ['English ERP', 'English EFL'].includes(s.value)) {
                if (!isInactive(otherStatus) && !isInactive(currentStatus)) {
                    showError(t('studentForm.erpEflConflict'));
                    currentSelect.value = ''; return;
                }
            }
            if (selected.includes('Chinese') && s.value.includes('Chinese')) {
                if (!isInactive(otherStatus) && !isInactive(currentStatus)) {
                    showError(t('studentForm.chineseConflict'));
                    currentSelect.value = ''; return;
                }
            }
        }
    }

    function getHourOptions(selectedHour, day = 'Monday') {
        const isWeekend = ['Saturday', 'Sunday'].includes(day);
        let opts = '';
        for (let i = isWeekend ? 9 : 10; i <= (isWeekend ? 18 : 21); i++) {
            const val = String(i).padStart(2, '0');
            opts += `<option value="${val}" ${val === selectedHour ? 'selected' : ''}>${val}</option>`;
        }
        return opts;
    }

    function getMinuteOptions(selectedMin) {
        let opts = '';
        for (let i = 0; i < 60; i++) {
            const val = String(i).padStart(2, '0');
            opts += `<option value="${val}" ${val === selectedMin ? 'selected' : ''}>${val}</option>`;
        }
        return opts;
    }

    function isTimeslotGloballyUsed(day, hour, min, excludeRow = null) {
        for (const row of document.querySelectorAll('.timeslot-row')) {
            if (row === excludeRow) continue;
            const subjectEntry = row.closest('.subject-entry');
            const st = subjectEntry?.querySelector('.status')?.value;
            if (st === 'drop' || st === 'completer') continue;
            if (row.querySelector('.ts-day')?.value === day && row.querySelector('.ts-hour')?.value === hour && row.querySelector('.ts-min')?.value === min) {
                return subjectEntry?.querySelector('.subject-name')?.value || t('studentForm.anotherSubject');
            }
        }
        return false;
    }

    function addTimeslotField(timeslotsList, data = {}) {
        if (!timeslotsList || timeslotsList.children.length >= 6) return showError(t('studentForm.maxTimeslots'));
        let h = '01', m = '00', day = data.day || 'Monday';
        if (data.time) { const p = data.time.split(':'); if(p.length===2) { h = p[0]; m = p[1]; } }
        const prettyCenter = (id) => String(id || '').replace(/^kumon-/i, '').replace(/-/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
        const centerList = allCenters.length
            ? allCenters
            : [{ id: centerId, name: prettyCenter(centerId) }].concat(
                data.center && data.center !== centerId ? [{ id: data.center, name: prettyCenter(data.center) }] : []
            );
        const centerOptions = centerList.map(c =>
            `<option value="${c.id}" ${(data.center || centerId) === c.id ? 'selected' : ''}>${c.name}</option>`
        ).join('');
        const row = document.createElement('div');
        row.className = 'timeslot-row';
        row.innerHTML = `
            <div> 
                <label>${t('studentForm.center')}</label> 
                <select class="ts-center" required>
                    ${centerOptions}
                </select> 
            </div>
            <div> <label>${t('studentForm.day')}</label> <select class="ts-day" required>${DAYS.map(d => `<option value="${d}" ${data.day === d ? 'selected' : ''}>${dayLabel(d)}</option>`).join('')}</select> </div>
            <div> <label>${t('studentForm.time24h')}</label> <div class="time-input-group"> <select class="ts-hour" required>${getHourOptions(h, day)}</select> <span class="time-separator">:</span> <select class="ts-min" required>${getMinuteOptions(m)}</select> </div> </div>
            <div class="remove-timeslot-wrapper"> <button type="button" class="remove-ts-btn" title="${t('studentForm.remove')}">×</button> </div>`;
        const daySel = row.querySelector('.ts-day');
        const hourSel = row.querySelector('.ts-hour');
        const minSel = row.querySelector('.ts-min');
        const checkConflict = () => {
            if (!daySel?.value || !hourSel?.value || !minSel?.value) return;
            const conflict = isTimeslotGloballyUsed(daySel.value, hourSel.value, minSel.value, row);
            if (conflict) showError(t('studentForm.timeslotConflict', { day: dayLabel(daySel.value), time: `${hourSel.value}:${minSel.value}`, subject: subjectLabel(conflict) }));
        };
        if (daySel) daySel.addEventListener('change', e => {
            if (hourSel) hourSel.innerHTML = getHourOptions(hourSel.value, e.target.value);
            checkConflict(); renderSchedule();
        });
        if (hourSel) hourSel.addEventListener('change', () => { checkConflict(); renderSchedule(); });
        if (minSel) minSel.addEventListener('change', () => { checkConflict(); renderSchedule(); });
        const removeBtn = row.querySelector('.remove-ts-btn');
        if (removeBtn) removeBtn.onclick = () => { row.remove(); renderSchedule(); };
        timeslotsList.appendChild(row);
    }

    document.getElementById('addSubjectBtn')?.addEventListener('click', () => {
        if (subjectCount >= 4) return showError(t('studentForm.maxSubjects'));
        if (getActiveSubjectCount() >= 3) return showError(t('studentForm.maxActiveSubjects'));
        addSubjectField();
    });

    function addDTRow(data = {}) {
        const tbody = document.getElementById('dtTableBody');
        if (!tbody) return;
        const tr = document.createElement('tr');
        tr.innerHTML = `
        <td data-label="${t('studentForm.dtColSubject')}"> <select class="dt-subject" required style="width:100%; padding:0.5rem;"> <option value="">${t('studentForm.selectSubject')}</option>${SUBJECTS.map(s => `<option value="${s}" ${data.subject === s ? 'selected' : ''}>${subjectLabel(s)}</option>`).join('')}</select> </td>
        <td data-label="${t('studentForm.dtColDate')}"> <input type="date" class="dt-date" value="${data.date || ''}" required style="width:100%; padding:0.5rem;"> </td>
        <td data-label="${t('studentForm.dtColTimeslot')}"> <input type="time" class="dt-timeslot" value="${data.DTtimeslot || ''}" style="width:100%; padding:0.5rem;"> </td>
        <td data-label="${t('studentForm.dtColTest')}"> <input type="text" class="dt-test" placeholder="${t('studentForm.dtTestPlaceholder')}" value="${data.test || ''}" required style="width:100%; padding:0.5rem;"> </td>
        <td data-label="${t('studentForm.dtColScore')}"> <input type="text" class="dt-score" placeholder="${t('studentForm.dtScorePlaceholder')}" value="${data.score || ''}" required style="width:100%; padding:0.5rem;"> </td>
        <td data-label="${t('studentForm.dtColTime')}"> <input type="text" class="dt-time" placeholder="${t('studentForm.timeRatioPlaceholder')}" value="${data.time || ''}" required style="width:100%; padding:0.5rem;" title="${t('studentForm.timeRatioTitle')}"> </td>
        <td data-label="${t('studentForm.dtColSuggested')}"> <input type="text" class="dt-suggested" placeholder="${t('studentForm.dtLevelPlaceholder')}" value="${data.suggestedStart || ''}" style="width:100%; padding:0.5rem;"> </td>
        <td data-label="${t('studentForm.dtColActual')}"> <input type="text" class="dt-actual" placeholder="${t('studentForm.dtLevelPlaceholder')}" value="${data.actualStart || ''}" style="width:100%; padding:0.5rem;"> </td>
        <td class="row-action" style="text-align:center;"> <button type="button" class="remove-dt-btn danger" style="padding:0.4rem 0.8rem;">🗑️</button> </td>`;
        tbody.appendChild(tr);
        tr.querySelector('.remove-dt-btn').onclick = () => tr.remove();
    }

    function addATRow(data = {}, isManual = true) {
        const tbody = document.getElementById('atTableBody');
        if (!tbody) return;
        const placeholderRow = tbody.querySelector('tr td[colspan="8"]');
        if (placeholderRow) {
            placeholderRow.closest('tr').remove();
        }
        const tr = document.createElement('tr');
        if (isManual) tr.classList.add('manual-at-row');
        const subjectOptions = SUBJECTS.map(s => `<option value="${s}" ${data.subject === s ? 'selected' : ''}>${subjectLabel(s)}</option>`).join('');
        tr.innerHTML = `
            <td data-label="${t('studentForm.dtColSubject')}">
                ${isManual ? `<select class="at-subject" required style="width:100%; padding:0.5rem;">
                    <option value="">${t('studentForm.selectSubject')}</option>${subjectOptions}
                </select>` : `<span>${data.subject ? subjectLabel(data.subject) : t('studentForm.unknown')}</span>`}
            </td>
            <td data-label="${t('studentForm.atColLevel')}">
                ${isManual ? `<input type="text" class="at-level" placeholder="${t('studentForm.dtLevelPlaceholder')}" value="${data.level || ''}" required style="width:100%; padding:0.5rem;">` : `<span>${data.level || '-'}</span>`}
            </td>
            <td data-label="${t('studentForm.dtColDate')}">
                ${isManual ? `<input type="date" class="at-date" value="${data.date || ''}" required style="width:100%; padding:0.5rem;">` : `<span>${data.date || '-'}</span>`}
            </td>
            <td data-label="${t('studentForm.dtColScore')}">
                ${isManual ? `<input type="text" class="at-score" placeholder="${t('studentForm.dtScorePlaceholder')}" value="${data.score || ''}" required style="width:100%; padding:0.5rem;">` : `<span>${data.score || '-'}</span>`}
            </td>
            <td data-label="${t('studentForm.dtColTime')}">
                ${isManual ? `<input type="text" class="at-time" placeholder="${t('studentForm.timeRatioPlaceholder')}" value="${data.time || ''}" required style="width:100%; padding:0.5rem;" title="${t('studentForm.timeRatioTitle')}">` : `<span>${data.time || '-'}</span>`}
            </td>
            <td data-label="${t('studentForm.group')}">
                ${isManual ? `<input type="text" class="at-group" placeholder="${t('studentForm.atGroupPlaceholder')}" value="${data.group || ''}" style="width:100%; padding:0.5rem;">` : `<span>${data.group || '-'}</span>`}
            </td>
            <td data-label="${t('studentForm.source')}"><span style="font-size:0.8rem; color:${isManual ? '#FF8C00' : '#008B8B'}; font-weight:600;">${isManual ? t('studentForm.manual') : t('studentForm.auto')}</span></td>
            <td class="row-action" style="text-align:center;">
                ${isManual ? `<button type="button" class="remove-at-btn danger" style="padding:0.4rem 0.8rem;">🗑️</button>` : `-`}
            </td>`;
        if (isManual) {
            tr.querySelector('.remove-at-btn').onclick = () => tr.remove();
        }
        tbody.appendChild(tr);
    }

    function renderATTable() {
        const tbody = document.getElementById('atTableBody');
        if (!tbody) return;
        tbody.innerHTML = '';
        let hasData = false;
        
        if (currentStudentData && currentStudentData.subjects) {
            const subjects = Array.isArray(currentStudentData.subjects) ? currentStudentData.subjects : Object.values(currentStudentData.subjects || {});
            console.log(' AT SCAN:', JSON.parse(JSON.stringify(
                subjects.map(sub => ({ name: sub.name, status: sub.status, progress: sub.progress }))
            ), null, 2));
            subjects.forEach(sub => {
                if (!sub.progress) return;

                const progArray = normalizeToArray(sub.progress);

                progArray.forEach(prog => {
                    const testsToRender = getProgressTests(prog);

                    testsToRender.forEach(test => {
                        const hasTime =
                            test.time !== undefined &&
                            test.time !== null &&
                            String(test.time).trim() !== '';

                        const hasAnyValue =
                            test.date ||
                            test.level ||
                            test.score ||
                            test.group ||
                            hasTime;

                        if (hasAnyValue) {
                            hasData = true;

                            addATRow({
                                subject: sub.name || t('studentForm.unknown'),
                                level: test.level,
                                date: test.date,
                                score: test.score,
                                time: test.time,
                                group: test.group
                            }, false);
                        }
                    });
                });
            });
        }
        
        // FIX: Safely handle manual 'achievementTests' if converted to an object
        if (currentStudentData && currentStudentData.achievementTests) {
        const atArray = normalizeToArray(currentStudentData.achievementTests);
                
            atArray.forEach(at => {
                hasData = true;
                addATRow(at, true);
            });
        }
        
        if (!hasData) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#999; padding:1rem;">${t('studentForm.noAT')}</td></tr>`;
        }
    }

    function normalizeToArray(value) {
        if (!value) return [];
        return Array.isArray(value) ? value : Object.values(value);
    }

    function getProgressTests(prog) {
        if (!prog) return [];

        let tests = prog.tests;

        // Backward compatibility for older data shape
        if (!tests && prog.test) {
            tests = [prog.test];
        }

        tests = normalizeToArray(tests);

        return tests
            .filter(test => test && typeof test === 'object')
            .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    }

    document.getElementById('addDTBtn')?.addEventListener('click', () => addDTRow());
    document.getElementById('addATBtn')?.addEventListener('click', () => addATRow());

    function normalizeStudentRecord(raw) {
    const s = raw || {};
    if (s.subjects && !Array.isArray(s.subjects)) s.subjects = Object.values(s.subjects);
    if (s.diagnosticTests && !Array.isArray(s.diagnosticTests)) s.diagnosticTests = Object.values(s.diagnosticTests);
    if (s.achievementTests && !Array.isArray(s.achievementTests)) s.achievementTests = Object.values(s.achievementTests);
    (s.subjects || []).forEach(sub => {
        if (sub?.progress && !Array.isArray(sub.progress)) sub.progress = Object.values(sub.progress);
        (sub.progress || []).forEach(p => {
            if (p?.tests && !Array.isArray(p.tests)) p.tests = Object.values(p.tests);
        });
    });
    return s;
}

function resetRenderedStudentForm() {
    const subjectsContainer = document.getElementById('subjectsContainer');
    if (subjectsContainer) subjectsContainer.innerHTML = '';
    subjectCount = 0;
    const dtBody = document.getElementById('dtTableBody');
    if (dtBody) dtBody.innerHTML = '';
    const atBody = document.getElementById('atTableBody');
    if (atBody) atBody.innerHTML = '';
    ['studentNumber','nickname','namePinyin','nameCn','email','address','gender','kcNo','birthday',
     'phoneMom','phoneDad','phoneOwn','parentOrientation','poDate','poReason'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    ['grade','school','nationality'].forEach(id => {
        const sel = document.getElementById(id);
        if (sel) sel.value = '';
        const other = document.getElementById(id + 'Other');
        if (other) { other.value = ''; other.classList.remove('visible'); }
    });
    if (qrInput) qrInput.value = '';
    const generatedInput = document.getElementById('generatedQrCodeInput');
    if (generatedInput) generatedInput.value = '';
}

function renderStudentRecord(s) {
    currentStudentData = s;
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    const setFieldWithOther = (id, value) => {
        const select = document.getElementById(id);
        const otherInput = document.getElementById(id + 'Other');
        if (!select) return;
        let found = false;
        if (select.options) {
            for (let i = 0; i < select.options.length; i++) {
                if (select.options[i].value === value) { found = true; break; }
            }
        }
        if (found) {
            select.value = value;
            if (otherInput) otherInput.classList.remove('visible');
        } else {
            select.value = 'Other';
            if (otherInput) {
                otherInput.value = value || '';
                otherInput.classList.add('visible');
            }
        }
    };
    ['studentNumber','nickname','namePinyin','nameCn','email','address','gender'].forEach(id => setVal(id, s[id]));
    setVal('kcNo', s.kcNo || '');
    if (s.grade) setFieldWithOther('grade', s.grade);
    if (s.school) setFieldWithOther('school', s.school);
    if (s.nationality) setFieldWithOther('nationality', s.nationality);
    setVal('birthday', s.birthday);
    updateAgeDisplay();
    // QR Code migration + load
    const legacyRegisteredQr = s.registeredQrCode ?? ((s.qrCodeMode || 'registered') === 'registered' ? (s.qrCode || '') : '');
    const loadedGeneratedQr = s.generatedQrCode || '';
    const loadedQrMode = s.qrCodeMode || (loadedGeneratedQr && !legacyRegisteredQr ? 'generated' : 'registered');
    if (qrInput) qrInput.value = legacyRegisteredQr || '';
    const generatedInput = document.getElementById('generatedQrCodeInput');
    if (generatedInput) generatedInput.value = loadedGeneratedQr;
    const loadedModeRadio = document.querySelector(`input[name="studentQrMode"][value="${loadedQrMode}"]`);
    if (loadedModeRadio) loadedModeRadio.checked = true;
    updateStudentQrUI().catch(err => console.error('QR UI update error:', err));
    if (s.phone) {
        ['mom','dad','own'].forEach(k => {
            const el = document.getElementById(`phone${k.charAt(0).toUpperCase()+k.slice(1)}`);
            if (el) el.value = s.phone[k] || '';
        });
    }
    if (s.diagnosticTests && Array.isArray(s.diagnosticTests)) {
        s.diagnosticTests.forEach(dt => addDTRow(dt));
    }
    if (s.subjects?.length) {
        s.subjects.forEach(sub => {
            if (sub.kcNo && !s.kcNo) {
                s.kcNo = sub.kcNo;
                setVal('kcNo', s.kcNo);
            }
            if (!sub.worksheetType && s.worksheetType) {
                sub.worksheetType = s.worksheetType;
            }
            addSubjectField(sub);
            const entries = document.querySelectorAll('.subject-entry');
            if (entries.length) applySubjectUI(entries[entries.length - 1]);
        });
    } else {
        addSubjectField();
    }
    setVal('parentOrientation', s.parentOrientation);
    setVal('poDate', s.poDate);
    setVal('poReason', s.poReason);
    if (typeof togglePO === 'function') togglePO();
    applyPoLangs('poLangField', normalizePoLanguages(s.poLanguages));
    poLegacyNoLang = s.parentOrientation === 'Yes' && normalizePoLanguages(s.poLanguages).length === 0;
    syncPoLangVisibility();
    updateOverallStatus();
    updateCurrentLevelsSummary();
    renderTeachersTab();
    renderATTable();
    loadAudioPortalStateFromRecord(s);
    renderAudioPortalTab();
}

async function loadStudentData() {
    let paintedFromCache = false;
    let cachedJson = '';
    let linksLoaded = false;
    const mergeLinksIntoBaseline = () => {
        if (!originalFormData) return;
        const links = Object.entries(pendingSiblingLinks)
            .map(([sid, info]) => ({
                studentId: sid,
                relationship: normalizeRelationshipKey(info.relationship),
                centerId: info.centerId || centerId
            }))
            .sort((a, b) => a.studentId.localeCompare(b.studentId));
        originalFormData.familySiblingLinks = links;
        originalFormData.familySiblingIds = links.map(x => x.studentId).join(',');
    };
    try {
        if (!centerId || !studentId) {
            showError(t('studentForm.missingId'));
            hideLoader();
            return;
        }
        // ⚡ INSTANT PAINT — reuse the exact record the students page already downloaded.
        try {
            const packed = JSON.parse(sessionStorage.getItem('kumonStudentSnapshot') || 'null');
            if (packed && packed.id === studentId && packed.data && (Date.now() - (packed.ts || 0)) < 5 * 60000) {
                const cached = normalizeStudentRecord(packed.data);
                cachedJson = JSON.stringify(cached);
                renderStudentRecord(cached);
                originalFormData = collectFormData();
                paintedFromCache = true;
                hideLoader();
            }
        } catch (e) {
            console.warn('Snapshot paint skipped:', e);
        }
        // Sibling links are a tiny read; merge them into the baseline so they never count as edits.
        loadStudentSiblingLinks(studentId).then(() => {
            linksLoaded = true;
            renderFamilyTab();
            mergeLinksIntoBaseline();
        }).catch(err => console.error('Sibling links load:', err));
        // 🔁 Revalidate against the server in the background.
        const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
        if (snap.exists()) {
            const s = normalizeStudentRecord(snap.val());
            if (processPendingRequests(s)) {
                s.updatedAt = new Date().toISOString();
                await update(ref(db, `centers/${centerId}/students/${studentId}`), s);
                console.log(t('studentForm.pendingExecuted'));
            }
            if (processResumeRequests(s)) {
                s.updatedAt = new Date().toISOString();
                await update(ref(db, `centers/${centerId}/students/${studentId}`), s);
                console.log(t('studentForm.resumeExecuted'));
            }
            const freshJson = JSON.stringify(s);
            if (!paintedFromCache) {
                renderStudentRecord(s);
                originalFormData = collectFormData();
                if (linksLoaded) mergeLinksIntoBaseline();
            } else if (freshJson !== cachedJson) {
                const pristine = originalFormData &&
                    JSON.stringify(collectFormData()) === JSON.stringify(originalFormData);
                if (pristine) {
                    resetRenderedStudentForm();
                    renderStudentRecord(s);
                    originalFormData = collectFormData();
                    if (linksLoaded) mergeLinksIntoBaseline();
                }
                // If the user already started editing, keep their work on screen untouched.
            }
        } else {
            showError(t('studentForm.studentNotFound'));
            setTimeout(() => navigateBack(), 1500);
        }
    } catch (err) {
        console.error('Load Error:', err);
        if (!paintedFromCache) showError(`${t('studentForm.loadError')}${err.message}`);
    } finally {
        hideLoader();
    }
}

    const deleteBtn = document.getElementById('deleteBtn');
    const transferBtnTmp = document.getElementById('transferBtn');
    const saveBtnTmp = document.querySelector('#studentForm button[type="submit"]') || document.getElementById('cancelBtn');

    // 🧷 FIX: Save/Cancel and Transfer/Delete live in TWO different wrapper divs.
    // Move all four buttons into ONE wrapper so the floating bar contains them all.
    const actionBar = saveBtnTmp?.parentElement;
    if (actionBar) {
        [transferBtnTmp, deleteBtn].forEach(b => {
            if (b && b.parentElement !== actionBar) actionBar.appendChild(b);
        });
        actionBar.classList.add('form-actions');
    }
    if (isEdit && deleteBtn) {
        deleteBtn.style.display = '';
        deleteBtn.onclick = async () => {
            const confirmed = await showConfirm(
                t('studentForm.confirmDeleteTitle'),
                t('studentForm.confirmDelete'),
                { danger: true, okText: t('studentForm.deleteConfirmOk') }
            );
            if(confirmed) {
                try {
                    showLoader();

                    await cleanupStudentSiblingLinks(studentId);
                    try { await removeStudentAudioPortal(db, studentId, audioPortalLastLoginKey); } catch (e) { console.warn('Audio cleanup:', e); }
                    await remove(ref(db, `centers/${centerId}/students/${studentId}`));

                    showToast(t('studentForm.deleted'), 'success');
                    setTimeout(() => navigateBack(), 1500);

                } catch(err) {
                    showError(`${t('studentForm.error')}: ${err.message}`);
                } finally {
                    hideLoader();
                }
            }
        };
    }

    const transferBtn = document.getElementById('transferBtn');
    const transferModal = document.getElementById('transferModal');
    const targetCenterSelect = document.getElementById('targetCenterSelect');
    if(isEdit && transferBtn) {
        transferBtn.style.display = '';
        transferBtn.onclick = async () => {
            transferModal.classList.remove('hidden');
            targetCenterSelect.innerHTML = `<option value="">${t('studentForm.loadingCenters')}</option>`;
            try {
                const meta = await getCentersMeta();
                const keys = Object.keys(meta || {});
                if (keys.length) {
                    let opts = '';
                    keys.forEach(k => {
                        if(k !== centerId) opts += `<option value="${k}">${meta[k].name || k}</option>`;
                    });
                    targetCenterSelect.innerHTML = opts || `<option value="">${t('studentForm.noCenters')}</option>`;
                }
            } catch {
                targetCenterSelect.innerHTML = `<option value="">${t('studentForm.errorLoading')}</option>`;
            }
        };
    }

    document.getElementById('closeTransferModal')?.addEventListener('click', () => transferModal.classList.add('hidden'));
    document.getElementById('confirmTransferBtn')?.addEventListener('click', async () => {
        const targetId = targetCenterSelect?.value;
        if (!targetId || targetId === centerId) return showError(t('studentForm.noCenter'));
        const targetName = targetCenterSelect?.options?.[targetCenterSelect.selectedIndex]?.textContent || targetId.replace(/kumon-/g,'').replace(/-/g,' ').toUpperCase();
        const transferConfirmed = await showConfirm(
            t('studentForm.transferTitle'),
            t('studentForm.confirmTransferMsg', { center: targetName }),
            { okText: t('studentForm.transferConfirmOk') }
        );
        if (!transferConfirmed) return;
        transferModal.classList.add('hidden');
        showLoader();
        try {
            const sourceRef = ref(db, `centers/${centerId}/students/${studentId}`);
            const snap = await get(sourceRef);
            if(!snap.exists()) throw new Error(t('studentForm.studentNotFound'));
            const data = snap.val();
            data.transferredFrom = centerId;
            data.transferredAt = new Date().toISOString();
            const oldAudioKey = data?.audioPortal?.lastLoginKey || audioPortalLastLoginKey || '';
            const pushedRef = await push(ref(db, `centers/${targetId}/students`), data);
            await moveStudentSiblingLinks(studentId, targetId);
            try {
                if (oldAudioKey) await removeStudentAudioPortal(db, studentId, oldAudioKey);
                const targetCenterName = (allCenters.find(c => c.id === targetId) || {}).name || '';
                await syncStudentAudioPortal(db, pushedRef.key, targetId, targetCenterName, data, '');
            } catch (e) { console.warn('Audio transfer sync:', e); }
            await remove(sourceRef);
            showToast(t('studentForm.transferred'), 'success');
            setTimeout(() => navigateBack(), 1500);
        } catch(err) {
            showError(`${t('studentForm.transferFailed')}${err.message}`);
        } finally {
            hideLoader();
        }
    });

    document.getElementById('studentForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!centerId) return showError(t('studentForm.noCenter'));
        if (html5QrCode && scannerActive) await html5QrCode.stop();
        const contactChecks = [
            { id: 'nameCn', label: t('studentForm.nameCn') }, { id: 'birthday', label: t('studentForm.birthday') },
            { id: 'grade', label: t('studentForm.grade') }, { id: 'school', label: t('studentForm.school') }, { id: 'nationality', label: t('studentForm.nationality') }
        ];
        for (const check of contactChecks) {
            const el = document.getElementById(check.id);
            const otherEl = document.getElementById(check.id + 'Other');
            const val = el?.value === 'Other' ? otherEl?.value?.trim() : el?.value?.trim();
            if (!val) return showError(`${t('studentForm.fieldRequired')}${check.label}${t('studentForm.fieldRequiredEnd')}`);
        }
        const phoneMom = document.getElementById('phoneMom')?.value?.trim();
        const phoneDad = document.getElementById('phoneDad')?.value?.trim();
        const phoneOwn = document.getElementById('phoneOwn')?.value?.trim();
        if (!phoneMom && !phoneDad && !phoneOwn) return showError(t('studentForm.phoneRequired'));
        const poSelect = document.getElementById('parentOrientation');
        const poVal = poSelect?.value;
        if (!poVal) return showError(t('studentForm.poRequired'));
        if (poVal === 'Yes') {
            const poDateEl = document.getElementById('poDate');
            if (poDateEl && !poDateEl.value) return showError(t('studentForm.poDateRequired'));
        }
        if (poVal === 'Yes') {
            const poLangs = readPoLangs('poLangGroup');
            if (poLangs.length === 0 && !poLegacyNoLang) return showError(poLangRequiredMsg());
        }
        if (poVal === 'No') {
            const poReasonEl = document.getElementById('poReason');
            if (poReasonEl && !poReasonEl.value?.trim()) return showError(t('studentForm.poReasonRequired'));
        }
        let hasKCSubject = false;
        for (const entry of document.querySelectorAll('.subject-entry')) {
            if (entry.querySelector('.worksheet-type')?.value === 'Kumon Connect') {
                hasKCSubject = true;
                break;
            }
        }


        
        const globalKcNo = document.getElementById('kcNo')?.value?.trim();
        if (hasKCSubject && !globalKcNo) {
            return showError(t('studentForm.kcNoRequiredTop'));
        }

        // QR Code validation
        const qrMode = document.querySelector('input[name="studentQrMode"]:checked')?.value || 'registered';
        const registeredQrCode = document.getElementById('qrCodeInput')?.value?.trim() || '';
        const generatedQrCode = document.getElementById('generatedQrCodeInput')?.value?.trim() || '';

        if (registeredQrCode && generatedQrCode && registeredQrCode === generatedQrCode) {
            return showError(t('studentForm.qrConflictSame'));
        }

        if (qrMode === 'generated' && !generatedQrCode) {
            return showError(t('studentForm.qrGeneratedNotReady'));
        }

        const pencilCount = Array.from(document.querySelectorAll('.pencil-skill-entry')).filter(el => el.style.display !== 'none').length;
        if (pencilCount > 1) return showError(t('studentForm.onePencilSkill'));
        let activeSubjectsCount = 0;
        for (const entry of document.querySelectorAll('.subject-entry')) {
            const st = entry.querySelector('.status')?.value;
            if (st !== 'drop' && st !== 'completer') activeSubjectsCount++;
        }
        if (activeSubjectsCount > 3) {
            return showError(t('studentForm.max3Active'));
        }
        let subIdx = 1;
        for (const entry of document.querySelectorAll('.subject-entry')) {
            if (entry.style.display === 'none' || entry.querySelector('.status')?.value === 'drop') {
                const status = entry.querySelector('.status')?.value;
                if (status === 'drop') {
                    const dropMY = entry.querySelector('.drop-month-year');
                    const dropReason = entry.querySelector('.drop-reason');
                    if (!dropMY?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.dropMonthRequiredEnd')}`);
                    if (!dropReason?.value?.trim()) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.dropReasonRequired')}`);
                }
                subIdx++;
                continue;
            }
            const status = entry.querySelector('.status')?.value;
            const subject = entry.querySelector('.subject-name');
            const startLevel = entry.querySelector('.start-level');
            const startWS = entry.querySelector('.start-ws');
            const enrolDate = entry.querySelector('.enrol-date');
            const inquiryDate = entry.querySelector('.inquiry-date');
            if (!subject?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.subjectRequired')}`);
            if (status === 'completer') {
                if (!entry.querySelector('.completer-month-year')?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.completerMonthRequiredEnd')}`);
                if (!entry.querySelector('.completer-test-date')?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.completerTestDateRequired')}`);
                if (!entry.querySelector('.completer-test-time')?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.completerTestTimeRequired')}`);
                subIdx++;
                continue;
            }
            if (status === 'pause') {
                const pauseFromMY = entry.querySelector('.pause-from-month-year');
                const pauseToMY = entry.querySelector('.pause-to-month-year');
                const pauseReason = entry.querySelector('.pause-reason');
                if (!pauseFromMY?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.pauseFromRequired')}`);
                if (!pauseToMY?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.pauseToRequired')}`);
                if (!pauseReason?.value?.trim()) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.pauseReasonRequired')}`);
            }
            if (status === 'drop') {
                const dropMY = entry.querySelector('.drop-month-year');
                const dropReason = entry.querySelector('.drop-reason');
                if (!dropMY?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.dropMonthRequiredEnd')}`);
                if (!dropReason?.value?.trim()) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.dropReasonRequired')}`);
            }
            if (status === 'inquiry') {
                if (!inquiryDate?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.inquiryDateRequired')}`);
            } else if (status === 'current') {
                if (!enrolDate?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.enrolDateRequired')}`);
                if (entry.querySelectorAll('.timeslots-list .timeslot-row').length === 0) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.addTimeslotRequired')}`);
                if (!startLevel?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.startLevelRequired')}`);
                if (!startWS?.value) return showError(`${t('studentForm.dropMonthRequired')}${subIdx}${t('studentForm.startWSRequired')}`);
            }
            subIdx++;
        }
        if (subIdx === 1) return showError(t('studentForm.addSubjectRequired'));
        let dtIdx = 1;
        for (const row of document.querySelectorAll('#dtTableBody tr')) {
            const subject = row.querySelector('.dt-subject')?.value;
            const date = row.querySelector('.dt-date')?.value;
            const test = row.querySelector('.dt-test')?.value;
            const score = row.querySelector('.dt-score')?.value;
            const time = row.querySelector('.dt-time')?.value;
            if (subject || date || test || score || time) {
                if (!subject) return showError(`${t('studentForm.dtSubjectRequired')}${dtIdx}${t('studentForm.dtSubjectRequiredEnd')}`);
                if (!date) return showError(`${t('studentForm.dtSubjectRequired')}${dtIdx}${t('studentForm.dtDateRequired')}`);
                const hasTestDetail = test || score || time;
                if (hasTestDetail && (!test || !score || !time)) {
                    return showError(`${t('studentForm.dtSubjectRequired')}${dtIdx}${t('studentForm.dtDetailsRequired')}`);
                }
            }
            dtIdx++;
        }
        let atIdx = 1;
        for (const row of document.querySelectorAll('#atTableBody tr.manual-at-row')) {
            const subject = row.querySelector('.at-subject')?.value;
            const level = row.querySelector('.at-level')?.value;
            const date = row.querySelector('.at-date')?.value;
            const score = row.querySelector('.at-score')?.value;
            const time = row.querySelector('.at-time')?.value;
            if (subject || level || date || score || time) {
                if (!subject) return showError(`${t('studentForm.atSubjectRequired')}${atIdx}${t('studentForm.atSubjectRequiredEnd')}`);
                if (!level) return showError(`${t('studentForm.atSubjectRequired')}${atIdx}${t('studentForm.atLevelRequired')}`);
                if (!date) return showError(`${t('studentForm.atSubjectRequired')}${atIdx}${t('studentForm.atDateRequired')}`);
                if (!score) return showError(`${t('studentForm.atSubjectRequired')}${atIdx}${t('studentForm.atScoreRequired')}`);
                if (!time) return showError(`${t('studentForm.atSubjectRequired')}${atIdx}${t('studentForm.atTimeRequired')}`);
            }
            atIdx++;
        }
        const globalTimeslots = new Map();
        let hasConflict = false;
        for (const entry of document.querySelectorAll('.subject-entry')) {
            if (entry.querySelector('.status')?.value === 'drop') continue;
            if (entry.querySelector('.status')?.value === 'pause') continue;
            if (entry.querySelector('.status')?.value === 'completer') continue;
            const subjectName = entry.querySelector('.subject-name')?.value || t('studentForm.unknown');
            entry.querySelectorAll('.timeslots-list .timeslot-row').forEach(row => {
                const day = row.querySelector('.ts-day')?.value, hour = row.querySelector('.ts-hour')?.value, min = row.querySelector('.ts-min')?.value;
                if (day && hour && min) {
                    const key = `${day}-${hour}:${min}`;
                    if (globalTimeslots.has(key)) {
                        showError(t('studentForm.globalTimeslotConflictMsg', {
                            subject1: subjectLabel(subjectName),
                            subject2: subjectLabel(globalTimeslots.get(key)),
                            day: dayLabel(day),
                            time: `${hour}:${min}`
                        }));
                        hasConflict = true;
                    } else {
                        globalTimeslots.set(key, subjectName);
                    }
                }
            });
            if (hasConflict) return;
        }
        const currentFormData = collectFormData();
        const customPinLen = (currentFormData.audioPortal?.customPin || '').length;
        if (customPinLen > 0 && customPinLen < 4) {
            return showError(t('studentForm.audioCustomPinMinLen'));
        }
        for (const sub of currentFormData.subjects) {
            if (sub.pencilSkill && !sub.pencilSkill.ws) return showError(t('studentForm.pencilWSRequired'));
        }
        if (isEdit && JSON.stringify(currentFormData) === JSON.stringify(originalFormData)) return showError(t('studentForm.noChanges'));
        const studentData = { ...currentFormData, updatedAt: new Date().toISOString() };
            if (!isEdit) {
                // New student is enrolled at the grade typed, for the current school year.
                // createdAt + this stamp make the rollover skip them until next Aug 15.
                studentData.createdAt = new Date().toISOString();
                studentData.lastGradeUpdateYear = getAcademicYearSafe();
            }
     if (isEdit) {
         const snap = await get(ref(db, `centers/${centerId}/students/${studentId}`));
         if (snap.exists()) {
             const existingData = snap.val();
             const oldSubjects = Array.isArray(existingData.subjects) ? existingData.subjects : Object.values(existingData.subjects || {});
             // Match each form subject to its stored counterpart (name + status first,
             // then name) so merged fields land on the right entry even when the same
             // subject appears twice (e.g. an old drop + a new current).
             const oldPool = oldSubjects.map(s => ({ sub: s || {}, used: false }));
             const takeOldSub = (newSub) => {
                 let hit = oldPool.find(o => !o.used && o.sub.name === newSub.name && o.sub.status === newSub.status);
                 if (!hit) hit = oldPool.find(o => !o.used && o.sub.name === newSub.name);
                 if (hit) hit.used = true;
                 return hit ? hit.sub : null;
             };
             studentData.subjects = studentData.subjects.map(newSub => {
                 const oldSub = takeOldSub(newSub);
                 if (oldSub) {
                     // Keep every stored field this form does not manage:
                     // enrolled, startDate, paymentType, cd1, cd2, payment1, payment2,
                     // admFee, bag, refCode, selectedDT, resumed, dropBook, etc.
                     // Fields the form does manage still overwrite the old values.
                     newSub = { ...oldSub, ...newSub };
                     if (oldSub.progress) {
                         newSub.progress = Array.isArray(oldSub.progress) ? oldSub.progress : Object.values(oldSub.progress);
                     }
                     if (!newSub.pendingRequest && oldSub.pendingRequest) {
                         newSub.pendingRequest = oldSub.pendingRequest;
                     }
                 }
                 return newSub;
             });
             if (existingData.poNote) studentData.poNote = existingData.poNote;
             if (existingData.createdAt) studentData.createdAt = existingData.createdAt;
             if (existingData.audioPortal) {
                 const audioTabEdited = !originalFormData?.audioPortal
                     || JSON.stringify(currentFormData.audioPortal) !== JSON.stringify(originalFormData.audioPortal);
                 studentData.audioPortal = audioTabEdited
                     ? {
                         ...(studentData.audioPortal || {}),
                         lastLoginKey: existingData.audioPortal.lastLoginKey || '',
                         syncedAt: existingData.audioPortal.syncedAt || ''
                     }
                     : { ...existingData.audioPortal };
             }
             // Preserve the stamp so manual grade edits are never re-bumped.
             // Legacy records without a stamp get stamped (grade assumed correct, no bump).
             studentData.lastGradeUpdateYear = Number(existingData.lastGradeUpdateYear) || getAcademicYearSafe();
         }
     }
        try {
            showLoader();

            // Remove Family tab helper fields from the student record
            delete studentData.familySiblingLinks;
            delete studentData.familySiblingIds;

            let savedStudentId = studentId;

            if (isEdit) {
                await set(ref(db, `centers/${centerId}/students/${studentId}`), studentData);
            } else {
                const newStudentRef = push(ref(db, `centers/${centerId}/students`));
                await set(newStudentRef, studentData);
                savedStudentId = newStudentRef.key;
            }

            // Save / sync sibling links after we know the saved student ID
            await syncStudentSiblingLinks(savedStudentId);
            // 🔗 Keep family request links up-to-date automatically
            await syncFamilyPortalsSnapshot(savedStudentId, studentData);
            // 🎧 Real-time sync for Student Portal profile, progress & locked audio levels
            try {
                const centerNameMap = Object.fromEntries(allCenters.map(c => [c.id, c.name || '']));
                const cName = centerNameMap[centerId] || '';
                const prevKey = studentData.audioPortal?.lastLoginKey || audioPortalLastLoginKey || '';
                const syncRes = await syncStudentAudioPortal(db, savedStudentId, centerId, cName, studentData, prevKey, centerNameMap);
                if (syncRes?.synced) {
                    audioPortalLastLoginKey = syncRes.loginKey || '';
                }
            } catch (audioErr) {
                console.warn('🎧 Student Portal sync skipped:', audioErr);
            }
            showToast(isEdit ? t('studentForm.updated') : t('studentForm.added'), 'success');
            setTimeout(() => navigateBack(), 1500);

        } catch (err) {
            showError(`${t('studentForm.saveError')}${err.message}`);
        } finally {
            hideLoader();
        }
    });

    document.getElementById('cancelBtn')?.addEventListener('click', async () => {
    const confirmed = await showConfirm(
        t('studentForm.discardTitle') || '⚠️ Discard Changes?',
        t('studentForm.discardChanges'),
        { danger: true, okText: t('studentForm.discard') || 'Discard' }
    );
        if (confirmed) navigateBack();
    });    
    document.getElementById('backToStudents')?.addEventListener('click', async (e) => {
        e.preventDefault();
        if (!originalFormData) { navigateBack(); return; }
        if (JSON.stringify(collectFormData()) !== JSON.stringify(originalFormData)) {
            const confirmed = await showConfirm(
                t('studentForm.unsavedTitle') || '⚠️ Unsaved Changes',
                t('studentForm.unsavedChanges'),
                { danger: true, okText: t('studentForm.leave') || 'Leave' }
            );
            if (confirmed) navigateBack();
        } else {
            navigateBack();
        }
    });

    function initParentOrientation() {
        const poSelect = document.getElementById('parentOrientation');
        if (!poSelect) return;
        const dateWrapper = document.getElementById('poDateWrapper');
        const reasonWrapper = document.getElementById('poReasonWrapper');
        const dateInput = document.getElementById('poDate');
        const reasonInput = document.getElementById('poReason');
        function togglePOFields() {
            const val = poSelect.value;
            if (val === 'Yes') {
                if (dateWrapper) dateWrapper.classList.add('visible');
                if (reasonWrapper) reasonWrapper.classList.remove('visible');
                if (dateInput) { dateInput.required = true; }
                if (reasonInput) { reasonInput.required = false; reasonInput.value = ''; }
            } else if (val === 'No') {
                if (dateWrapper) dateWrapper.classList.remove('visible');
                if (reasonWrapper) reasonWrapper.classList.add('visible');
                if (dateInput) { dateInput.required = false; dateInput.value = ''; }
                if (reasonInput) { reasonInput.required = true; }
            } else {
                if (dateWrapper) dateWrapper.classList.remove('visible');
                if (reasonWrapper) reasonWrapper.classList.remove('visible');
                if (dateInput) dateInput.required = false;
                if (reasonInput) reasonInput.required = false;
            }
        }
        poSelect.addEventListener('change', togglePOFields);
        return togglePOFields;
    }

    const togglePO = initParentOrientation();
    ensurePoLangStyles();
    let poLegacyNoLang = false;
    const poLangField = ensurePoLangField({
        fieldId: 'poLangField',
        groupId: 'poLangGroup',
        anchor: document.getElementById('poDateWrapper') || document.getElementById('parentOrientation')?.closest('.po-field'),
        place: 'after',
        collapsible: true
    });
    function syncPoLangVisibility() {
        const yes = document.getElementById('parentOrientation')?.value === 'Yes';
        if (poLangField) {
            poLangField.classList.toggle('visible', yes);
            updatePoLangHint(poLangField);
        }
    }
    document.getElementById('parentOrientation')?.addEventListener('change', syncPoLangVisibility);
    syncPoLangVisibility();
    initOtherInputs();

    const prModal = document.getElementById('dropPauseRequestModal');
    const prTypeSelect = document.getElementById('prType');
    prTypeSelect?.addEventListener('change', () => {
        if (prTypeSelect.value === 'pause') {
            document.getElementById('prPauseFields').style.display = 'block';
            document.getElementById('prDropFields').style.display = 'none';
        } else {
            document.getElementById('prPauseFields').style.display = 'none';
            document.getElementById('prDropFields').style.display = 'block';
        }
    });
    document.getElementById('closeDropPauseModal')?.addEventListener('click', () => prModal.classList.add('hidden'));
    document.getElementById('cancelDropPauseBtn')?.addEventListener('click', () => prModal.classList.add('hidden'));
    document.getElementById('saveDropPauseBtn')?.addEventListener('click', () => {
        if (!activePREntry) return;
        const type = prTypeSelect.value;
        const reason = document.getElementById('prReason').value.trim();
        if (!reason) return showError(t('studentForm.prReasonRequired'));
        activePREntry.querySelector('.pr-cancelled').value = 'false'; 
        activePREntry.querySelector('.pr-type').value = type;
        activePREntry.querySelector('.pr-reason').value = reason;
        if (type === 'pause') {
            const fm = document.getElementById('prPauseFromMonthYear').value;
            const tm = document.getElementById('prPauseToMonthYear').value;
            if (!fm || !tm) return showError(t('studentForm.prPauseDatesRequired'));
            activePREntry.querySelector('.pr-pause-from-month-year').value = fm;
            activePREntry.querySelector('.pr-pause-to-month-year').value = tm;
            activePREntry.querySelector('.pr-drop-month-year').value = '';
        } else {
            const dm = document.getElementById('prDropMonthYear').value;
            if (!dm) return showError(t('studentForm.prDropMonthRequired'));
            activePREntry.querySelector('.pr-drop-month-year').value = dm;
            activePREntry.querySelector('.pr-pause-from-month-year').value = '';
            activePREntry.querySelector('.pr-pause-to-month-year').value = '';
        }
        updatePRBanner(activePREntry);
        prModal.classList.add('hidden');
    });

    const scheduleDTBtn = document.getElementById('scheduleDTBtn');
    if (scheduleDTBtn) {
        scheduleDTBtn.addEventListener('click', () => {
            const nameCn = document.getElementById('nameCn')?.value?.trim();
            const phoneMom = document.getElementById('phoneMom')?.value?.trim();
            const phoneDad = document.getElementById('phoneDad')?.value?.trim();
            const phoneOwn = document.getElementById('phoneOwn')?.value?.trim();
            const birthday = document.getElementById('birthday')?.value;
            const gradeSelect = document.getElementById('grade');
            const gradeOther = document.getElementById('gradeOther');
            const grade = gradeSelect?.value === 'Other' ? gradeOther?.value?.trim() : gradeSelect?.value?.trim();
            const schoolSelect = document.getElementById('school');
            const schoolOther = document.getElementById('schoolOther');
            const school = schoolSelect?.value === 'Other' ? schoolOther?.value?.trim() : schoolSelect?.value?.trim();
            if (!nameCn) return showError(t('studentForm.dtNameRequired'));
            if (!phoneMom && !phoneDad && !phoneOwn) return showError(t('studentForm.dtPhoneRequired'));
            if (!birthday) return showError(t('studentForm.dtBirthdayRequired'));
            if (!grade) return showError(t('studentForm.dtGradeRequired'));
            if (!school) return showError(t('studentForm.dtSchoolRequired'));
            openScheduleDTModal();
        });
    }

    function openScheduleDTModal() {
        const modal = document.getElementById('scheduleDTModal');
        const list = document.getElementById('scheduleDTList');
        list.innerHTML = '';

        // Inject or reset global date + timeslot fields
        let globalFields = document.getElementById('scheduleDTGlobalFields');
        if (!globalFields) {
            globalFields = document.createElement('div');
            globalFields.id = 'scheduleDTGlobalFields';
            globalFields.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.25rem; padding: 1rem; background: #f8fafc; border-radius: var(--radius); border: 1px solid #e2e8f0;';
            globalFields.innerHTML = `
                <div>
                    <label style="display:block; font-size:0.9rem; font-weight:600; margin-bottom:0.4rem;">${t('studentForm.dtDate')}</label>
                    <input type="date" id="scheduleDTDateGlobal" style="width:100%; padding:0.6rem; border:1px solid #ddd; border-radius:var(--radius);">
                </div>
                <div>
                    <label style="display:block; font-size:0.9rem; font-weight:600; margin-bottom:0.4rem;">${t('studentForm.dtTimeslot')}</label>
                    <input type="time" id="scheduleDTTimeslotGlobal" style="width:100%; padding:0.6rem; border:1px solid #ddd; border-radius:var(--radius);">
                </div>
            `;
            list.insertAdjacentElement('beforebegin', globalFields);
        } else {
            const dateInput = document.getElementById('scheduleDTDateGlobal');
            const timeInput = document.getElementById('scheduleDTTimeslotGlobal');
            if (dateInput) dateInput.value = '';
            if (timeInput) timeInput.value = '';
        }

        addScheduleDTRow();
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
    }

    function closeScheduleDTModal() {
        const modal = document.getElementById('scheduleDTModal');
        const dateInput = document.getElementById('scheduleDTDateGlobal');
        const timeInput = document.getElementById('scheduleDTTimeslotGlobal');
        if (dateInput) dateInput.value = '';
        if (timeInput) timeInput.value = '';
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }

    function addScheduleDTRow() {
        const list = document.getElementById('scheduleDTList');
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; gap: 0.5rem; align-items: center; margin-bottom: 0.5rem;';
        row.innerHTML = `
            <select class="schedule-dt-subject" required style="flex: 1; padding: 0.5rem; border: 1px solid #ddd; border-radius: var(--radius);">
                <option value="">${t('studentForm.selectSubject')}</option>
                ${SUBJECTS.map(s => `<option value="${s}">${subjectLabel(s)}</option>`).join('')}
            </select>
            <button type="button" class="remove-schedule-dt-btn danger" style="padding: 0.5rem 0.8rem; font-size: 1.2rem; line-height: 1; border-radius: var(--radius);">×</button>
        `;
        row.querySelector('.remove-schedule-dt-btn').onclick = () => {
            row.remove();
            if (list.children.length === 0) addScheduleDTRow();
        };
        list.appendChild(row);
    }

    document.getElementById('addDTSubjectBtn')?.addEventListener('click', addScheduleDTRow);
document.getElementById('saveScheduleDTBtn')?.addEventListener('click', () => {
    const globalDate = document.getElementById('scheduleDTDateGlobal')?.value || '';
    const globalTimeslot = document.getElementById('scheduleDTTimeslotGlobal')?.value || '';

    if (!globalDate) return showError(t('studentForm.scheduleDTDateRequired'));
    if (!globalTimeslot) return showError(t('studentForm.dtTimeslotRequired'));

    const rows = document.querySelectorAll('#scheduleDTList > div');
    let hasData = false;
    let errorMsg = '';
    const seenSubjects = new Set();

    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const subject = row.querySelector('.schedule-dt-subject')?.value;

        if (subject) {
            if (seenSubjects.has(subject)) {
                errorMsg = t('studentForm.dtSubjectAlreadySelected', { subject: subjectLabel(subject) });
                break;
            }
            seenSubjects.add(subject);
            addDTRow({ subject, date: globalDate, DTtimeslot: globalTimeslot });
            hasData = true;
        }
    }

    if (errorMsg) return showError(errorMsg);
    if (!hasData) return showError(t('studentForm.addSubjectRequired'));

    closeScheduleDTModal();
    const dtTabBtn = document.querySelector('.tab-btn[data-tab="dt-at"]');
    if (dtTabBtn) dtTabBtn.click();
});
    document.getElementById('closeScheduleDTModal')?.addEventListener('click', closeScheduleDTModal);
    document.getElementById('scheduleDTModal')?.addEventListener('click', (e) => { if (e.target.id === 'scheduleDTModal') closeScheduleDTModal(); });

    const SUBJECT_TO_POSITION = {
        'Math': 'Math Teacher',
        'Chinese (Trad)': 'Chinese Teacher',
        'Chinese (Simp)': 'Chinese Teacher',
        'English ERP': 'English Teacher',
        'English EFL': 'English Teacher'
    };

    let allTeachersCache = [];
    let allCenters = [];

    async function fetchCenters() {
        try {
            const snap = await getRawCenters();
            if (snap.exists()) {
                allCenters = Object.entries(snap.val()).map(([id, data]) => ({
                    id: id,
                    name: data.name || id
                }));
            }
        } catch (err) {
            console.error("Error fetching centers:", err);
        }
    }

    function refreshCenterSelects() {
        if (!allCenters.length) return;
        document.querySelectorAll('.ts-center').forEach(sel => {
            const current = sel.value || centerId;
            sel.innerHTML = allCenters.map(c =>
                `<option value="${c.id}" ${current === c.id ? 'selected' : ''}>${c.name}</option>`
            ).join('');
            sel.value = allCenters.some(c => c.id === current) ? current : centerId;
        });
    }

    let duplicateCheckTimeout = null;

    function getSubjectColorClass(subjectName) {
        if (!subjectName) return '';
        if (subjectName === 'Math') return 'subj-Math';
        if (subjectName.includes('Chinese')) return 'subj-Chinese';
        if (subjectName.includes('ERP')) return 'subj-ERP';
        if (subjectName.includes('EFL')) return 'subj-EFL';
        return '';
    }

    function setupDuplicateCheck() {
        const nameCnInput = document.getElementById('nameCn');
        const namePinyinInput = document.getElementById('namePinyin');
        const handleInput = (e) => {
            const value = e.target.value.trim();
            const field = e.target.id;
            if (duplicateCheckTimeout) clearTimeout(duplicateCheckTimeout);
            if (value.length < 2) return;
            duplicateCheckTimeout = setTimeout(() => {
                checkForDuplicateStudent(field, value);
            }, 1000);
        };
        if (nameCnInput) nameCnInput.addEventListener('input', handleInput);
        if (namePinyinInput) namePinyinInput.addEventListener('input', handleInput);
    }

    async function checkForDuplicateStudent(field, value) {
        try {
            const snap = await get(ref(db, `centers/${centerId}/students`));
            if (!snap.exists()) return;
            const matches = [];
            snap.forEach(child => {
                const data = child.val();
                const id = child.key;
                if (isEdit && id === studentId) return;
                let isMatch = false;
                if (field === 'nameCn') {
                    isMatch = data.nameCn && data.nameCn.trim() === value;
                } else if (field === 'namePinyin') {
                    isMatch = data.namePinyin && data.namePinyin.trim().toLowerCase() === value.toLowerCase();
                }
                if (isMatch) {
                    matches.push({
                        id,
                        nameCn: data.nameCn || '',
                        namePinyin: data.namePinyin || '',
                        grade: data.grade || '',
                        subjects: data.subjects || []
                    });
                }
            });
            if (matches.length > 0) {
                showDuplicateModal(matches);
            }
        } catch (err) {
            console.error('Duplicate check error:', err);
        }
    }

    function showDuplicateModal(matches) {
        const modal = document.getElementById('duplicateStudentModal');
        const listContainer = document.getElementById('duplicateStudentList');
        if (!modal || !listContainer) return;
        listContainer.innerHTML = '';
        matches.forEach(student => {
            const card = document.createElement('div');
            card.className = 'duplicate-student-card';
            const subjects = Array.isArray(student.subjects)
                ? student.subjects
                : Object.values(student.subjects || {});
            const activeSubjects = subjects.filter(s => s.status && s.status !== 'drop' && s.status !== 'completer');
            const subjectsHtml = activeSubjects.length > 0
                ? activeSubjects.map(s =>
                    `<span class="subj-pill ${getSubjectColorClass(s.name)}">${subjectLabel(s.name)} <small>(${statusLabel(s.status)})</small></span>`
                ).join('')
                : `<span style="color:#999; font-size:0.8rem;">${t('studentForm.noActiveSubjects')}</span>`;
            card.innerHTML = `
                <div class="duplicate-student-info">
                    <div class="duplicate-name-cn">${student.nameCn || t('studentForm.na')}</div>
                    <div class="duplicate-name-pinyin">${student.namePinyin || ''}</div>
                    <div class="duplicate-grade"><strong>${t('studentForm.grade')}:</strong> ${student.grade || t('studentForm.na')}</div>
                    <div class="duplicate-subjects">${subjectsHtml}</div>
                </div>
                <button type="button" class="edit-existing-btn primary" data-id="${student.id}">✏️ ${t('studentForm.editExisting')}</button>
            `;
            listContainer.appendChild(card);
        });
        listContainer.querySelectorAll('.edit-existing-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.id;
                hideDuplicateModal();
                navigateToStudentById(id);
            });
        });
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
    }

    function hideDuplicateModal() {
        const modal = document.getElementById('duplicateStudentModal');
        if (modal) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    }

    document.getElementById('closeDuplicateModal')?.addEventListener('click', hideDuplicateModal);
    document.getElementById('addAnywayBtn')?.addEventListener('click', hideDuplicateModal);
    document.getElementById('duplicateStudentModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'duplicateStudentModal') hideDuplicateModal();
    });

    setupDuplicateCheck();

    async function fetchTeachers() {
        try {
            const snap = await get(ref(db, 'employees'));
            if (snap.exists()) {
                allTeachersCache = Object.entries(snap.val()).map(([uid, data]) => ({
                    uid,
                    name: data.englishName || data.chineseName || t('studentForm.unknown'),
                    positions: data.positions || (data.position ? [data.position] : []),
                    isDisabled: data.isDisabled
                })).filter(t => !t.isDisabled); 
            }
        } catch (err) {
            console.error("Error fetching teachers:", err);
        }
    }

    function setupTeachersTab() {
        const tabsContainer = document.querySelector('.tabs');
        if (tabsContainer && !document.getElementById('tab-teachers-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tab-btn';
            btn.dataset.tab = 'teachers';
            btn.id = 'tab-teachers-btn';
            btn.textContent = t('studentForm.teachersTab');
            tabsContainer.appendChild(btn);
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                btn.classList.add('active');
                document.getElementById('tab-teachers').classList.add('active');
            });
        }
        const formContainer = document.querySelector('.form-container');
        if (formContainer && !document.getElementById('tab-teachers')) {
            const contentDiv = document.createElement('div');
            contentDiv.id = 'tab-teachers';
            contentDiv.className = 'tab-content';
            contentDiv.innerHTML = `
                <h3 style="color: var(--primary-dark); margin-bottom: 1rem;">${t('studentForm.assignTeachers')}</h3>
                <p class="hint" style="margin-bottom: 1rem;">${t('studentForm.assignTeachersHint')}</p>
                <div id="teachers-list-container" style="display: flex; flex-direction: column; gap: 1.5rem;"></div>
            `;
            const actionButtons = document.querySelector('.form-actions') || 
                                  document.querySelector('button[type="submit"]')?.parentElement ||
                                  document.getElementById('studentForm');
            if (actionButtons) {
                actionButtons.parentNode.insertBefore(contentDiv, actionButtons);
            } else {
                formContainer.appendChild(contentDiv);
            }
        }
    }

    let teachersLoaded = false;
    function renderTeachersTab() {
        const container = document.getElementById('teachers-list-container');
        if (!container) return;
        // Keep any checkbox choices already on screen when re-rendering
        const liveChecks = {};
        const seenSubjects = new Set();
        container.querySelectorAll('.teacher-checkbox').forEach(cb => {
            const s = cb.dataset.subject;
            if (!seenSubjects.has(s)) { seenSubjects.add(s); liveChecks[s] = []; }
            if (cb.checked) liveChecks[s].push(cb.dataset.uid);
        });
        container.innerHTML = '';
        const currentSubjects = new Set();
        document.querySelectorAll('.subject-entry').forEach(entry => {
            const subj = entry.querySelector('.subject-name')?.value;
            const status = entry.querySelector('.status')?.value;
            if (subj && status !== 'drop' && status !== 'completer') currentSubjects.add(subj);
        });
        if (currentSubjects.size === 0) {
            container.innerHTML = `<p class="hint">${t('studentForm.addSubjectsForTeachers')}</p>`;
            return;
        }
        if (!teachersLoaded && allTeachersCache.length === 0) {
            container.innerHTML = `<p class="hint">${tr('studentForm.loadingTeachers', 'Loading teachers…')}</p>`;
            return;
        }
        const assignedTeachers = { ...(currentStudentData?.assignedTeachers || {}), ...liveChecks };
        currentSubjects.forEach(subj => {
            const reqPosition = SUBJECT_TO_POSITION[subj];
            if (!reqPosition) return;
            const teachersForSubj = allTeachersCache.filter(t => t.positions.includes(reqPosition));
            const section = document.createElement('div');
            section.innerHTML = `<h4>${subjectLabel(subj)}</h4>`;
            if (teachersForSubj.length === 0) {
                section.innerHTML += `<p class="hint" style="margin:0;">${t('studentForm.noTeachers')}</p>`;
            } else {
                const grid = document.createElement('div');
                grid.className = 'teacher-grid';
                teachersForSubj.forEach(t => {
                    const isChecked = assignedTeachers[subj]?.includes(t.uid);
                    const label = document.createElement('label');
                    label.className = `teacher-checkbox-label ${isChecked ? 'checked' : ''}`;
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.checked = isChecked;
                    checkbox.dataset.subject = subj;
                    checkbox.dataset.uid = t.uid;
                    checkbox.className = 'teacher-checkbox';
                    checkbox.addEventListener('change', () => {
                        label.classList.toggle('checked', checkbox.checked);
                    });
                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'teacher-name';
                    nameSpan.textContent = t.name;
                    label.appendChild(checkbox);
                    label.appendChild(nameSpan);
                    grid.appendChild(label);
                });
                section.appendChild(grid);
            }
            container.appendChild(section);
        });
    } 

    setupTeachersTab();
    function applyBoothDtHandoff() {
        let h = null;
        try { h = JSON.parse(sessionStorage.getItem('boothDtHandoff') || 'null'); sessionStorage.removeItem('boothDtHandoff'); } catch {}
        if (!h || !h.student) return false;
        if (h.ts && Date.now() - h.ts > 15 * 60000) return false;
        const s = h.student;
        const setV = (id, v) => { const el = document.getElementById(id); if (el && v) el.value = v; };
        const setSel = (id, v) => {
            if (!v) return;
            const sel = document.getElementById(id);
            const oth = document.getElementById(id + 'Other');
            if (!sel) return;
            let found = false;
            for (const o of sel.options) { if (o.value === v) { found = true; break; } }
            if (found) { sel.value = v; oth?.classList.remove('visible'); }
            else { sel.value = 'Other'; if (oth) { oth.value = v; oth.classList.add('visible'); oth.required = true; sel.required = false; } }
        };
        setV('nameCn', s.nameCn);
        setV('namePinyin', s.namePinyin);
        setSel('grade', s.grade);
        setSel('school', s.school);
        setV('birthday', s.birthday);
        setV('phoneMom', s.phone);
        setV('kcNo', s.kcNo);
        updateAgeDisplay();
        const po = document.getElementById('parentOrientation');
        if (po) { po.value = 'No'; po.dispatchEvent(new Event('change')); }
        const pr = document.getElementById('poReason');
        if (pr) pr.value = 'Pending Inquiry (Booth DT)';
        const dts = Array.isArray(h.diagnosticTests) ? h.diagnosticTests : [];
        const subjNames = [...new Set(dts.map(d => d.subject).filter(Boolean))];
        const rows = [];
        let hasEng = false, hasChi = false;
        subjNames.forEach(n => {
            if (n === 'English ERP' || n === 'English EFL') { if (hasEng) return; hasEng = true; }
            if (n.includes('Chinese')) { if (hasChi) return; hasChi = true; }
            if (rows.length < 3) rows.push(n);
        });
        const today = h.date || new Date().toISOString().split('T')[0];
        if (rows.length) rows.forEach(n => addSubjectField({ name:n, status:'inquiry', inquiryDate:(dts.find(d => d.subject === n)?.date) || today }));
        else addSubjectField({ status:'inquiry', inquiryDate:today });
        dts.forEach(d => addDTRow(d));
        document.querySelector('.tab-btn[data-tab="dt-at"]')?.click();
        showToast(t('studentForm.boothDtLoaded'), 'success', 6000);
        return true;
    }
    // 🚀 FAST BOOT — load the clicked student immediately; everything else fills in behind it.
    if (isEdit) {
        loadStudentData();
    } else {
        const handed = applyBoothDtHandoff();
        if (!handed) addSubjectField();
        pendingSiblingLinks = {};
        originalSiblingLinks = {};
        familySelectedSiblingId = '';
        renderFamilyTab();
        hideLoader();
    }
    renderTeachersTab();

    // Background loads — automatic, nothing to click, none of these block the form.
    fetchTeachers()
        .catch(err => console.error('Teachers load:', err))
        .finally(() => {
            const pristine = isEdit && originalFormData &&
                JSON.stringify(collectFormData()) === JSON.stringify(originalFormData);
            teachersLoaded = true;
            renderTeachersTab();
            // Re-baseline so saved teacher checks don't count as "unsaved changes"
            if (pristine) originalFormData = collectFormData();
        });

    fetchCenters()
        .then(() => { refreshCenterSelects(); renderSchedule(); })
        .catch(err => console.error('Centers load:', err));

    fetchFamilyStudents()
        .then(() => { renderFamilyTab(); })
        .catch(err => console.error('Family cache load:', err));

    // Center-wide pending drop/pause sync no longer gates the form.
    // students.html already runs it on page load, and loadStudentData
    // processes this student's own pending/resume requests before rendering.
    syncPendingRequests(centerId).catch(err => console.error('Pending sync:', err));
    
    document.getElementById('logoutBtn')?.addEventListener('click', logout);
}