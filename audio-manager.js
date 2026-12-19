// ============================================================
// 🎛️ ADMIN AUDIO PORTAL MANAGER — Bulk Sync, Missing Emails & Library
// ============================================================
import { auth, db } from './auth.js';
import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  AUDIO_SUBJECTS,
  DEFAULT_AUDIO_API_URL,
  getAudioApiUrl,
  getPortalUrl,
  evaluateStudentAudioStatus,
  syncStudentAudioPortal,
  buildDisplayName,
  buildParentShareMessage,
  normalizeAudioLevel,
} from './audio-portal-shared.js';
import { i18nReady, t, currentLanguage } from './audio-manager-i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function subjectLabel(name) {
  const map = {
    'Math': 'audioManager.subjectMath',
    'English EFL': 'audioManager.subjectEfl',
    'English ERP': 'audioManager.subjectErp',
    'Chinese (Trad)': 'audioManager.subjectCnTrad',
    'Chinese (Simp)': 'audioManager.subjectCnSimp',
  };
  const key = map[name];
  return key ? t(key) : name;
}

const urlCenter = new URLSearchParams(window.location.search).get('center') || '';
let centerId = urlCenter || sessionStorage.getItem('selectedCenter') || sessionStorage.getItem('selectedCenterId') || localStorage.getItem('selectedCenter') || '';
let centerName = sessionStorage.getItem('selectedCenterName') || '';
let accessibleCenters = []; // [{ id, name }]
let currentUser = null;
let apiUrl = DEFAULT_AUDIO_API_URL;
let rows = []; // { id, centerId, centerName, data, evalRes, progress, practicedRecent, needsSync }
let libraryLoaded = false;

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function checkAccess(user) {
  const isAdmin = user.email?.toLowerCase() === 'kumonchamps@gmail.com';
  if (isAdmin) return { allowed: true, isAdmin: true, allowedCenters: null };
  try {
    const [uSnap, empSnap] = await Promise.all([
      get(ref(db, `users/${user.uid}`)),
      get(ref(db, 'employees')),
    ]);
    const u = uSnap.exists() ? uSnap.val() : {};
    let emp = null;
    if (empSnap.exists()) {
      emp = Object.values(empSnap.val()).find(e => e.email?.toLowerCase() === user.email?.toLowerCase()) || null;
    }
    const uCards = u.permissions?.dashboardCards || {};
    const eCards = emp?.permissions?.dashboardCards || {};
    const allowed = (
      u.role === 'admin' || u.role === 'manager' ||
      emp?.role === 'admin' || emp?.role === 'manager' ||
      uCards.studentManagement || uCards.editStudent || uCards.editStudentDetails ||
      eCards.studentManagement || eCards.editStudent || eCards.editStudentDetails
    );
    const isFullRole = u.role === 'admin' || emp?.role === 'admin';
    const rawCenters = emp?.centers || u.centers || null;
    let allowedCenters = null;
    if (!isFullRole && rawCenters) {
      if (Array.isArray(rawCenters)) allowedCenters = new Set(rawCenters);
      else if (typeof rawCenters === 'object') allowedCenters = new Set(Object.keys(rawCenters).filter(k => rawCenters[k]));
    }
    return { allowed: !!allowed, isAdmin: isFullRole, allowedCenters };
  } catch (err) {
    console.warn('Permission check error:', err);
  }
  return { allowed: false, isAdmin: false, allowedCenters: null };
}

async function pingSynology() {
  const badge = document.getElementById('nasBadge');
  const box = document.getElementById('pingResultBox');
  if (badge) {
    badge.className = 'am-hdr-pill';
    badge.textContent = t('audioManager.nasChecking');
  }
  try {
    const res = await fetch(`${apiUrl}?action=ping`, { cache: 'no-store' });
    const json = await res.json();
    if (box) {
      box.classList.remove('hidden');
      box.textContent = JSON.stringify(json, null, 2);
    }
    if (json.ok && json.audioReady) {
      if (badge) {
        badge.className = 'am-hdr-pill am-nas-ok';
        badge.textContent = t('audioManager.nasOnline');
      }
      return true;
    }
    throw new Error(json.error || t('audioManager.errFolderUnreadable'));
  } catch (err) {
    if (badge) {
      badge.className = 'am-hdr-pill am-nas-err';
      badge.textContent = t('audioManager.nasUnreachable');
    }
    if (box) {
      box.classList.remove('hidden');
      box.textContent = t('audioManager.pingErrorBox', { message: err.message, endpoint: apiUrl });
    }
    return false;
  }
}

