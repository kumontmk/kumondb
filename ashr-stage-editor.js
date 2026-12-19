// ashr-stage-editor.js — 🎛 Stage Layout Editor
// Injects an "Edit Stage Layout" button under the live preview and a
// full editor modal. Changes preview live INSIDE the modal only;
// nothing reaches the presenter preview or audience display until Save.
// Cancel / ✕ / Esc / overlay-click discard the working copy.

import {
  mountStage,
  STAGE_LAYOUT_DEFAULTS,
  LAYOUT_LIMITS,
  ALIGN_VALUES,
  normalizeLayout
} from './ashr-stage.js';
import { t as tCore } from './ashr-i18n.js';

const t = (key, fallbackOrOpts, maybeOpts) => {
  if (fallbackOrOpts && typeof fallbackOrOpts === 'object') {
    const v = tCore(key, fallbackOrOpts);
    return (v && v !== key) ? v : key;
  }
  const v = maybeOpts ? tCore(key, maybeOpts) : tCore(key);
  return (v && v !== key) ? v : (fallbackOrOpts ?? key);
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const clone = o => JSON.parse(JSON.stringify(o));
const sig = o => JSON.stringify(normalizeLayout(o));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = v => Math.round(v * 10) / 10;

const ASPECTS = ['4:3', '16:9', '16:10', '21:9', '32:9'];

// Alignment glyphs (left / center / right rule icons)
const ALIGN_ICONS = {
  left:   '<svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true"><path d="M0 1h14M0 5h9M0 9h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  center: '<svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true"><path d="M0 1h14M2.5 5h9M1 9h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  right:  '<svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true"><path d="M0 1h14M5 5h9M2 9h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>'
};

// --------------------------------------------
// Control schema (i18n keys per group/field)
// --------------------------------------------
const ALIGN_LABEL_KEYS = {
  left: 'stageEditor.alignLeft',
  center: 'stageEditor.alignCenter',
  right: 'stageEditor.alignRight'
};

const GROUPS = [
  {
    key: 'block', icon: '🧱', titleKey: 'stageEditor.grpBlock', titleFb: 'Content Block',
    noteKey: 'stageEditor.grpBlockNote', noteFb: 'Moves and resizes everything together · Align places the column in the stage',
    sel: '.st-block',
    fields: [
      { k: 'x', labelKey: 'stageEditor.fieldMoveX', labelFb: 'Move X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldMoveY', labelFb: 'Move Y', step: 0.5 },
      { k: 'w', labelKey: 'stageEditor.fieldWidth', labelFb: 'Width', step: 1 },
      { k: 'align', labelKey: 'stageEditor.fieldAlign', labelFb: 'Align', type: 'align', hintKey: 'stageEditor.hintAlignBlock', hintFb: 'Place block at left / center / right of the stage' }
    ]
  },
  {
    key: 'nameCn', icon: '🀄', titleKey: 'stageEditor.grpNameCn', titleFb: 'Chinese Name',
    noteKey: 'stageEditor.grpNameCnNote', noteFb: 'Main name line',
    sel: '.st-name-cn',
    fields: [
      { k: 's', labelKey: 'stageEditor.fieldSize', labelFb: 'Size', step: 1 },
      { k: 'x', labelKey: 'stageEditor.fieldMoveX', labelFb: 'Move X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldMoveY', labelFb: 'Move Y', step: 0.5 },
      { k: 'align', labelKey: 'stageEditor.fieldAlign', labelFb: 'Align', type: 'align', hintKey: 'stageEditor.hintAlignInner', hintFb: 'Justify inside the content block' }
    ]
  },
  {
    key: 'nameEn', icon: '🔤', titleKey: 'stageEditor.grpNameEn', titleFb: 'English Name',
    noteKey: 'stageEditor.grpNameEnNote', noteFb: 'Secondary name line',
    sel: '.st-name-en',
    fields: [
      { k: 's', labelKey: 'stageEditor.fieldSize', labelFb: 'Size', step: 1 },
      { k: 'x', labelKey: 'stageEditor.fieldMoveX', labelFb: 'Move X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldMoveY', labelFb: 'Move Y', step: 0.5 },
      { k: 'align', labelKey: 'stageEditor.fieldAlign', labelFb: 'Align', type: 'align', hintKey: 'stageEditor.hintAlignInner', hintFb: 'Justify inside the content block' }
    ]
  },
  {
    key: 'meta', icon: '🏫', titleKey: 'stageEditor.grpMeta', titleFb: 'Grade & Level',
    noteKey: 'stageEditor.grpMetaNote', noteFb: 'Gold meta line under the names',
    sel: '.st-meta',
    fields: [
      { k: 's', labelKey: 'stageEditor.fieldSize', labelFb: 'Size', step: 1 },
      { k: 'x', labelKey: 'stageEditor.fieldMoveX', labelFb: 'Move X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldMoveY', labelFb: 'Move Y', step: 0.5 },
      { k: 'align', labelKey: 'stageEditor.fieldAlign', labelFb: 'Align', type: 'align', hintKey: 'stageEditor.hintAlignInner', hintFb: 'Justify inside the content block' }
    ]
  },
  {
    key: 'awards', icon: '🏅', titleKey: 'stageEditor.grpAwards', titleFb: 'Award Pills',
    noteKey: 'stageEditor.grpAwardsNote', noteFb: 'All award & completer badges as a group',
    sel: '.st-awards',
    fields: [
      { k: 's', labelKey: 'stageEditor.fieldSize', labelFb: 'Size', step: 1 },
      { k: 'x', labelKey: 'stageEditor.fieldMoveX', labelFb: 'Move X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldMoveY', labelFb: 'Move Y', step: 0.5 },
      { k: 'gap', labelKey: 'stageEditor.fieldSpacing', labelFb: 'Spacing', step: 5 },
      { k: 'align', labelKey: 'stageEditor.fieldAlign', labelFb: 'Align', type: 'align', hintKey: 'stageEditor.hintAlignAwards', hintFb: 'Justify the pill stack inside the content block' }
    ]
  },
  {
    key: 'scrim', icon: '🌑', titleKey: 'stageEditor.grpScrim', titleFb: 'Name Backdrop',
    noteKey: 'stageEditor.grpScrimNote', noteFb: 'The soft dark glow behind the names — drag its ✛ handle',
    sel: null,
    fields: [
      { k: 'a', labelKey: 'stageEditor.fieldDarkness', labelFb: 'Darkness', step: 1 },
      { k: 'x', labelKey: 'stageEditor.fieldCenterX', labelFb: 'Center X', step: 0.5 },
      { k: 'y', labelKey: 'stageEditor.fieldCenterY', labelFb: 'Center Y', step: 0.5 },
      { k: 'w', labelKey: 'stageEditor.fieldWidth', labelFb: 'Width', step: 1 },
      { k: 'h', labelKey: 'stageEditor.fieldHeight', labelFb: 'Height', step: 1 },
      { k: 'fade', labelKey: 'stageEditor.fieldSoftEdge', labelFb: 'Soft edge', step: 1 }
    ]
  }
];

// --------------------------------------------
// Preview content samples (cover every pill tier
// and both compact modes so edits are WYSIWYG)
// --------------------------------------------
const SAMPLES = {
  light: {
    nameCn: '陳大文', nameEn: 'Chan Tai Man',
    schoolGrade: 'P4', currentLevel: 'Math H · Chinese J',
    tier: 'Gold',
    awards: [{ subject: 'Math', tier: 'Gold', stars: 5 }],
    completions: [{ subject: 'Chinese' }]
  },
  busy: {
    nameCn: '李小明', nameEn: 'Lee Siu Ming',
    schoolGrade: 'F2', currentLevel: 'Math L · English I · Chinese N',
    tier: 'Gold',
    awards: [
      { subject: 'Math', tier: 'Gold', stars: 5 },
      { subject: 'English', tier: 'Silver', stars: 4 },
      { subject: 'Chinese', tier: 'Bronze', stars: 3 }
    ],
    completions: [{ subject: 'English' }, { subject: 'Chinese' }]
  },
  heavy: {
    nameCn: '黃志強', nameEn: 'Wong Chi Keung',
    schoolGrade: 'F5', currentLevel: 'Math O · English L · Chinese P',
    tier: 'Gold',
    awards: [
      { subject: 'Math', tier: 'Gold', stars: 5 },
      { subject: 'English', tier: 'Gold', stars: 5 },
      { subject: 'Chinese', tier: 'Silver', stars: 4 },
      { subject: 'Math II', tier: 'Silver', stars: 4 },
      { subject: 'English II', tier: 'Bronze', stars: 3 }
    ],
    completions: [{ subject: 'Math' }, { subject: 'English' }, { subject: 'Chinese' }]
  }
};

// --------------------------------------------
// Module state
// --------------------------------------------
let ctx = null;
let overlay, dialog, stageHost, controlsEl, statusEl, saveBtn, contentSel, aspectSel;
let stage = null, stageRoot = null, guide = null;
let working = clone(STAGE_LAYOUT_DEFAULTS);
let baseline = clone(STAGE_LAYOUT_DEFAULTS);
let dirty = false, saving = false, isOpen = false;
let activeGroup = 'nameCn';
let previewAspect = '16:9';
let drag = null;
let initialized = false;

// ============================================
// INIT — button under the live preview
// ============================================
export function initStageEditor(context) {
  if (initialized) return;
  initialized = true;
  ctx = context;

  // Stylesheet (keeps ashr-present.html untouched)
  if (!document.querySelector('link[data-sed-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'ashr-stage-editor.css';
    link.dataset.sedCss = '1';
    document.head.appendChild(link);
  }

  const host = document.getElementById('previewHost');
  if (!host) return;

  const row = document.createElement('div');
  row.className = 'sed-open-row';
  row.innerHTML =
    `<button type="button" class="sed-open-btn" id="sedOpenBtn">` +
    `<span class="sed-open-ico">🎛</span> ${esc(t('stageEditor.openBtn', 'Edit Stage Layout'))}</button>` +
    `<span class="sed-open-hint">${esc(t('stageEditor.openHint', 'Size, position & alignment of names, awards and the name backdrop — saves to the audience screen.'))}</span>`;
  host.insertAdjacentElement('afterend', row);
  document.getElementById('sedOpenBtn').addEventListener('click', open);

  buildModal();
}

// ============================================
// MODAL DOM
// ============================================
function buildModal() {
  overlay = document.createElement('div');
  overlay.className = 'sed-overlay hidden';
  overlay.id = 'stageEditorModal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t('stageEditor.title', 'Stage Layout Editor'));

  const aspectOpts = ASPECTS.map(a => `<option value="${a}">${a}</option>`).join('');

  overlay.innerHTML = `
    <div class="sed-dialog" tabindex="-1">
      <header class="sed-head">
        <div class="sed-title"><span class="sed-title-ico">🎛</span>
          <div><h3>${esc(t('stageEditor.title', 'Stage Layout Editor'))}</h3><small>${esc(t('stageEditor.subtitle', 'Adjust once — presenter preview & audience screen stay identical'))}</small></div>
        </div>
        <span class="sed-event-chip" id="sedEventChip"></span>
        <button type="button" class="sed-close" id="sedCloseBtn" title="${esc(t('pres.closeEsc', 'Close (Esc)'))}">✕</button>
      </header>
      <div class="sed-body">
        <div class="sed-preview-col">
          <div class="sed-toolbar">
            <label class="sed-tool">${esc(t('stageEditor.contentLabel', 'Content'))}
              <select id="sedContent">
                <option value="light">${esc(t('stageEditor.sampleLight', 'Sample · 2 pills'))}</option>
                <option value="busy">${esc(t('stageEditor.sampleBusy', 'Sample · 5 pills'))}</option>
                <option value="heavy">${esc(t('stageEditor.sampleHeavy', 'Stress test · 8 pills'))}</option>
                <option value="live">${esc(t('stageEditor.onScreenNow', 'On screen now'))}</option>
              </select>
            </label>
            <label class="sed-tool">${esc(t('stageEditor.aspectLabel', 'Preview aspect'))}
              <select id="sedAspect">${aspectOpts}</select>
            </label>
            <span class="sed-tool-hint">${esc(t('stageEditor.dragHint', '✋ click to select · drag to move'))}</span>
          </div>
          <div class="sed-stage-host" id="sedStageHost"></div>
          <div class="sed-preview-note">${esc(t('stageEditor.previewNote', 'Layout is percentage-based, so it scales to every aspect ratio. This preview is private — press Save to push it live.'))}</div>
        </div>
        <aside class="sed-controls" id="sedControls"></aside>
      </div>
      <footer class="sed-foot">
        <button type="button" class="sed-btn ghost-danger" id="sedResetAll">${esc(t('stageEditor.resetAll', '↺ Reset all to defaults'))}</button>
        <span class="sed-status" id="sedStatus"></span>
        <button type="button" class="sed-btn ghost" id="sedCancelBtn">${esc(t('common.cancel', 'Cancel'))}</button>
        <button type="button" class="sed-btn save" id="sedSaveBtn">${esc(t('stageEditor.saveToStage', '💾 Save to Stage'))}</button>
      </footer>
    </div>`;

  document.body.appendChild(overlay);
  dialog = overlay.querySelector('.sed-dialog');
  stageHost = overlay.querySelector('#sedStageHost');
  controlsEl = overlay.querySelector('#sedControls');
  statusEl = overlay.querySelector('#sedStatus');
  saveBtn = overlay.querySelector('#sedSaveBtn');
  contentSel = overlay.querySelector('#sedContent');
  aspectSel = overlay.querySelector('#sedAspect');

  buildControls();

  overlay.querySelector('#sedCloseBtn').addEventListener('click', attemptClose);
  overlay.querySelector('#sedCancelBtn').addEventListener('click', attemptClose);
  overlay.addEventListener('pointerdown', e => {
    if (e.target === overlay) attemptClose();
  });
  saveBtn.addEventListener('click', doSave);
  overlay.querySelector('#sedResetAll').addEventListener('click', () => {
    working = clone(STAGE_LAYOUT_DEFAULTS);
    stage.applyLayout(working);
    refreshAllInputs();
    updateGuide();
    markDirty();
  });
  contentSel.addEventListener('change', applyPreview);
  aspectSel.addEventListener('change', () => {
    previewAspect = aspectSel.value;
    applyPreview();
  });

  // Keyboard: isolate editor keys from presenter shortcuts while open
  document.addEventListener('keydown', e => {
    if (!isOpen) return;
    e.stopPropagation(); // keep Enter / arrows / C / B away from the presenter
    if (e.key === 'Escape') {
      e.preventDefault();
      attemptClose();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      if (dirty && !saving) doSave();
      return;
    }
    if (e.target.matches('input, select, textarea')) return;
    const nudge = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] }[e.key];
    if (nudge && activeGroup && typeof working[activeGroup][nudge[0]] === 'number') {
      e.preventDefault();
      const [k, dir] = nudge;
      const step = (e.shiftKey ? 2 : 0.5) * dir;
      setVal(activeGroup, k, working[activeGroup][k] + step);
    }
  }, true);
}

