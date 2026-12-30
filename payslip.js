// =====================================================
// payslip.js — Pay Slip Generator (Kumon DB)
// Employee's Information edition: Name / Position /
// Social Security Fund Beneficiary No. / Taxpayer No.
// Amount columns shown as Amount(MOP$)
// Pay period From/To editable per employee (defaults to full month)
// Export Word & Print/PDF: choose A4 or A5 per action
// NEW: multiple named payslip forms per staff member
// NEW: batch print ALL payslips (A4 / A5), one per page
// =====================================================
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { ref, get, set, remove, onValue, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { auth, db } from './auth.js';
import { i18nReady, t } from './payslip-i18n.js';

const AUTHORIZED_EMAIL = "kumonchamps@gmail.com";
const DEFAULT_POSITION = "Teacher Assistant"; // editable default, no longer fixed

// Mirrors EMPLOYER_CENTERS in employees.js (+ known contact numbers)
const EMPLOYER_CENTERS = {
  "Centro de Educação Kumon Champs":                { contact: "28519919", english: "Ave Do Conselheiro Ferreira, De Almeida No. 113B R/C, C, Edf Ho Lan Fa Un" },
  "Centro de Educação Kumon Taipa Pac Tat":         { contact: "28823866", english: "Rua De Viseu N˚ 120, Fast Garden, r/c, M, Taipa" },
  "Centro de Educação Kumon Tap Siac":              { contact: "28823866", english: "Rua Afonso de Albuquerque, No. 22B RC-ARC Edif. Choi Lai" },
  "Centro de Educação Kumon Taipa Mei Keng":        { contact: "28831773", english: "NA TAIPA, ESTRADA GOVERNADOR ALBANO DE OLIVEIRA N° 24, MEI KENG FA UN RÉ-DO-CHÃO AU" },
  "Centro de Educação Long Kei":                    { contact: "66829094", english: "澳門下環鵝眉街2A-2B鵝眉大廈地下L2座" },
  "Centro de Educação Kei Hok Fong":                { contact: "",         english: "Estrada Governador Albano de Oliveira, n.º20, Mei Keng Fa Un, r/c, AO, Taipa" },
  "Centro de Educação Oi Hok Fong 2 (EL Taipa)":    { contact: "",         english: "Avenida De Guimaraes 47, Mei Keng Fa Un, Res-Do-Chao R, Taipa, Macau" },
  "Centro de Educação Delight Learning (EL Macau)": { contact: "",         english: "Macau, Rua Do Padre Antonio Roliz Nos 14B-14C, Kei Cheong Res-Do-Chao A" },
  "Centro de Educação Wai Si (Wise Kids)":          { contact: "",         english: "" }
};

let employees = {};
let payslips = {};
let leaves = {};
let initialized = false;
let pendingSavedKey = null;
let currentKey = null; // key of the saved form currently loaded / last saved
let currentSavedAt = null; // savedAt timestamp of the loaded version (for conflict detection)
let isSaving = false;

/* ============ SMALL HELPERS ============ */
const $ = (id) => document.getElementById(id);
const val = (id) => ($(id)?.value ?? '').trim();
const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const sanitizeFile = (s) => String(s || '').replace(/[^a-z0-9_-]+/gi, '_');
const pick = (...vals) => {
  for (const v of vals) { const s = String(v ?? '').trim(); if (s) return s; }
  return '';
};
function getEmpPositions(emp) {
  if (!emp) return [];
  if (Array.isArray(emp.positions)) return emp.positions.filter(Boolean);
  if (emp.position) return [emp.position];
  return [];
}

/* ============ TOASTS & SAVE STATUS ============ */
function toast(msg, type = 'info', action = null, ms = 4500) {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const span = document.createElement('span');
  span.className = 'toast-msg';
  span.textContent = msg;
  el.appendChild(span);
  let timer;
  const dismiss = () => { clearTimeout(timer); el.classList.remove('show'); setTimeout(() => el.remove(), 260); };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
    b.addEventListener('click', () => { dismiss(); action.fn(); });
    el.appendChild(b);
  }
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'toast-close'; x.textContent = '✕'; x.setAttribute('aria-label', t('payslip.dismiss'));
  x.addEventListener('click', dismiss);
  el.appendChild(x);
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  timer = setTimeout(dismiss, ms);
}
function setSaveStatus(state, text) {
  const el = $('saveStatus');
  if (!el) return;
  el.dataset.state = state;
  el.textContent = text;
}
function markDirty() { setSaveStatus('dirty', t('payslip.statusUnsaved')); }

/* ============ AUTH (same rules as employees.js) ============ */
let authCheckSeq = 0;
let authorizedUid = null;