async function loadAccessibleCenters(accessInfo) {
  const cSnap = await get(ref(db, 'centers'));
  accessibleCenters = [];
  if (cSnap.exists()) {
    const all = cSnap.val() || {};
    for (const [id, data] of Object.entries(all)) {
      if (!data) continue;
      if (accessInfo.allowedCenters && !accessInfo.allowedCenters.has(id)) continue;
      accessibleCenters.push({ id, name: data.name || id });
    }
  }
  accessibleCenters.sort((a, b) => a.name.localeCompare(b.name));

  // Keep selectedCenter from Dashboard if valid; otherwise fallback to first accessible center
  if (centerId !== '__ALL__' && !accessibleCenters.some(c => c.id === centerId)) {
    centerId = accessibleCenters[0]?.id || '';
  }
  const matched = accessibleCenters.find(c => c.id === centerId);
  centerName = centerId === '__ALL__' ? t('audioManager.allCenters') : (matched?.name || centerName || centerId);

  const sel = document.getElementById('centerSelect');
  if (sel) {
    const opts = [];
    if (accessibleCenters.length > 1) {
      opts.push(`<option value="__ALL__" ${centerId === '__ALL__' ? 'selected' : ''}>${esc(t('audioManager.allCentersOpt', { count: accessibleCenters.length }))}</option>`);
    }
    accessibleCenters.forEach(c => {
      opts.push(`<option value="${esc(c.id)}" ${c.id === centerId ? 'selected' : ''}>🏫 ${esc(c.name)}</option>`);
    });
    sel.innerHTML = opts.join('');
    sel.onchange = async () => {
      centerId = sel.value;
      const found = accessibleCenters.find(c => c.id === centerId);
      centerName = centerId === '__ALL__' ? t('audioManager.allCenters') : (found?.name || centerId);
      if (centerId !== '__ALL__') {
        sessionStorage.setItem('selectedCenter', centerId);
        sessionStorage.setItem('selectedCenterName', centerName);
      }
      const tbody = document.getElementById('studentsTbody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="am-empty">${esc(t('audioManager.loadingCenter', { center: centerName }))}</td></tr>`;
      await loadStudentsForSelection();
    };
  }
}

async function loadStudentsForSelection() {
  const targetCenters = centerId === '__ALL__'
    ? accessibleCenters
    : accessibleCenters.filter(c => c.id === centerId);

  const progPromise = get(ref(db, 'publicAudioProgress')).catch(() => ({ exists: () => false }));
  const stuPromises = targetCenters.map(c =>
    get(ref(db, `centers/${c.id}/students`)).then(snap => ({ center: c, snap }))
  );

  const [progSnap, ...stuResults] = await Promise.all([progPromise, ...stuPromises]);

  const progressMap = progSnap.exists() ? (progSnap.val() || {}) : {};
  const sevenDaysAgo = Date.now() - 7 * 86400000;

  rows = [];
  for (const { center, snap } of stuResults) {
    const studentsObj = snap.exists() ? (snap.val() || {}) : {};
    for (const [id, data] of Object.entries(studentsObj)) {
      if (!data) continue;
      const ev = evaluateStudentAudioStatus(data);
      if (ev.status === 'ineligible') continue; // only current EFL / ERP / Chinese students

      const progress = progressMap[id] || null;
      const lastMs = progress?.lastPlayed?.at
        ? Date.parse(progress.lastPlayed.at)
        : (progress?.lastLoginAt ? Date.parse(progress.lastLoginAt) : 0);
      const practicedRecent = lastMs > sevenDaysAgo;
      const needsSync = ev.canActivate && !ev.lastLoginKey;

      rows.push({
        id,
        centerId: center.id,
        centerName: center.name,
        data,
        evalRes: ev,
        progress,
        practicedRecent,
        needsSync,
      });
    }
  }

  rows.sort((a, b) => buildDisplayName(a.data).localeCompare(buildDisplayName(b.data)));
  updateKPIs();
  renderTable();
}

function updateKPIs() {
  const total = rows.length;
  const active = rows.filter(r => r.evalRes.status === 'active').length;
  const missingEmail = rows.filter(r => r.evalRes.status === 'missing_email').length;
  const needsAttention = rows.filter(r =>
    r.needsSync || r.evalRes.status === 'missing_pin' || r.evalRes.status === 'missing_level'
  ).length;
  const practiced = rows.filter(r => r.practicedRecent).length;

  document.getElementById('kpiTotal').textContent = total;
  document.getElementById('kpiActive').textContent = active;
  document.getElementById('kpiMissingEmail').textContent = missingEmail;
  document.getElementById('kpiNeedsAttention').textContent = needsAttention;
  document.getElementById('kpiPracticed').textContent = practiced;
}

function getFilteredRows() {
  const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const subj = document.getElementById('subjectFilter')?.value || 'all';
  const stat = document.getElementById('statusFilter')?.value || 'all';

  return rows.filter(r => {
    if (subj !== 'all') {
      const hasSub = r.evalRes.allCurrentSubjects.some(s => s.name === subj);
      if (!hasSub) return false;
    }
    if (stat === 'active' && r.evalRes.status !== 'active') return false;
    if (stat === 'missing_email' && r.evalRes.status !== 'missing_email') return false;
    if (stat === 'disabled' && r.evalRes.status !== 'disabled') return false;
    if (stat === 'practiced' && !r.practicedRecent) return false;
    if (stat === 'needs_attention' && !(r.needsSync || r.evalRes.status === 'missing_pin' || r.evalRes.status === 'missing_level')) return false;

    if (q) {
      const hay = [
        r.data.studentNumber, r.data.nickname, r.data.nameCn, r.data.namePinyin,
        r.data.email, r.data.phone?.mom, r.data.phone?.dad
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function statusPillHtml(r) {
  const st = r.evalRes.status;
  if (st === 'active') {
    return r.needsSync
      ? `<span class="am-pill am-pill-amber">${esc(t('audioManager.pillUnsynced'))}</span>`
      : `<span class="am-pill am-pill-ok">${esc(t('audioManager.pillSynced'))}</span>`;
  }
  if (st === 'missing_email') return `<span class="am-pill am-pill-red">${esc(t('audioManager.pillAskEmail'))}</span>`;
  if (st === 'missing_pin') return `<span class="am-pill am-pill-amber">${esc(t('audioManager.pillNoPhone'))}</span>`;
  if (st === 'missing_level') return `<span class="am-pill am-pill-amber">${esc(t('audioManager.pillSetLevel'))}</span>`;
  if (st === 'disabled') return `<span class="am-pill am-pill-muted">${esc(t('audioManager.pillDisabled'))}</span>`;
  return `<span class="am-pill am-pill-muted">${esc(st)}</span>`;
}

function activityHtml(progress) {
  if (!progress) return `<span class="am-muted">${esc(t('audioManager.noActivity'))}</span>`;
  const completed = Object.keys(progress.completed || {}).length;
  const mins = Math.round(Object.values(progress.dailySeconds || {}).reduce((a, b) => a + (Number(b) || 0), 0) / 60);
  const streak = Number(progress.streak?.current || 0);
  const dateLocale = currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US';
  const last = progress.lastPlayed?.at
    ? new Date(progress.lastPlayed.at).toLocaleDateString(dateLocale)
    : (progress.lastLoginAt ? new Date(progress.lastLoginAt).toLocaleDateString(dateLocale) : '—');
  return `
    <div><strong>${completed}</strong> ${esc(t('audioManager.tracksUnit'))} · <strong>${mins}${esc(t('audioManager.minutesUnit'))}</strong>${streak ? ` · 🔥${streak}${esc(t('audioManager.daysUnit'))}` : ''}</div>
    <div class="am-stu-meta">${esc(t('audioManager.lastActivity', { date: last }))}</div>
  `;
}

function renderTable() {
  const tbody = document.getElementById('studentsTbody');
  if (!tbody) return;
  const list = getFilteredRows();
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="am-empty">${esc(t('audioManager.noMatchingStudents'))}</td></tr>`;
    return;
  }

  const showingAllCenters = centerId === '__ALL__';
  tbody.innerHTML = list.map(r => {
    const ev = r.evalRes;
    const formUrl = `student-form.html?center=${encodeURIComponent(r.centerId)}&id=${encodeURIComponent(r.id)}`;
    const emailCell = ev.hasEmail
      ? `<span class="am-mono" style="font-size:0.82rem;">${esc(ev.email)}</span>`
      : `<span style="color:#dc2626;font-weight:700;">${esc(t('audioManager.missingEmailCell'))}</span>`;
    const pinSourceLabel = ev.pinSource === 'custom'
      ? t('audioManager.pinCustom')
      : ev.pinSource === 'mom'
        ? t('audioManager.pinMom')
        : t('audioManager.pinDad');
    const pinCell = ev.pin
      ? `<span class="am-mono">${esc(ev.pin)}</span> <span class="am-stu-meta">(${esc(pinSourceLabel)})</span>`
      : `<span style="color:#d97706;font-weight:600;">—</span>`;

    let subjHtml = '';
    if (ev.portalOnly) {
      subjHtml = `<div class="am-subj-inline"><span class="am-subj-tag" style="background:#0d9488;">${esc(t('audioManager.subjectMath'))}</span> <span class="am-stu-meta">${esc(t('audioManager.profileProgressOnly'))}</span></div>`;
    } else {
      subjHtml = ev.eligibleSubjects.map(sub => {
        const cfg = AUDIO_SUBJECTS[sub.name];
        const chosen = ev.activeSubjects[sub.name]?.level || '';
        const hasCustomChosen = chosen && !cfg.levels.includes(chosen);
        const opts = `<option value="">--</option>`
          + (hasCustomChosen ? `<option value="${esc(chosen)}" selected>${esc(chosen)}</option>` : '')
          + cfg.levels.map(lv =>
            `<option value="${lv}" ${lv === chosen ? 'selected' : ''}>${lv}</option>`
          ).join('');
        return `
          <div class="am-subj-inline">
            <span class="am-subj-tag" style="background:${cfg.color};">${esc(subjectLabel(sub.name))}</span>
            <select class="am-lvl-select" data-sid="${esc(r.id)}" data-cid="${esc(r.centerId)}" data-subj="${esc(sub.name)}" aria-label="${esc(t('audioManager.audioLevelAria', { subject: subjectLabel(sub.name) }))}">${opts}</select>
          </div>
        `;
      }).join('');
      if (ev.allCurrentSubjects.some(s => s.name === 'Math')) {
        subjHtml += `<div class="am-stu-meta">${esc(t('audioManager.plusMathProgress'))}</div>`;
      }
    }

    return `
      <tr>
        <td data-label="${esc(t('audioManager.thStudent'))}">
          <div class="am-stu-name">${esc(buildDisplayName(r.data))}</div>
          <div class="am-stu-meta">${showingAllCenters ? `🏫 ${esc(r.centerName)} · ` : ''}${esc(r.data.studentNumber || t('audioManager.noId'))} · ${esc(t('audioManager.gradeLabel', { grade: r.data.grade || '—' }))}</div>
        </td>
        <td data-label="${esc(t('audioManager.thStatus'))}">${statusPillHtml(r)}</td>
        <td data-label="${esc(t('audioManager.thLoginEmail'))}">${emailCell}</td>
        <td data-label="${esc(t('audioManager.thPassword'))}">${pinCell}</td>
        <td data-label="${esc(t('audioManager.mobileAudioLevel'))}">${subjHtml}</td>
        <td data-label="${esc(t('audioManager.mobileActivity'))}">${activityHtml(r.progress)}</td>
        <td data-label="${esc(t('audioManager.thActions'))}">
          <div class="am-actions-col">
            <button type="button" class="am-btn am-btn-primary am-btn-sm btn-sync-one" data-sid="${esc(r.id)}" data-cid="${esc(r.centerId)}" ${ev.canActivate ? '' : 'disabled'}>${esc(t('audioManager.btnSync'))}</button>
            <button type="button" class="am-btn am-btn-secondary am-btn-sm btn-copy-one" data-sid="${esc(r.id)}" data-cid="${esc(r.centerId)}" ${ev.canActivate ? '' : 'disabled'}>${esc(t('audioManager.btnCopy'))}</button>
            <a href="${formUrl}" class="am-btn am-btn-secondary am-btn-sm">${esc(t('audioManager.btnEdit'))}</a>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Quick inline audio level change → immediate real-time sync!
  tbody.querySelectorAll('.am-lvl-select').forEach(sel => {
    sel.addEventListener('change', async () => {
      const sid = sel.dataset.sid;
      const cid = sel.dataset.cid;
      const subj = sel.dataset.subj;
      const row = rows.find(x => x.id === sid && x.centerId === cid);
      if (!row) return;
      sel.disabled = true;
      try {
        if (!row.data.audioPortal) row.data.audioPortal = { enabled: true, customPin: '', levels: {}, levelsInitialized: true };
        if (!row.data.audioPortal.levels) row.data.audioPortal.levels = {};
        // Preserve any other subject's currently active audio level before locking
        for (const s of row.evalRes.eligibleSubjects) {
          if (!(s.name in row.data.audioPortal.levels)) {
            row.data.audioPortal.levels[s.name] = row.evalRes.activeSubjects[s.name]?.level || '';
          }
        }
        row.data.audioPortal.levels[subj] = sel.value;
        row.data.audioPortal.levelsInitialized = true;
        const centerNameMap = Object.fromEntries(accessibleCenters.map(c => [c.id, c.name]));
        const prevKey = row.evalRes.lastLoginKey;
        const res = await syncStudentAudioPortal(db, sid, row.centerId, row.centerName, row.data, prevKey, centerNameMap);
        if (res.synced) {
          row.data.audioPortal.lastLoginKey = res.loginKey;
          if (res.persistedLevels) row.data.audioPortal.levels = res.persistedLevels;
          row.evalRes = evaluateStudentAudioStatus(row.data);
          row.needsSync = row.evalRes.canActivate && !row.evalRes.lastLoginKey;
          updateKPIs();
          renderTable();
          showToast(t('audioManager.toastLockedLevel', {
            name: buildDisplayName(row.data),
            subject: subjectLabel(subj),
            level: sel.value || t('audioManager.unsetLevel'),
          }));
        }
      } catch (err) {
        showToast(t('audioManager.toastSyncFailed', { message: err.message }));
        sel.disabled = false;
      }
    });
  });

  tbody.querySelectorAll('.btn-sync-one').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = rows.find(x => x.id === btn.dataset.sid && x.centerId === btn.dataset.cid);
      if (!row) return;
      btn.disabled = true;
      try {
        const centerNameMap = Object.fromEntries(accessibleCenters.map(c => [c.id, c.name]));
        const res = await syncStudentAudioPortal(db, row.id, row.centerId, row.centerName, row.data, row.evalRes.lastLoginKey, centerNameMap);
        if (res.synced) {
          if (!row.data.audioPortal) row.data.audioPortal = {};
          row.data.audioPortal.lastLoginKey = res.loginKey;
          row.data.audioPortal.levelsInitialized = true;
          if (res.persistedLevels) row.data.audioPortal.levels = res.persistedLevels;
          row.evalRes = evaluateStudentAudioStatus(row.data);
          row.needsSync = false;
          updateKPIs();
          renderTable();
          showToast(t('audioManager.toastSyncedOne', { name: buildDisplayName(row.data) }));
        }
      } catch (err) {
        showToast(t('audioManager.toastSyncError', { message: err.message }));
        btn.disabled = false;
      }
    });
  });

  tbody.querySelectorAll('.btn-copy-one').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = rows.find(x => x.id === btn.dataset.sid && x.centerId === btn.dataset.cid);
      if (!row || !row.evalRes.canActivate) return;
      const msg = buildParentShareMessage(row.data, row.evalRes);
      try {
        await navigator.clipboard.writeText(msg);
        showToast(t('audioManager.toastCopiedLogin', { name: buildDisplayName(row.data) }));
      } catch {
        prompt(t('audioManager.promptCopyLogin'), msg);
      }
    });
  });
}

