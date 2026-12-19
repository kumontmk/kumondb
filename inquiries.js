import { auth, db } from './auth.js';
import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t } from './inquiries-i18n.js';

window.__iqBooted = true;
await i18nReady.catch(() => {});

const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const GRADE_ORDER = ['K0','K1','K2','K3','1','2','3','4','5','6','7','8','9','10','11','12','13','Over F6'];
const CENTER_ABBREVIATIONS = [
  { match: 'pac tat',  abbr: 'PT' },
  { match: 'mei keng', abbr: 'MK' },
  { match: 'tap siac', abbr: 'TS' },
  { match: 'champs',   abbr: 'C'  }
];
const DT_DATE_KEYS = ['dtDate', 'diagnosticDate', 'diagnosticTestDate', 'testDate', 'dt', 'diagnostic'];
const DT_ARRAY_KEYS = ['diagnosticTests', 'dtTests', 'diagnostics', 'dts', 'dt', 'diagnostic'];
const DT_ENTRY_DATE_KEYS = ['date', 'diagnosticDate', 'dtDate', 'testDate'];
const STATUS_EXPORT = { pending: 'PENDING', converted: 'CONVERTED', lost: 'LOST' };
const STATUS_EN = { pending: 'Pending', converted: 'Converted', lost: 'Lost' };
const statusLabel = (s) => t(`inquiries.status.${s}`);
const subStatusLabel = (st) => {
  const known = ['inquiry', 'current', 'pause', 'drop', 'completer'];
  return known.includes(st) ? t(`inquiries.subStatus.${st}`) : st;
};
const STATUS_ORDER = { pending: 0, converted: 1, lost: 2 };
const STALE_KEY = 'iqStaleDays';

// 🔓 Every logged-in user can access this report — no permission flag needed.
let iqInitialized = false;
onAuthStateChanged(auth, (user) => {
  if (!user) { window.location.href = 'index.html'; return; }
  document.getElementById('mainContent')?.classList.remove('hidden');
  if (!iqInitialized) {
    iqInitialized = true;
    initializeInquiries();
  }
});

