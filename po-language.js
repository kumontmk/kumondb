// po-language.js
// Shared PO language helpers: Mandarin / Cantonese / English (multi-select).
// Additive only — injects its own scoped styles, touches no existing rules.

export const PO_LANGUAGES = ['Mandarin', 'Cantonese', 'English'];

const LANG_META = {
    Mandarin:  { en: 'Mandarin',  zh: '國語',   short: 'Mand', cls: 'lang-Mandarin'  },
    Cantonese: { en: 'Cantonese', zh: '廣東話', short: 'Cant', cls: 'lang-Cantonese' },
    English:   { en: 'English',   zh: '英語',   short: 'Eng',  cls: 'lang-English'   }
};

function isZh() {
    return String(document.documentElement.lang || '').toLowerCase().startsWith('zh');
}

// Accepts array, Firebase object, or comma string. Returns a clean, ordered array.
export function normalizePoLanguages(value) {
    let list = [];
    if (Array.isArray(value)) list = value;
    else if (value && typeof value === 'object') list = Object.values(value);
    else if (typeof value === 'string') list = value.split(',');
    const set = new Set(list.map(v => String(v || '').trim()).filter(v => PO_LANGUAGES.includes(v)));
    return PO_LANGUAGES.filter(l => set.has(l));
}

export function poLangsEqual(a, b) {
    const A = normalizePoLanguages(a);
    const B = normalizePoLanguages(b);
    return A.length === B.length && A.every((x, i) => x === B[i]);
}

export function poLangLabel(lang) {
    const m = LANG_META[lang];
    if (!m) return lang;
    return isZh() ? m.zh : m.en;
}

export function poLangTitle() {
    return isZh() ? 'PO 語言' : 'PO Language';
}

export function poLangRequiredMsg() {
    return isZh()
        ? '⚠️ 請至少選擇一種 PO 語言（國語／廣東話／英語）。'
        : '⚠️ Please select at least one PO language (Mandarin / Cantonese / English).';
}

export function poLangNotSetLabel() {
    return isZh() ? '未設定' : 'not set';
}

// Tag pills for display (dashboard PO popup, PO page column).
export function poLangTagsHtml(langs) {
    const list = normalizePoLanguages(langs);
    if (!list.length) return `<span class="po-lang-notset">${poLangNotSetLabel()}</span>`;
    return list.map(l => `<span class="po-lang-tag ${LANG_META[l].cls}">${poLangLabel(l)}</span>`).join('');
}

// Calendar day hover tooltip: "PO languages: 2 Mandarin · 1 Cantonese"
export function poLangDayTooltip(entries) {
    const counts = { Mandarin: 0, Cantonese: 0, English: 0 };
    (entries || []).forEach(e => {
        normalizePoLanguages(e && e.poLanguages).forEach(l => { counts[l]++; });
    });
    const parts = PO_LANGUAGES.filter(l => counts[l] > 0).map(l => `${counts[l]} ${poLangLabel(l)}`);
    if (!parts.length) return '';
    return (isZh() ? '語言：' : 'PO languages: ') + parts.join(' · ');
}

// Weekly DT & PO report suffix: " (Mand & Eng)" — unambiguous next to subject codes.
export function poLangReportSuffix(entry) {
    const list = normalizePoLanguages(entry && entry.poLanguages);
    if (!list.length) return '';
    return ` (${list.map(l => LANG_META[l].short).join(' & ')})`;
}