function buildControls() {
  controlsEl.innerHTML = GROUPS.map(g => {
    const gTitle = t(g.titleKey, g.titleFb);
    const gNote = t(g.noteKey, g.noteFb);
    const rows = g.fields.map(f => {
      const fLabel = t(f.labelKey, f.labelFb);
      if (f.type === 'align') {
        const fHint = t(f.hintKey, f.hintFb);
        const btns = ALIGN_VALUES.map(v => {
          const alignLabel = t(ALIGN_LABEL_KEYS[v], v);
          const aria = t('stageEditor.alignAria', `${gTitle} align ${alignLabel}`, { group: gTitle, align: alignLabel });
          return `<button type="button" data-v="${v}" title="${esc(fHint)} — ${esc(alignLabel)}" aria-label="${esc(aria)}">${ALIGN_ICONS[v]}</button>`;
        }).join('');
        const segAria = t('stageEditor.alignmentAria', `${gTitle} alignment`, { group: gTitle });
        return `
          <div class="sed-field sed-align-field" data-g="${g.key}" data-k="align">
            <label>${esc(fLabel)}</label>
            <div class="sed-seg" role="group" aria-label="${esc(segAria)}">${btns}</div>
          </div>`;
      }
      const [lo, hi] = LAYOUT_LIMITS[g.key][f.k];
      return `
        <div class="sed-field" data-g="${g.key}" data-k="${f.k}">
          <label>${esc(fLabel)}</label>
          <input type="range" min="${lo}" max="${hi}" step="${f.step}" value="0" aria-label="${esc(gTitle)} ${esc(fLabel)}">
          <span class="sed-numwrap"><input type="number" min="${lo}" max="${hi}" step="${f.step}" value="0"><i>%</i></span>
        </div>`;
    }).join('');
    const resetTitle = t('stageEditor.resetGroup', `Reset ${gTitle}`, { group: gTitle });
    return `
      <section class="sed-group" data-g="${g.key}">
        <header class="sed-ghead">
          <span class="sed-gicon">${g.icon}</span>
          <div class="sed-gtitles"><h4>${esc(gTitle)}</h4><small>${esc(gNote)}</small></div>
          <button type="button" class="sed-greset" title="${esc(resetTitle)}">↺</button>
        </header>
        <div class="sed-fields">${rows}</div>
      </section>`;
  }).join('');

  GROUPS.forEach(g => {
    const card = controlsEl.querySelector(`.sed-group[data-g="${g.key}"]`);
    card.querySelector('.sed-ghead').addEventListener('click', e => {
      if (e.target.closest('.sed-greset')) return;
      selectGroup(g.key);
    });
    card.querySelector('.sed-greset').addEventListener('click', e => {
      e.stopPropagation();
      working[g.key] = clone(STAGE_LAYOUT_DEFAULTS[g.key]);
      stage.applyLayout(working);
      refreshGroupInputs(g.key);
      updateGuide();
      markDirty();
      selectGroup(g.key);
    });
    g.fields.forEach(f => {
      const row = card.querySelector(`.sed-field[data-k="${f.k}"]`);
      if (f.type === 'align') {
        row.querySelectorAll('.sed-seg button').forEach(btn => {
          btn.addEventListener('click', () => {
            selectGroup(g.key);
            setVal(g.key, 'align', btn.dataset.v);
          });
        });
        return;
      }
      const range = row.querySelector('input[type="range"]');
      const num = row.querySelector('input[type="number"]');
      range.addEventListener('input', () => setVal(g.key, f.k, Number(range.value)));
      num.addEventListener('change', () => setVal(g.key, f.k, Number(num.value)));
    });
  });
}