function initializeInquiries() {
  const $ = (id) => document.getElementById(id);
  const setText = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  const sessionCenterId = sessionStorage.getItem('selectedCenter') || '';
  const defaultCenter = sessionCenterId || 'all';

  const centerSelect = $('centerSelect');
  const periodSelect = $('periodSelect');
  const fromInput = $('iqFrom');
  const toInput = $('iqTo');
  const searchInput = $('searchInput');
  const staleSelect = $('staleDays');
  const exportBtn = $('exportBtn');
  const refreshBtn = $('refreshBtn');
  const loadStatus = $('loadStatus');
  const thead = $('iqTableHead');
  const tbody = $('iqTableBody');
  const drawer = $('drawer');
  const drawerScrim = $('drawerScrim');

  let centers = [];
  let allRows = [];
  let currentView = [];
  let currentScope = 'all';
  let statusFilter = 'all';
  let sortKey = 'inquiryDate';
  let sortDir = -1;                 // newest inquiries first
  let period = 'all';
  let chartMonth = '';              // 'YYYY-MM' when a trend bar is selected
  let staleDays = 14;
  let isFetching = false;
  let centerInitialized = false;
  let searchTimeout = null;
  let toastTimeout = null;
  let drawerSid = null;

  // ---------- inline editing state (written only on Save changes) ----------
  let pending = {};                 // studentId -> { field: newValue }
  let saving = false;

  try {
    const saved = parseInt(localStorage.getItem(STALE_KEY), 10);
    if ([7, 14, 30, 60].includes(saved)) staleDays = saved;
  } catch {}
  if (staleSelect) staleSelect.value = String(staleDays);

  // ---------- helpers ----------
  const pad = (n) => String(n).padStart(2, '0');
  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const TODAY = todayIso();
  // 🕰️ Aged = 2+ calendar months old, never converted. Fixed window, ignores the date filter.
  function agedCutoffIso() {
    const todayDate = parseIso(TODAY) || new Date();
    const y = todayDate.getFullYear(), m = todayDate.getMonth();
    const day = Math.min(todayDate.getDate(), new Date(y, m - 1, 0).getDate());
    const c = new Date(y, m - 2, day);
    return `${c.getFullYear()}-${pad(c.getMonth() + 1)}-${pad(c.getDate())}`;
  }
  const AGED_CUTOFF = agedCutoffIso();
  function isAged(r) {
    if (r.status === 'converted') return false;
    const d = effVal(r, 'inquiryDate');
    return !!d && d <= AGED_CUTOFF;
  }
  function parseIso(iso) {
    const p = String(iso || '').split('-');
    if (p.length !== 3) return null;
    const d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    return isNaN(d.getTime()) ? null : d;
  }
  function diffDays(a, b) {
    const da = parseIso(a), db2 = parseIso(b);
    if (!da || !db2) return null;
    return Math.round((db2 - da) / 86400000);
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[c]));
  }
  function safeArray(val) {
    if (Array.isArray(val)) return val;
    if (val && typeof val === 'object') return Object.values(val);
    return [];
  }
  function fmtDate(iso) {
    if (!iso) return '';
    const p = String(iso).split('-');
    if (p.length !== 3) return String(iso);
    const m = parseInt(p[1], 10);
    if (!m || m < 1 || m > 12) return String(iso);
    return `${parseInt(p[2], 10)}-${MONTH_SHORT[m - 1]}-${p[0]}`;
  }
  function getCenterAbbr(name) {
    if (!name) return '';
    const lower = name.toLowerCase();
    const rule = CENTER_ABBREVIATIONS.find(r => lower.includes(r.match));
    if (rule) return rule.abbr;
    const stripped = name.replace(/^kumon[\s.-]*/i, '').trim();
    return (stripped || name).substring(0, 2).toUpperCase();
  }
  function letterFor(name) {
    if (!name) return null;
    if (name.includes('Math')) return 'M';
    if (name.includes('ERP')) return 'R';
    if (name.includes('EFL')) return 'L';
    if (name.includes('Chinese')) return 'C';
    return null;
  }
  function gradeIdx(g) { const i = GRADE_ORDER.indexOf(g); return i === -1 ? 999 : i; }
  function nameKey(r) { return (r.namePinyin || r.nameCn || '').toLowerCase(); }
  function ageFrom(birthday) {
    const b = parseIso(birthday);
    if (!b) return '';
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age >= 0 ? t('inquiries.ageYr', { age }) : '';
  }
  function showToast(message, type = '', duration = 3500) {
    const toast = $('toast');
    if (!toast) return;
    if (toastTimeout) clearTimeout(toastTimeout);
    toast.className = 'toast';
    if (type) toast.classList.add(type);
    toast.textContent = message;
    toast.classList.remove('hidden');
    toastTimeout = setTimeout(() => toast.classList.add('hidden'), duration);
  }

  // ---------- effective values / pending edits ----------
  function savedVal(r, f) {
    switch (f) {
      case 'inquiryDate': return r.inquiryDate || '';
      case 'school':      return r.school || '';
      case 'grade':       return r.grade || '';
      case 'notes':       return r.notes || '';
    }
    return '';
  }
  function effVal(r, f) {
    const p = pending[r.id];
    return (p && f in p) ? p[f] : savedVal(r, f);
  }
  function isDirty(r, f) {
    const p = pending[r.id];
    return !!p && f in p && p[f] !== savedVal(r, f);
  }
  function effDays(r) {
    const d = effVal(r, 'inquiryDate');
    if (!d) return null;
    if (r.status === 'pending') return diffDays(d, TODAY);
    if (r.status === 'converted' && r.enrolDate) {
      const n = diffDays(d, r.enrolDate);
      return n == null ? null : Math.max(0, n);
    }
    return null;
  }
  function savedDays(r) {
    const d = savedVal(r, 'inquiryDate');
    if (!d) return null;
    if (r.status === 'pending') return diffDays(d, TODAY);
    if (r.status === 'converted' && r.enrolDate) {
      const n = diffDays(d, r.enrolDate);
      return n == null ? null : Math.max(0, n);
    }
    return null;
  }
  function isStale(r) {
    if (r.status !== 'pending') return false;
    const n = effDays(r);
    return n != null && n > staleDays;
  }
  function pendingStats() {
    let fields = 0, students = 0;
    for (const sid in pending) {
      const n = Object.keys(pending[sid]).length;
      if (n) { students++; fields += n; }
    }
    return { fields, students };
  }
  function updateSaveBar() {
    const bar = $('iqSaveBar');
    if (!bar) return;
    const { fields, students } = pendingStats();
    if (!fields) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const editsText = t(fields === 1 ? 'inquiries.editSingle' : 'inquiries.editPlural', { count: fields });
    const studentsText = t(students === 1 ? 'inquiries.studentSingle' : 'inquiries.studentPlural', { count: students });
    setText('iqSaveText', t('inquiries.unsavedBar', { edits: editsText, students: studentsText }));
    const sb = $('iqSaveBtn'), db2 = $('iqDiscardBtn');
    if (sb) sb.disabled = saving;
    if (db2) db2.disabled = saving;
  }
  function commitEdit(sid, field, rawValue) {
    const r = allRows.find(x => x.id === sid);
    if (!r) return;
    let v = rawValue;
    if (field === 'school' || field === 'notes') v = String(v).trim();
    const p = pending[sid] || (pending[sid] = {});
    if (v === savedVal(r, field)) delete p[field];
    else p[field] = v;
    if (!Object.keys(p).length) delete pending[sid];
    buildView();
  }
  function startEdit(btn) {
    const sid = btn.dataset.sid;
    const field = btn.dataset.field;
    const r = allRows.find(x => x.id === sid);
    if (!r) return;
    const cur = effVal(r, field);
    let input;
    if (field === 'grade') {
      input = document.createElement('select');
      let opts = `<option value="">—</option>` + GRADE_ORDER.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
      if (cur && !GRADE_ORDER.includes(cur)) opts += `<option value="${esc(cur)}">${esc(cur)}</option>`;
      input.innerHTML = opts;
      input.value = cur;
    } else if (field === 'inquiryDate') {
      input = document.createElement('input');
      input.type = 'date';
      input.value = cur;
    } else {
      input = document.createElement('input');
      input.type = 'text';
      input.value = cur;
      if (field === 'notes') input.placeholder = t('inquiries.addNotePlaceholder');
    }
    input.className = 'iq-inline-input';
    btn.replaceWith(input);
    input.focus();
    if (input.select) input.select();
    let done = false;
    const commit = () => { if (done) return; done = true; commitEdit(sid, field, input.value); };
    const cancel = () => { if (done) return; done = true; buildView(); };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    if (input.tagName === 'SELECT' || input.type === 'date') input.addEventListener('change', commit);
  }
  async function saveEdits() {
    if (saving) return;
    const { fields } = pendingStats();
    if (!fields) return;
    saving = true;
    const sb = $('iqSaveBtn'), db2 = $('iqDiscardBtn');
    if (sb) { sb.disabled = true; sb.textContent = t('common.saving'); }
    if (db2) db2.disabled = true;
    const updates = {};
    const touched = [];
    const now = new Date().toISOString();
    const uid = auth.currentUser?.uid || '';
    for (const sid in pending) {
      const r = allRows.find(x => x.id === sid);
      if (!r) continue;
      const p = pending[sid];
      const base = `centers/${r.centerId}/students/${sid}/`;
      if ('inquiryDate' in p) updates[base + 'inquiryDate'] = p.inquiryDate;
      if ('school' in p)      updates[base + 'school'] = p.school;
      if ('grade' in p)       updates[base + 'grade'] = p.grade;
      // Notes live in their own node so the student form never overwrites them.
      if ('notes' in p) {
        updates[`centers/${r.centerId}/inquiryNotes/${sid}`] = p.notes
          ? { text: p.notes, updatedAt: now, updatedBy: uid }
          : null;
      }
      touched.push({ r, p });
    }
    try {
      await update(ref(db), updates);
      touched.forEach(({ r, p }) => {
        if ('inquiryDate' in p) { r.inquiryDate = p.inquiryDate; r.inquiryIsDt = false; }
        if ('school' in p) r.school = p.school;
        if ('grade' in p) r.grade = p.grade;
        if ('notes' in p) r.notes = p.notes;
        r.searchBlob = buildSearchBlob(r);
      });
      pending = {};
      buildView();
      if (drawerSid) renderDrawer();
      showToast(t(fields === 1 ? 'inquiries.savedOneToast' : 'inquiries.savedManyToast', { count: fields }), 'ok');
    } catch (err) {
      console.error('Inquiry save error:', err);
      showToast(t('inquiries.saveFailedToast', { message: err.message }), 'err', 5000);
    } finally {
      saving = false;
      if (sb) { sb.disabled = false; sb.textContent = t('inquiries.saveChangesBtn'); }
      if (db2) db2.disabled = false;
      updateSaveBar();
    }
  }
  function discardEdits() {
    pending = {};
    buildView();
    showToast(t('inquiries.editsDiscardedToast'));
  }

  // ---------- data derivation ----------
  function collectDt(s, subs) {
    const found = [];
    const pushEntry = (v, subject) => {
      if (typeof v === 'string' && v.trim()) {
        found.push({ date: v.trim(), subject: subject || '', test: '', score: '', time: '' });
      } else if (v && typeof v === 'object' && typeof v.date === 'string' && v.date.trim()) {
        found.push({ date: v.date.trim(), subject: subject || '', test: '', score: '', time: '' });
      }
    };
    const collect = (obj, subject) => {
      if (!obj || typeof obj !== 'object') return;
      DT_DATE_KEYS.forEach(k => pushEntry(obj[k], subject));
      DT_ARRAY_KEYS.forEach(k => {
        const list = obj[k];
        if (!list) return;
        safeArray(list).forEach(entry => {
          if (typeof entry === 'string') { pushEntry(entry, subject); return; }
          if (entry && typeof entry === 'object') {
            let date = '';
            DT_ENTRY_DATE_KEYS.forEach(dk => {
              if (!date && typeof entry[dk] === 'string' && entry[dk].trim()) date = entry[dk].trim();
            });
            if (date) {
              found.push({
                date,
                subject: entry.subject || subject || '',
                test: entry.test || '',
                score: entry.score || '',
                time: entry.time || ''
              });
            }
          }
        });
      });
    };
    collect(s, '');
    subs.forEach(sub => collect(sub, sub.name || ''));
    found.sort((a, b) => a.date.localeCompare(b.date));
    const seen = new Set();
    return found.filter(e => {
      const key = `${e.date}|${e.subject}|${e.test}|${e.score}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function buildSearchBlob(r) {
    return [
      r.nameCn, r.namePinyin, r.nickname, r.phone, r.school, r.grade,
      r.centerName, r.abbr, STATUS_EN[r.status], statusLabel(r.status), r.notes, r.poReason, r.poNote,
      r.studentNumber, ...Object.values(r.subjInfo).flat()
    ].join(' ').toLowerCase();
  }
  function deriveRow(id, centerId, centerName, s, noteText) {
    const subs = safeArray(s.subjects).filter(sub => sub && sub.name);
    if (!subs.length) return null;

    const subjects = { M: '', R: '', L: '', C: '' };
    const subjInfo = { M: [], R: [], L: [], C: [] };
    let enrolledEver = false;
    let openInquiryCount = 0;
    let anySubInquiryDate = false;
    let enrolDate = '';
    let dropLabel = '';

    const manualInquiry = (typeof s.inquiryDate === 'string' && s.inquiryDate.trim()) ? s.inquiryDate.trim() : '';
    let inquiryDate = manualInquiry;

    subs.forEach(sub => {
      const st = sub.status || 'current';
      if (st === 'inquiry') openInquiryCount++;
      if (sub.enrolDate || ['current', 'pause', 'completer'].includes(st)) enrolledEver = true;
      if (sub.enrolDate && (!enrolDate || sub.enrolDate < enrolDate)) enrolDate = sub.enrolDate;
      if (sub.inquiryDate) {
        anySubInquiryDate = true;
        if (!manualInquiry && (!inquiryDate || sub.inquiryDate < inquiryDate)) inquiryDate = sub.inquiryDate;
      }
      if (st === 'drop' && !dropLabel && sub.dropYear && sub.dropMonth) {
        const m = parseInt(sub.dropMonth, 10);
        if (m >= 1 && m <= 12) dropLabel = t('inquiries.droppedMonthYear', { month: MONTH_SHORT[m - 1], year: sub.dropYear });
      }
      const k = letterFor(sub.name);
      if (!k) return;
      const lvl = sub.currentLevel || sub.startLevel || '-';
      subjInfo[k].push(`${sub.name} ${lvl} (${st})`);
      if (st !== 'drop') subjects[k] = 'yes';
      else if (!subjects[k]) subjects[k] = 'was';
    });

    const dtList = collectDt(s, subs);
    const dtDate = dtList[0]?.date || '';
    const hasInquiryTrail = openInquiryCount > 0 || manualInquiry || anySubInquiryDate || !enrolledEver || dtDate;
    if (!hasInquiryTrail) return null;   // direct enrolments with no inquiry trail

    const inquiryIsDt = !inquiryDate && !!dtDate;
    if (inquiryIsDt) inquiryDate = dtDate;

    const status = enrolledEver ? 'converted' : (openInquiryCount > 0 ? 'pending' : 'lost');
    const po = s.parentOrientation === 'Yes' ? 'yes' : 'no';
    const phoneParts = typeof s.phone === 'string'
      ? [s.phone.trim()].filter(Boolean)
      : [s.phone?.mom, s.phone?.dad, s.phone?.own].map(v => (v || '').trim()).filter(Boolean);

    const r = {
      id, centerId, centerName, abbr: getCenterAbbr(centerName),
      nameCn: s.nameCn || '',
      namePinyin: s.namePinyin || s.name || '',
      nickname: s.nickname || '',
      studentNumber: s.studentNumber || '',
      gender: s.gender || '',
      birthday: s.birthday || '',
      nationality: s.nationality || '',
      email: s.email || '',
      phone: phoneParts.join(' / '),
      phoneParts,
      school: s.school || '',
      grade: s.grade || '',
      inquiryDate, inquiryIsDt, enrolDate, dropLabel,
      subjects, subjInfo, subs,
      status,
      openInquiryCount: enrolledEver ? openInquiryCount : 0,
      dt: { date: dtDate, count: dtList.length, list: dtList },
      po, poDate: s.poDate || '',
      poReason: (s.poReason || '').trim(),
      poNote: (s.poNote || '').trim(),
      notes: noteText || ''
    };
    r.searchBlob = buildSearchBlob(r);
    return r;
  }

  async function fetchAll() {
    if (isFetching) return;
    isFetching = true;
    $('loadErrorBanner')?.classList.add('hidden');
    loadStatus.className = 'status-chip';
    loadStatus.textContent = t('inquiries.loadingAllCenters');
    try {
      const snap = await get(ref(db, 'centers'));
      centers = [];
      allRows = [];
      if (snap.exists()) {
        snap.forEach(centerChild => {
          const cId = centerChild.key;
          const cVal = centerChild.val() || {};
          if (cVal.isDisabled === true) return;
          const cName = cVal.name || cId;
          centers.push({ id: cId, name: cName });
          const notesNode = cVal.inquiryNotes || {};
          Object.entries(cVal.students || {}).forEach(([sId, s]) => {
            const noteRaw = notesNode[sId];
            const noteText = typeof noteRaw === 'string' ? noteRaw : (noteRaw?.text || '');
            const row = deriveRow(sId, cId, cName, s || {}, noteText);
            if (row) allRows.push(row);
          });
        });
      }
      centers.sort((a, b) => a.name.localeCompare(b.name));
      populateCenterSelect();
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      loadStatus.className = 'status-chip ok';
      loadStatus.textContent = t('inquiries.loadOk', { count: allRows.length, centers: centers.length, time });
      buildView();
    } catch (err) {
      console.error('Inquiries load error:', err);
      loadStatus.className = 'status-chip err';
      loadStatus.textContent = t('inquiries.loadFailed');
      $('loadErrorBanner')?.classList.remove('hidden');
      tbody.innerHTML = `<tr><td colspan="15" class="empty-state">❌ ${esc(err.message)}</td></tr>`;
    } finally {
      isFetching = false;
      $('page-loader')?.classList.add('hidden');
    }
  }
  function populateCenterSelect() {
    const prev = centerInitialized ? centerSelect.value : '';
    let opts = `<option value="all">${esc(t('inquiries.allCentersOption'))}</option>`;
    centers.forEach(c => { opts += `<option value="${esc(c.id)}">${esc(c.name)}</option>`; });
    centerSelect.innerHTML = opts;
    const wanted = prev || defaultCenter;
    const valid = wanted === 'all' || centers.some(c => c.id === wanted);
    centerSelect.value = valid ? wanted : 'all';
    centerInitialized = true;
  }

  // ---------- period / filtering / sorting ----------
  function periodBounds() {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    switch (period) {
      case 'thisMonth': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
      case 'lastMonth': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
      case 'last3':     return [iso(new Date(y, m - 2, 1)), iso(now)];
      case 'last6':     return [iso(new Date(y, m - 5, 1)), iso(now)];
      case 'thisYear':  return [`${y}-01-01`, iso(now)];
      case 'custom':    return [fromInput?.value || '', toInput?.value || ''];
      default:          return null;
    }
  }
  function inPeriod(r) {
    const b = periodBounds();
    if (!b) return true;
    const d = effVal(r, 'inquiryDate');
    if (!d) return false;
    if (b[0] && d < b[0]) return false;
    if (b[1] && d > b[1]) return false;
    return true;
  }
  function getSubjectSelection() {
    return Array.from(document.querySelectorAll('.iq-subj-cb:checked')).map(cb => cb.dataset.subj);
  }
  function statusMatch(r, filter) {
    if (filter === 'pending') return r.status === 'pending';
    if (filter === 'converted') return r.status === 'converted';
    if (filter === 'lost') return r.status === 'lost';
    if (filter === 'stale') return isStale(r);
    if (filter === 'aged') return isAged(r);
    return true;
  }
  function cmp(a, b) {
    let r = 0;
    switch (sortKey) {
      case 'inquiryDate': {
        const av = effVal(a, 'inquiryDate'), bv = effVal(b, 'inquiryDate');
        if (!av && !bv) r = 0;
        else if (!av) return 1;
        else if (!bv) return -1;
        else r = av.localeCompare(bv) * sortDir;
        break;
      }
      case 'name':   r = nameKey(a).localeCompare(nameKey(b)) * sortDir; break;
      case 'school': r = (effVal(a, 'school')).localeCompare(effVal(b, 'school')) * sortDir; break;
      case 'grade':  r = (gradeIdx(effVal(a, 'grade')) - gradeIdx(effVal(b, 'grade'))) * sortDir; break;
      case 'center': r = a.centerName.localeCompare(b.centerName) * sortDir; break;
      case 'status': r = (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) * sortDir; break;
      case 'days': {
        const av = effDays(a), bv = effDays(b);
        if (av == null && bv == null) r = 0;
        else if (av == null) return 1;
        else if (bv == null) return -1;
        else r = (av - bv) * sortDir;
        break;
      }
    }
    if (r === 0) r = nameKey(a).localeCompare(nameKey(b));
    return r;
  }
  function baseRows() {
    const scope = centerSelect.value || 'all';
    const term = searchInput.value.trim().toLowerCase();
    const subjSel = getSubjectSelection();
    return allRows.filter(r =>
      (scope === 'all' || r.centerId === scope) &&
      (!subjSel.length || subjSel.some(k => r.subjects[k])) &&
      (!term || r.searchBlob.includes(term))
    );
  }
  function buildView() {
    const scope = centerSelect.value || 'all';
    const base = baseRows();
    const periodBase = base.filter(inPeriod);
    const agedBase = base.filter(isAged);   // fixed 2-month window — ignores the period filter
    const counts = {
      all: periodBase.length,
      pending: periodBase.filter(r => r.status === 'pending').length,
      converted: periodBase.filter(r => r.status === 'converted').length,
      lost: periodBase.filter(r => r.status === 'lost').length,
      stale: periodBase.filter(isStale).length,
      aged: agedBase.length
    };
    const viewBase = statusFilter === 'aged' ? agedBase : periodBase;
    currentView = viewBase.filter(r => statusMatch(r, statusFilter)).sort(cmp);
    currentScope = scope;
    renderSummary(counts, periodBase);
    renderChips(counts);
    renderChart(base);
    renderSubjectBars(periodBase);
    renderTable(currentView, scope);
    updateSaveBar();
    if (drawerSid) renderDrawer();
    const scopeLabel = scope === 'all' ? t('inquiries.allCentersPlain') : (centers.find(c => c.id === scope)?.name || scope);
    const periodLabel = period === 'all' ? '' : ` · ${periodSelect.selectedOptions[0]?.textContent || period}`;
    if (statusFilter === 'aged') {
      setText('showingCount', t('inquiries.showingAged', { shown: currentView.length, cutoff: fmtDate(AGED_CUTOFF), scope: scopeLabel }));
    } else {
      setText('showingCount', t('inquiries.showingRegular', { shown: currentView.length, total: periodBase.length, scope: scopeLabel, period: periodLabel }));
    }
    const chip = $('monthChip');
    if (chip) {
      chip.classList.toggle('hidden', !chartMonth);
      if (chartMonth) {
        const [yy, mm] = chartMonth.split('-');
        setText('monthChipLabel', `${MONTH_SHORT[parseInt(mm, 10) - 1]} ${yy}`);
      }
    }
    exportBtn.disabled = allRows.length === 0;
  }

  // ---------- rendering ----------
  function renderSummary(counts, periodBase) {
    setText('sumTotalNum', counts.all);
    setText('sumPendingNum', counts.pending);
    setText('sumPendingSub', counts.stale
      ? t('inquiries.cardPendingStale', { count: counts.stale, days: staleDays })
      : t('inquiries.cardPendingNoneStale'));
    setText('sumConvertedNum', counts.converted);
    const pct = counts.all ? Math.round((counts.converted / counts.all) * 100) : 0;
    setText('sumConvertedPct', `${pct}%`);
    const bar = $('sumConvertedBar');
    if (bar) bar.style.width = `${pct}%`;
    const convDays = periodBase
      .filter(r => r.status === 'converted')
      .map(effDays)
      .filter(n => n != null);
    const avg = convDays.length ? Math.round(convDays.reduce((a, b) => a + b, 0) / convDays.length) : null;
    setText('sumConvertedSub', avg != null ? t('inquiries.avgDaysToEnrol', { days: avg }) : t('inquiries.enrolledAfterInquiry'));
    setText('sumAgedNum', counts.aged);
  }
  function renderChips(counts) {
    setText('cntAll', counts.all);
    setText('cntPending', counts.pending);
    setText('cntConverted', counts.converted);
    setText('cntLost', counts.lost);
    setText('cntStale', counts.stale);
    document.querySelectorAll('#iqStatusChips .tab-btn').forEach(btn => {
      const active = btn.dataset.filter === statusFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  function last12Months() {
    const out = [];
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push({
        key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
        label: MONTH_SHORT[d.getMonth()],
        year: d.getFullYear(),
        month: d.getMonth()
      });
    }
    return out;
  }
  function renderChart(base) {
    const chart = $('trendChart');
    if (!chart) return;
    const months = last12Months();
    const data = months.map(m => {
      const rows = base.filter(r => (effVal(r, 'inquiryDate') || '').startsWith(m.key));
      return {
        ...m,
        total: rows.length,
        converted: rows.filter(r => r.status === 'converted').length,
        pending: rows.filter(r => r.status === 'pending').length,
        lost: rows.filter(r => r.status === 'lost').length
      };
    });
    const max = Math.max(1, ...data.map(d => d.total));
    const any = data.some(d => d.total > 0);
    $('trendEmpty')?.classList.toggle('hidden', any);
    const H = 110;
    chart.innerHTML = data.map((d, i) => {
      const segH = (n) => n > 0 ? Math.max(3, Math.round(n / max * H)) : 0;
      const stack = d.total === 0
        ? `<span class="seg s-zero" style="height:2px;"></span>`
        : [
            d.lost ? `<span class="seg s-slate" style="height:${segH(d.lost)}px;"></span>` : '',
            d.pending ? `<span class="seg s-amber" style="height:${segH(d.pending)}px;"></span>` : '',
            d.converted ? `<span class="seg s-green" style="height:${segH(d.converted)}px;"></span>` : ''
          ].join('');
      const label = (i === 0 || d.month === 0) ? `${d.label} ${String(d.year).slice(2)}` : d.label;
      const title = t('inquiries.chartTooltip', { month: d.label, year: d.year, total: d.total, converted: d.converted, pending: d.pending, lost: d.lost });
      return `
        <button type="button" class="iq-bar-col${chartMonth === d.key ? ' active' : ''}" data-month="${d.key}" title="${esc(title)}">
          <span class="iq-bar-total">${d.total || '·'}</span>
          <span class="iq-bar-stack">${stack}</span>
          <span class="iq-bar-month">${esc(label)}</span>
        </button>`;
    }).join('');
  }
  function renderSubjectBars(base) {
    const wrap = $('subjectBars');
    if (!wrap) return;
    const defs = [
      { k: 'M', cls: 'math', fill: 'f-math', label: t('inquiries.chipMath') },
      { k: 'R', cls: 'erp',  fill: 'f-erp',  label: t('inquiries.chipErp') },
      { k: 'L', cls: 'efl',  fill: 'f-efl',  label: t('inquiries.chipEfl') },
      { k: 'C', cls: 'chi',  fill: 'f-chi',  label: t('inquiries.chipChi') }
    ];
    const counts = defs.map(d => ({ ...d, n: base.filter(r => r.subjects[d.k]).length }));
    const max = Math.max(1, ...counts.map(c => c.n));
    wrap.innerHTML = counts.map(c => `
      <div class="iq-sbar-row">
        <span class="subj-chip ${c.cls}">${esc(c.label)}</span>
        <span class="iq-sbar-track"><span class="iq-sbar-fill ${c.fill}" style="width:${Math.round(c.n / max * 100)}%; display:block;"></span></span>
        <span class="iq-sbar-n">${c.n}</span>
      </div>`).join('');
  }
  function sortInd(key) {
    if (sortKey !== key) return '';
    return `<span class="iq-sort-ind">${sortDir === 1 ? '▲' : '▼'}</span>`;
  }
  function editBtn(r, field, inner) {
    const dirty = isDirty(r, field) ? ' dirty' : '';
    return `<button type="button" class="iq-editcell${dirty}" data-sid="${esc(r.id)}" data-field="${field}" title="${esc(t('inquiries.clickToEdit'))}">${inner}</button>`;
  }
  function daysLine(r) {
    const n = effDays(r);
    if (r.status === 'pending') {
      if (n == null) return `<div class="iq-days">${esc(t('inquiries.daysNoDate'))}</div>`;
      if (n < 0) return `<div class="iq-days soon">${esc(t('inquiries.daysInFuture', { days: -n }))}</div>`;
      if (n > staleDays) return `<div class="iq-days stale">${esc(t('inquiries.daysStaleWaiting', { days: n }))}</div>`;
      return `<div class="iq-days">${esc(t('inquiries.daysWaiting', { days: n }))}</div>`;
    }
    if (r.status === 'converted') {
      return n != null ? `<div class="iq-days">${esc(t('inquiries.daysToEnrol', { days: n }))}</div>` : `<div class="iq-days">${esc(t('inquiries.daysEnrolled'))}</div>`;
    }
    return r.dropLabel ? `<div class="iq-days">${esc(r.dropLabel)}</div>` : `<div class="iq-days">${esc(t('inquiries.daysNotEnrolled'))}</div>`;
  }
  function renderTable(rows, scope) {
    const showCenter = scope === 'all';
    const totalCols = showCenter ? 15 : 14;
    thead.innerHTML = `
      <tr>
        <th rowspan="2" class="iq-th-num">#</th>
        ${showCenter ? `<th rowspan="2" data-sort="center" class="${sortKey === 'center' ? 'sorted' : ''}">${esc(t('inquiries.thCenter'))}${sortInd('center')}</th>` : ''}
        <th rowspan="2" data-sort="inquiryDate" class="${sortKey === 'inquiryDate' ? 'sorted' : ''}">${esc(t('inquiries.thInquiryDate'))}${sortInd('inquiryDate')}</th>
        <th rowspan="2" data-sort="name" class="${sortKey === 'name' ? 'sorted' : ''}">${esc(t('inquiries.thName'))}${sortInd('name')}</th>
        <th rowspan="2">${esc(t('inquiries.thPhone'))}</th>
        <th rowspan="2" data-sort="school" class="${sortKey === 'school' ? 'sorted' : ''}">${esc(t('inquiries.thSchool'))}${sortInd('school')}</th>
        <th rowspan="2" data-sort="grade" class="${sortKey === 'grade' ? 'sorted' : ''}">${esc(t('inquiries.thGrade'))}${sortInd('grade')}</th>
        <th colspan="4" class="iq-group">${esc(t('inquiries.thSubject'))}</th>
        <th rowspan="2">${esc(t('inquiries.thDt'))}</th>
        <th rowspan="2">${esc(t('inquiries.thPo'))}</th>
        <th rowspan="2" data-sort="status" class="${sortKey === 'status' ? 'sorted' : ''}">${esc(t('inquiries.thStatus'))}${sortInd('status')}</th>
        <th rowspan="2">${esc(t('inquiries.thNotes'))}</th>
      </tr>
      <tr>
        <th title="${esc(t('inquiries.subjMath'))}">M</th>
        <th title="${esc(t('inquiries.subjErp'))}">R</th>
        <th title="${esc(t('inquiries.subjEfl'))}">L</th>
        <th title="${esc(t('inquiries.subjChi'))}">C</th>
      </tr>`;
    if (!rows.length) {
      const msg = allRows.length === 0
        ? t('inquiries.emptyNoInquiries')
        : t('inquiries.emptyNoMatch');
      tbody.innerHTML = `
        <tr><td colspan="${totalCols}">
          <div class="empty-state">
            <div class="empty-icon">🗂️</div>
            <div class="empty-title">${esc(msg)}</div>
            <div class="empty-sub">${esc(t('inquiries.emptySub'))}</div>
          </div>
        </td></tr>`;
      return;
    }
    const yesText = esc(t('inquiries.yesShort'));
    const wasText = esc(t('inquiries.wasShort'));
    const subCell = (r, k) => {
      const v = r.subjects[k];
      const tip = esc(r.subjInfo[k].join('\n'));
      if (v === 'yes') return `<span class="iq-yes" title="${tip}">${yesText}</span>`;
      if (v === 'was') return `<span class="iq-was" title="${tip}">${wasText}</span>`;
      return `<span class="iq-no-sub">—</span>`;
    };
    const html = rows.map((r, i) => {
      const displayName = r.nameCn || r.namePinyin || t('common.unknown');
      const subPinyin = r.nameCn && r.namePinyin ? r.namePinyin : '';
      const editLink = r.centerId === sessionCenterId
        ? ` <a class="iq-edit" href="student-form.html?id=${encodeURIComponent(r.id)}&returnUrl=inquiries.html" title="${esc(t('inquiries.editStudentTitle'))}">✏️</a>`
        : '';
      const mobilePills = ['M', 'R', 'L', 'C']
        .filter(k => r.subjects[k])
        .map(k => `<span class="subj-chip ${k === 'M' ? 'math' : k === 'R' ? 'erp' : k === 'L' ? 'efl' : 'chi'}">${k} ${r.subjects[k] === 'yes' ? yesText : wasText}</span>`)
        .join('') || '<span class="iq-no-sub">—</span>';
      const phoneHtml = r.phoneParts.length
        ? r.phoneParts.map(v => `<a class="iq-tel" href="tel:${esc(v.replace(/[^\d+]/g, ''))}">${esc(v)}</a>`).join(' / ')
        : '<span class="iq-no-sub">—</span>';
      const manualPending = pending[r.id] && 'inquiryDate' in pending[r.id];
      const dtTag = (!manualPending && r.inquiryIsDt && r.inquiryDate)
        ? `<span class="iq-dt-tag" title="${esc(t('inquiries.dtDateTooltip'))}">DT</span>`
        : '';
      const inquiryInner = (esc(fmtDate(effVal(r, 'inquiryDate'))) || '<span class="iq-no-sub">—</span>') + dtTag;
      const dtInner = r.dt.date
        ? `<span title="${esc(r.dt.list.map(d => `${fmtDate(d.date)} ${d.subject}${d.score ? ' · ' + d.score : ''}${d.time ? ' · ' + d.time : ''}`).join('\n'))}">${esc(fmtDate(r.dt.date))}</span>${r.dt.count > 1 ? `<span class="iq-dt-count">×${r.dt.count}</span>` : ''}`
        : '<span class="iq-no-sub">—</span>';
      const poInner = r.po === 'yes'
        ? `<span class="fu-badge b-ok">${esc(t('inquiries.poYes'))}</span>${r.poDate ? `<div class="sub">${esc(fmtDate(r.poDate))}</div>` : ''}`
        : `<span class="fu-badge b-bad" title="${esc(r.poReason || t('inquiries.poPendingTitle'))}">${esc(t('inquiries.poNotYet'))}</span>`;
      const newInq = r.openInquiryCount > 0
        ? `<span class="iq-new-inq" title="${esc(t('inquiries.extraInquiryTitle', { count: r.openInquiryCount }))}">${esc(t('inquiries.extraInquiryBadge', { count: r.openInquiryCount }))}</span>`
        : '';
      return `
      <tr>
        <td class="iq-num" data-label="#">${i + 1}</td>
        ${showCenter ? `<td data-label="${esc(t('inquiries.thCenter'))}"><span class="iq-center-pill" title="${esc(r.centerName)}">${esc(r.abbr)}</span></td>` : ''}
        <td class="iq-date" data-label="${esc(t('inquiries.thInquiryShort'))}">${editBtn(r, 'inquiryDate', inquiryInner)}</td>
        <td data-label="${esc(t('inquiries.thName'))}"><div class="iq-name-wrap"><div class="iq-name-cn"><button type="button" class="iq-name-btn" data-sid="${esc(r.id)}" title="${esc(t('inquiries.viewDetailsTitle'))}">${esc(displayName)}</button>${editLink}</div>${subPinyin ? `<div class="sub">${esc(subPinyin)}</div>` : ''}</div></td>
        <td class="iq-phone" data-label="${esc(t('inquiries.thPhoneShort'))}">${phoneHtml}</td>
        <td data-label="${esc(t('inquiries.thSchool'))}">${editBtn(r, 'school', esc(effVal(r, 'school')) || '<span class="iq-no-sub">—</span>')}</td>
        <td class="iq-grade" data-label="${esc(t('inquiries.thGrade'))}">${editBtn(r, 'grade', esc(effVal(r, 'grade')) || '<span class="iq-no-sub">—</span>')}</td>
        <td class="iq-sub-cell" data-label="M">${subCell(r, 'M')}</td>
        <td class="iq-sub-cell" data-label="R">${subCell(r, 'R')}</td>
        <td class="iq-sub-cell" data-label="L">${subCell(r, 'L')}</td>
        <td class="iq-sub-cell" data-label="C">${subCell(r, 'C')}</td>
        <td class="iq-sub-mobile" data-label="${esc(t('inquiries.thSubjectsShort'))}"><div class="iq-mobile-pills">${mobilePills}</div></td>
        <td class="iq-dt" data-label="${esc(t('inquiries.thDt'))}">${dtInner}</td>
        <td class="iq-po" data-label="${esc(t('inquiries.thPo'))}">${poInner}</td>
        <td class="iq-status-cell" data-label="${esc(t('inquiries.thStatus'))}"><span class="iq-status ${r.status}">${esc(statusLabel(r.status))}</span>${newInq}${daysLine(r)}</td>
        <td class="iq-notes" data-label="${esc(t('inquiries.thNotes'))}">${editBtn(r, 'notes', esc(effVal(r, 'notes')) || '<span class="iq-no-sub">—</span>')}</td>
      </tr>`;
    }).join('');
    tbody.innerHTML = html;
  }

  // ---------- detail drawer ----------
  function openDrawer(sid) {
    drawerSid = sid;
    renderDrawer();
    drawerScrim?.classList.remove('hidden');
    drawer?.classList.add('open');
    drawer?.setAttribute('aria-hidden', 'false');
    document.body.classList.add('iq-no-scroll');
  }
  function closeDrawer() {
    drawerSid = null;
    drawer?.classList.remove('open');
    drawer?.setAttribute('aria-hidden', 'true');
    drawerScrim?.classList.add('hidden');
    document.body.classList.remove('iq-no-scroll');
  }
  function drawerNav(dir) {
    const idx = currentView.findIndex(r => r.id === drawerSid);
    const next = idx + dir;
    if (idx === -1 || next < 0 || next >= currentView.length) return;
    openDrawer(currentView[next].id);
  }
  function renderDrawer() {
    if (!drawer || !drawerSid) return;
    const r = allRows.find(x => x.id === drawerSid);
    if (!r) { closeDrawer(); return; }
    const idx = currentView.findIndex(x => x.id === drawerSid);
    const pos = idx >= 0 ? `${idx + 1} / ${currentView.length}` : '—';
    const stCls = { inquiry: 'inquiry', current: 'current', pause: 'pause', drop: 'drop', completer: 'completer' };
    const subjRows = r.subs.map(sub => {
      const k = letterFor(sub.name) || 'M';
      const cls = k === 'M' ? 'math' : k === 'R' ? 'erp' : k === 'L' ? 'efl' : 'chi';
      const st = sub.status || 'current';
      const lvl = sub.currentLevel || sub.startLevel || '-';
      const dates = [
        sub.inquiryDate ? t('inquiries.drawer.inqPrefix', { date: fmtDate(sub.inquiryDate) }) : '',
        sub.enrolDate ? t('inquiries.drawer.enrPrefix', { date: fmtDate(sub.enrolDate) }) : ''
      ].filter(Boolean).join(' · ');
      return `
        <div class="iq-dr-subject">
          <span class="subj-chip ${cls}">${k}</span>
          <span>
            <span class="iq-dr-subject-name">${esc(sub.name)}</span> <span class="sub">${esc(lvl)}</span>
            ${dates ? `<div class="iq-dr-subject-meta">${esc(dates)}</div>` : ''}
          </span>
          <span class="iq-st-pill ${stCls[st] || 'current'}">${esc(subStatusLabel(st))}</span>
        </div>`;
    }).join('');
    const dtRows = r.dt.list.length
      ? r.dt.list.map(d => `
          <div class="iq-dr-dt-row">
            <span class="iq-dr-dt-date">${esc(fmtDate(d.date))}</span>
            <span>${esc(d.subject || '—')}</span>
            ${d.score ? `<span>${esc(t('inquiries.drawer.scoreLabel', { score: d.score }))}</span>` : ''}
            ${d.time ? `<span>${esc(t('inquiries.drawer.timeLabel', { time: d.time }))}</span>` : ''}
          </div>`).join('')
      : `<div class="sub">${esc(t('inquiries.drawer.noDtRecord'))}</div>`;
    const contactRows = [
      r.phoneParts[0] ? `<dt>${esc(t('inquiries.drawer.phone1'))}</dt><dd><a class="iq-tel" href="tel:${esc(r.phoneParts[0].replace(/[^\d+]/g, ''))}">${esc(r.phoneParts[0])}</a></dd>` : '',
      r.phoneParts[1] ? `<dt>${esc(t('inquiries.drawer.phone2'))}</dt><dd><a class="iq-tel" href="tel:${esc(r.phoneParts[1].replace(/[^\d+]/g, ''))}">${esc(r.phoneParts[1])}</a></dd>` : '',
      r.phoneParts[2] ? `<dt>${esc(t('inquiries.drawer.phone3'))}</dt><dd><a class="iq-tel" href="tel:${esc(r.phoneParts[2].replace(/[^\d+]/g, ''))}">${esc(r.phoneParts[2])}</a></dd>` : '',
      r.email ? `<dt>${esc(t('inquiries.drawer.email'))}</dt><dd>${esc(r.email)}</dd>` : ''
    ].filter(Boolean).join('') || `<dt>${esc(t('inquiries.drawer.phone'))}</dt><dd>—</dd>`;
    const outcome = r.status === 'converted'
      ? { cls: 't-green', label: t('inquiries.drawer.outcomeEnrolled'), date: r.enrolDate ? fmtDate(r.enrolDate) : t('inquiries.drawer.outcomeEnrolledFallback') }
      : r.status === 'lost'
        ? { cls: 't-slate', label: t('inquiries.drawer.outcomeLost'), date: r.dropLabel || t('inquiries.drawer.outcomeLostFallback') }
        : { cls: 't-amber', label: t('inquiries.drawer.outcomeAwaiting'), date: effDays(r) != null && effDays(r) >= 0 ? t('inquiries.drawer.daysSoFar', { days: effDays(r) }) : t('inquiries.drawer.outcomePendingFallback') };
    const notes = effVal(r, 'notes');
    const formLink = r.centerId === sessionCenterId
      ? `<a class="btn" href="student-form.html?id=${encodeURIComponent(r.id)}&returnUrl=inquiries.html">${esc(t('inquiries.drawer.studentFormBtn'))}</a>`
      : `<span class="btn" style="opacity:0.5; cursor:not-allowed;" title="${esc(t('inquiries.drawer.switchCenterToEdit', { center: r.centerName }))}">${esc(t('inquiries.drawer.studentFormBtn'))}</span>`;
    const callBtn = r.phoneParts[0]
      ? `<a class="btn iq-dr-call" href="tel:${esc(r.phoneParts[0].replace(/[^\d+]/g, ''))}">${esc(t('inquiries.drawer.callBtn'))}</a>`
      : '';
    drawer.innerHTML = `
      <div class="iq-dr-head">
        <div class="iq-dr-toprow">
          <div class="iq-dr-badges">
            <span class="iq-status ${r.status}">${esc(statusLabel(r.status))}</span>
            <span class="iq-center-pill" title="${esc(r.centerName)}">${esc(r.abbr)}</span>
            ${isStale(r) ? `<span class="iq-new-inq">${esc(t('inquiries.drawer.staleTag'))}</span>` : ''}
          </div>
          <div class="iq-dr-nav">
            <button type="button" id="drPrev" title="${esc(t('inquiries.drawer.prevTitle'))}" ${idx <= 0 ? 'disabled' : ''}>‹</button>
            <span class="iq-dr-pos">${pos}</span>
            <button type="button" id="drNext" title="${esc(t('inquiries.drawer.nextTitle'))}" ${idx === -1 || idx >= currentView.length - 1 ? 'disabled' : ''}>›</button>
            <button type="button" id="drClose" class="iq-dr-close" title="${esc(t('inquiries.drawer.closeTitle'))}">×</button>
          </div>
        </div>
        <h3>${esc(r.nameCn || r.namePinyin || t('common.unknown'))}</h3>
        <div class="iq-dr-sub">${esc([r.nameCn ? r.namePinyin : '', r.nickname, r.studentNumber].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="iq-dr-body">
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secTimeline'))}</h4>
          <div class="iq-tl">
            <div class="iq-tl-step t-blue"><div class="iq-tl-label">${esc(r.inquiryIsDt ? t('inquiries.drawer.tlInquiryReceivedDt') : t('inquiries.drawer.tlInquiryReceived'))}</div><div class="iq-tl-date">${esc(fmtDate(effVal(r, 'inquiryDate')) || t('inquiries.drawer.noDateOnRecord'))}</div></div>
            <div class="iq-tl-step t-violet"><div class="iq-tl-label">${esc(t('inquiries.drawer.tlDt'))}</div><div class="iq-tl-date">${esc(r.dt.date ? fmtDate(r.dt.date) + (r.dt.count > 1 ? t('inquiries.drawer.dtTestsSuffix', { count: r.dt.count }) : '') : t('inquiries.drawer.notRecorded'))}</div></div>
            <div class="iq-tl-step ${outcome.cls}"><div class="iq-tl-label">${esc(outcome.label)}</div><div class="iq-tl-date">${esc(outcome.date)}</div></div>
          </div>
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secContact'))}</h4>
          <dl class="iq-dr-kv">${contactRows}</dl>
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secDetails'))}</h4>
          <dl class="iq-dr-kv">
            <dt>${esc(t('inquiries.drawer.grade'))}</dt><dd>${esc(effVal(r, 'grade')) || '—'}</dd>
            <dt>${esc(t('inquiries.drawer.school'))}</dt><dd>${esc(effVal(r, 'school')) || '—'}</dd>
            <dt>${esc(t('inquiries.drawer.gender'))}</dt><dd>${esc(r.gender) || '—'}</dd>
            <dt>${esc(t('inquiries.drawer.birthday'))}</dt><dd>${esc(r.birthday ? fmtDate(r.birthday) : '—')}${ageFrom(r.birthday) ? ` <span class="sub">(${esc(ageFrom(r.birthday))})</span>` : ''}</dd>
            <dt>${esc(t('inquiries.drawer.nationality'))}</dt><dd>${esc(r.nationality) || '—'}</dd>
          </dl>
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secSubjects'))}</h4>
          ${subjRows}
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secDts'))}</h4>
          ${dtRows}
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secPo'))}</h4>
          ${r.po === 'yes'
            ? `<span class="fu-badge b-ok">${esc(t('inquiries.poYes'))}</span> <span class="sub">${esc(r.poDate ? fmtDate(r.poDate) : '')}</span>${r.poNote ? `<div class="sub" style="margin-top:0.3rem;">${esc(r.poNote)}</div>` : ''}`
            : `<span class="fu-badge b-bad">${esc(t('inquiries.poNotYet'))}</span>${r.poReason ? `<div class="sub" style="margin-top:0.3rem;">${esc(r.poReason)}</div>` : ''}`}
        </div>
        <div class="iq-dr-sec">
          <h4>${esc(t('inquiries.drawer.secNotes'))}</h4>
          ${notes ? `<div class="iq-dr-notes">${esc(notes)}</div>` : `<div class="sub">${esc(t('inquiries.drawer.noNotesYet'))}</div>`}
        </div>
      </div>
      <div class="iq-dr-foot">
        ${formLink}
        ${callBtn}
        <button type="button" id="drCopy" class="btn iq-dr-copy">${esc(t('inquiries.drawer.copyBtn'))}</button>
      </div>`;
    drawer.querySelector('#drClose')?.addEventListener('click', closeDrawer);
    drawer.querySelector('#drPrev')?.addEventListener('click', () => drawerNav(-1));
    drawer.querySelector('#drNext')?.addEventListener('click', () => drawerNav(1));
    drawer.querySelector('#drCopy')?.addEventListener('click', () => copyDetails(r));
  }
  async function copyDetails(r) {
    const text = [
      `${r.nameCn || ''} ${r.namePinyin || ''}`.trim(),
      t('inquiries.drawer.copyCenter', { value: r.centerName }),
      t('inquiries.drawer.copyPhone', { value: r.phone || '—' }),
      t('inquiries.drawer.copyGradeSchool', { grade: effVal(r, 'grade') || '—', school: effVal(r, 'school') || '—' }),
      t('inquiries.drawer.copyInquiry', { value: (fmtDate(effVal(r, 'inquiryDate')) || '—') + (r.inquiryIsDt ? ' (DT)' : '') }),
      t('inquiries.drawer.copyStatus', { value: statusLabel(r.status) }),
      t('inquiries.drawer.copySubjects', { value: Object.values(r.subjInfo).flat().join('; ') || '—' }),
      effVal(r, 'notes') ? t('inquiries.drawer.copyNotes', { value: effVal(r, 'notes') }) : ''
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('inquiries.drawer.copiedToast'), 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); showToast(t('inquiries.drawer.copiedToast'), 'ok'); }
      catch { showToast(t('inquiries.drawer.copyFailedToast'), 'err'); }
      ta.remove();
    }
  }

  // ---------- Excel export ----------
  const EX_LISTS = [
    { key: 'pending',   cb: 'exSecPending',   label: 'PENDING INQUIRIES' },
    { key: 'converted', cb: 'exSecConverted', label: 'CONVERTED' },
    { key: 'lost',      cb: 'exSecLost',      label: 'LOST - NOT ENROLLED' }
  ];
  function exSelectedCenters() {
    return Array.from(document.querySelectorAll('#exCenterList .ex-center-cb:checked')).map(cb => cb.value);
  }
  function exSelectedLists() { return EX_LISTS.filter(l => $(l.cb)?.checked); }
  function exBaseRows() { return baseRows().filter(inPeriod); }
  function exCollectSections() {
    const sel = exSelectedCenters();
    const lists = exSelectedLists();
    const base = exBaseRows();
    const secs = [];
    centers.forEach(c => {
      if (!sel.includes(c.id)) return;
      lists.forEach(l => {
        const rows = base.filter(r => r.centerId === c.id && r.status === l.key).sort(cmp);
        if (rows.length) secs.push({ title: `${getCenterAbbr(c.name)} ${l.label}`, rows });
      });
    });
    return secs;
  }
  function updateExState() {
    const secs = exCollectSections();
    const students = secs.reduce((n, s) => n + s.rows.length, 0);
    const sectionsText = t(secs.length === 1 ? 'inquiries.sectionSingle' : 'inquiries.sectionPlural', { count: secs.length });
    const studentsText = t(students === 1 ? 'inquiries.studentSingle' : 'inquiries.studentPlural', { count: students });
    setText('exPreview', secs.length
      ? t('inquiries.exPreviewCount', { sections: sectionsText, students: studentsText })
      : t('inquiries.exPreviewEmpty'));
    const btn = $('exConfirm');
    if (btn) btn.disabled = secs.length === 0;
    const toggleBtn = $('exCentersToggle');
    const cbs = Array.from(document.querySelectorAll('#exCenterList .ex-center-cb'));
    if (toggleBtn) toggleBtn.textContent = (cbs.length && cbs.every(cb => cb.checked)) ? t('inquiries.clearAll') : t('inquiries.selectAll');
  }
  function openExModal() {
    if (!allRows.length) { showToast(t('inquiries.exNoDataToast'), 'err'); return; }
    const scope = centerSelect.value || 'all';
    const list = $('exCenterList');
    if (list) {
      list.innerHTML = centers.map(c => {
        const checked = (scope === 'all' || scope === c.id) ? ' checked' : '';
        return `<label class="ex-center-opt"> <input type="checkbox" class="ex-center-cb" value="${esc(c.id)}"${checked}> <span>${esc(c.name)}</span> <span class="ex-center-abbr">${esc(getCenterAbbr(c.name))}</span> </label>`;
      }).join('');
      list.querySelectorAll('.ex-center-cb').forEach(cb => cb.addEventListener('change', updateExState));
    }
    EX_LISTS.forEach(l => { const cb = $(l.cb); if (cb) cb.checked = true; });
    updateExState();
    $('exModal')?.classList.remove('hidden');
  }
  function closeExModal() { $('exModal')?.classList.add('hidden'); }
  function runExport() {
    const sel = exSelectedCenters();
    const secs = exCollectSections();
    if (!secs.length) { showToast(t('inquiries.exNothingToast'), 'err'); return; }
    closeExModal();
    exportSections(secs, sel);
  }
  function exportSections(secs, selCenterIds) {
    const TOTAL = 15;
    const head1 = ['#', 'INQUIRY DATE', 'NAME', 'PHONE NUMBER', 'SCHOOL', 'GRADE', 'SUBJECT', '', '', '', 'DT', 'PO', 'STATUS', 'DAYS', 'NOTES'];
    const head2 = ['', '', '', '', '', '', 'M', 'R', 'L', 'C', '', '', '', '', ''];
    const dataRow = (r, i) => [
      i + 1,
      fmtDate(r.inquiryDate) + (r.inquiryIsDt && r.inquiryDate ? ' (DT)' : ''),
      r.nameCn || r.namePinyin || 'Unknown',
      r.phone,
      r.school,
      r.grade,
      r.subjects.M === 'yes' ? 'Yes' : r.subjects.M === 'was' ? 'Was' : '',
      r.subjects.R === 'yes' ? 'Yes' : r.subjects.R === 'was' ? 'Was' : '',
      r.subjects.L === 'yes' ? 'Yes' : r.subjects.L === 'was' ? 'Was' : '',
      r.subjects.C === 'yes' ? 'Yes' : r.subjects.C === 'was' ? 'Was' : '',
      fmtDate(r.dt.date),
      r.po === 'yes' ? 'YES' : 'NOT YET',
      STATUS_EXPORT[r.status],
      savedDays(r) ?? '',
      r.notes
    ];
    const totalStudents = secs.reduce((n, s) => n + s.rows.length, 0);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const scopeName = selCenterIds.length === 1
      ? (centers.find(c => c.id === selCenterIds[0])?.name || selCenterIds[0])
      : `${selCenterIds.length}-Centers`;
    const safeName = scopeName.replace(/[^\w\u4e00-\u9fff-]+/g, '-');
    const flatHeader = head1.map((h, c) => head2[c] || h);
    const csvRows = [];
    secs.forEach((sec, i) => {
      if (i) csvRows.push(new Array(TOTAL).fill(''));
      const titleRow = new Array(TOTAL).fill(''); titleRow[0] = sec.title;
      csvRows.push(titleRow, flatHeader.slice(), ...sec.rows.map(dataRow));
    });
    if (typeof window.XLSX === 'undefined') {
      exportCsvFallback(csvRows, `Inquiry_Report_${safeName}_${dateStamp}.csv`, totalStudents);
      return;
    }
    try {
      const XLSX = window.XLSX;
      const aoa = [], merges = [], rowMeta = [];
      secs.forEach((sec, i) => {
        if (i) { aoa.push(new Array(TOTAL).fill('')); rowMeta.push('spacer'); }
        const tr = aoa.length;
        const title = new Array(TOTAL).fill(''); title[0] = sec.title;
        aoa.push(title); rowMeta.push('title');
        merges.push({ s: { r: tr, c: 0 }, e: { r: tr, c: TOTAL - 1 } });
        const h = aoa.length;
        aoa.push(head1.slice(), head2.slice()); rowMeta.push('header1', 'header2');
        for (let c = 0; c <= 5; c++) merges.push({ s: { r: h, c }, e: { r: h + 1, c } });
        merges.push({ s: { r: h, c: 6 }, e: { r: h, c: 9 } });      // SUBJECT
        for (let c = 10; c <= 14; c++) merges.push({ s: { r: h, c }, e: { r: h + 1, c } });
        sec.rows.forEach((r, n) => { aoa.push(dataRow(r, n)); rowMeta.push('data'); });
      });
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges'] = merges;
      ws['!cols'] = [
        { wch: 5 }, { wch: 16 }, { wch: 20 }, { wch: 18 }, { wch: 14 }, { wch: 8 },
        { wch: 6 }, { wch: 6 }, { wch: 6 }, { wch: 6 }, { wch: 14 }, { wch: 10 },
        { wch: 12 }, { wch: 8 }, { wch: 40 }
      ];
      ws['!rows'] = rowMeta.map(rowType => ({
        hpt: rowType === 'title' ? 24 : rowType === 'header1' ? 26 : rowType === 'header2' ? 20 : rowType === 'spacer' ? 12 : 26
      }));
      const border = { style: 'thin', color: { rgb: '000000' } };
      const allBorders = { top: border, bottom: border, left: border, right: border };
      const headerStyle = {
        fill: { fgColor: { rgb: 'FFE699' } },
        font: { bold: true, sz: 11, color: { rgb: '000000' } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: allBorders
      };
      const titleStyle = {
        font: { bold: true, sz: 12, color: { rgb: '000000' } },
        alignment: { horizontal: 'center', vertical: 'center' }
      };
      const centerCols = new Set([0, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
      const range = XLSX.utils.decode_range(ws['!ref']);
      for (let R = range.s.r; R <= range.e.r; R++) {
        const type = rowMeta[R];
        if (type === 'spacer') continue;
        for (let C = range.s.c; C <= range.e.c; C++) {
          const addr = XLSX.utils.encode_cell({ r: R, c: C });
          if (!ws[addr]) ws[addr] = { t: 's', v: '' };
          const cell = ws[addr];
          if (type === 'title') { cell.s = titleStyle; continue; }
          if (type === 'header1' || type === 'header2') { cell.s = headerStyle; continue; }
          const align = centerCols.has(C) ? 'center' : 'left';
          const style = {
            font: { sz: 11, color: { rgb: '000000' } },
            alignment: { horizontal: align, vertical: 'center', wrapText: true },
            border: allBorders
          };
          const val = String(cell.v ?? '');
          if (C >= 6 && C <= 9) {
            if (val === 'Yes') {
              style.fill = { fgColor: { rgb: 'C6EFCE' } };
              style.font = { sz: 11, bold: true, color: { rgb: '006100' } };
            } else if (val === 'Was') {
              style.font = { sz: 11, color: { rgb: '94A3B8' } };
            }
          }
          if (C === 11) {
            style.font = val === 'YES'
              ? { sz: 11, bold: true, color: { rgb: '006100' } }
              : { sz: 11, bold: true, color: { rgb: '9C0006' } };
          }
          if (C === 12) {
            const col = val === 'CONVERTED' ? '006100' : val === 'PENDING' ? '92400E' : '64748B';
            style.font = { sz: 11, bold: true, color: { rgb: col } };
          }
          cell.s = style;
        }
      }
      const wb = XLSX.utils.book_new();
      wb.Props = { Title: 'Inquiry Report', Author: 'Kumon DB' };
      XLSX.utils.book_append_sheet(wb, ws, 'Inquiries');
      const filename = `Inquiry_Report_${safeName}_${dateStamp}.xlsx`;
      XLSX.writeFile(wb, filename, { compression: true });
      const studentsText = t(totalStudents === 1 ? 'inquiries.studentSingle' : 'inquiries.studentPlural', { count: totalStudents });
      const sectionsText = t(secs.length === 1 ? 'inquiries.sectionSingle' : 'inquiries.sectionPlural', { count: secs.length });
      showToast(t('inquiries.exSuccessToast', { students: studentsText, sections: sectionsText, filename }));
    } catch (err) {
      console.error('Excel export error:', err);
      exportCsvFallback(csvRows, `Inquiry_Report_${safeName}_${dateStamp}.csv`, totalStudents);
    }
  }
  function exportCsvFallback(rows, filename, count) {
    const csvCell = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(t('inquiries.exCsvFallbackToast', { count }));
  }

  // ---------- events ----------
  loadStatus.addEventListener('click', () => {
    if (loadStatus.classList.contains('err')) fetchAll();
  });
  $('loadRetry')?.addEventListener('click', (e) => { e.preventDefault(); fetchAll(); });
  refreshBtn?.addEventListener('click', fetchAll);
  centerSelect.addEventListener('change', () => { chartMonth = ''; buildView(); });
  function syncCustomVisibility() {
    const custom = periodSelect.value === 'custom';
    $('iqFromWrap')?.classList.toggle('hidden', !custom);
    $('iqToWrap')?.classList.toggle('hidden', !custom);
  }
  periodSelect.addEventListener('change', () => {
    period = periodSelect.value;
    chartMonth = '';
    syncCustomVisibility();
    buildView();
  });
  fromInput?.addEventListener('change', () => { chartMonth = ''; buildView(); });
  toInput?.addEventListener('change', () => { chartMonth = ''; buildView(); });
  staleSelect?.addEventListener('change', () => {
    staleDays = parseInt(staleSelect.value, 10) || 14;
    try { localStorage.setItem(STALE_KEY, String(staleDays)); } catch {}
    buildView();
  });
  searchInput.addEventListener('input', () => {
    if (searchTimeout) clearTimeout(searchTimeout);
    searchTimeout = setTimeout(buildView, 150);
  });
  document.querySelectorAll('.iq-subj-cb').forEach(cb => cb.addEventListener('change', () => {
    cb.closest('.subj-chip')?.classList.toggle('on', cb.checked);
    buildView();
  }));
  exportBtn.addEventListener('click', openExModal);
  $('iqSaveBtn')?.addEventListener('click', saveEdits);
  $('iqDiscardBtn')?.addEventListener('click', discardEdits);
  tbody.addEventListener('click', (e) => {
    const editCell = e.target.closest('.iq-editcell');
    if (editCell) { startEdit(editCell); return; }
    const nameBtn = e.target.closest('.iq-name-btn');
    if (nameBtn) openDrawer(nameBtn.dataset.sid);
  });
  $('iqStatusChips').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (!btn) return;
    statusFilter = btn.dataset.filter;
    buildView();
  });
  document.querySelectorAll('#iqSummary .balance-card.clickable').forEach(card => {
    const activate = () => { statusFilter = card.dataset.filter; buildView(); };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });
  thead.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    if (sortKey === key) sortDir = -sortDir;
    else { sortKey = key; sortDir = key === 'inquiryDate' ? -1 : 1; }
    buildView();
  });
  $('trendChart')?.addEventListener('click', (e) => {
    const col = e.target.closest('.iq-bar-col');
    if (!col) return;
    const key = col.dataset.month;
    if (chartMonth === key) {
      chartMonth = '';
      period = 'all';
      periodSelect.value = 'all';
    } else {
      chartMonth = key;
      const [yy, mm] = key.split('-').map(Number);
      const lastDay = new Date(yy, mm, 0).getDate();
      period = 'custom';
      periodSelect.value = 'custom';
      if (fromInput) fromInput.value = `${key}-01`;
      if (toInput) toInput.value = `${key}-${pad(lastDay)}`;
    }
    syncCustomVisibility();
    buildView();
  });
  $('monthChipClear')?.addEventListener('click', () => {
    chartMonth = '';
    period = 'all';
    periodSelect.value = 'all';
    syncCustomVisibility();
    buildView();
  });
  drawerScrim?.addEventListener('click', closeDrawer);

  // export modal events
  const exModalEl = $('exModal');
  exModalEl?.addEventListener('click', (e) => { if (e.target === exModalEl) closeExModal(); });
  $('exCancel')?.addEventListener('click', closeExModal);
  $('exConfirm')?.addEventListener('click', runExport);
  $('exCentersToggle')?.addEventListener('click', () => {
    const cbs = Array.from(document.querySelectorAll('#exCenterList .ex-center-cb'));
    const all = cbs.length && cbs.every(cb => cb.checked);
    cbs.forEach(cb => { cb.checked = !all; });
    updateExState();
  });
  EX_LISTS.forEach(l => $(l.cb)?.addEventListener('change', updateExState));

  // keyboard
  document.addEventListener('keydown', (e) => {
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    if (e.key === 'Escape') {
      if (exModalEl && !exModalEl.classList.contains('hidden')) { closeExModal(); return; }
      if (drawerSid) { closeDrawer(); return; }
    }
    if (drawerSid && !inField) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); drawerNav(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); drawerNav(1); }
    }
    if (e.key === '/' && !inField && !drawerSid && (!exModalEl || exModalEl.classList.contains('hidden'))) {
      e.preventDefault();
      searchInput.focus();
    }
  });

  fetchAll();
}