// ---------- scoped styles (injected once) ----------
const PO_LANG_CSS = `
.po-lang-field { display: flex; flex-direction: column; gap: 0.35rem; margin: 0 0 0.8rem; flex: 1 1 200px; min-width: 180px; }
.po-lang-field.po-lang-collapsible { display: none; }
.po-lang-field.po-lang-collapsible.visible { display: flex; animation: poLangFade 0.25s ease; }
@keyframes poLangFade { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.po-lang-label { font-size: 0.8rem; font-weight: 600; color: var(--text-light, #666); margin: 0; }
.po-lang-label .po-lang-req { color: #dc2626; font-weight: 700; font-size: inherit; margin-left: 0.15rem; }
.po-lang-group { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.po-lang-opt { display: inline-flex; align-items: center; gap: 0.45rem; background: #fff; border: 2px solid #e2e8f0; border-radius: 8px; padding: 0.45rem 0.8rem; cursor: pointer; font-size: 0.88rem; font-weight: 500; color: var(--text, #333); transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease; user-select: none; }
.po-lang-opt:hover { border-color: #94a3b8; }
.po-lang-opt input[type="checkbox"] { width: 16px; height: 16px; margin: 0; padding: 0; flex: 0 0 auto; cursor: pointer; }
.po-lang-opt.lang-Mandarin input { accent-color: #1e40af; }
.po-lang-opt.lang-Cantonese input { accent-color: #047857; }
.po-lang-opt.lang-English input { accent-color: #b45309; }
.po-lang-opt.checked.lang-Mandarin { background: #e0ecff; border-color: #1e40af; color: #1e40af; font-weight: 600; }
.po-lang-opt.checked.lang-Cantonese { background: #d1fae5; border-color: #047857; color: #047857; font-weight: 600; }
.po-lang-opt.checked.lang-English { background: #fef3c7; border-color: #b45309; color: #b45309; font-weight: 600; }
.po-lang-hint { font-size: 0.74rem; font-weight: 600; color: #b45309; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 6px; padding: 0.2rem 0.55rem; display: inline-block; align-self: flex-start; }
.po-lang-hint[hidden] { display: none; }
.po-lang-tags { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.po-lang-tag { display: inline-block; border-radius: 6px; padding: 0.1rem 0.5rem; font-size: 0.72rem; font-weight: 700; border: 1px solid transparent; margin: 0.1rem 0.15rem 0.1rem 0; white-space: nowrap; }
.po-lang-tag.lang-Mandarin { background: #e0ecff; color: #1e40af; border-color: #bfdbfe; }
.po-lang-tag.lang-Cantonese { background: #d1fae5; color: #047857; border-color: #a7f3d0; }
.po-lang-tag.lang-English { background: #fef3c7; color: #b45309; border-color: #fde68a; }
.po-lang-notset { display: inline-block; background: #fff7ed; color: #b45309; border: 1px dashed #fdba74; border-radius: 6px; padding: 0.1rem 0.5rem; font-size: 0.72rem; font-weight: 700; white-space: nowrap; }
.po-lang-cell { white-space: normal; min-width: 120px; }
.po-lang-detail { margin-top: 0.5rem; }
`;

export function ensurePoLangStyles() {
    if (document.getElementById('poLangStyles')) return;
    const style = document.createElement('style');
    style.id = 'poLangStyles';
    style.textContent = PO_LANG_CSS;
    document.head.appendChild(style);
}

// ---------- checkbox field ----------
function resolveEl(target) {
    return typeof target === 'string' ? document.getElementById(target) : target;
}

function renderPoLangGroup(group, selected) {
    const sel = new Set(normalizePoLanguages(selected));
    group.innerHTML = PO_LANGUAGES.map(l =>
        `<label class="po-lang-opt ${LANG_META[l].cls}${sel.has(l) ? ' checked' : ''}"><input type="checkbox" class="po-lang-cb" value="${l}"${sel.has(l) ? ' checked' : ''}> ${poLangLabel(l)}</label>`
    ).join('');
}

export function updatePoLangHint(field) {
    if (!field) return;
    const hint = field.querySelector('.po-lang-hint');
    if (!hint) return;
    const anyChecked = field.querySelectorAll('.po-lang-cb:checked').length > 0;
    const styleHidden = field.style.display === 'none';
    const collapsed = field.classList.contains('po-lang-collapsible') && !field.classList.contains('visible');
    hint.textContent = isZh() ? '未設定（舊記錄可留空）' : 'Not set yet (older records may stay blank)';
    hint.hidden = anyChecked || styleHidden || collapsed;
}

function syncPoLangGroupUI(field) {
    field.querySelectorAll('.po-lang-opt').forEach(lbl => {
        const cb = lbl.querySelector('input');
        lbl.classList.toggle('checked', !!(cb && cb.checked));
    });
    updatePoLangHint(field);
}

// Creates the field once (idempotent) and inserts it before/after the anchor element.
export function ensurePoLangField({ fieldId, groupId, anchor, place = 'before', collapsible = false }) {
    const existing = document.getElementById(fieldId);
    if (existing) return existing;
    if (!anchor || !anchor.parentNode) return null;
    const field = document.createElement('div');
    field.id = fieldId;
    field.className = 'po-lang-field' + (collapsible ? ' po-lang-collapsible' : '');
    field.innerHTML =
        `<label class="po-lang-label">${poLangTitle()}<span class="po-lang-req">*</span></label>` +
        `<div class="po-lang-group" id="${groupId}"></div>` +
        `<div class="po-lang-hint" hidden></div>`;
    anchor.parentNode.insertBefore(field, place === 'after' ? anchor.nextSibling : anchor);
    const group = field.querySelector('.po-lang-group');
    group.addEventListener('change', () => syncPoLangGroupUI(field));
    renderPoLangGroup(group, []);
    return field;
}

export function readPoLangs(target) {
    const el = resolveEl(target);
    if (!el) return [];
    const checked = Array.from(el.querySelectorAll('.po-lang-cb:checked')).map(cb => cb.value);
    return PO_LANGUAGES.filter(l => checked.includes(l));
}

export function applyPoLangs(target, langs) {
    const el = resolveEl(target);
    if (!el) return;
    const group = el.classList.contains('po-lang-group') ? el : el.querySelector('.po-lang-group');
    if (!group) return;
    renderPoLangGroup(group, langs);
    updatePoLangHint(el.closest('.po-lang-field') || el);
}