// ============================================
// EDITOR STAGE (private preview instance)
// ============================================
function ensureStage() {
  if (stage) return;
  stage = mountStage(stageHost, { mini: true, silent: true });
  stageRoot = stage.root;
  stageRoot.classList.add('sed-stage');

  guide = document.createElement('div');
  guide.className = 'sed-scrim-guide';
  guide.innerHTML = `<div class="sed-scrim-handle" title="${esc(t('stageEditor.dragScrimTitle', 'Drag to move the name backdrop'))}">✛</div>`;
  stageRoot.appendChild(guide);

  stageRoot.addEventListener('pointerdown', onDragStart);
  stageRoot.addEventListener('pointermove', onDragMove);
  stageRoot.addEventListener('pointerup', onDragEnd);
  stageRoot.addEventListener('pointercancel', onDragEnd);
}

function sampleFor(choice) {
  if (choice === 'live') {
    const p = ctx.getPresState();
    if (p && p.mode === 'student' && p.student) return p.student;
    return SAMPLES.light;
  }
  return SAMPLES[choice] || SAMPLES.light;
}

function applyPreview() {
  stage.apply({
    mode: 'student',
    student: sampleFor(contentSel.value),
    seq: 1,               // constant → no confetti/animation replay on tweaks
    effects: false,
    sound: false,
    aspect: previewAspect,
    layout: working
  });
  updateGuide();
  highlightActive();
}