async function bulkSyncAll() {
  const btn = document.getElementById('bulkSyncBtn');
  const prog = document.getElementById('bulkProgress');
  const fill = document.getElementById('bulkProgressFill');
  const text = document.getElementById('bulkProgressText');
  if (!rows.length) return showToast(t('audioManager.toastNoEligibleSync'));

  btn.disabled = true;
  prog.classList.remove('hidden');
  let done = 0;
  let activated = 0;
  let skipped = 0;
  let errors = 0;

  const centerNameMap = Object.fromEntries(accessibleCenters.map(c => [c.id, c.name]));
  for (const r of rows) {
    try {
      const res = await syncStudentAudioPortal(db, r.id, r.centerId, r.centerName, r.data, r.evalRes.lastLoginKey, centerNameMap);
      if (!r.data.audioPortal) r.data.audioPortal = {};
      r.data.audioPortal.lastLoginKey = res.loginKey || '';
      if (res.active) {
        r.data.audioPortal.levelsInitialized = true;
        if (res.persistedLevels) r.data.audioPortal.levels = res.persistedLevels;
      }
      r.evalRes = evaluateStudentAudioStatus(r.data);
      r.needsSync = false;
      if (res.active) activated++;
      else skipped++;
    } catch (err) {
      console.error('Bulk sync error:', r.id, err);
      errors++;
    }
    done++;
    const pct = Math.round((done / rows.length) * 100);
    fill.style.width = `${pct}%`;
    text.textContent = t('audioManager.syncingProgress', { done, total: rows.length });
  }

  updateKPIs();
  renderTable();
  btn.disabled = false;
  setTimeout(() => prog.classList.add('hidden'), 1800);
  if (errors) {
    showToast(t('audioManager.toastBulkSyncErrors', { activated, skipped, errors }));
  } else {
    showToast(t('audioManager.toastBulkSyncOk', { activated, skipped }));
  }
}