function hideLoader() {
  $('payslipLoader')?.classList.add('hidden');
}
function grantAccess() {
  hideLoader();
  $('accessDenied')?.classList.add('hidden');
  $('mainContent')?.classList.remove('hidden');
}
function showDenied(html) {
  hideLoader();
  $('mainContent')?.classList.add('hidden');
  const el = $('accessDenied');
  if (el) {
    el.classList.remove('hidden');
    const msg = $('accessDeniedMsg') || el.querySelector('p');
    if (msg) msg.innerHTML = html;
  }
}
function hasManagementRole(rec) {
  return getEmpPositions(rec)
    .map(p => p.trim().toLowerCase())
    .some(p => p === 'manager' || p === 'master admin');
}
function getCachedEmployeeIdHint(uid) {
  try {
    const raw = localStorage.getItem(`kumonIdentity:${uid}`);
    const id = raw ? JSON.parse(raw)?.employeeId : '';
    return typeof id === 'string' && id && !/[/.#$[\]]/.test(id) ? id : '';
  } catch {
    return '';
  }
}
async function verifyAuthorization(user) {
  if (!user || user.isAnonymous) return { ok: false, reason: 'no_user' };
  const email = (user.email || '').trim().toLowerCase();
  if (email === AUTHORIZED_EMAIL) return { ok: true };
  try {
    const empHintId = getCachedEmployeeIdHint(user.uid) || user.uid;
    const [uSnap, directEmpSnap] = await Promise.all([
      get(ref(db, `users/${user.uid}`)),
      get(ref(db, `employees/${empHintId}`)).catch(() => null)
    ]);
    const uData = uSnap.val();
    if (uData?.isDisabled === true || uData?.isVerified === false) {
      return { ok: false, reason: 'not_authorized' };
    }
    if (hasManagementRole(uData)) return { ok: true };

    const directEmp = directEmpSnap?.val();
    const directEmail = (directEmp?.email || '').trim().toLowerCase();
    const directEmailMatches = empHintId === user.uid ? (!directEmail || directEmail === email) : directEmail === email;
    if (directEmp && directEmp.isDisabled !== true && directEmailMatches && hasManagementRole(directEmp)) {
      return { ok: true };
    }

    const eSnap = await get(ref(db, 'employees'));
    const allEmps = eSnap.val() || {};
    const match = Object.values(allEmps).find(e => (e.email || '').trim().toLowerCase() === email);
    if (match && match.isDisabled !== true && hasManagementRole(match)) {
      employees = allEmps;
      return { ok: true };
    }
  } catch (err) {
    console.error('Auth check error:', err);
  }
  return { ok: false, reason: 'not_authorized' };
}
onAuthStateChanged(auth, async (user) => {
  if (user && !user.isAnonymous && authorizedUid === user.uid) return;
  const seq = ++authCheckSeq;
  // Run auth verification and i18n initialization in parallel so access resolves immediately.
  const [result] = await Promise.all([
    verifyAuthorization(user),
    i18nReady.catch(() => {})
  ]);
  if (seq !== authCheckSeq) return;
  if (result.ok) {
    authorizedUid = user.uid;
    grantAccess();
    initApp();
  } else {
    authorizedUid = null;
    showDenied(
      result.reason === 'no_user'
        ? t('payslip.noUserSession')
        : t('payslip.notAuthorizedHtml', { email: `<strong>${esc(user?.email || '')}</strong>` })
    );
  }
});
$('backToDashboard').addEventListener('click', () => window.location.href = 'centers.html');

/* ============ DATE / MONEY HELPERS ============ */
const pad2 = (n) => String(n).padStart(2, '0');
function periodFromMonth(monthStr) {
  if (!monthStr) return { from: '', to: '', fromRaw: '', toRaw: '', monthName: '' };
  const [y, m] = monthStr.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const monthName = new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long' });
  return {
    from: `1/${m}/${y}`,
    to: `${last}/${m}/${y}`,
    fromRaw: `${y}-${pad2(m)}-01`,
    toRaw: `${y}-${pad2(m)}-${pad2(last)}`,
    monthName
  };
}
function dmy(iso) { // YYYY-MM-DD -> D/M/YYYY (like the official form)
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  if (!y || !m || !d) return '';
  return `${+d}/${+m}/${+y}`;
}
function isoFromDmy(s) { // D/M/YYYY -> YYYY-MM-DD (for loading older saved payslips)
  if (!s) return '';
  const parts = String(s).split('/');
  if (parts.length !== 3) return '';
  const [d, m, y] = parts.map(Number);
  if (!y || !m || !d) return '';
  return `${y}-${pad2(m)}-${pad2(d)}`;
}
function syncPeriodToMonth() {
  const p = periodFromMonth(val('payMonth'));
  $('periodFrom').value = p.fromRaw;
  $('periodTo').value = p.toRaw;
  updateSlipNamePlaceholder();
  updateBatchScopeLabel();
}
function validatePeriod() {
  const f = $('periodFrom').value, t = $('periodTo').value;
  const bad = !!(f && t && f > t); // ISO strings compare correctly
  $('periodWarning').classList.toggle('hidden', !bad);
  $('periodFrom').classList.toggle('invalid', bad);
  $('periodTo').classList.toggle('invalid', bad);
  return !bad;
}
function formatMoney(n) {
  const num = parseFloat(n);
  if (isNaN(num)) return '';
  return Number.isInteger(num)
    ? num.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ============ FORM NAMING (multiple forms per staff) ============ */
function defaultSlipName(month) {
  const p = periodFromMonth(month);
  if (!p.monthName) return 'Payslip';
  return `${p.monthName} ${String(month).split('-')[0]} Pay`;
}
function updateSlipNamePlaceholder() {
  const inp = $('slipName');
  if (inp) inp.placeholder = t('payslip.placeholderAuto', { name: defaultSlipName(val('payMonth')) });
}
function updateBatchScopeLabel() {
  const m = val('payMonth');
  const sel = $('batchScope');
  if (!sel) return;
  const oMonth = sel.querySelector('option[value="month"]');
  const oAuto = sel.querySelector('option[value="auto"]');
  if (oMonth) oMonth.textContent = m ? t('payslip.batchScopeMonthSelected', { month: m }) : t('payslip.batchScopeMonthDefault');
  if (oAuto) oAuto.textContent = m ? t('payslip.batchScopeAutoSelected', { month: m }) : t('payslip.batchScopeAutoDefault');
}
function newSlipKey(empId, month) {
  // Unique key so one employee + month can hold many named forms.
  // Legacy keys (empId_month) keep working untouched.
  return `${empId}_${month}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/* ============ ROW BUILDERS ============ */
function remRowEl(r = {}) {
  const div = document.createElement('div');
  const isPaidLeave = r.leaveKind === 'paid';
  div.className = 'row-line' + (r.basic ? ' basic' : '') + (isPaidLeave ? ' leave-paid' : '');
  if (r.leaveId) { div.dataset.leaveId = r.leaveId; div.dataset.leaveKind = r.leaveKind; }
  const amountInput = isPaidLeave
    ? `<input type="text" class="r-amount r-amount-text" value="${esc(r.amount ?? '')}" readonly title="${esc(r.amount ?? '')}">`
    : `<input type="number" class="r-amount" value="${esc(r.amount ?? '')}" min="0" step="any" placeholder="MOP$">`;
  div.innerHTML =
    `<input type="text" class="r-label" value="${esc(r.label || '')}" placeholder="${esc(t('payslip.placeholderRemItem'))}" ${r.basic || r.leaveId ? 'readonly' : ''}>` +
    amountInput +
    `<button type="button" class="del-row danger" ${r.basic || r.leaveId ? 'style="visibility:hidden"' : ''}>✕</button>`;
  return div;
}
function dedRowEl(r = {}) {
  const div = document.createElement('div');
  const isLeave = r.leaveKind === 'unpaid';
  div.className = 'row-line' + (isLeave ? ' leave-unpaid' : '');
  if (r.leaveId) { div.dataset.leaveId = r.leaveId; div.dataset.leaveKind = r.leaveKind; }
  div.innerHTML =
    `<input type="text" class="r-label" value="${esc(r.label || '')}" placeholder="${esc(t('payslip.placeholderDedItem'))}" ${isLeave ? 'readonly' : ''}>` +
    `<input type="number" class="r-amount" value="${esc(r.amount ?? '')}" min="0" step="any" placeholder="MOP$">` +
    `<button type="button" class="del-row danger" ${isLeave ? 'style="visibility:hidden"' : ''}>✕</button>`;
  return div;
}
function collectRows(containerId) {
  return [...$(containerId).querySelectorAll('.row-line')].map(div => ({
    basic: div.classList.contains('basic'),
    leaveId: div.dataset.leaveId || '',
    leaveKind: div.dataset.leaveKind || '',
    label: div.querySelector('.r-label').value.trim(),
    amount: div.querySelector('.r-amount').value
  }));
}
function sumRows(rows) {
  return rows.reduce((t, r) => t + (parseFloat(r.amount) || 0), 0);
}

/* ============ COLLECT FULL STATE FROM FORM ============ */
function collectState() {
  const monthPeriod = periodFromMonth(val('payMonth'));
  const fromRaw = $('periodFrom').value;
  const toRaw = $('periodTo').value;
  return {
    employer: { name: val('employerName'), contact: val('employerContact'), address: val('employerAddress') },
    worker: {
      name: val('workerName'),
      position: val('workerPosition'),
      ssfNo: val('ssfNo'),
      taxpayerNo: val('taxpayerNo')
    },
    period: {
      from: dmy(fromRaw),
      to: dmy(toRaw),
      fromRaw,
      toRaw,
      monthName: monthPeriod.monthName
    },
    remuneration: collectRows('remRows'),
    deductions: collectRows('dedRows')
  };
}

/* ============ PAYSLIP HTML (preview, Word & print) ============ */
// paper: 'a4' (default) or 'a5' — A5 scales fonts, padding and
// underline widths down so the official layout fits a half page.
function buildPayslipHTML(s, paper = 'a4') {
  const A5 = String(paper).toLowerCase() === 'a5';
  const emp = s.employer || {}, w = s.worker || {}, p = s.period || {};
  const fs = A5 ? '10pt' : '13pt';
  const pad = A5 ? '3px 7px' : '6px 10px';
  const gap = A5 ? '10px' : '16px';
  const ulScale = A5 ? 0.66 : 1;
  const B = `border:1px solid #000;padding:${pad};font-size:${fs};`;
  const G = B + 'font-weight:bold;background:#DFDFDF;text-align:center;vertical-align:middle;';
  const H = B + 'font-weight:bold;text-align:center;';
  const ul = (v, min = 110) => `<span style="display:inline-block;min-width:${Math.round(min * ulScale)}px;border-bottom:1px solid #000;text-align:center;padding:0 ${A5 ? 5 : 8}px;">${esc(v)}</span>`;
  const T = `<table cellspacing="0" style="width:100%;border-collapse:collapse;font-family:'Times New Roman',Times,serif;margin-bottom:${gap};">`;
  const rem = [...(s.remuneration || [])]; while (rem.length < 3) rem.push({ label: '', amount: '' });
  const ded = [...(s.deductions || [])];   while (ded.length < 3) ded.push({ label: '', amount: '' });
  const remTotal = sumRows(rem), dedTotal = sumRows(ded);
  const net = remTotal - dedTotal;
  const lineHtml = (r, i) => {
    const amtStr = String(r.amount ?? '').trim();
    const has = r.label || amtStr !== '';
    const amtHtml = amtStr === '' ? '' : (isNaN(Number(amtStr))
      ? `<span style="font-size:${A5 ? '8.5pt' : '11pt'};font-style:italic;">${esc(amtStr)}</span>`
      : formatMoney(amtStr));
    return `<tr><td style="${B}">${has ? `(${i + 1}) ${esc(r.label)}` : ''}</td><td style="${B}width:26%;">${amtHtml}</td></tr>`;
  };
  const remHtml = rem.map(lineHtml).join('');
  const dedHtml = ded.map(lineHtml).join('');
  const totalStyle = `text-align:center;font-family:'Times New Roman',serif;font-size:${fs};font-weight:bold;margin:${A5 ? '-4px 0 10px' : '-6px 0 16px'};`;
  return `
<h2 style="text-align:center;font-family:'Times New Roman',Times,serif;font-size:${A5 ? '14pt' : '17pt'};font-weight:bold;letter-spacing:1px;margin:0 0 ${A5 ? '12px' : '20px'};">PAY SLIP</h2>
${T}
  <tr>
    <td rowspan="2" style="${G}width:23%;">Employer's Information</td>
    <td style="${B}width:42%;">Name: ${esc(emp.name)}</td>
    <td style="${B}">Contact No.: ${esc(emp.contact)}</td>
  </tr>
  <tr><td colspan="2" style="${B}">Office Address: ${esc(emp.address)}</td></tr>
  <tr>
    <td rowspan="3" style="${G}">Employee's Information</td>
    <td style="${B}">Name: ${esc(w.name)}</td>
    <td style="${B}">Position: ${esc(w.position)}</td>
  </tr>
  <tr><td colspan="2" style="${B}">Social Security Fund Beneficiary No.: ${ul(w.ssfNo, 220)}</td></tr>
  <tr><td colspan="2" style="${B}">Taxpayer No.: ${ul(w.taxpayerNo, 220)}</td></tr>
  <tr>
    <td style="${G}">Period Corresponding to Remuneration Received</td>
    <td colspan="2" style="${B}height:${A5 ? '40px' : '58px'};">From ${ul(p.from, 100)} (Day/Month/Year) to ${ul(p.to, 100)} (Day/Month/Year)</td>
  </tr>
</table>
${T}
  <tr><td rowspan="${rem.length + 1}" style="${G}width:23%;">Remuneration</td><td style="${H}">Item</td><td style="${H}width:26%;">Amount(MOP$)</td></tr>
${remHtml}
</table>
<div style="${totalStyle}">Total Remunerations: ${formatMoney(remTotal) || '0'}</div>
${T}
  <tr><td rowspan="${ded.length + 1}" style="${G}width:23%;">Deduction</td><td style="${H}">Item</td><td style="${H}width:26%;">Amount(MOP$)</td></tr>
${dedHtml}
</table>
<div style="${totalStyle}">Total Deductions: ${formatMoney(dedTotal) || '0'}</div>
${T}
  <tr><td style="${H}background:#A6A6A6;width:33%;">Gross Income</td><td style="${H}background:#A6A6A6;width:34%;">Total Deductions</td><td style="${H}background:#A6A6A6;">Net Income</td></tr>
  <tr><td style="${B}">${formatMoney(remTotal) || '0'}</td><td style="${B}">${formatMoney(dedTotal) || '0'}</td><td style="${B}">${formatMoney(net) || '0'}</td></tr>
</table>`;
}

/* ============ WORD EXPORT (A4 / A5) ============ */
function wordDocHTML(bodyInner, title, paper = 'a4') {
  const A5 = String(paper).toLowerCase() === 'a5';
  // A4: 210×297mm = 595.3×841.9pt · A5: 148×210mm = 419.55×595.3pt
  const pageSize = A5 ? '419.55pt 595.3pt' : '595.3pt 841.9pt';
  const margin = A5 ? '1.1cm' : '1.8cm';
  return `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(title)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
@page WordSection1 { size:${pageSize}; margin:${margin} ${margin} ${margin} ${margin}; mso-page-orientation:portrait; }
div.WordSection1 { page:WordSection1; }
body { font-family:"Times New Roman",Times,serif; }
table { border-collapse:collapse; }
</style></head>
<body><div class="WordSection1">${bodyInner}</div></body></html>`;
}
function downloadDoc(html, filename) {
  const blob = new Blob(['\ufeff' + html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ============ AUTO-FILL FROM EMPLOYEE RECORD ============ */
function wageFor(empId) {
  const e = employees[empId] || {};
  return e.basicSalary ?? localStorage.getItem(`payslip_wage_${empId}`) ?? localStorage.getItem('payslip_wage_last') ?? '';
}

/* ============ AUTO LEAVE ROWS (paid AL/SL · unpaid) ============ */
const LEAVE_NAMES = { annual: 'Annual Leave', sick: 'Sick Leave', unpaid: 'Unpaid Leave', pt: 'Time Off', extra: 'Extra Leave' };
const PAID_LEAVE_NOTE = 'Included in basic wage';
const isoOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function leavesInPeriod(empId, fromISO, toISO) {
  if (!empId || !fromISO || !toISO || fromISO > toISO) return [];
  return Object.entries(leaves || {}).map(([id, l]) => ({ id, ...(l || {}) }))
    .filter(l => l.empId === empId && l.status === 'approved' && l.dateFrom && l.dateTo && l.dateFrom <= toISO && l.dateTo >= fromISO)
    .sort((a, b) => String(a.dateFrom).localeCompare(String(b.dateFrom)) || String(a.timeFrom || '').localeCompare(String(b.timeFrom || '')));
}
function leaveItemLabel(l, fromISO, toISO) {
  const name = LEAVE_NAMES[l.type] || l.typeLabel || 'Leave';
  const paidTag = l.type === 'unpaid' ? '' : ' (paid)';
  const f = l.dateFrom < fromISO ? fromISO : l.dateFrom;
  const t = l.dateTo > toISO ? toISO : l.dateTo;
  if (l.durationType === 'hours') {
    const times = (l.timeFrom && l.timeTo) ? `${l.timeFrom}–${l.timeTo}` : '';
    const hrs = Number(l.amount) > 0 ? `(${l.amount} hr${Number(l.amount) === 1 ? '' : 's'})` : '';
    return `${name}${paidTag}: ${dmy(f)}${times}${hrs}`;
  }
  const excluded = new Set(String(l.restDaysExcluded || '').split(',').map(s => s.trim()).filter(Boolean));
  let days = 0;
  const d = new Date(f + 'T00:00:00'), end = new Date(t + 'T00:00:00');
  while (d <= end) { if (!excluded.has(isoOf(d))) days++; d.setDate(d.getDate() + 1); }
  const range = f === t ? dmy(f) : `${dmy(f)} – ${dmy(t)}`;
  return `${name}${paidTag}: ${range} (${days} day${days === 1 ? '' : 's'})`;
}
function autoLeaveSignature() {
  const grab = (box, kind) => [...$(box).querySelectorAll(`.row-line[data-leave-kind="${kind}"]`)]
    .map(d => [d.dataset.leaveId, d.querySelector('.r-label').value]);
  return JSON.stringify([grab('remRows', 'paid'), grab('dedRows', 'unpaid')]);
}
function clearAutoLeaveRows() {
  ['remRows', 'dedRows'].forEach(id => $(id).querySelectorAll('.row-line[data-leave-id]').forEach(d => d.remove()));
}
function syncLeaveRows() {
  const empId = $('empSelect')?.value || '';
  const emp = employees[empId];
  const fromISO = $('periodFrom').value, toISO = $('periodTo').value;
  const fullTime = !!emp && !String(emp.terms || '').toLowerCase().includes('part');
  const list = leavesInPeriod(empId, fromISO, toISO);
  const paidRows = (fullTime ? list.filter(l => l.type === 'annual' || l.type === 'sick') : [])
    .map(l => ({ leaveId: l.id, leaveKind: 'paid', label: leaveItemLabel(l, fromISO, toISO), amount: PAID_LEAVE_NOTE }));
  const unpaidRows = list.filter(l => l.type === 'unpaid')
    .map(l => ({ leaveId: l.id, leaveKind: 'unpaid', label: leaveItemLabel(l, fromISO, toISO), amount: '' }));
  const wantSig = JSON.stringify([paidRows.map(r => [r.leaveId, r.label]), unpaidRows.map(r => [r.leaveId, r.label])]);
  if (wantSig === autoLeaveSignature()) return false; // nothing changed — keep focus & typed amounts
  const prevAmounts = {};
  $('dedRows').querySelectorAll('.row-line[data-leave-kind="unpaid"]').forEach(d => { prevAmounts[d.dataset.leaveId] = d.querySelector('.r-amount').value; });
  clearAutoLeaveRows();
  const remBox = $('remRows');
  let anchor = remBox.querySelector('.row-line.basic');
  paidRows.forEach(r => { const el = remRowEl(r); if (anchor) { anchor.after(el); anchor = el; } else remBox.prepend(el); });
  const dedBox = $('dedRows');
  unpaidRows.slice().reverse().forEach(r => dedBox.prepend(dedRowEl({ ...r, amount: prevAmounts[r.leaveId] ?? '' })));
  renderPreview();
  return true;
}
function injectLeaveHints() {
  const remCard = $('remRows')?.closest('.card');
  if (remCard && !remCard.querySelector('.leave-hint')) {
    const p = document.createElement('p'); p.className = 'hint leave-hint';
    p.textContent = t('payslip.remLeaveHint');
    remCard.appendChild(p);
  }
  const dedCard = $('dedRows')?.closest('.card');
  if (dedCard && !dedCard.querySelector('.leave-hint')) {
    const p = document.createElement('p'); p.className = 'hint leave-hint';
    p.textContent = t('payslip.dedLeaveHint');
    dedCard.appendChild(p);
  }
}

function stateForEmployee(empId, month) {
  const e = employees[empId] || {};
  const c = e.contract || {};
  const center = EMPLOYER_CENTERS[(c.employerName || '').trim()] || {};
  const period = periodFromMonth(month);
  const fullTime = !String(e.terms || '').toLowerCase().includes('part');
  const lv = leavesInPeriod(empId, period.fromRaw, period.toRaw);
  const paidLeaveRows = (fullTime ? lv.filter(l => l.type === 'annual' || l.type === 'sick') : [])
    .map(l => ({ leaveId: l.id, leaveKind: 'paid', label: leaveItemLabel(l, period.fromRaw, period.toRaw), amount: PAID_LEAVE_NOTE }));
  const unpaidLeaveRows = lv.filter(l => l.type === 'unpaid')
    .map(l => ({ leaveId: l.id, leaveKind: 'unpaid', label: leaveItemLabel(l, period.fromRaw, period.toRaw), amount: '' }));
  return {
    employer: {
      name: (c.employerName || '').trim(),
      contact: pick(c.employerContactNo, center.contact),
      address: pick(c.employerAddress, center.english)
    },
    worker: {
      name: e.englishName || '',
      position: getEmpPositions(e)[0] || DEFAULT_POSITION,
      ssfNo: pick(c.ssfNo, c.ssfBeneficiaryNo, c.socialSecurityNo, c.socialSecurityFundNo,
        e.ssfNo, e.ssfBeneficiaryNo, e.socialSecurityNo, e.socialSecurityFundNo),
      taxpayerNo: pick(c.taxpayerNo, c.taxNo, c.taxId, e.taxpayerNo, e.taxNo, e.taxId)
    },
    period,
    remuneration: [
      { basic: true, label: 'Basic Wage', amount: wageFor(empId) },
      ...paidLeaveRows,
      { label: '', amount: '' }, { label: '', amount: '' }
    ],
    deductions: [
      ...unpaidLeaveRows,
      { label: '', amount: '' }, { label: '', amount: '' }, { label: '', amount: '' }
    ]
  };
}
function applyStateToForm(s, month) {
  if (month) $('payMonth').value = month;
  $('employerName').value = s.employer?.name || '';
  $('employerContact').value = s.employer?.contact || '';
  $('employerAddress').value = s.employer?.address || '';
  $('workerName').value = s.worker?.name || '';
  $('workerPosition').value = s.worker?.position || DEFAULT_POSITION;
  $('ssfNo').value = s.worker?.ssfNo || '';
  $('taxpayerNo').value = s.worker?.taxpayerNo || '';
  // Pay period: prefer raw ISO dates; fall back to parsing D/M/YYYY (older saves), then month defaults
  const p = s.period || {};
  const fb = periodFromMonth(month || val('payMonth'));
  $('periodFrom').value = p.fromRaw || isoFromDmy(p.from) || fb.fromRaw;
  $('periodTo').value = p.toRaw || isoFromDmy(p.to) || fb.toRaw;
  const remBox = $('remRows'); remBox.innerHTML = '';
  (s.remuneration || []).forEach(r => remBox.appendChild(remRowEl(r)));
  if (!remBox.children.length) defaultRemRows();
  const dedBox = $('dedRows'); dedBox.innerHTML = '';
  (s.deductions || []).forEach(r => dedBox.appendChild(dedRowEl(r)));
  if (!dedBox.children.length) defaultDedRows();
  updateBasicLabel();
  updateSlipNamePlaceholder();
  updateBatchScopeLabel();
  renderPreview();
}
function fillFromEmployee(empId) {
  applyStateToForm(stateForEmployee(empId, val('payMonth')), null);
}

/* ============ LIVE PREVIEW ============ */
function updateBasicLabel() {
  const basic = $('remRows').querySelector('.row-line.basic .r-label');
  if (basic) basic.value = 'Basic Wage';
}
function renderPreview() {
  validatePeriod();
  const s = collectState();
  $('totalRem').textContent = formatMoney(sumRows(s.remuneration)) || '0';
  $('totalDed').textContent = formatMoney(sumRows(s.deductions)) || '0';
  $('netTotal').textContent = formatMoney(sumRows(s.remuneration) - sumRows(s.deductions)) || '0';
  $('payslipPreview').innerHTML = buildPayslipHTML(s, 'a4');
}

/* ============ DEFAULTS / RESET ============ */
function defaultRemRows() {
  const box = $('remRows'); box.innerHTML = '';
  box.appendChild(remRowEl({ basic: true, label: '', amount: '' }));
  box.appendChild(remRowEl()); box.appendChild(remRowEl());
  updateBasicLabel();
}
function defaultDedRows() {
  const box = $('dedRows'); box.innerHTML = '';
  box.appendChild(dedRowEl()); box.appendChild(dedRowEl()); box.appendChild(dedRowEl());
}
function defaultMonth() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1); // payroll runs after month end
  $('payMonth').value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  syncPeriodToMonth();
}
function hasContent() {
  if (val('workerName') || val('ssfNo') || val('taxpayerNo') || val('employerName') || val('slipName')) return true;
  const mp = periodFromMonth(val('payMonth'));
  if ($('periodFrom').value !== mp.fromRaw || $('periodTo').value !== mp.toRaw) return true;
  return [...collectRows('remRows'), ...collectRows('dedRows')]
    .some(r => r.leaveId
      ? (r.leaveKind === 'unpaid' && String(r.amount).trim() !== '')
      : (String(r.amount).trim() !== '' || (!r.basic && r.label)));
}
function resetForm() {
  $('empSelect').value = '';
  currentKey = null;
  currentSavedAt = null;
  $('slipName').value = '';
  defaultMonth(); // also resets pay period to full month + name placeholder + batch label
  ['employerName', 'employerContact', 'employerAddress', 'workerName', 'ssfNo', 'taxpayerNo']
    .forEach(id => $(id).value = '');
  $('workerPosition').value = DEFAULT_POSITION;
  defaultRemRows(); defaultDedRows(); renderPreview();
  setSaveStatus('idle', t('payslip.statusNotSaved'));
}

/* ============ SAVE / LOAD / DELETE (Firebase /payslips) ============ */
// Multiple named forms per employee + month:
//  - Save        → updates the loaded / last-saved form, or creates a new one
//  - Save as New → always stores an extra named copy (auto-numbers on name clash)
async function savePayslip(asNew = false) {
  if (isSaving) return;
  const month = val('payMonth');
  if (!month) { toast(t('payslip.toastSelectMonthFirst'), 'warn'); $('payMonth').focus(); return; }
  if (!validatePeriod()) { toast(t('payslip.toastInvalidPeriod'), 'warn'); $('periodFrom').focus(); return; }
  const empId = $('empSelect').value || 'manual';
  const who = val('workerName') || employees[empId]?.englishName || t('payslip.manualLabel');
  let name = val('slipName') || defaultSlipName(month);
  const nameKey = (p) => ((p.name || '').trim() || defaultSlipName(p.month)).toLowerCase();

  let key;
  let updating = false;
  const cur = currentKey ? payslips[currentKey] : null;
  if (!asNew && cur && (cur.empId || 'manual') === empId && cur.month === month) {
    key = currentKey; // update the form that is loaded / was last saved
    updating = true;
  } else {
    const clash = Object.entries(payslips || {}).find(([, p]) =>
      (p.empId || 'manual') === empId && p.month === month && nameKey(p) === name.toLowerCase());
    if (clash && !asNew) {
      if (!confirm(t('payslip.confirmOverwrite', { name, who, month }))) return;
      key = clash[0];
    } else if (clash && asNew) {
      // Keep both forms — pick a free numbered name
      const taken = new Set(Object.values(payslips || {})
        .filter(p => (p.empId || 'manual') === empId && p.month === month)
        .map(p => nameKey(p)));
      const base = name; let n = 2;
      while (taken.has(`${base} (${n})`.toLowerCase())) n++;
      name = `${base} (${n})`;
      $('slipName').value = name;
      key = newSlipKey(empId, month);
    } else {
      key = newSlipKey(empId, month);
    }
  }

  const state = collectState();
  rememberWage();
  const btn = $('savePayslipBtn');
  const btn2 = $('saveAsNewBtn');
  isSaving = true;
  btn.disabled = true; if (btn2) btn2.disabled = true;
  pendingSavedKey = key;
  const newSavedAt = new Date().toISOString();
  const payload = {
    empId: $('empSelect').value || '', month, name, data: state,
    savedBy: auth.currentUser?.email || '', savedAt: newSavedAt
  };
  try {
    if (updating && currentSavedAt) {
      // Optimistic concurrency guard: abort atomically if another user/tab modified this slip since load.
      const expectedSavedAt = currentSavedAt;
      let conflictRecord = null;
      const tx = await runTransaction(ref(db, `payslips/${key}`), (latest) => {
        if (latest && latest.savedAt && latest.savedAt !== expectedSavedAt) {
          conflictRecord = latest;
          return; // abort without overwriting
        }
        return payload;
      });
      if (!tx.committed) {
        const otherWho = conflictRecord?.savedBy || t('common.unknown');
        const otherTime = conflictRecord?.savedAt
          ? new Date(conflictRecord.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '';
        if (!confirm(t('payslip.confirmConflictOverwrite', { name, who: otherWho, time: otherTime }))) {
          pendingSavedKey = null;
          return;
        }
        await set(ref(db, `payslips/${key}`), payload);
      }
    } else {
      await set(ref(db, `payslips/${key}`), payload);
    }
    currentKey = key;
    currentSavedAt = newSavedAt;
    setSaveStatus('saved', t('payslip.statusSaved', { name, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }));
    toast(updating ? t('payslip.toastUpdated', { name }) : (asNew ? t('payslip.toastSavedAsNew', { name }) : t('payslip.toastSaved')), 'success');
  } catch (err) {
    console.error(err);
    pendingSavedKey = null;
    toast(t('payslip.toastSaveFailed', { message: err.message }), 'danger');
  } finally {
    isSaving = false;
    btn.disabled = false; if (btn2) btn2.disabled = false;
  }
}
function rememberWage() {
  const basic = $('remRows').querySelector('.row-line.basic .r-amount');
  const empId = $('empSelect').value;
  if (basic && basic.value) {
    if (empId) localStorage.setItem(`payslip_wage_${empId}`, basic.value);
    localStorage.setItem('payslip_wage_last', basic.value);
  }
}
function renderSavedSelect() {
  const sel = $('savedSelect');
  const prev = sel.value;
  const entries = Object.entries(payslips || {});
  const nameOf = (p) => (p.name || '').trim() || defaultSlipName(p.month);
  const whoOf = (p) => employees[p.empId]?.englishName || p.data?.worker?.name || (p.empId ? p.empId : t('payslip.manualEntryGroup'));
  // Group by employee for readability — many named forms per staff member
  const groups = new Map();
  entries.forEach(entry => {
    const g = whoOf(entry[1]);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(entry);
  });
  const sortedGroups = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let html = `<option value="">${esc(t('payslip.selectSavedOption'))}</option>`;
  for (const [g, list] of sortedGroups) {
    list.sort((a, b) =>
      String(b[1].month || '').localeCompare(String(a[1].month || '')) ||
      String(b[1].savedAt || '').localeCompare(String(a[1].savedAt || '')));
    html += `<optgroup label="${esc(g)}">` +
      list.map(([k, p]) => `<option value="${esc(k)}">${esc(nameOf(p))}${p.month ? ' · ' + esc(p.month) : ''}</option>`).join('') +
      '</optgroup>';
  }
  sel.innerHTML = html;
  if (pendingSavedKey && payslips[pendingSavedKey]) { sel.value = pendingSavedKey; pendingSavedKey = null; }
  else if (prev && payslips[prev]) { sel.value = prev; }
  const c = $('savedCount'); if (c) c.textContent = String(entries.length);
}
function loadSaved() {
  const key = $('savedSelect').value;
  if (!key || !payslips[key]) { toast(t('payslip.toastSelectSavedFirst'), 'warn'); return; }
  const rec = payslips[key];
  $('empSelect').value = rec.empId || '';
  applyStateToForm(rec.data || {}, rec.month);
  currentKey = key;
  currentSavedAt = rec.savedAt || null;
  $('slipName').value = rec.name || '';
  updateSlipNamePlaceholder();
  setSaveStatus('saved', t('payslip.statusLoaded', { name: rec.name || defaultSlipName(rec.month) }));
  toast(t('payslip.toastLoaded'), 'success');
}
async function deleteSaved() {
  const key = $('savedSelect').value;
  if (!key || !payslips[key]) { toast(t('payslip.toastSelectSavedFirst'), 'warn'); return; }
  const rec = payslips[key];
  const label = `${rec.name || defaultSlipName(rec.month)} · ${rec.data?.worker?.name || rec.empId || t('payslip.manualLabel')} · ${rec.month}`;
  if (!confirm(t('payslip.confirmDeleteSaved', { label }))) return;
  try {
    await remove(ref(db, `payslips/${key}`));
    if (currentKey === key) { currentKey = null; currentSavedAt = null; }
    toast(t('payslip.toastDeleted'), 'danger', {
      label: t('payslip.undoBtn'),
      fn: async () => {
        try { await set(ref(db, `payslips/${key}`), rec); toast(t('payslip.toastRestored'), 'success'); }
        catch (e) { toast(t('payslip.toastRestoreFailed', { message: e.message }), 'danger'); }
      }
    }, 6000);
  } catch (err) { toast(t('payslip.toastDeleteFailed', { message: err.message }), 'danger'); }
}

/* ============ PAPER-SIZE CHOOSERS (A4 / A5) ============ */
function toggleSizeRow(which, force) {
  const rows = { word: $('wordSizeRow'), print: $('printSizeRow'), batch: $('batchPrintSizeRow') };
  const btns = { word: $('exportWordBtn'), print: $('printBtn'), batch: $('batchPrintBtn') };
  if (!rows[which]) return;
  const open = force !== undefined ? force : !rows[which].classList.contains('open');
  Object.keys(rows).forEach(k => {
    if (!rows[k]) return;
    const want = (k === which) ? open : false; // one chooser open at a time
    rows[k].classList.toggle('open', want);
    rows[k].setAttribute('aria-hidden', String(!want));
    btns[k].setAttribute('aria-expanded', String(want));
    rows[k].querySelectorAll('button').forEach(b => { b.tabIndex = want ? 0 : -1; });
  });
}
function closeSizeRows() { toggleSizeRow('word', false); }

/* ============ EXPORT ACTIONS ============ */
function exportWord(paper = 'a4') {
  const label = String(paper).toUpperCase();
  const month = val('payMonth');
  if (!month) { toast(t('payslip.toastSelectMonthFirst'), 'warn'); return false; }
  if (!validatePeriod()) { toast(t('payslip.toastInvalidPeriod'), 'warn'); return false; }
  rememberWage();
  const s = collectState();
  downloadDoc(
    wordDocHTML(buildPayslipHTML(s, paper), 'Pay Slip', paper),
    `Payslip_${sanitizeFile(s.worker.name) || 'Employee'}_${month}_${label}.doc`
  );
  toast(t('payslip.toastWordDownloaded', { size: label }), 'success');
  return true;
}
function batchExport() {
  const month = val('payMonth');
  if (!month) { toast(t('payslip.toastSelectMonthFirst'), 'warn'); return; }
  const list = Object.entries(employees)
    .sort((a, b) => (a[1].englishName || '').localeCompare(b[1].englishName || ''));
  if (!list.length) { toast(t('payslip.toastNoEmployees'), 'warn'); return; }
  const parts = list.map(([id]) => buildPayslipHTML(stateForEmployee(id, month), 'a4'));
  const joined = parts.join('<p style="page-break-after:always;margin:0;"></p>');
  downloadDoc(wordDocHTML(joined, `Payslips ${month}`, 'a4'), `Payslips_All_Employees_${month}_A4.doc`);
  toast(t('payslip.toastBatchExported', { count: list.length }), 'success');
}
function printPayslip(paper = 'a4') {
  const A5 = String(paper).toLowerCase() === 'a5';
  const label = A5 ? 'A5' : 'A4';
  if (!validatePeriod()) { toast(t('payslip.toastInvalidPeriod'), 'warn'); return false; }
  const s = collectState();
  const w = window.open('', '_blank');
  if (!w) { toast(t('payslip.toastPopupBlocked'), 'warn'); return false; }
  const pageCss = A5 ? '@page{size:A5;margin:10mm;}' : '@page{size:A4;margin:15mm;}';
  w.document.write(`<html><head><meta charset="utf-8"><title>Pay Slip (${label})</title><style>${pageCss}html,body{margin:0;padding:0;}body{font-family:'Times New Roman',Times,serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style></head><body>${buildPayslipHTML(s, paper)}</body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 300);
  toast(t('payslip.toastPrintOpened', { size: label }), 'info');
  return true;
}
/* ---- NEW: batch print ALL payslips, A4 or A5, one slip per page ---- */
function batchPrint(paper = 'a4') {
  const A5 = String(paper).toLowerCase() === 'a5';
  const label = A5 ? 'A5' : 'A4';
  const scope = $('batchScope')?.value || 'month';
  const month = val('payMonth');
  let parts = [], count = 0, scopeLabel = '', toastScopeLabel = '';

  if (scope === 'auto') {
    // Mirrors the Word batch: auto-filled slip for every employee, selected month
    if (!month) { toast(t('payslip.toastSelectMonthFirst'), 'warn'); return false; }
    const list = Object.entries(employees)
      .sort((a, b) => (a[1].englishName || '').localeCompare(b[1].englishName || ''));
    if (!list.length) { toast(t('payslip.toastNoEmployees'), 'warn'); return false; }
    parts = list.map(([id]) => buildPayslipHTML(stateForEmployee(id, month), paper));
    count = list.length;
    scopeLabel = `all employees · ${month}`;
    toastScopeLabel = t('payslip.scopeAllEmployeesMonth', { month });
  } else {
    let entries = Object.entries(payslips || {});
    if (scope === 'month') {
      if (!month) { toast(t('payslip.toastSelectMonthFirst'), 'warn'); return false; }
      entries = entries.filter(([, p]) => p.month === month);
      scopeLabel = `saved forms · ${month}`;
      toastScopeLabel = t('payslip.scopeSavedMonth', { month });
    } else {
      scopeLabel = 'all saved forms';
      toastScopeLabel = t('payslip.scopeAllSaved');
    }
    if (!entries.length) {
      toast(scope === 'month'
        ? t('payslip.toastNoSavedForMonth', { month })
        : t('payslip.toastNoSavedYet'), 'warn');
      return false;
    }
    // Employee name → month → form name, so slips come out grouped per staff member
    entries.sort((a, b) => {
      const wa = (employees[a[1].empId]?.englishName || a[1].data?.worker?.name || '').toLowerCase();
      const wb = (employees[b[1].empId]?.englishName || b[1].data?.worker?.name || '').toLowerCase();
      return wa.localeCompare(wb) ||
        String(a[1].month || '').localeCompare(String(b[1].month || '')) ||
        String(a[1].name || '').localeCompare(String(b[1].name || ''));
    });
    parts = entries.map(([, p]) => buildPayslipHTML(p.data || {}, paper));
    count = entries.length;
  }

  const w = window.open('', '_blank');
  if (!w) { toast(t('payslip.toastPopupBlocked'), 'warn'); return false; }
  const pageCss = A5 ? '@page{size:A5;margin:10mm;}' : '@page{size:A4;margin:15mm;}';
  const joined = parts.join('<div style="page-break-after:always;break-after:page;height:0;margin:0;"></div>');
  w.document.write(`<html><head><meta charset="utf-8"><title>Payslips — ${esc(scopeLabel)} (${label})</title><style>${pageCss}html,body{margin:0;padding:0;}body{font-family:'Times New Roman',Times,serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style></head><body>${joined}</body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 400);
  toast(count === 1
    ? t('payslip.toastBatchPrintOpenedOne', { count, size: label, scope: toastScopeLabel })
    : t('payslip.toastBatchPrintOpenedMany', { count, size: label, scope: toastScopeLabel }), 'info', null, 6000);
  return true;
}

/* ============ INIT ============ */
function initApp() {
  if (initialized) return; initialized = true;
  $('employerList').innerHTML = Object.keys(EMPLOYER_CENTERS).map(n => `<option value="${esc(n)}">`).join('');
  defaultMonth(); // sets month + full-month pay period + name placeholder + batch label
  defaultRemRows();
  defaultDedRows();
  renderPreview();
  setSaveStatus('idle', t('payslip.statusNotSaved'));
  injectLeaveHints();

  const renderEmployeeSelect = () => {
    const sel = $('empSelect'); const prev = sel.value;
    const labelOf = (id, e) => {
      const pref = String(e.displayName || '').trim();
      const legal = String(e.englishName || '').trim();
      if (pref && legal && pref !== legal) return `${pref} (${legal})`;
      return pref || legal || id;
    };
    const entries = Object.entries(employees)
      .sort((a, b) => labelOf(a[0], a[1]).localeCompare(labelOf(b[0], b[1])));
    sel.innerHTML = `<option value="">${esc(t('payslip.manualEntry'))}</option>` +
      entries.map(([id, e]) => `<option value="${esc(id)}">${esc(labelOf(id, e))}</option>`).join('');
    if (prev && employees[prev]) sel.value = prev;
  };
  if (Object.keys(employees).length) renderEmployeeSelect();

  // Live data
  onValue(ref(db, 'employees'), (snap) => {
    employees = snap.val() || {};
    renderEmployeeSelect();
    syncLeaveRows();
    renderSavedSelect(); // refresh employee group labels once names arrive
  }, (err) => console.error('employees listener:', err));
  onValue(ref(db, 'payslips'), (snap) => { payslips = snap.val() || {}; renderSavedSelect(); },
    (err) => console.error('payslips listener:', err));
  onValue(ref(db, 'leaves'), (snap) => { leaves = snap.val() || {}; if (syncLeaveRows()) markDirty(); },
    (err) => console.error('leaves listener:', err));

  // Listeners
  $('empSelect').addEventListener('change', (e) => {
    if (e.target.value) { fillFromEmployee(e.target.value); }
    else { clearAutoLeaveRows(); renderPreview(); }
    updateSlipNamePlaceholder();
    markDirty();
  });
  $('payMonth').addEventListener('change', () => { syncPeriodToMonth(); updateBasicLabel(); syncLeaveRows(); renderPreview(); markDirty(); });
  $('periodResetBtn').addEventListener('click', () => { syncPeriodToMonth(); syncLeaveRows(); renderPreview(); markDirty(); });
  ['periodFrom', 'periodTo'].forEach(id => $(id).addEventListener('change', () => { if (syncLeaveRows()) markDirty(); }));
  $('employerName').addEventListener('change', (e) => {
    const c = EMPLOYER_CENTERS[e.target.value.trim()];
    if (c) { $('employerContact').value = c.contact; $('employerAddress').value = c.english; renderPreview(); }
    markDirty();
  });
  $('addRemBtn').addEventListener('click', () => { $('remRows').appendChild(remRowEl()); renderPreview(); markDirty(); });
  $('addDedBtn').addEventListener('click', () => { $('dedRows').appendChild(dedRowEl()); renderPreview(); markDirty(); });
  $('mainContent').addEventListener('click', (e) => {
    if (e.target.classList.contains('del-row')) { e.target.closest('.row-line').remove(); renderPreview(); markDirty(); }
  });
  $('mainContent').addEventListener('input', () => { renderPreview(); markDirty(); });

  // Export Word: main button reveals A4 / A5 choices underneath
  $('exportWordBtn').addEventListener('click', () => toggleSizeRow('word'));
  $('wordSizeRow').addEventListener('click', (e) => {
    const b = e.target.closest('.size-btn');
    if (!b) return;
    if (exportWord(b.dataset.size)) toggleSizeRow('word', false);
  });

  // Print / PDF: same A4 / A5 choices
  $('printBtn').addEventListener('click', () => toggleSizeRow('print'));
  $('printSizeRow').addEventListener('click', (e) => {
    const b = e.target.closest('.size-btn');
    if (!b) return;
    if (printPayslip(b.dataset.size)) toggleSizeRow('print', false);
  });

  // Batch print ALL payslips: same A4 / A5 choices, scope from the select
  $('batchPrintBtn').addEventListener('click', () => toggleSizeRow('batch'));
  $('batchPrintSizeRow').addEventListener('click', (e) => {
    const b = e.target.closest('.size-btn');
    if (!b) return;
    if (batchPrint(b.dataset.size)) toggleSizeRow('batch', false);
  });

  closeSizeRows(); // normalize initial closed state (aria + tabindex)
  $('batchExportBtn').addEventListener('click', batchExport);
  $('resetBtn').addEventListener('click', () => {
    if (hasContent() && !confirm(t('payslip.confirmReset'))) return;
    resetForm();
    toast(t('payslip.toastFormReset'), 'info');
  });
  $('savePayslipBtn').addEventListener('click', () => savePayslip());
  $('saveAsNewBtn').addEventListener('click', () => savePayslip(true));
  $('loadSavedBtn').addEventListener('click', loadSaved);
  $('deleteSavedBtn').addEventListener('click', deleteSaved);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (initialized) savePayslip();
    }
    if (e.key === 'Escape') closeSizeRows();
  });
}