// ============================================
// OPEN / CLOSE
// ============================================
function open() {
  ensureStage();
  baseline = normalizeLayout(ctx.getLayout());
  working = clone(baseline);
  dirty = false;
  saving = false;

  overlay.querySelector('#sedEventChip').textContent = t('stageEditor.eventChip', `Event ${ctx.getEventId()}`, { id: ctx.getEventId() });
  previewAspect = ctx.getAspect();
  aspectSel.value = previewAspect;

  const p = ctx.getPresState();
  const liveOpt = contentSel.querySelector('option[value="live"]');
  const hasLive = !!(p && p.mode === 'student' && p.student);
  liveOpt.disabled = !hasLive;
  liveOpt.textContent = hasLive
    ? t('stageEditor.onScreenNow', 'On screen now')
    : t('stageEditor.onScreenNone', 'On screen now (none)');
  contentSel.value = hasLive ? 'live' : 'light';

  refreshAllInputs();
  selectGroup('nameCn');
  applyPreview();

  overlay.classList.remove('hidden');
  document.body.classList.add('sed-lock');
  isOpen = true;
  markDirty();
  dialog.focus();
  requestAnimationFrame(() => {
    stage._fit && stage._fit();
    updateGuide();
  });
}

function attemptClose() {
  if (saving) return;
  if (dirty && !confirm(t('stageEditor.discardConfirm', 'Discard unsaved layout changes?'))) return;
  close();
}