function exportMissingEmailsCsv() {
  const missing = rows.filter(r => r.evalRes.status === 'missing_email');
  if (!missing.length) return showToast(t('audioManager.toastAllHaveEmail'));
  const header = ['Student Number', 'Nickname', 'Chinese Name', 'Grade', 'Mom Phone', 'Dad Phone', 'Subjects'];
  const csvRows = [header.join(',')];
  for (const r of missing) {
    const subs = r.evalRes.eligibleSubjects.map(s => `${s.name} (${s.fallbackLevel || '?'})`).join('; ');
    const cols = [
      r.data.studentNumber || '',
      r.data.nickname || '',
      r.data.nameCn || '',
      r.data.grade || '',
      r.data.phone?.mom || '',
      r.data.phone?.dad || '',
      subs,
    ].map(v => `"${String(v).replace(/"/g, '""')}"`);
    csvRows.push(cols.join(','));
  }
  const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kumon-missing-emails-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(t('audioManager.toastExportedMissing', { count: missing.length }));
}

async function loadSynologyLibrary() {
  const body = document.getElementById('libraryBody');
  if (!body || !currentUser) return;
  body.innerHTML = `<p class="am-muted">${esc(t('audioManager.scanningBefore'))} <code>/volume1/KumonAudio</code> ${esc(t('audioManager.scanningAfter'))}</p>`;
  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${apiUrl}?action=admin_catalog`, {
      headers: { Authorization: `Bearer ${idToken}` },
      cache: 'no-store',
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);
    libraryLoaded = true;
    if (!json.folders?.length) {
      body.innerHTML = `<p class="am-muted">${esc(t('audioManager.noFoldersBefore'))} <code>KumonAudio</code> ${esc(t('audioManager.noFoldersAfter'))}</p>`;
      return;
    }

    body.innerHTML = json.folders.map(f => `
      <div class="am-folder-card" ${f.adminOnly ? 'style="border-color:#f59e0b;background:#fffbeb;"' : ''}>
        <div class="am-folder-title">
          <span>${f.adminOnly ? '🔒' : '📁'} ${esc(f.folder)}${f.adminOnly ? ` <span class="am-pill am-pill-amber" style="margin-left:0.35rem;">${esc(t('audioManager.staffOnlyBadge'))}</span>` : ''}</span>
          <span class="am-pill am-pill-ok">${esc(t(f.adminOnly ? 'audioManager.folderStatsSections' : 'audioManager.folderStatsLevels', { count: f.levelCount, tracks: f.trackCount }))}</span>
        </div>
        ${f.levels.map(lv => `
          <details class="am-level-block" ${f.levels.length <= 2 ? 'open' : ''}>
            <summary class="am-level-head">
              <span>${esc(t('audioManager.levelHeading', { level: lv.level }))}</span>
              <span class="am-muted">${esc(t('audioManager.audioFilesCount', { count: lv.trackCount }))}</span>
            </summary>
            <div class="am-track-list">
              ${lv.groups.map(g => `
                ${g.name ? `<div style="font-size:0.74rem;font-weight:700;color:#4682B4;margin-top:0.35rem;">💿 ${esc(g.name)}</div>` : ''}
                ${g.tracks.map(tr => `
                  <button type="button" class="am-track-btn" data-url="${esc(tr.url)}" data-title="${esc(tr.title)}" data-meta="${esc(t('audioManager.trackMeta', { folder: f.folder, level: lv.level }) + (g.name ? ' · ' + g.name : ''))}">
                    <span>▶️</span>
                    <span>${esc(tr.title)}</span>
                  </button>
                `).join('')}
              `).join('')}
            </div>
          </details>
        `).join('')}
      </div>
    `).join('');

    body.querySelectorAll('.am-track-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const bar = document.getElementById('previewBar');
        const audio = document.getElementById('previewAudio');
        document.getElementById('previewTitle').textContent = btn.dataset.title;
        document.getElementById('previewMeta').textContent = btn.dataset.meta;
        bar.classList.remove('hidden');
        audio.src = btn.dataset.url;
        audio.play().catch(() => {});
      });
    });
  } catch (err) {
    body.innerHTML = `<div class="am-pill am-pill-red" style="white-space:normal;padding:0.8rem 1rem;">${esc(t('audioManager.scanError', { message: err.message }))}</div>`;
  }
}

// Wire UI
document.querySelectorAll('.am-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.am-tab').forEach(tabEl => tabEl.classList.remove('active'));
    document.querySelectorAll('.am-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`panel-${tab.dataset.panel}`)?.classList.add('active');
    if (tab.dataset.panel === 'library' && !libraryLoaded) loadSynologyLibrary();
  });
});

document.querySelectorAll('.am-kpi').forEach(kpi => {
  kpi.addEventListener('click', () => {
    document.querySelectorAll('.am-kpi').forEach(k => k.classList.remove('active'));
    kpi.classList.add('active');
    const sel = document.getElementById('statusFilter');
    if (sel) sel.value = kpi.dataset.filter;
    // Switch to students panel if on another tab
    document.querySelector('.am-tab[data-panel="students"]')?.click();
    renderTable();
  });
});

['searchInput', 'subjectFilter', 'statusFilter'].forEach(id => {
  document.getElementById(id)?.addEventListener('input', renderTable);
  document.getElementById(id)?.addEventListener('change', renderTable);
});

document.getElementById('bulkSyncBtn')?.addEventListener('click', bulkSyncAll);
document.getElementById('exportMissingBtn')?.addEventListener('click', exportMissingEmailsCsv);
document.getElementById('refreshLibraryBtn')?.addEventListener('click', loadSynologyLibrary);
document.getElementById('closePreviewBtn')?.addEventListener('click', () => {
  const audio = document.getElementById('previewAudio');
  if (audio) { audio.pause(); audio.src = ''; }
  document.getElementById('previewBar')?.classList.add('hidden');
});

document.getElementById('testApiBtn')?.addEventListener('click', () => {
  const val = document.getElementById('apiUrlInput')?.value?.trim();
  if (val) apiUrl = val;
  pingSynology();
});

document.getElementById('saveApiUrlBtn')?.addEventListener('click', async () => {
  const val = document.getElementById('apiUrlInput')?.value?.trim();
  if (!val || !val.startsWith('https://')) return showToast(t('audioManager.toastHttpsRequired'));
  try {
    await update(ref(db, 'audioPortalSettings'), { apiUrl: val, updatedAt: new Date().toISOString() });
    apiUrl = val;
    showToast(t('audioManager.toastUrlSaved'));
    pingSynology();
  } catch (err) {
    showToast(t('audioManager.toastUrlSaveFailed', { message: err.message }));
  }
});

document.getElementById('copyPortalUrlBtn')?.addEventListener('click', async () => {
  const url = getPortalUrl();
  try {
    await navigator.clipboard.writeText(url);
    showToast(t('audioManager.toastCopiedPortalUrl'));
  } catch {
    prompt(t('audioManager.promptPortalUrl'), url);
  }
});

onAuthStateChanged(auth, async (user) => {
  await i18nReady.catch(() => {});
  const loader = document.getElementById('page-loader');
  if (!user) {
    window.location.href = 'index.html';
    return;
  }
  currentUser = user;
  const accessInfo = await checkAccess(user);
  if (!accessInfo.allowed) {
    loader?.classList.add('hidden');
    document.getElementById('accessDenied')?.classList.remove('hidden');
    return;
  }

  apiUrl = await getAudioApiUrl(db);
  const urlInput = document.getElementById('apiUrlInput');
  const portalInput = document.getElementById('portalUrlReadonly');
  if (urlInput) urlInput.value = apiUrl;
  if (portalInput) portalInput.value = getPortalUrl();

  document.getElementById('mainContent')?.classList.remove('hidden');
  await loadAccessibleCenters(accessInfo);
  await Promise.all([loadStudentsForSelection(), pingSynology()]);
  loader?.classList.add('hidden');
});