function close() {
  overlay.classList.add('hidden');
  document.body.classList.remove('sed-lock');
  isOpen = false;
  drag = null;
  stageRoot && stageRoot.classList.remove('sed-dragging');
}

// ============================================
// VALUES / DIRTY / STATUS
// ============================================
function setVal(g, k, v) {
  if (k === 'align') {
    working[g].align = ALIGN_VALUES.includes(v) ? v : 'left';
  } else {
    const [lo, hi] = LAYOUT_LIMITS[g][k];
    working[g][k] = round1(clamp(Number.isFinite(v) ? v : STAGE_LAYOUT_DEFAULTS[g][k], lo, hi));
  }
  stage.applyLayout(working);
  syncField(g, k);
  if (g === 'scrim') updateGuide();
  markDirty();
}

function syncField(g, k) {
  const row = controlsEl.querySelector(`.sed-group[data-g="${g}"] .sed-field[data-k="${k}"]`);
  if (!row) return;
  if (k === 'align') {
    row.querySelectorAll('.sed-seg button').forEach(btn => {
      const on = btn.dataset.v === working[g].align;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    return;
  }
  const range = row.querySelector('input[type="range"]');
  const num = row.querySelector('input[type="number"]');
  range.value = working[g][k];
  if (document.activeElement !== num) num.value = working[g][k];
}

function refreshGroupInputs(g) {
  Object.keys(working[g]).forEach(k => syncField(g, k));
}

function refreshAllInputs() {
  GROUPS.forEach(g => refreshGroupInputs(g.key));
}

function markDirty() {
  dirty = sig(working) !== sig(baseline);
  saveBtn.disabled = !dirty || saving;
  updateStatus();
}

function updateStatus() {
  if (saving) {
    statusEl.textContent = t('stageEditor.statusSaving', '⏳ Saving to the live stage…');
    statusEl.className = 'sed-status busy';
  } else if (dirty) {
    statusEl.textContent = t('stageEditor.statusDirty', '● Unsaved changes — Save pushes to both screens');
    statusEl.className = 'sed-status dirty';
  } else {
    statusEl.textContent = t('stageEditor.statusClean', '✓ Matches the live stage');
    statusEl.className = 'sed-status clean';
  }
}

// ============================================
// SAVE
// ============================================
async function doSave() {
  if (!dirty || saving) return;
  saving = true;
  saveBtn.disabled = true;
  updateStatus();
  try {
    await ctx.saveLayout(clone(working));
    baseline = normalizeLayout(working);
    dirty = false;
    saving = false;
    statusEl.textContent = t('stageEditor.statusSaved', '✓ Saved — audience screen updated');
    statusEl.className = 'sed-status clean';
    ctx.notify(t('stageEditor.savedToast', '🎛 Stage layout saved — live on both screens'), 'success');
    setTimeout(close, 450);
  } catch (err) {
    saving = false;
    saveBtn.disabled = false;
    statusEl.textContent = t('stageEditor.saveFailed', `❌ Save failed: ${err.message || err}`, { err: err.message || err });
    statusEl.className = 'sed-status error';
  }
}

// ============================================
// SELECTION + HIGHLIGHT + SCRIM GUIDE
// ============================================
function selectGroup(key) {
  activeGroup = key;
  controlsEl.querySelectorAll('.sed-group').forEach(el =>
    el.classList.toggle('active', el.dataset.g === key));
  const card = controlsEl.querySelector(`.sed-group[data-g="${key}"]`);
  if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  stageRoot.classList.toggle('sed-guide-on', key === 'scrim');
  highlightActive();
  updateGuide();
}

function highlightActive() {
  stageRoot.querySelectorAll('.sed-sel').forEach(el => el.classList.remove('sed-sel'));
  const g = GROUPS.find(x => x.key === activeGroup);
  if (g && g.sel) {
    const el = stageRoot.querySelector(g.sel);
    if (el) el.classList.add('sed-sel');
  }
}

function updateGuide() {
  if (!guide) return;
  const s = working.scrim;
  guide.style.left = (s.x - s.w) + '%';
  guide.style.top = (s.y - s.h) + '%';
  guide.style.width = (s.w * 2) + '%';
  guide.style.height = (s.h * 2) + '%';
}

// ============================================
// DIRECT DRAG IN THE PREVIEW
// ============================================
function keyForTarget(target) {
  if (target.closest('.sed-scrim-handle')) return 'scrim';
  if (target.closest('.st-name-cn')) return 'nameCn';
  if (target.closest('.st-name-en')) return 'nameEn';
  if (target.closest('.st-meta')) return 'meta';
  if (target.closest('.st-awards')) return 'awards';
  if (target.closest('.st-block')) return 'block';
  return null;
}

function onDragStart(e) {
  let key = keyForTarget(e.target);
  if (!key) return;
  // While the Block group is active, dragging any element moves the whole block
  if (activeGroup === 'block' && key !== 'scrim') key = 'block';
  selectGroup(key);
  const rect = stageRoot.getBoundingClientRect();
  drag = {
    key,
    sx: e.clientX, sy: e.clientY,
    ox: working[key].x, oy: working[key].y,
    w: rect.width || 1, h: rect.height || 1
  };
  stageRoot.classList.add('sed-dragging');
  try { stageRoot.setPointerCapture(e.pointerId); } catch (err) {}
  e.preventDefault();
}

function onDragMove(e) {
  if (!drag) return;
  const dx = (e.clientX - drag.sx) / drag.w * 100;
  const dy = (e.clientY - drag.sy) / drag.h * 100;
  setVal(drag.key, 'x', drag.ox + dx);
  setVal(drag.key, 'y', drag.oy + dy);
}

function onDragEnd() {
  drag = null;
  stageRoot.classList.remove('sed-dragging');
}