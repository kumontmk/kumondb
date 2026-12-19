import { auth, db } from './auth.js';
import { ref, get, set, update, remove, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t as tCore, applyI18n } from './ashr-i18n.js';

const t = (key, fallbackOrOpts, maybeOpts) => {
  if (fallbackOrOpts && typeof fallbackOrOpts === 'object') {
    const v = tCore(key, fallbackOrOpts);
    return (v && v !== key) ? v : key;
  }
  const v = maybeOpts ? tCore(key, maybeOpts) : tCore(key);
  return (v && v !== key) ? v : (fallbackOrOpts ?? key);
};
await i18nReady.catch(() => {});

// ============================================
// STATE
// ============================================
let currentEventId = localStorage.getItem('ashr_eventId') || '2026';
let eventSettings = {};
let timeslots = {};
let honorees = {};
let families = {};
let checkins = {};
let portalsCache = {};
let unmatchedDb = {};
let allCentersData = {};
let allStudentsFlat = [];
let editingSlotId = null;
let selectedManualStudent = null;
let editingHonoreeKey = null;
let unmatchedEditKey = null;
let umSelectedStudent = null;
let unmatchedEditIsCompleter = false;
let unsubscribers = [];
let html5QrCode = null;
let cameraActive = false;
let manualMerges = {};
let mergeMode = false;
let mergeSelection = new Set();
let honoreesLoaded = false;   // repair guard
let repairRunning = false;    // repair guard
let extSaving = false;        // 🌐 external-student save guard

// ✅ Check-in student numbers (drafts saved ONLY on explicit Save)
let checkinNumberDrafts = new Map(); // uid -> { value: string, keys: string[] }
let pendingCheckin = null;           // { keys, h } awaiting confirmation modal

const $ = (id) => document.getElementById(id);

// ============================================
// 🥇 MEDAL RULES
// ============================================
function tierFor(stars) { return stars >= 3 ? 'Gold' : stars === 2 ? 'Silver' : 'Bronze'; }
function medalFor(tier) { return tier === 'Gold' ? '🥇' : tier === 'Silver' ? '🥈' : tier === 'Bronze' ? '🥉' : ''; }
const INVITE_REQUIRES_GOLD = false;
function isInvitable(h) {
  if ((h.completions || []).length > 0) return true;
  if (!INVITE_REQUIRES_GOLD) return true;
  return (h.awards || []).some(a => (a.stars || 0) >= 3);
}
function safeKey(...parts) { return parts.join('_').replace(/[.#$\/\[\]]/g, '_'); }
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function subjectRule(subject) {
  const s = String(subject || '').trim().toLowerCase();
  if (s.includes('efl')) return { canon: 'EFL', minStars: 3 };
  if (s.includes('erp') || s === 'english') return { canon: 'ERP', minStars: 1 };
  if (s.includes('chinese')) return { canon: 'Chinese', minStars: 1 };
  if (s.includes('math')) return { canon: 'Math', minStars: 1 };
  return null;
}

// ============================================
// 🎟️ CARD HELPERS
// ============================================
function eventDisplayName() {
  const base = String(eventSettings.eventName || `ASHR ${currentEventId}`).trim();
  return /^kumon\b/i.test(base) ? base : `Kumon ${base}`;
}
function shortScanCode(value) {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) >>> 0;
  return 'K' + h.toString(36).toUpperCase().padStart(7, '0');
}
function barcodeDataUrl(value, opts = {}) {
  if (typeof JsBarcode === 'undefined' || !value) return '';
  const canvas = document.createElement('canvas');
  try {
    JsBarcode(canvas, value, Object.assign({
      format: 'CODE128', displayValue: true, fontSize: 14, margin: 8,
      height: 70, width: 3, background: '#ffffff', lineColor: '#000000'
    }, opts));
    return canvas.toDataURL('image/png');
  } catch (err) { console.error('Barcode render error:', err); return ''; }
}
function drawQrMatrixToDataUrl(text, px) {
  if (typeof qrcode !== 'function') return '';
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const margin = 4;
  const scale = Math.max(2, Math.floor(px / (n + margin * 2)));
  const size = (n + margin * 2) * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  return canvas.toDataURL('image/png');
}
async function qrDataUrl(text, size = 280) {
  try {
    const viaMatrix = drawQrMatrixToDataUrl(text, size);
    if (viaMatrix) return viaMatrix;
    if (typeof QRCode !== 'undefined' && typeof QRCode.toDataURL === 'function') {
      const du = await QRCode.toDataURL(text, { width: size, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
      if (du && du.length > 500) return du;
    }
    if (typeof QRCode === 'function') {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(host);
      try {
        new QRCode(host, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
        const c = host.querySelector('canvas');
        if (c) { const du = c.toDataURL('image/png'); if (du && du.length > 500) return du; }
        const im = host.querySelector('img');
        if (im && im.src && im.src.startsWith('data:')) return im.src;
      } finally { host.remove(); }
    }
  } catch (err) { console.error('QR render error:', err); }
  return '';
}
function loadImg(src) {
  return new Promise((res, rej) => {
    if (!src) return rej(new Error('Empty image source'));
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('Image failed to load'));
    i.src = src;
  });
}
function wrapText(ctx, text, maxWidth) {
  const raw = String(text ?? '').trim();
  if (!raw) return ['—'];
  const isCJK = (ch) => /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch);
  const tokens = [];
  raw.split(/\s+/).forEach((word) => {
    if (ctx.measureText(word).width <= maxWidth) { tokens.push(word); return; }
    let cur = '';
    for (const ch of word) {
      if (cur && ctx.measureText(cur + ch).width > maxWidth) { tokens.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) tokens.push(cur);
  });
  const lines = [];
  let line = '';
  tokens.forEach((tok) => {
    const sep = line && (isCJK(line[line.length - 1]) || isCJK(tok[0])) ? '' : ' ';
    const test = line ? line + sep + tok : tok;
    if (line && ctx.measureText(test).width > maxWidth) { lines.push(line); line = tok; }
    else line = test;
  });
  if (line) lines.push(line);
  return lines.length ? lines : ['—'];
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const CARD_FONT = "'Segoe UI','PingFang TC','Microsoft JhengHei',sans-serif";
const CARD_TITLE = 'KUMON ASHR 2026';
const CARD_SUBTITLE = 'Advanced Student Honour Roll 公文式超越學年頒獎典禮';

function applyCardHeaderText() {
  const nameEl = $('icEventName');
  if (nameEl) nameEl.textContent = CARD_TITLE;
  const modal = $('linkCardModal');
  if (!modal) return;
  const walker = document.createTreeWalker(modal, NodeFilter.SHOW_TEXT);
  const hits = [];
  while (walker.nextNode()) {
    if (/Advanced Student Honour Roll|進階學生榮譽榜/.test(walker.currentNode.nodeValue)) hits.push(walker.currentNode);
  }
  hits.forEach((n, i) => { n.nodeValue = i === 0 ? CARD_SUBTITLE : ''; });
}
function familyTimeText(fam) {
  const famId = Object.keys(families).find(fid =>
    (families[fid].memberHonoreeIds || []).some(mid => fam.members.some(m => m.honoreeKey === mid))
  );
  const rsvp = famId ? families[famId]?.rsvp : null;
  if (!rsvp || rsvp.status !== 'attending') return '—';
  const att = new Set(attendingIds(families[famId]));
  const slotIds = new Set();
  if (rsvp.sameTimeslot && rsvp.sharedSlotId) slotIds.add(rsvp.sharedSlotId);
  else Object.entries(rsvp.perStudentSlots || {}).forEach(([k, sid]) => { if (att.has(k) && sid) slotIds.add(sid); });
  const times = [...slotIds]
    .map(sid => timeslots[sid]).filter(Boolean)
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''))
    .map(s => `${s.start} – ${s.end}`);
  return times.length ? times.join(' / ') : '—';
}

// ============================================
// 🧬 SAME-STUDENT MERGE / UNIQUE-STUDENT HELPERS
// ============================================
function studentUid(h) {
  // 🌐 External students never collide with database student numbers
  if (h?.isExternal) return 'ext:' + String(h.studentId || h.studentNumber || '').trim();
  return String(h?.studentNumber || h?.studentId || '').trim();
}
function currentKeyFor(key) {
  if (honorees[key]) return key;
  if (String(key).startsWith('ext_')) return null; // 🌐 deleted external stays deleted
  const sn = String(key).slice(String(key).lastIndexOf('_') + 1).trim();
  if (!sn) return null;
  const found = Object.entries(honorees).find(([, h]) =>
    String(h.studentNumber || h.studentId || '').trim() === sn);
  return found ? found[0] : null;
}
function liveStudentFor(h) {
  if (!h || h.isExternal) return null; // 🌐 never auto-map external records into a center
  const num = String(h.studentNumber || '').trim();
  const sid = String(h.studentId || '').trim();
  const cn = String(h.nameCn || '').trim();
  const en = String(h.nameEn || '').trim();
  if (num) {
    const byNum = allStudentsFlat.find(s => String(s.studentNumber || '').trim() === num);
    if (byNum) return byNum;
  }
  if (sid) {
    const byId = allStudentsFlat.find(s => String(s.id || '') === sid);
    if (byId) return byId;
  }
  if (cn || en) {
    return allStudentsFlat.find(s =>
      (cn && String(s.nameCn || '').trim() === cn) ||
      (en && String(s.namePinyin || '').trim() === en)) || null;
  }
  return null;
}
function resolveHonoreeEntry(key) {
  const ck = currentKeyFor(key);
  if (!ck) return null;
  const rec = honorees[ck];
  const live = liveStudentFor(rec);
  if (!live) return [key, rec];
  const moved = live.centerId !== rec.centerId || String(live.id || '') !== String(rec.studentId || '');
  if (!moved) return [key, rec];
  const newKey = `${live.centerId}_${live.studentNumber || live.id}`;
  const nr = newKey !== ck ? honorees[newKey] : null;
  return [key, {
    ...rec,
    ...(nr ? {
      awards: [...(rec.awards || []), ...(nr.awards || [])],
      completions: [...(rec.completions || []), ...(nr.completions || [])]
    } : {}),
    studentId: live.id,
    studentNumber: live.studentNumber || rec.studentNumber || '',
    centerId: live.centerId,
    centerName: live.centerName || rec.centerName || ''
  }];
}
function dedupeBy(arr, keyFn) {
  const seen = new Set();
  return (arr || []).filter(x => {
    const k = keyFn(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function groupMembersForDisplay(members) {
  const order = [];
  const byId = new Map();
  (members || []).forEach(m => {
    const id = studentUid(m) || m?.honoreeKey || '';
    if (!byId.has(id)) {
      const g = {
        honoreeKey: m.honoreeKey,
        studentId: m.studentId,
        studentNumber: m.studentNumber,
        nameCn: m.nameCn || m.nameEn || '',
        nameEn: m.nameEn || '',
        centerId: m.centerId,
        centerName: m.centerName || '',
        awards: [...(m.awards || [])],
        completions: [...(m.completions || [])],
        barcodes: [{ value: m.barcodeValue || `ASHR${currentEventId}_${m.honoreeKey}` }],
        // 🌐 carry external info through display / export pipelines
        isExternal: !!m.isExternal,
        schoolGrade: m.schoolGrade || '',
        currentLevel: m.currentLevel || '',
        contact: m.contact || '',
        notes: m.notes || '',
        _hasAwards: (m.awards || []).length > 0
      };
      byId.set(id, g);
      order.push(g);
    } else {
      const g = byId.get(id);
      g.awards.push(...(m.awards || []));
      g.completions.push(...(m.completions || []));
      g.barcodes.push({ value: m.barcodeValue || `ASHR${currentEventId}_${m.honoreeKey}` });
      if ((m.awards || []).length && !g._hasAwards) {
        g.centerId = m.centerId;
        g.centerName = m.centerName || g.centerName;
        g._hasAwards = true;
      }
      if (!g.nameCn && (m.nameCn || m.nameEn)) g.nameCn = m.nameCn || m.nameEn;
      if (!g.nameEn && m.nameEn) g.nameEn = m.nameEn;
      g.isExternal = g.isExternal || !!m.isExternal;
      if (!g.schoolGrade && m.schoolGrade) g.schoolGrade = m.schoolGrade;
      if (!g.currentLevel && m.currentLevel) g.currentLevel = m.currentLevel;
      if (!g.contact && m.contact) g.contact = m.contact;
      if (!g.notes && m.notes) g.notes = m.notes;
    }
  });
  order.forEach(g => {
    g.awards = dedupeBy(g.awards, a => `${a.subject}|${a.stars}|${a.reportingMonth || ''}`);
    g.completions = dedupeBy(g.completions, c => `${c.subjectCanon || c.subject}`);
    delete g._hasAwards;
  });
  return order;
}
function countUniqueStudents(members) {
  const seen = new Set();
  (members || []).forEach(m => seen.add(studentUid(m) || m?.honoreeKey || ''));
  return seen.size;
}
function countUniqueFromIds(memberIds) {
  const seen = new Set();
  (memberIds || []).forEach(mid => { const e = resolveHonoreeEntry(mid); seen.add(studentUid(e?.[1]) || mid); });
  return seen.size;
}
function rsvpKeyStatus(rsvp, key) {
  if (!rsvp || !rsvp.status) return 'pending';
  return (rsvp.perStudentStatus || {})[key] || rsvp.status;
}
function attendingIds(fam) {
  const rsvp = fam?.rsvp;
  if (!rsvp || rsvp.status !== 'attending') return [];
  return (fam.memberHonoreeIds || []).filter(k => currentKeyFor(k) && rsvpKeyStatus(rsvp, k) === 'attending');
}
function siblingHonoreeKeys(h, key) {
  const uid = studentUid(h);
  if (!uid) return [key];
  const keys = Object.entries(honorees).filter(([_, hh]) => studentUid(hh) === uid).map(([k]) => k);
  return keys.length ? keys : [key];
}

// ============================================
// INIT
// ============================================
onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.href = 'index.html'; return; }
  applyI18n();
  applyPlaceholders();
  await loadAllCenters();
  onValue(ref(db, 'centers'), () => {
    loadAllCenters().then(() => { refreshAllDynamic(); maybeRepairAfterDeletions(); });
  });
  await loadEventList();
  setupTabs();
  setupControlPanel();
  setupHonorees();
  setupLinks();
  setupRSVPs();
  setupCheckin();
  subscribeToEvent(currentEventId);
  $('page-loader').classList.add('hidden');
  $('mainContent').style.display = 'block';
});

function refreshAllDynamic() {
  renderControlPanel();
  updateEventStatus();
  renderTimeslots();
  renderHonorees();
  renderUnmatched();
  renderLinks();
  renderRSVPs();
  renderSlotCapacity();
  renderCheckinSlots();
}

// ============================================
// DATA LOADING
// ============================================
async function loadAllCenters() {
  try {
    const snap = await get(ref(db, 'centers'));
    allCentersData = {};
    allStudentsFlat = [];
    if (snap.exists()) {
      snap.forEach(c => {
        const v = c.val() || {};
        const centerId = c.key;
        allCentersData[centerId] = {
          ...v,
          key: centerId,
          name: v.name || centerId,
          nameCn: v.nameCn || v.chineseName || v.centerNameCn || '',
          centerCode: String(v.centerCode || v.code || v.externalId || v.exId || v.centreId || '').trim(),
          students: v.students || {},
          studentSiblingLinks: v.studentSiblingLinks || {}
        };
        Object.entries(v.students || {}).forEach(([sid, s]) => {
          allStudentsFlat.push({ id: sid, centerId, centerName: allCentersData[centerId].name, ...s });
        });
      });
    }
  } catch (err) { console.error('Failed to load centers:', err); }
}
async function loadEventList() {
  const snap = await get(ref(db, 'ashrEvents'));
  const select = $('eventSelect');
  select.innerHTML = '';
  if (snap.exists()) {
    Object.keys(snap.val()).sort().reverse().forEach(eid => {
      const opt = document.createElement('option');
      opt.value = eid; opt.textContent = eid;
      if (eid === currentEventId) opt.selected = true;
      select.appendChild(opt);
    });
  }
  if (!select.options.length) {
    const opt = document.createElement('option');
    opt.value = currentEventId; opt.textContent = currentEventId;
    select.appendChild(opt);
  }
  select.onchange = (e) => {
    currentEventId = e.target.value;
    localStorage.setItem('ashr_eventId', currentEventId);
    subscribeToEvent(currentEventId);
  };
  $('newEventBtn').onclick = () => {
    const year = prompt(t('page.newEventPrompt', 'Enter event year/ID (e.g. 2027):'));
    if (year && year.trim()) {
      currentEventId = year.trim();
      localStorage.setItem('ashr_eventId', currentEventId);
      loadEventList();
      subscribeToEvent(currentEventId);
    }
  };
}

// ============================================
// REALTIME SUBSCRIPTIONS
// ============================================
function subscribeToEvent(eventId) {
  unsubscribers.forEach(fn => fn());
  unsubscribers = [];
  honoreesLoaded = false;
  // ✅ never carry number drafts / pending confirmations across events
  checkinNumberDrafts.clear();
  pendingCheckin = null;
  $('checkinConfirmModal')?.classList.add('hidden');
  if ($('checkinSearch')) $('checkinSearch').value = '';
  const base = `ashrEvents/${eventId}`;
  const subs = [
    { path: `${base}/settings`, handler: (snap) => { eventSettings = snap.val() || {}; renderControlPanel(); updateEventStatus(); } },
    { path: `${base}/timeslots`, handler: (snap) => { timeslots = snap.val() || {}; renderTimeslots(); renderSlotCapacity(); renderCheckinSlots(); } },
    { path: `${base}/honorees`, handler: (snap) => { honorees = snap.val() || {}; honoreesLoaded = true; renderHonorees(); renderLinks(); renderRSVPs(); renderCheckinSlots(); maybeRepairAfterDeletions(); } },
    { path: `${base}/families`, handler: (snap) => { families = snap.val() || {}; renderLinks(); renderRSVPs(); renderSlotCapacity(); renderCheckinSlots(); maybeRepairAfterDeletions(); } },
    { path: `${base}/checkins`, handler: (snap) => { checkins = snap.val() || {}; renderCheckinSlots(); } },
    { path: `${base}/unmatched`, handler: (snap) => { unmatchedDb = snap.val() || {}; renderUnmatched(); } },
    { path: `publicAshrLinks/${eventId}`, handler: (snap) => { portalsCache = {}; if (snap.exists()) snap.forEach(c => { portalsCache[c.key] = c.val(); }); renderLinks(); renderRSVPs(); maybeRepairAfterDeletions(); } },
    { path: `${base}/manualMerges`, handler: (snap) => { manualMerges = snap.val() || {}; renderLinks(); renderRSVPs(); renderSlotCapacity(); renderCheckinSlots(); } },
  ];
  subs.forEach(({ path, handler }) => {
    const unsub = onValue(ref(db, path), handler, (err) => console.error(`Listener error on ${path}:`, err));
    unsubscribers.push(() => unsub());
  });
}

// ============================================
// 🧟 ZOMBIE-LINK REPAIR
// ============================================
function maybeRepairAfterDeletions() {
  if (!honoreesLoaded || repairRunning) return;
  const updates = {};

  // 🏫 Heal stale honoree records: the student moved center in the live DB.
  Object.entries(honorees).forEach(([k, h]) => {
    const live = liveStudentFor(h);
    if (!live) return;
    const hBase = `ashrEvents/${currentEventId}/honorees/${k}`;
    if (live.centerId && live.centerId !== h.centerId) {
      updates[`${hBase}/centerId`] = live.centerId;
      updates[`${hBase}/centerName`] = live.centerName || h.centerName || '';
    }
    if (String(live.id || '') !== String(h.studentId || '')) updates[`${hBase}/studentId`] = live.id;
    if (live.studentNumber && !h.studentNumber) updates[`${hBase}/studentNumber`] = live.studentNumber;
  });

  // 🔁 Transfer-aware remap of portal members.
  Object.entries(portalsCache).forEach(([token, p]) => {
    const orig = p.members || [];
    if (!orig.length) return;
    const valid = [...new Set(orig.map(k => currentKeyFor(k)).filter(Boolean))];
    if (valid.length === orig.length && valid.every((k, i) => k === orig[i])) return;
    const base = `publicAshrLinks/${currentEventId}/${token}`;
    if (valid.length) {
      updates[`${base}/members`] = valid;
      updates[`${base}/familyKey`] = valid.slice().sort().join('|');
    } else {
      updates[`${base}/active`] = false;
      updates[`${base}/disabledReason`] = 'honoree-deleted';
    }
  });

  const groups = buildAshrFamilies();
  const groupKeys = new Set(groups.map(g => g.key));
  const coveredByResponded = new Map();
  groups.forEach(g => {
    const pe = Object.entries(portalsCache).find(([_, p]) => p.familyKey === g.key);
    if (!pe) return;
    const fid = pe[1].familyId;
    if (!families[fid]?.rsvp) return;
    g.members.forEach(m => coveredByResponded.set(studentUid(m) || m.honoreeKey, fid));
  });

  const now = new Date().toISOString();
  const migrateMap = (obj) => {
    if (!obj) return null;
    const out = {};
    let touched = false;
    Object.entries(obj).forEach(([k, v]) => {
      const nk = currentKeyFor(k) || k;
      if (nk !== k) touched = true;
      out[nk] = v;
    });
    return touched ? out : null;
  };

  Object.entries(families).forEach(([fid, f]) => {
    if (f.mergedInto || f.supersededBy) return;
    const ids = f.memberHonoreeIds || [];
    const kept = [...new Set(ids.map(k => currentKeyFor(k)).filter(Boolean))];
    const fBase = `ashrEvents/${currentEventId}/families/${fid}`;
    if (!kept.length) {
      if (ids.length || f.rsvp) updates[fBase] = null;
      return;
    }
    if (kept.length !== ids.length || kept.some((k, i) => k !== ids[i])) {
      updates[`${fBase}/memberHonoreeIds`] = kept;
      const ps = migrateMap(f.rsvp?.perStudentStatus);
      const sl = migrateMap(f.rsvp?.perStudentSlots);
      const pr = migrateMap(f.rsvp?.perStudentReasons);
      if (ps) updates[`${fBase}/rsvp/perStudentStatus`] = ps;
      if (sl) updates[`${fBase}/rsvp/perStudentSlots`] = sl;
      if (pr) updates[`${fBase}/rsvp/perStudentReasons`] = pr;
    }
    const ownPortals = Object.entries(portalsCache).filter(([_, p]) => p.familyId === fid);
    if (ownPortals.some(([_, p]) => groupKeys.has(p.familyKey))) return; // still current
    const covers = kept.map(k => coveredByResponded.get(studentUid(honorees[k]) || k));
    if (covers.some(c => !c || c === fid)) return; // not fully superseded — keep
    updates[`${fBase}/rsvp`] = null;
    updates[`${fBase}/memberHonoreeIds`] = null;
    updates[`${fBase}/supersededBy`] = covers[0];
    updates[`${fBase}/supersededAt`] = now;
    ownPortals.forEach(([token, p]) => {
      if (p.active === false) return;
      updates[`publicAshrLinks/${currentEventId}/${token}/active`] = false;
      updates[`publicAshrLinks/${currentEventId}/${token}/disabledReason`] = 'family-superseded';
    });
  });

  if (!Object.keys(updates).length) return;
  repairRunning = true;
  update(ref(db), updates)
    .catch(err => console.error('Portal repair failed:', err))
    .finally(() => { repairRunning = false; });
}

function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'checkin') $('scanInput').focus();
    });
  });
}

// ============================================
// CONTROL PANEL
// ============================================
function setupControlPanel() {
  $('saveSettingsBtn').addEventListener('click', saveSettings);
  $('addSlotBtn').addEventListener('click', addTimeslot);
}
function renderControlPanel() {
  $('setEventName').value = eventSettings.eventName || '';
  $('setEventDate').value = eventSettings.eventDate || '';
  $('setVenue').value = eventSettings.venue || '';
  $('setRsvpDeadline').value = eventSettings.rsvpDeadline || '';
  $('setDefaultCapacity').value = eventSettings.defaultCapacity || 30;
  $('setIsActive').value = String(eventSettings.isActive !== false);
}
function updateEventStatus() {
  const badge = $('eventStatusBadge');
  if (eventSettings.isActive !== false) {
    badge.textContent = `● ${t('st.active', 'Active')}`;
    badge.className = 'event-status active';
  } else {
    badge.textContent = `● ${t('st.inactive', 'Inactive')}`;
    badge.className = 'event-status inactive';
  }
}
async function saveSettings() {
  const settings = {
    eventName: $('setEventName').value.trim(),
    eventDate: $('setEventDate').value,
    venue: $('setVenue').value.trim(),
    rsvpDeadline: $('setRsvpDeadline').value,
    defaultCapacity: parseInt($('setDefaultCapacity').value) || 30,
    isActive: $('setIsActive').value === 'true',
    updatedAt: new Date().toISOString()
  };
  try {
    await update(ref(db, `ashrEvents/${currentEventId}/settings`), settings);
    showToast(t('toast.settings', 'Settings saved!'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}
function renderTimeslots() {
  const list = $('timeslotList');
  list.innerHTML = '';
  const sorted = Object.entries(timeslots).sort((a, b) => (a[1].start || '').localeCompare(b[1].start || ''));
  if (!sorted.length) list.innerHTML = '<p class="hint">—</p>';
  sorted.forEach(([slotId, slot]) => {
    const div = document.createElement('div');
    if (editingSlotId === slotId) {
      div.className = 'timeslot-item editing';
      div.innerHTML = `<input type="time" class="edit-start" value="${escapeHtml(slot.start || '')}"> <span>–</span> <input type="time" class="edit-end" value="${escapeHtml(slot.end || '')}"> <input type="number" class="edit-cap" min="1" value="${slot.capacity || 30}" style="width:80px;"> <div class="slot-actions"> <button class="btn-small primary" data-slot-action="save-edit" data-slot-id="${slotId}">${t('common.save', '💾 Save')}</button> <button class="btn-small secondary" data-slot-action="cancel-edit" data-slot-id="${slotId}">${t('common.cancel', '✖')}</button> </div>`;
    } else {
      div.className = `timeslot-item ${slot.isEnabled === false ? 'disabled' : ''}`;
      div.innerHTML = `<span class="slot-time">${escapeHtml(slot.start || '--:--')} – ${escapeHtml(slot.end || '--:--')}</span> <span class="slot-cap">${escapeHtml(t('cp.capShort', 'Cap'))}: ${slot.capacity || 30}</span> <div class="slot-actions"> <button class="btn-small primary" data-slot-action="edit" data-slot-id="${slotId}">${t('common.edit', '✏️ Edit')}</button> <button class="btn-small ${slot.isEnabled === false ? 'primary' : 'secondary'}" data-slot-action="toggle" data-slot-id="${slotId}"> ${slot.isEnabled === false ? t('links.enable', '▶ Enable') : t('links.disable', '⏸ Disable')} </button> <button class="btn-small danger" data-slot-action="delete" data-slot-id="${slotId}">${t('common.delete', '🗑')}</button> </div>`;
    }
    list.appendChild(div);
  });
  list.querySelectorAll('[data-slot-action]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const slotId = btn.dataset.slotId;
      const action = btn.dataset.slotAction;
      try {
        if (action === 'edit') { editingSlotId = slotId; renderTimeslots(); }
        else if (action === 'cancel-edit') { editingSlotId = null; renderTimeslots(); }
        else if (action === 'save-edit') {
          const row = btn.closest('.timeslot-item');
          const start = row.querySelector('.edit-start').value;
          const end = row.querySelector('.edit-end').value;
          const cap = parseInt(row.querySelector('.edit-cap').value) || 30;
          if (!start || !end) return showToast(t('toast.slotTimes', 'Set start and end times'), 'error');
          if (start >= end) return showToast(t('toast.slotOrder', 'End time must be after start time'), 'error');
          const booked = (computeSlotCounts()[slotId] || {}).students || 0;
          if (cap < booked && !confirm(t('cp.capReduceConfirm', `⚠️ ${booked} students are already booked in this slot but the new capacity is ${cap}. Continue?`, { booked, cap }))) return;
          await update(ref(db, `ashrEvents/${currentEventId}/timeslots/${slotId}`), { start, end, capacity: cap });
          editingSlotId = null;
          renderTimeslots();
          renderSlotCapacity();
          renderCheckinSlots();
          showToast(t('toast.slotUpdated', 'Timeslot updated'), 'success');
        }
        else if (action === 'toggle') {
          const current = timeslots[slotId]?.isEnabled !== false;
          await update(ref(db, `ashrEvents/${currentEventId}/timeslots/${slotId}`), { isEnabled: !current });
        }
        else if (action === 'delete') {
          if (confirm(t('cp.deleteSlotConfirm', 'Delete this timeslot? Students booked in it will lose their slot.'))) {
            await remove(ref(db, `ashrEvents/${currentEventId}/timeslots/${slotId}`));
          }
        }
      } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
    });
  });
}
async function addTimeslot() {
  const start = $('newSlotStart').value;
  const end = $('newSlotEnd').value;
  const cap = parseInt($('newSlotCap').value) || 30;
  if (!start || !end) return showToast(t('toast.slotTimes', 'Set start and end times'), 'error');
  if (start >= end) return showToast(t('toast.slotOrder', 'End time must be after start time'), 'error');
  const slotId = 'slot_' + Date.now();
  await set(ref(db, `ashrEvents/${currentEventId}/timeslots/${slotId}`), { start, end, capacity: cap, isEnabled: true });
  showToast(t('toast.slotAdded', 'Timeslot added'), 'success');
}

// ============================================
// HONOREES
// ============================================
const TAB_TO_CENTER = { champs: 'champs', mk: 'mei keng', ts: 'tap siac', pt: 'pac tat' };

function setupHonorees() {
  $('importExcelBtn').addEventListener('click', () => $('excelFileInput').click());
  $('excelFileInput').addEventListener('change', handleExcelImport);
  $('importCompletersBtn')?.addEventListener('click', () => $('completersFileInput').click());
  $('completersFileInput')?.addEventListener('change', handleCompletersExcelImport);
  $('clearCompletersBtn')?.addEventListener('click', clearCompleters);
  $('exportCompletersBtn')?.addEventListener('click', exportCompleters);
  $('honoreeTypeFilter')?.addEventListener('change', renderHonorees);
  $('clearUnmatchedBtn').addEventListener('click', clearUnmatched);
  $('deleteAllHonoreesBtn').addEventListener('click', deleteAllHonorees);
  $('manualSearchInput').addEventListener('input', handleManualSearch);
  $('manualAddBtn').addEventListener('click', handleManualAdd);
  $('honoreeSearch').addEventListener('input', renderHonorees);
  $('honoreeCenterFilter').addEventListener('change', renderHonorees);
  $('closeEditHonoree').addEventListener('click', () => $('editHonoreeModal').classList.add('hidden'));
  $('cancelEditHonoree').addEventListener('click', () => $('editHonoreeModal').classList.add('hidden'));
  $('addAwardRowBtn').addEventListener('click', () => $('editAwardsList').appendChild(awardEditRow('Math', 3, '')));
  $('saveEditHonoree').addEventListener('click', saveEditHonoree);
  $('closeUnmatchedEdit').addEventListener('click', () => $('unmatchedEditModal').classList.add('hidden'));
  $('umCancelBtn').addEventListener('click', () => $('unmatchedEditModal').classList.add('hidden'));
  $('umSearch').addEventListener('input', umRunSearch);
  $('umSearch').addEventListener('focus', umRunSearch);
  $('umAddAwardBtn').addEventListener('click', () => $('umAwardsList').appendChild(awardEditRow('Math', 3, '')));
  $('umSaveBtn').addEventListener('click', umSave);

  // 🌐 External student modal
  const extBtn = $('openExternalModalBtn');
  if (extBtn) {
    extBtn.textContent = t('hon.extAdd', '🌐 Add External Student');
    extBtn.addEventListener('click', openExternalModal);
  }
  $('closeExternalModal')?.addEventListener('click', closeExternalModal);
  $('extCancelBtn')?.addEventListener('click', closeExternalModal);
  $('extAddAwardBtn')?.addEventListener('click', () => $('extAwardsList').appendChild(awardEditRow('Math', 3, '')));
  $('extSaveBtn')?.addEventListener('click', saveExternalStudent);

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.um-search-wrap')) $('umDropdown').classList.add('hidden');
  });
  populateCenterFilter();
}
function populateCenterFilter() {
  const sel = $('honoreeCenterFilter');
  Object.entries(allCentersData).forEach(([cid, c]) => {
    const opt = document.createElement('option');
    opt.value = cid; opt.textContent = c.name;
    sel.appendChild(opt);
  });
  // 🌐 External / other-center students
  const ext = document.createElement('option');
  ext.value = 'external';
  ext.textContent = t('hon.externalFilter', '🌐 External / Other Centers');
  sel.appendChild(ext);
}

async function handleExcelImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  $('importProgress').classList.remove('hidden');
  $('importSummary').classList.add('hidden');
  try {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { type: 'array' });
    let added = 0, updated = 0, skippedLow = 0, skippedSubject = 0, unmatched = 0;
    const work = JSON.parse(JSON.stringify(honorees || {}));
    const unmatchedUpdates = {};
    const totalSheets = wb.SheetNames.length;
    let idx = 0;
    for (const sheetName of wb.SheetNames) {
      idx++;
      $('importStatusText').textContent = t('imp.processingSheet', `Processing sheet: ${sheetName} (${idx}/${totalSheets})`, { sheet: sheetName, current: idx, total: totalSheets });
      $('importProgressFill').style.width = `${(idx / totalSheets) * 100}%`;
      const centerKey = TAB_TO_CENTER[String(sheetName).toLowerCase().trim()];
      if (!centerKey) continue;
      const centerId = Object.keys(allCentersData).find(cid =>
        cid.toLowerCase().includes(centerKey) || (allCentersData[cid].name || '').toLowerCase().includes(centerKey)
      );
      if (!centerId) continue;
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
      for (const row of rows) {
        const studentNumber = String(row['Student ID'] || '').trim();
        const rawSubject = String(row['Subject'] || '').trim();
        const starsRaw = String(row['ASHR'] || '').trim();
        const reportingMonth = String(row['Reporting Month'] || '').trim();
        const nameAlphabet = String(row['Student Name（Alphabet）'] || row['Student Name (Alphabet)'] || '').trim();
        const nameCn = String(row['Student Name'] || '').trim();
        if (!studentNumber || !rawSubject) continue;
        const rule = subjectRule(rawSubject);
        if (!rule) { skippedSubject++; continue; }
        const starCount = (starsRaw.match(/★/g) || []).length;
        if (starCount < 1 || starCount > 5) { skippedSubject++; continue; }
        if (starCount < rule.minStars) { skippedLow++; continue; }
        const rowKey = safeKey(sheetName, studentNumber, rawSubject, reportingMonth);
        const student = allStudentsFlat.find(s =>
          s.centerId === centerId && String(s.studentNumber || '').trim() === studentNumber
        );
        if (!student) {
          unmatched++;
          unmatchedUpdates[`ashrEvents/${currentEventId}/unmatched/${rowKey}`] = {
            sheetName, studentNumber, nameAlphabet, nameCn,
            subject: rawSubject, stars: starsRaw, reportingMonth,
            centerGuess: centerId,
            createdAt: new Date().toISOString()
          };
          continue;
        }
        if (unmatchedDb[rowKey]) unmatchedUpdates[`ashrEvents/${currentEventId}/unmatched/${rowKey}`] = null;
        const key = `${centerId}_${studentNumber}`;
        const award = { subject: rule.canon, stars: starCount, tier: tierFor(starCount), reportingMonth };
        let h = work[key];
        if (!h) {
          work[key] = {
            studentId: student.id,
            centerId,
            centerName: allCentersData[centerId]?.name || '',
            nameCn: student.nameCn || nameCn,
            nameEn: student.namePinyin || nameAlphabet,
            studentNumber,
            barcodeValue: `ASHR${currentEventId}_${key}`,
            awards: [award],
            createdAt: new Date().toISOString()
          };
          added++;
        } else {
          const existingAward = (h.awards || []).find(a =>
            (subjectRule(a.subject)?.canon || a.subject) === rule.canon && (a.reportingMonth || '') === reportingMonth
          );
          if (existingAward) {
            existingAward.subject = rule.canon;
            existingAward.stars = starCount;
            existingAward.tier = tierFor(starCount);
            updated++;
          } else {
            h.awards = [...(h.awards || []), award];
            added++;
          }
        }
      }
    }
    const updates = {};
    Object.entries(work).forEach(([k, v]) => { updates[`ashrEvents/${currentEventId}/honorees/${k}`] = v; });
    Object.assign(updates, unmatchedUpdates);
    if (Object.keys(updates).length) await update(ref(db), updates);
    $('importProgress').classList.add('hidden');
    $('importSummary').classList.remove('hidden');
    $('importSummary').innerHTML = `<div class="stat-grid"> <div class="stat-card"><div class="stat-value">${added}</div><div class="stat-label">${t('imp.added', 'Added')}</div></div> <div class="stat-card"><div class="stat-value">${updated}</div><div class="stat-label">${t('imp.updated', 'Updated')}</div></div> <div class="stat-card"><div class="stat-value">${skippedLow}</div><div class="stat-label">${t('imp.skipLow', 'Skipped (EFL <3★)')}</div></div> <div class="stat-card"><div class="stat-value">${skippedSubject}</div><div class="stat-label">${t('imp.skipSubject', 'Skipped (subject)')}</div></div> <div class="stat-card"><div class="stat-value">${unmatched}</div><div class="stat-label">${t('imp.unmatched', 'Unmatched')}</div></div> </div>`;
    showToast(`${t('toast.importDone', 'Import complete')}: +${added}, ↻${updated}`, 'success');
  } catch (err) {
    console.error('Import error:', err);
    showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
    $('importProgress').classList.add('hidden');
  }
  e.target.value = '';
}

async function handleCompletersExcelImport(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const progress = $('completersImportProgress');
  const summary = $('completersImportSummary');
  progress?.classList.remove('hidden');
  summary?.classList.add('hidden');
  try {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { type: 'array', cellDates: true });
    let added = 0, updated = 0, newHonorees = 0, skippedSubject = 0, unmatched = 0;
    const work = JSON.parse(JSON.stringify(honorees || {}));
    const touched = new Set();
    const unmatchedUpdates = {};
    const now = new Date().toISOString();
    const totalSheets = wb.SheetNames.length;
    let sheetIdx = 0;
    for (const sheetName of wb.SheetNames) {
      sheetIdx++;
      const statusEl = $('completersImportStatusText');
      const fillEl = $('completersImportProgressFill');
      if (statusEl) statusEl.textContent = t('imp.processingSheet', `Processing sheet: ${sheetName} (${sheetIdx}/${totalSheets})`, { sheet: sheetName, current: sheetIdx, total: totalSheets });
      if (fillEl) fillEl.style.width = `${(sheetIdx / totalSheets) * 100}%`;
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const row = rows[rIdx];
        const rowNo = String(pickRowValue(row, '#', 'No', 'Row') || (rIdx + 2)).trim();
        const nameEn = String(pickRowValue(row, 'English Name', 'EnglishName', 'Student Name (Alphabet)', 'Student Name（Alphabet）') || '').trim();
        const nameCn = String(pickRowValue(row, 'Chinese Name', 'ChineseName', 'Student Name') || '').trim();
        const studentIdExcel = String(pickRowValue(row, 'Student ID', 'StudentID', 'Student Number') || '').trim();
        const subjectOriginal = String(pickRowValue(row, 'Subject') || '').trim();
        if (!studentIdExcel || !subjectOriginal) continue;
        const rule = subjectRule(subjectOriginal);
        if (!rule) { skippedSubject++; continue; }
        const canon = rule.canon;
        const dateOfCompletion = parseExcelDate(pickRowValue(row, 'Date of Completion', 'DateOfCompletion', 'Completion Date'));
        const completerTestDate = parseExcelDate(pickRowValue(row, 'Completer Test Date', 'CompleterTestDate', 'Test Date'));
        const centreIdExcel = String(pickRowValue(row, 'CentreID', 'CenterID', 'Centre ID', 'Center ID') || '').trim();
        const centreNameExcel = String(pickRowValue(row, 'Centre', 'Center', 'Centre Name', 'Center Name') || '').trim();
        const chineseCentreNameExcel = String(pickRowValue(row, 'Chinese Center Name', 'ChineseCentreName', 'Chinese Center') || '').trim();
        const centerId = resolveCompleterCenterId({ centreIdExcel, centreNameExcel, chineseCentreNameExcel });
        const student = centerId
          ? allStudentsFlat.find(s =>
              s.centerId === centerId &&
              (String(s.studentNumber || '').trim() === studentIdExcel || String(s.id || '').trim() === studentIdExcel))
          : null;
        const unmatchedKey = safeKey('completer', studentIdExcel, canon);
        if (!student) {
          unmatched++;
          unmatchedUpdates[`ashrEvents/${currentEventId}/unmatched/${unmatchedKey}`] = {
            sourceType: 'completer', rowNumber: rowNo, sheetName,
            studentId: studentIdExcel, nameEn, nameCn, subjectOriginal, subjectCanon: canon,
            dateOfCompletion, completerTestDate, centreIdExcel, centreNameExcel, chineseCentreNameExcel,
            centerGuess: centerId || null, createdAt: now
          };
          continue;
        }
        if (unmatchedDb[unmatchedKey]) unmatchedUpdates[`ashrEvents/${currentEventId}/unmatched/${unmatchedKey}`] = null;
        const key = `${centerId}_${student.studentNumber || student.id}`;
        touched.add(key);
        let h = work[key];
        if (!h) {
          h = {
            studentId: student.id, centerId,
            centerName: allCentersData[centerId]?.name || centreNameExcel,
            nameCn: student.nameCn || nameCn, nameEn: student.namePinyin || nameEn,
            studentNumber: student.studentNumber || studentIdExcel,
            barcodeValue: `ASHR${currentEventId}_${key}`,
            awards: [], completions: [], createdAt: now
          };
          work[key] = h;
          newHonorees++;
        }
        h.completions = h.completions || [];
        const completion = {
          subject: canon, subjectCanon: canon, subjectOriginal,
          dateOfCompletion, completerTestDate, centreIdExcel, centreNameExcel, chineseCentreNameExcel,
          sourceRow: rowNo, importedAt: now
        };
        const existingCompletion = h.completions.find(c => (c.subjectCanon || c.subject) === canon);
        if (existingCompletion) { Object.assign(existingCompletion, completion); updated++; }
        else { h.completions.push(completion); added++; }
        if (!h.nameCn && nameCn) h.nameCn = nameCn;
        if (!h.nameEn && nameEn) h.nameEn = nameEn;
        h.updatedAt = now;
      }
    }
    const updates = {};
    touched.forEach(k => { updates[`ashrEvents/${currentEventId}/honorees/${k}`] = work[k]; });
    Object.assign(updates, unmatchedUpdates);
    if (Object.keys(updates).length) await update(ref(db), updates);
    progress?.classList.add('hidden');
    if (summary) {
      summary.classList.remove('hidden');
      summary.innerHTML = `<div class="stat-grid"> <div class="stat-card"><div class="stat-value">${added}</div><div class="stat-label">${t('imp.added', 'Added')}</div></div> <div class="stat-card"><div class="stat-value">${updated}</div><div class="stat-label">${t('imp.updated', 'Updated')}</div></div> <div class="stat-card"><div class="stat-value">${newHonorees}</div><div class="stat-label">${t('imp.newHonorees', 'New Honorees')}</div></div> <div class="stat-card"><div class="stat-value">${skippedSubject}</div><div class="stat-label">${t('imp.skipSubject', 'Skipped (subject)')}</div></div> <div class="stat-card"><div class="stat-value">${unmatched}</div><div class="stat-label">${t('imp.unmatched', 'Unmatched')}</div></div> </div>`;
    }
    showToast(`${t('toast.completersImportDone', 'Completers import complete')}: +${added}, ↻${updated}`, 'success');
  } catch (err) {
    console.error('Completers import error:', err);
    showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
    $('completersImportProgress')?.classList.add('hidden');
  }
  e.target.value = '';
}

async function clearCompleters() {
  const honoreeEntries = Object.entries(honorees || {}).filter(([_, h]) => (h.completions || []).length > 0);
  const unmatchedEntries = Object.entries(unmatchedDb || {}).filter(([_, r]) => r.sourceType === 'completer');
  const total = honoreeEntries.length + unmatchedEntries.length;
  if (!total) return showToast(t('toast.noCompleters', 'No completer records'), 'error');
  if (!confirm(t(
    'hon.clearCompletersConfirm',
    `Clear ${honoreeEntries.length} completer honoree record(s) and ${unmatchedEntries.length} unmatched completer row(s)?\n\nHonorees with ASHR awards will remain; completer-only honorees will be removed.`,
    { honorees: honoreeEntries.length, unmatched: unmatchedEntries.length }
  ))) return;
  const updates = {};
  honoreeEntries.forEach(([key, h]) => {
    if ((h.awards || []).length > 0) updates[`ashrEvents/${currentEventId}/honorees/${key}/completions`] = null;
    else updates[`ashrEvents/${currentEventId}/honorees/${key}`] = null;
  });
  unmatchedEntries.forEach(([key]) => { updates[`ashrEvents/${currentEventId}/unmatched/${key}`] = null; });
  try {
    await update(ref(db), updates);
    showToast(t('toast.completersCleared', 'Completers cleared'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

function exportCompleters() {
  const rows = [];
  Object.values(honorees || {}).forEach(h => {
    (h.completions || []).forEach(c => {
      rows.push({
        'English Name': h.nameEn || '',
        'Chinese Name': h.nameCn || '',
        'Student ID': h.studentNumber || '',
        'Subject': c.subjectOriginal || c.subject || c.subjectCanon || '',
        'Date of Completion': c.dateOfCompletion || '',
        'CentreID': c.centreIdExcel || '',
        'Centre': c.centreNameExcel || h.centerName || '',
        'Chinese Center Name': c.chineseCentreNameExcel || '',
        'Completer Test Date': c.completerTestDate || ''
      });
    });
  });
  if (!rows.length) return showToast(t('toast.noCompleters', 'No completer records'), 'error');
  rows.sort((a, b) =>
    String(a['Centre'] || '').localeCompare(String(b['Centre'] || '')) ||
    String(a['Chinese Name'] || a['English Name'] || '').localeCompare(String(b['Chinese Name'] || b['English Name'] || ''))
  );
  downloadExcel(rows, `ASHR_Completers_${currentEventId}.xls`);
  showToast(t('toast.exportOk', 'Exported!'), 'success');
}

function renderUnmatched() {
  const list = $('unmatchedList');
  const rows = Object.entries(unmatchedDb || {});
  if (!rows.length) { list.innerHTML = '<p class="hint">—</p>'; return; }
  rows.sort((a, b) => {
    const sa = a[1].sourceType === 'completer' ? 1 : 0;
    const sb = b[1].sourceType === 'completer' ? 1 : 0;
    if (sa !== sb) return sa - sb;
    return String(a[1].sheetName || a[1].centreNameExcel || '').localeCompare(String(b[1].sheetName || b[1].centreNameExcel || '')) ||
      String(a[1].studentNumber || a[1].studentId || '').localeCompare(String(b[1].studentNumber || b[1].studentId || ''));
  });
  list.innerHTML = `<div class="table-wrap"> <table class="data-table"> <thead> <tr> <th>${t('th.source', 'Source')}</th> <th>${t('th.ref', 'Ref')}</th> <th>${t('th.sid', 'Student ID')}</th> <th>${t('th.nameEn', 'Name (EN)')}</th> <th>${t('th.nameCn', 'Name (CN)')}</th> <th>${t('th.subject', 'Subject')}</th> <th>${t('th.detail', 'Detail')}</th> <th>${t('th.actions', 'Actions')}</th> </tr> </thead> <tbody> ${rows.map(([key, r]) => {
    const isComp = r.sourceType === 'completer';
    const source = isComp ? `🎓 ${escapeHtml(t('hon.typeCompleter', 'Completer'))}` : `🏅 ${escapeHtml(t('hon.typeAward', 'ASHR Award'))}`;
    const refText = isComp ? `${escapeHtml(t('um.row', 'Row'))} ${escapeHtml(r.rowNumber || '')}` : escapeHtml(r.sheetName || '');
    const studentId = escapeHtml(r.studentId || r.studentNumber || '');
    const nameEn = escapeHtml(r.nameEn || r.nameAlphabet || '');
    const nameCn = escapeHtml(r.nameCn || '');
    const subject = escapeHtml(r.subjectOriginal || r.subject || '');
    const centerDisplay = r.centreNameExcel || allCentersData[r.centerGuess]?.name || r.centerGuess || '—';
    const detail = isComp
      ? `${escapeHtml(t('um.completed', 'Completed'))}: ${escapeHtml(r.dateOfCompletion || '—')}<br>${escapeHtml(t('um.testDate', 'Test Date'))}: ${escapeHtml(r.completerTestDate || '—')}<br>${escapeHtml(t('th.center', 'Center'))}: ${escapeHtml(centerDisplay)}`
      : escapeHtml(r.stars || '');
    return `<tr> <td>${source}</td> <td>${refText}</td> <td>${studentId}</td> <td>${nameEn}</td> <td>${nameCn}</td> <td>${subject}</td> <td>${detail}</td> <td> <div style="display:flex;gap:0.4rem;flex-wrap:wrap;"> <button class="btn-small primary" data-um-edit="${escapeHtml(key)}">${t('um.edit', '✏️ Edit')}</button> <button class="btn-small danger" data-um-del="${escapeHtml(key)}">${t('common.delete', '🗑')}</button> </div> </td> </tr>`;
  }).join('')} </tbody> </table> </div>`;
  list.querySelectorAll('[data-um-edit]').forEach(btn => {
    btn.addEventListener('click', () => openUnmatchedEdit(btn.dataset.umEdit));
  });
  list.querySelectorAll('[data-um-del]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm(t('um.deleteConfirm', 'Remove this unmatched record?'))) return;
      try {
        await remove(ref(db, `ashrEvents/${currentEventId}/unmatched/${btn.dataset.umDel}`));
        showToast(t('um.removed', 'Record removed'), 'success');
      } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
    });
  });
}

async function clearUnmatched() {
  const keys = Object.keys(unmatchedDb || {});
  if (!keys.length) return showToast(t('toast.nothingToClear', 'Nothing to clear'), 'error');
  if (!confirm(t('um.clearConfirm', `Clear all ${keys.length} unmatched record(s)?`))) return;
  const updates = {};
  keys.forEach(k => { updates[`ashrEvents/${currentEventId}/unmatched/${k}`] = null; });
  try {
    await update(ref(db), updates);
    showToast(t('toast.cleared', 'List cleared'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

async function deleteAllHonorees() {
  const hCount = Object.keys(honorees).length;
  const fCount = Object.keys(families).length;
  const lCount = Object.keys(portalsCache).length;
  const uCount = Object.keys(unmatchedDb).length;
  if (!hCount && !fCount && !lCount && !uCount) return showToast(t('toast.nothingToDelete', 'Nothing to delete'), 'error');
  if (!confirm(t('hon.deleteAllConfirm1', `⚠️ Delete ALL ${hCount} honoree(s), ${fCount} family RSVP(s), ${uCount} unmatched record(s), all check-ins and ${lCount} invitation link(s) for event "${currentEventId}"?`, { honorees: hCount, families: fCount, unmatched: uCount, links: lCount, eventId: currentEventId }))) return;
  if (!confirm(t('hon.deleteAllConfirm2', 'FINAL CONFIRM — this permanently erases all ASHR data for this event. Continue?'))) return;
  try {
    const updates = {};
    updates[`ashrEvents/${currentEventId}/honorees`] = null;
    updates[`ashrEvents/${currentEventId}/families`] = null;
    updates[`ashrEvents/${currentEventId}/checkins`] = null;
    updates[`ashrEvents/${currentEventId}/unmatched`] = null;
    updates[`publicAshrLinks/${currentEventId}`] = null;
    await update(ref(db), updates);
    showToast(t('toast.allCleared', 'All ASHR data cleared'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

function handleManualSearch(e) {
  const q = e.target.value.trim().toLowerCase();
  const dropdown = $('manualSearchDropdown');
  if (!q) { dropdown.classList.add('hidden'); return; }
  const matches = allStudentsFlat.filter(s => {
    const hay = [s.nameCn, s.namePinyin, s.studentNumber, s.nickname].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }).slice(0, 20);
  dropdown.innerHTML = '';
  if (!matches.length) dropdown.innerHTML = `<div class="result-item" style="color:#999;cursor:default;">${escapeHtml(t('hon.noStudentsFound', 'No students found'))}</div>`;
  else matches.forEach(s => {
    const div = document.createElement('div');
    div.className = 'result-item';
    div.textContent = `${s.nameCn || s.namePinyin} (${s.studentNumber || s.id}) — ${s.centerName}`;
    div.addEventListener('click', () => selectManualStudent(s));
    dropdown.appendChild(div);
  });
  dropdown.classList.remove('hidden');
}
function selectManualStudent(s) {
  selectedManualStudent = s;
  $('manualSearchInput').value = `${s.nameCn || s.namePinyin} (${s.studentNumber || s.id})`;
  $('manualSearchDropdown').classList.add('hidden');
  $('manualAwardForm').classList.remove('hidden');
}
async function handleManualAdd() {
  if (!selectedManualStudent) return showToast(t('toast.selectStudent', 'Select a student first'), 'error');
  const s = selectedManualStudent;
  const subject = $('manualSubject').value;
  const stars = parseInt($('manualStars').value);
  if (subject === 'EFL' && stars < 3) return showToast(t('hon.eflMin', 'EFL requires 3★ or more'), 'error');
  const key = `${s.centerId}_${s.studentNumber || s.id}`;
  const award = { subject, stars, tier: tierFor(stars), reportingMonth: '' };
  try {
    const existing = honorees[key];
    const newAwards = existing ? [...(existing.awards || []), award] : [award];
    if (existing) {
      await update(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), { awards: newAwards });
    } else {
      await set(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), {
        studentId: s.id, centerId: s.centerId, centerName: s.centerName,
        nameCn: s.nameCn || '', nameEn: s.namePinyin || '',
        studentNumber: s.studentNumber || '',
        barcodeValue: `ASHR${currentEventId}_${key}`,
        awards: newAwards,
        createdAt: new Date().toISOString()
      });
    }
    showToast(t('toast.awardAdded', 'Award added'), 'success');
    selectedManualStudent = null;
    $('manualSearchInput').value = '';
    $('manualAwardForm').classList.add('hidden');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

// ============================================
// 🌐 EXTERNAL STUDENT MODAL (not in any center DB)
// ============================================
const EXT_LABELS = [
  ['LblNameEn', 'hon.extNameEn', 'English Name'],
  ['LblNameCn', 'hon.extNameCn', 'Chinese Name'],
  ['LblGrade', 'hon.extGrade', 'School Grade'],
  ['LblCenter', 'hon.extCenter', 'Center Name *'],
  ['LblSid', 'hon.extSid', 'Student ID (optional)'],
  ['LblLevel', 'hon.extLevel', 'Current Level (optional)'],
  ['LblContact', 'hon.extContact', 'Parent Contact (optional)'],
  ['LblNotes', 'hon.extNotes', 'Notes (optional)'],
];
function applyExtLabels(prefix) {
  EXT_LABELS.forEach(([suffix, key, fb]) => {
    const el = $(prefix + suffix);
    if (el) el.textContent = t(key, fb);
  });
}
function applyExtPlaceholders(prefix) {
  const ph = [
    ['Grade', 'hon.extGradePh', 'e.g. P5 / S2'],
    ['CenterName', 'hon.extCenterPh', 'e.g. Kumon ABC Education Center'],
    ['StudentId', 'hon.extSidPh', 'Optional'],
    ['Level', 'hon.extLevelPh', 'e.g. Math G; English F'],
    ['Contact', 'hon.extContactPh', 'Phone / WhatsApp'],
    ['Notes', 'hon.extNotesPh', 'Anything else worth noting…'],
  ];
  ph.forEach(([suffix, key, fb]) => {
    const el = $(prefix + suffix);
    if (el) el.placeholder = t(key, fb);
  });
}
function openExternalModal() {
  $('extTitle').textContent = t('hon.extTitle', '🌐 Add External Student');
  $('extHint').textContent = t('hon.extHint', 'For students who are not in any center database. They receive invitation links, RSVP and check-in like other honorees.');
  applyExtLabels('ext');
  applyExtPlaceholders('ext');
  $('extLblAwards').textContent = t('hon.extAwards', 'Awards (subject & stars)');
  $('extAddAwardBtn').textContent = t('hon.addAwardRow', '+ Add Award');
  $('extCancelBtn').textContent = t('common.cancel', 'Cancel');
  $('extSaveBtn').textContent = t('hon.extSave', '💾 Save Honoree');
  ['extNameEn', 'extNameCn', 'extGrade', 'extCenterName', 'extStudentId', 'extLevel', 'extContact', 'extNotes']
    .forEach(id => { $(id).value = ''; });
  const list = $('extAwardsList');
  list.innerHTML = '';
  list.appendChild(awardEditRow('Math', 3, ''));
  $('externalStudentModal').classList.remove('hidden');
  setTimeout(() => $('extNameEn').focus(), 50);
}
function closeExternalModal() {
  $('externalStudentModal').classList.add('hidden');
}
async function saveExternalStudent() {
  if (extSaving) return;
  const nameEn = $('extNameEn').value.trim();
  const nameCn = $('extNameCn').value.trim();
  const centerName = $('extCenterName').value.trim();
  if (!nameEn && !nameCn) return showToast(t('hon.extNeedName', 'Enter at least one name (English or Chinese)'), 'error');
  if (!centerName) return showToast(t('hon.extNeedCenter', 'Enter the center name'), 'error');
  const rows = [...$('extAwardsList').querySelectorAll('.award-edit-row')];
  const awards = [];
  for (const row of rows) {
    const subject = row.querySelector('.ae-subject').value;
    const stars = parseInt(row.querySelector('.ae-stars').value, 10);
    if (subject === 'EFL' && stars < 3) return showToast(t('hon.eflMin', 'EFL requires 3★ or more'), 'error');
    const dup = awards.find(a => a.subject === subject);
    if (dup) { dup.stars = Math.max(dup.stars, stars); dup.tier = tierFor(dup.stars); }
    else awards.push({ subject, stars, tier: tierFor(stars), reportingMonth: '' });
  }
  if (!awards.length) return showToast(t('hon.needAward', 'Add at least one award'), 'error');
  const token = randomToken(8);
  const key = `ext_${token}`;
  const record = {
    studentId: `ext_${token}`,
    centerId: 'external',
    centerName,
    nameCn,
    nameEn,
    studentNumber: $('extStudentId').value.trim(),
    schoolGrade: $('extGrade').value.trim(),
    currentLevel: $('extLevel').value.trim(),
    contact: $('extContact').value.trim(),
    notes: $('extNotes').value.trim(),
    isExternal: true,
    barcodeValue: `ASHR${currentEventId}_${key}`,
    awards,
    createdAt: new Date().toISOString()
  };
  extSaving = true;
  const btn = $('extSaveBtn');
  btn.disabled = true;
  try {
    await set(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), record);
    closeExternalModal();
    showToast(t('hon.extSaved', '✅ External student added!'), 'success');
  } catch (err) {
    showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error');
  } finally {
    extSaving = false;
    btn.disabled = false;
  }
}

function renderHonorees() {
  const search = ($('honoreeSearch').value || '').toLowerCase();
  const centerFilter = $('honoreeCenterFilter').value;
  const typeFilter = $('honoreeTypeFilter')?.value || 'all';
  const tbody = $('honoreeTableBody');
  tbody.innerHTML = '';
  const entries = Object.entries(honorees).filter(([key, h]) => {
    if (centerFilter && h.centerId !== centerFilter) return false;
    const type = getHonoreeType(h);
    if (typeFilter !== 'all' && type !== typeFilter) return false;
    if (search) {
      const compSubjects = (h.completions || []).map(c => `${c.subject || c.subjectCanon || ''} ${c.subjectOriginal || ''}`).join(' ');
      const hay = [h.nameCn, h.nameEn, h.studentNumber, h.centerName, compSubjects].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  $('honoreeCount').textContent = entries.length;
  entries.forEach(([key, h]) => {
    const type = getHonoreeType(h);
    const typeLabel = type === 'both' ? t('hon.typeBoth', 'Both') : type === 'completer' ? t('hon.typeCompleter', 'Completer') : t('hon.typeAward', 'ASHR Award');
    const typeClass = type === 'both' ? 'tb-both' : type === 'completer' ? 'tb-completer' : 'tb-award';
    const extBadge = h.isExternal ? ` <span class="type-badge tb-external">${escapeHtml(t('hon.extBadge', '🌐 External'))}</span>` : '';
    const awardsHtml = (h.awards || []).map(a =>
      `<span class="award-badge award-${(a.tier || 'bronze').toLowerCase()}">${medalFor(a.tier)} ${escapeHtml(a.subject)} ${'★'.repeat(a.stars || 0)}</span>`
    ).join('');
    const completionsHtml = (h.completions || []).map(c =>
      `<span class="award-badge award-completer">🎓 ${escapeHtml(c.subject || c.subjectCanon || '')} ${escapeHtml(t('hon.completerWord', 'Completer'))}</span>`
    ).join('');
    const tr = document.createElement('tr');
    tr.innerHTML = `<td> <strong>${escapeHtml(h.nameCn || h.nameEn || '')}</strong><br> <small>${escapeHtml(h.nameEn || '')}</small><br> <span class="type-badge ${typeClass}">${escapeHtml(typeLabel)}</span>${extBadge} </td> <td>${escapeHtml(h.centerName || '')}</td> <td>${awardsHtml}${completionsHtml}</td> <td> <div style="display:flex;gap:0.4rem;flex-wrap:wrap;"> <button class="btn-small primary" data-edit-honoree="${escapeHtml(key)}">${t('hon.edit', '✏️ Edit')}</button> <button class="btn-small danger" data-del-honoree="${escapeHtml(key)}">${t('common.delete', '🗑')}</button> </div> </td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('[data-edit-honoree]').forEach(btn => {
    btn.addEventListener('click', () => openEditHonoree(btn.dataset.editHonoree));
  });
  tbody.querySelectorAll('[data-del-honoree]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (confirm(t('hon.deleteOneConfirm', 'Remove this honoree? Their family invitation link will be updated automatically — or disabled if no honoured students remain in that family.'))) {
        await remove(ref(db, `ashrEvents/${currentEventId}/honorees/${btn.dataset.delHonoree}`));
      }
    });
  });
}

// ============================================
// ✏️ EDIT HONOREE MODAL
// ============================================
function awardEditRow(subject, stars, reportingMonth) {
  const div = document.createElement('div');
  div.className = 'award-edit-row';
  div.dataset.rm = reportingMonth || '';
  div.innerHTML = `<select class="ae-subject"> ${['Math', 'Chinese', 'EFL', 'ERP'].map(s => `<option value="${s}" ${s === subject ? 'selected' : ''}>${s}</option>`).join('')} </select> <select class="ae-stars"> ${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${Number(n) === Number(stars) ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')} </select> <button type="button" class="btn-small danger ae-del">${t('common.delete', '🗑')}</button>`;
  div.querySelector('.ae-del').addEventListener('click', () => div.remove());
  return div;
}
function openEditHonoree(key) {
  const h = honorees[key];
  if (!h) return;
  editingHonoreeKey = key;
  $('editHonoreeName').textContent = `${h.nameCn || h.nameEn || ''} (${h.studentNumber || ''}) — ${h.centerName || ''}`;

  // 🌐 External students: editable profile fields
  const extBox = $('extEditFields');
  if (h.isExternal) {
    extBox.classList.remove('hidden');
    $('eeSectionTitle').textContent = t('hon.extEditInfo', '🌐 External student info');
    applyExtLabels('ee');
    applyExtPlaceholders('ee');
    $('eeNameEn').value = h.nameEn || '';
    $('eeNameCn').value = h.nameCn || '';
    $('eeGrade').value = h.schoolGrade || '';
    $('eeCenterName').value = h.centerName || '';
    $('eeStudentId').value = h.studentNumber || '';
    $('eeLevel').value = h.currentLevel || '';
    $('eeContact').value = h.contact || '';
    $('eeNotes').value = h.notes || '';
  } else {
    extBox.classList.add('hidden');
  }

  const list = $('editAwardsList');
  list.innerHTML = '';
  (h.awards || []).forEach(a => list.appendChild(awardEditRow(a.subject, a.stars, a.reportingMonth)));
  if (!list.children.length) list.appendChild(awardEditRow('Math', 3, ''));
  $('editHonoreeModal').classList.remove('hidden');
}
async function saveEditHonoree() {
  const rows = [...$('editAwardsList').querySelectorAll('.award-edit-row')];
  const awards = [];
  for (const row of rows) {
    const subject = row.querySelector('.ae-subject').value;
    const stars = parseInt(row.querySelector('.ae-stars').value, 10);
    if (subject === 'EFL' && stars < 3) return showToast(t('hon.eflMin', 'EFL requires 3★ or more'), 'error');
    const rm = row.dataset.rm || '';
    const dup = awards.find(a => a.subject === subject && (a.reportingMonth || '') === rm);
    if (dup) { dup.stars = Math.max(dup.stars, stars); dup.tier = tierFor(dup.stars); }
    else awards.push({ subject, stars, tier: tierFor(stars), reportingMonth: rm });
  }
  const existing = honorees[editingHonoreeKey];
  const hasCompleter = (existing?.completions || []).length > 0;
  if (!awards.length && !hasCompleter) {
    return showToast(t('hon.needAward', 'Add at least one award'), 'error');
  }
  const payload = { awards: awards.length ? awards : null };

  // 🌐 Persist external profile edits
  if (existing?.isExternal) {
    const nameEn = $('eeNameEn').value.trim();
    const nameCn = $('eeNameCn').value.trim();
    const centerName = $('eeCenterName').value.trim();
    if (!nameEn && !nameCn) return showToast(t('hon.extNeedName', 'Enter at least one name (English or Chinese)'), 'error');
    if (!centerName) return showToast(t('hon.extNeedCenter', 'Enter the center name'), 'error');
    Object.assign(payload, {
      nameEn, nameCn, centerName,
      schoolGrade: $('eeGrade').value.trim(),
      studentNumber: $('eeStudentId').value.trim(),
      currentLevel: $('eeLevel').value.trim(),
      contact: $('eeContact').value.trim(),
      notes: $('eeNotes').value.trim(),
      updatedAt: new Date().toISOString()
    });
  }

  const key = editingHonoreeKey;
  try {
    await update(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), payload);
    showToast(t('hon.updated', 'Updated!'), 'success');
    renderHonorees();
    $('editHonoreeModal').classList.add('hidden');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

// ============================================
// ✅ RESOLVE UNMATCHED MODAL
// ============================================
function populateUmCenters(selectedId) {
  const sel = $('umCenter');
  sel.innerHTML = '';
  Object.entries(allCentersData).forEach(([cid, c]) => {
    const opt = document.createElement('option');
    opt.value = cid; opt.textContent = c.name;
    if (cid === selectedId) opt.selected = true;
    sel.appendChild(opt);
  });
}
function openUnmatchedEdit(key) {
  const r = unmatchedDb[key];
  if (!r) return;
  unmatchedEditKey = key;
  unmatchedEditIsCompleter = r.sourceType === 'completer';
  umSelectedStudent = null;
  $('umSelectedInfo').classList.add('hidden');
  $('umSearch').value = '';
  $('umDropdown').classList.add('hidden');
  populateUmCenters(r.centerGuess || Object.keys(allCentersData)[0] || '');
  const list = $('umAwardsList');
  const label = $('umAwardsLabel');
  const addBtn = $('umAddAwardBtn');
  const saveBtn = $('umSaveBtn');
  list.innerHTML = '';
  if (unmatchedEditIsCompleter) {
    if (label) label.textContent = t('um.completerDetailsLabel', 'Completer details');
    if (addBtn) addBtn.classList.add('hidden');
    if (saveBtn) saveBtn.textContent = t('um.saveCompleter', '💾 Save as Completer');
    const centerDisplay = r.centreNameExcel || allCentersData[r.centerGuess]?.name || r.centerGuess || '—';
    list.innerHTML = `<div class="completer-info"> <p><strong>${escapeHtml(r.nameCn || r.nameEn || '')}</strong> · #${escapeHtml(r.studentId || '')}</p> <p>🎓 ${escapeHtml(r.subjectOriginal || r.subjectCanon || '')} ${escapeHtml(t('hon.typeCompleter', 'Completer'))}</p> <p>${escapeHtml(t('um.completed', 'Completed'))}: ${escapeHtml(r.dateOfCompletion || '—')} · ${escapeHtml(t('um.testDate', 'Test Date'))}: ${escapeHtml(r.completerTestDate || '—')}</p> <p>${escapeHtml(t('th.center', 'Center'))}: ${escapeHtml(centerDisplay)}</p> <p class="hint">${escapeHtml(t('um.completerHint', 'Select the matching student from the database to save this completer record.'))}</p> </div>`;
  } else {
    if (label) label.textContent = t('um.awardsLabel', 'Awards (subject & medals)');
    if (addBtn) addBtn.classList.remove('hidden');
    if (saveBtn) saveBtn.textContent = t('um.save', '💾 Save as Honoree');
    const rule = subjectRule(r.subject);
    const starCount = Math.min(5, Math.max(1, (String(r.stars || '').match(/★/g) || []).length || 3));
    list.appendChild(awardEditRow(rule ? rule.canon : 'Math', starCount, r.reportingMonth || ''));
  }
  $('unmatchedEditModal').classList.remove('hidden');
  setTimeout(() => $('umSearch').focus(), 100);
}
function umRunSearch() {
  const q = $('umSearch').value.trim().toLowerCase();
  const dd = $('umDropdown');
  if (!q) { dd.classList.add('hidden'); return; }
  const preferredCenter = $('umCenter').value;
  const matches = allStudentsFlat.filter(s => {
    const hay = [s.nameCn, s.namePinyin, s.studentNumber].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => (a.centerId === preferredCenter ? 0 : 1) - (b.centerId === preferredCenter ? 0 : 1)).slice(0, 20);
  dd.innerHTML = '';
  if (!matches.length) {
    dd.innerHTML = `<div class="result-item" style="color:#999;cursor:default;">${escapeHtml(t('hon.noStudentsFound', 'No students found'))}</div>`;
    dd.classList.remove('hidden');
    return;
  }
  matches.forEach(s => {
    const div = document.createElement('div');
    div.className = 'result-item';
    div.textContent = `${s.nameCn || s.namePinyin} (${s.studentNumber || s.id}) — ${s.centerName}`;
    div.addEventListener('click', () => umSelectStudent(s));
    dd.appendChild(div);
  });
  dd.classList.remove('hidden');
}
function umSelectStudent(s) {
  umSelectedStudent = s;
  $('umSearch').value = `${s.nameCn || s.namePinyin} (${s.studentNumber || s.id})`;
  $('umDropdown').classList.add('hidden');
  $('umCenter').value = s.centerId;
  const info = $('umSelectedInfo');
  info.classList.remove('hidden');
  info.innerHTML = `✅ <strong>${escapeHtml(s.nameCn || s.namePinyin || '')}</strong> · ${escapeHtml(s.centerName || '')} · #${escapeHtml(s.studentNumber || s.id)}`;
}
async function umSave() {
  if (!umSelectedStudent) return showToast(t('um.selectStudent', '⚠️ Please select a student from the database search.'), 'error');
  const r = unmatchedDb[unmatchedEditKey];
  if (!r) return;
  if (unmatchedEditIsCompleter) {
    const s = umSelectedStudent;
    const centerId = $('umCenter').value || s.centerId;
    const key = `${centerId}_${s.studentNumber || s.id}`;
    const rule = subjectRule(r.subjectOriginal || r.subject);
    const canon = rule?.canon || r.subjectCanon || 'Math';
    const now = new Date().toISOString();
    const completion = {
      subject: canon, subjectCanon: canon,
      subjectOriginal: r.subjectOriginal || r.subject || canon,
      dateOfCompletion: r.dateOfCompletion || '',
      completerTestDate: r.completerTestDate || '',
      centreIdExcel: r.centreIdExcel || '',
      centreNameExcel: r.centreNameExcel || '',
      chineseCentreNameExcel: r.chineseCentreNameExcel || '',
      sourceRow: r.rowNumber || '',
      importedAt: now,
      resolvedManually: true
    };
    try {
      const existing = honorees[key];
      if (existing) {
        const completions = [...(existing.completions || [])];
        const ex = completions.find(c => (c.subjectCanon || c.subject) === canon);
        if (ex) Object.assign(ex, completion);
        else completions.push(completion);
        await update(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), {
          completions, centerId,
          centerName: allCentersData[centerId]?.name || existing.centerName || '',
          updatedAt: now
        });
      } else {
        await set(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), {
          studentId: s.id, centerId,
          centerName: allCentersData[centerId]?.name || '',
          nameCn: s.nameCn || r.nameCn || '',
          nameEn: s.namePinyin || r.nameEn || '',
          studentNumber: s.studentNumber || r.studentId || '',
          barcodeValue: `ASHR${currentEventId}_${key}`,
          awards: [], completions: [completion], createdAt: now
        });
      }
      await remove(ref(db, `ashrEvents/${currentEventId}/unmatched/${unmatchedEditKey}`));
      $('unmatchedEditModal').classList.add('hidden');
      showToast(t('um.completerSaved', '✅ Saved as completer!'), 'success');
    } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
    return;
  }
  const rows = [...$('umAwardsList').querySelectorAll('.award-edit-row')];
  const awards = [];
  for (const row of rows) {
    const subject = row.querySelector('.ae-subject').value;
    const stars = parseInt(row.querySelector('.ae-stars').value, 10);
    if (subject === 'EFL' && stars < 3) return showToast(t('hon.eflMin', 'EFL requires 3★ or more'), 'error');
    const rm = row.dataset.rm || '';
    const dup = awards.find(a => a.subject === subject && (a.reportingMonth || '') === rm);
    if (dup) { dup.stars = Math.max(dup.stars, stars); dup.tier = tierFor(dup.stars); }
    else awards.push({ subject, stars, tier: tierFor(stars), reportingMonth: rm });
  }
  if (!awards.length) return showToast(t('hon.needAward', 'Add at least one award'), 'error');
  const s = umSelectedStudent;
  const centerId = $('umCenter').value || s.centerId;
  const key = `${centerId}_${s.studentNumber || s.id}`;
  try {
    const existing = honorees[key];
    if (existing) {
      const merged = [...(existing.awards || [])];
      awards.forEach(a => {
        const ex = merged.find(m => m.subject === a.subject && (m.reportingMonth || '') === (a.reportingMonth || ''));
        if (ex) { ex.stars = a.stars; ex.tier = a.tier; }
        else merged.push(a);
      });
      await update(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), {
        awards: merged, centerId,
        centerName: allCentersData[centerId]?.name || ''
      });
    } else {
      await set(ref(db, `ashrEvents/${currentEventId}/honorees/${key}`), {
        studentId: s.id, centerId,
        centerName: allCentersData[centerId]?.name || '',
        nameCn: s.nameCn || '', nameEn: s.namePinyin || '',
        studentNumber: s.studentNumber || '',
        barcodeValue: `ASHR${currentEventId}_${key}`,
        awards,
        createdAt: new Date().toISOString()
      });
    }
    await remove(ref(db, `ashrEvents/${currentEventId}/unmatched/${unmatchedEditKey}`));
    $('unmatchedEditModal').classList.add('hidden');
    showToast(t('um.saved', '✅ Added to honorees!'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

// ============================================
// LINKS
// ============================================
function setupLinks() {
  $('linkSearch').addEventListener('input', renderLinks);
  $('linkFilter').addEventListener('change', renderLinks);
  $('generateAllLinksBtn').addEventListener('click', generateAllMissingLinks);
  $('exportMessagesBtn').addEventListener('click', exportInvitationMessages);
  $('closeLinkCard').addEventListener('click', () => $('linkCardModal').classList.add('hidden'));
  $('mergeLinksBtn').addEventListener('click', () => setMergeMode(true));
  $('mergeCancelBtn').addEventListener('click', () => setMergeMode(false));
  $('mergeConfirmBtn').addEventListener('click', mergeSelectedFamilies);
}
function buildAshrFamilies() {
  const invitableEntries = Object.entries(honorees).filter(([_, h]) => isInvitable(h));
  const adj = {};
  Object.entries(allCentersData).forEach(([cid, c]) => {
    Object.entries(c.studentSiblingLinks || {}).forEach(([sid, sibs]) => {
      Object.entries(sibs || {}).forEach(([sibId, v]) => {
        const sc = (v && v.siblingCenterId) || cid;
        const a = `${cid}/${sid}`, b = `${sc}/${sibId}`;
        (adj[a] = adj[a] || new Set()).add(b);
        (adj[b] = adj[b] || new Set()).add(a);
      });
    });
  });
  Object.values(manualMerges || {}).forEach(mg => {
    const nodes = [...new Set((mg.members || [])
      .map(k => honorees[k]).filter(h => h && isInvitable(h))
      .map(h => `${h.centerId}/${h.studentId}`))];
    for (let i = 1; i < nodes.length; i++) {
      (adj[nodes[0]] = adj[nodes[0]] || new Set()).add(nodes[i]);
      (adj[nodes[i]] = adj[nodes[i]] || new Set()).add(nodes[0]);
    }
  });
  const honoreeKeys = new Set(invitableEntries.map(([_, h]) => `${h.centerId}/${h.studentId}`));
  const seen = new Set();
  const familyGroups = [];
  invitableEntries.forEach(([honoreeKey, h]) => {
    const node = `${h.centerId}/${h.studentId}`;
    if (seen.has(node)) return;
    const comp = [];
    const q = [node];
    seen.add(node);
    while (q.length) {
      const n = q.shift();
      comp.push(n);
      (adj[n] || new Set()).forEach(m => { if (!seen.has(m)) { seen.add(m); q.push(m); } });
    }
    const famKeys = comp.filter(k => honoreeKeys.has(k));
    if (!famKeys.length) return;
    const members = famKeys.map(k => {
      const [cid, sid] = k.split('/');
      const entry = invitableEntries.find(([_, hh]) => hh.centerId === cid && hh.studentId === sid);
      return entry ? { honoreeKey: entry[0], ...entry[1] } : null;
    }).filter(Boolean);
    familyGroups.push({ key: members.map(m => m.honoreeKey).sort().join('|'), members });
  });
  return familyGroups;
}
function setMergeMode(on) {
  mergeMode = on;
  if (!on) mergeSelection.clear();
  $('mergeBar').classList.toggle('hidden', !on);
  $('mergeLinksBtn').classList.toggle('hidden', on);
  renderLinks();
}
function updateMergeBar() {
  $('mergeCount').textContent = t('links.mergeCount', `${mergeSelection.size} selected`, { count: mergeSelection.size });
  $('mergeConfirmBtn').disabled = mergeSelection.size < 2;
}
function renderLinks() {
  const familyGroups = buildAshrFamilies();
  const search = ($('linkSearch').value || '').toLowerCase();
  const filter = $('linkFilter').value;
  const tbody = $('linkTableBody');
  tbody.innerHTML = '';
  familyGroups.forEach(fam => {
    const portalEntry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
    const portal = portalEntry ? portalEntry[1] : null;
    const hasLink = !!portal;
    const isDisabled = portal && portal.active === false;
    if (filter === 'hasLink' && !hasLink) return;
    if (filter === 'noLink' && hasLink) return;
    if (filter === 'disabled' && !isDisabled) return;
    const disp = groupMembersForDisplay(fam.members);
    if (search) {
      const hay = disp.flatMap(m => [m.nameCn, m.nameEn]).filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(search)) return;
    }
    const names = disp.map(m => m.nameCn || m.nameEn).join(', ');
    const isMerged = Object.values(manualMerges).some(mg =>
      [...new Set((mg.members || []).filter(k => honorees[k]))].sort().join('|') === fam.key);
    const statusHtml = !hasLink
      ? `<span class="status-badge st-pending">${t('st.noLink', 'No Link')}</span>`
      : isDisabled
        ? `<span class="status-badge st-declined">${t('st.disabled', 'Disabled')}</span>`
        : `<span class="status-badge st-attending">${t('st.active', 'Active')}</span>`;
    const mergeBox = mergeMode
      ? `<input type="checkbox" class="merge-check" data-fam-key="${escapeHtml(fam.key)}" ${mergeSelection.has(fam.key) ? 'checked' : ''} style="margin-right:0.5rem;">`
      : '';
    const mergedBadge = isMerged ? `<span class="type-badge tb-both">🔗 ${t('links.merged', 'Merged')}</span>` : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${mergeBox}<strong>${escapeHtml(names)}</strong> ${mergedBadge}</td> <td>${disp.length}</td> <td>${statusHtml}</td> <td><div style="display:flex;gap:0.4rem;flex-wrap:wrap;"> ${hasLink ? `<button class="btn-small primary" data-link-action="card" data-fam-key="${escapeHtml(fam.key)}">${t('links.card', '📇 Card')}</button>` : ''} <button class="btn-small ${hasLink ? 'secondary' : 'primary'}" data-link-action="gen" data-fam-key="${escapeHtml(fam.key)}"> ${hasLink ? t('links.regen', '♻️ Regen') : t('links.gen', '✨ Generate')} </button> ${hasLink ? `<button class="btn-small secondary" data-link-action="toggle" data-fam-key="${escapeHtml(fam.key)}"> ${isDisabled ? t('links.enable', '▶ Enable') : t('links.disable', '⏸ Disable')} </button>` : ''} </div></td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('.merge-check').forEach(ch => {
    ch.addEventListener('change', () => {
      if (ch.checked) mergeSelection.add(ch.dataset.famKey); else mergeSelection.delete(ch.dataset.famKey);
      updateMergeBar();
    });
  });
  tbody.querySelectorAll('[data-link-action]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const famKey = btn.dataset.famKey;
      const fam = buildAshrFamilies().find(f => f.key === famKey);
      if (!fam) return;
      if (btn.dataset.linkAction === 'gen') await generateFamilyLink(fam);
      else if (btn.dataset.linkAction === 'toggle') await toggleFamilyLink(fam);
      else if (btn.dataset.linkAction === 'card') openLinkCard(fam);
    });
  });
  updateMergeBar();
}

// ============================================
// 🔗 MERGE FAMILY LINKS
// ============================================
function preferStatus(a, b) {
  const rank = s => s === 'attending' ? 3 : s === 'declined' ? 2 : 1;
  return rank(a) >= rank(b) ? a : b;
}
function mergeGuests(a, b) {
  a = a || {}; b = b || {};
  return {
    mom: !!(a.mom || b.mom), dad: !!(a.dad || b.dad),
    grandma: !!(a.grandma || b.grandma), grandpa: !!(a.grandpa || b.grandpa),
    siblings: Math.max(parseInt(a.siblings) || 0, parseInt(b.siblings) || 0),
    others: Math.max(parseInt(a.others) || 0, parseInt(b.others) || 0)
  };
}
async function mergeSelectedFamilies() {
  const groups = buildAshrFamilies().filter(g => mergeSelection.has(g.key));
  if (groups.length < 2) return showToast(t('links.mergeMinErr', 'Select at least 2 families to merge'), 'error');
  const memberKeys = [...new Set(groups.flatMap(g => g.members.map(m => m.honoreeKey)))].sort();
  const newKey = memberKeys.join('|');
  const names = groups.map(g => g.members.map(m => m.nameCn || m.nameEn).join(', ')).join('  +  ');
  if (!confirm(t('links.mergeConfirm', `Merge into ONE family link?\n${names}\n\n${memberKeys.length} students → 1 new link. Old links will be DISABLED.`, { names, count: memberKeys.length }))) return;
  const now = new Date().toISOString();
  const updates = {};
  updates[`ashrEvents/${currentEventId}/manualMerges/mg_${randomToken(8)}`] =
    { members: memberKeys, createdAt: now, createdBy: auth.currentUser?.email || '' };
  const entries = groups.map(g => {
    const pe = Object.entries(portalsCache).find(([_, p]) => p.familyKey === g.key);
    return { group: g, token: pe?.[0] || null, portal: pe?.[1] || null, rec: pe ? (families[pe[1].familyId] || null) : null };
  }).sort((a, b) => ((b.rec?.rsvp?.status ? 1 : 0) - (a.rec?.rsvp?.status ? 1 : 0)));
  const primary = entries[0];
  const primaryFamId = primary.portal?.familyId || ('fam_' + randomToken(8));
  const mergedMembers = new Set(primary.rec?.memberHonoreeIds || []);
  memberKeys.forEach(k => mergedMembers.add(k));
  let mergedRsvp = primary.rec?.rsvp || null;
  entries.slice(1).forEach(en => {
    const r = en.rec?.rsvp;
    if (!r) return;
    if (!mergedRsvp) { mergedRsvp = r; return; }
    const per = { ...(mergedRsvp.perStudentSlots || {}) };
    if (mergedRsvp.sameTimeslot && mergedRsvp.sharedSlotId)
      (primary.rec?.memberHonoreeIds || []).forEach(mid => per[mid] = mergedRsvp.sharedSlotId);
    if (r.sameTimeslot && r.sharedSlotId)
      (en.rec?.memberHonoreeIds || []).forEach(mid => per[mid] = r.sharedSlotId);
    else if (r.perStudentSlots) Object.assign(per, r.perStudentSlots);
    mergedRsvp = {
      ...mergedRsvp, ...r,
      status: preferStatus(mergedRsvp.status, r.status),
      sameTimeslot: false, sharedSlotId: null, perStudentSlots: per,
      guests: mergeGuests(mergedRsvp.guests, r.guests)
    };
  });
  updates[`ashrEvents/${currentEventId}/families/${primaryFamId}/memberHonoreeIds`] = [...mergedMembers];
  if (mergedRsvp) updates[`ashrEvents/${currentEventId}/families/${primaryFamId}/rsvp`] = mergedRsvp;
  entries.slice(1).forEach(en => {
    const fid = en.portal?.familyId;
    if (!fid || fid === primaryFamId) return;
    updates[`ashrEvents/${currentEventId}/families/${fid}/memberHonoreeIds`] = null;
    updates[`ashrEvents/${currentEventId}/families/${fid}/rsvp`] = null;
    updates[`ashrEvents/${currentEventId}/families/${fid}/mergedInto`] = primaryFamId;
    updates[`ashrEvents/${currentEventId}/families/${fid}/mergedAt`] = now;
  });
  updates[`publicAshrLinks/${currentEventId}/${randomToken()}`] =
    { familyKey: newKey, familyId: primaryFamId, active: true, createdAt: now, members: memberKeys };
  entries.forEach(en => { if (en.token) updates[`publicAshrLinks/${currentEventId}/${en.token}/active`] = false; });
  try {
    await update(ref(db), updates);
    setMergeMode(false);
    showToast(t('toast.merged', '✅ Families merged — new link active, old links disabled'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

function pickRowValue(row, ...keys) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff#]+/g, '');
  const map = {};
  Object.keys(row || {}).forEach(k => { map[norm(k)] = row[k]; });
  for (const k of keys) {
    const v = map[norm(k)];
    if (v !== undefined && v !== null && String(v).trim() !== '') return v;
  }
  return '';
}
function normalizeCenterText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/kumon|公文式|education\s*cent(?:re|er)|教育中心|中心|centre|center|[\s\-_.\/()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function scoreCenterTerms(text, terms) {
  if (!text) return 0;
  let score = 0;
  for (const term of terms) {
    const nt = normalizeCenterText(term);
    if (nt && text.includes(nt)) score += nt.length + 1;
  }
  return score;
}
const COMPLETER_CENTER_ALIASES = [
  { id: 'champs', terms: ['champs', '卓思'], abbrev: ['champs'] },
  { id: 'mei keng', terms: ['mei keng', 'meikeng', '美景', 'taipa mei keng', '氹仔美景'], abbrev: ['mk', 'mei-keng', 'meikeng'] },
  { id: 'tap siac', terms: ['tap siac', 'tapsiac', '塔石'], abbrev: ['ts', 'tap-siac', 'tapsiac'] },
  { id: 'pac tat', terms: ['pac tat', 'paktat', '北立', 'taipa pac tat', '氹仔北立'], abbrev: ['pt', 'pac-tat', 'paktat'] }
];
function resolveCompleterCenterId({ centreIdExcel, centreNameExcel, chineseCentreNameExcel }) {
  const code = String(centreIdExcel || '').trim().toUpperCase();
  if (code && allCentersData[code]) return code;
  if (code) {
    const byCode = Object.entries(allCentersData).find(([cid, c]) =>
      String(c.centerCode || '').trim().toUpperCase() === code ||
      String(cid).trim().toUpperCase() === code
    );
    if (byCode) return byCode[0];
  }
  const hay = normalizeCenterText(`${centreNameExcel || ''} ${chineseCentreNameExcel || ''}`);
  let bestId = null, bestScore = 0;
  for (const [cid, c] of Object.entries(allCentersData)) {
    const target = normalizeCenterText(`${cid} ${c.name || ''} ${c.nameCn || ''} ${c.centerCode || ''}`);
    let score = 0;
    for (const alias of COMPLETER_CENTER_ALIASES) {
      const excelScore = scoreCenterTerms(hay, alias.terms) + scoreCenterTerms(hay, alias.abbrev);
      const centerScore = scoreCenterTerms(target, alias.terms) + scoreCenterTerms(target, alias.abbrev);
      if (excelScore > 0 && centerScore > 0) score += excelScore + centerScore;
    }
    if (hay && target) {
      if (hay === target) score += 100;
      else if (hay.includes(target) || target.includes(hay)) score += Math.min(hay.length, target.length);
    }
    if (score > bestScore) { bestScore = score; bestId = cid; }
  }
  return bestScore >= 5 ? bestId : null;
}
function parseExcelDate(value) {
  if (value === undefined || value === null || value === '') return '';
  if (value instanceof Date) return isNaN(value.valueOf()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    const ms = Math.round((value - 25569) * 86400000);
    const d = new Date(ms);
    return isNaN(d.valueOf()) ? '' : d.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  const m = s.match(/^(\d{1,2})[-\s\/.]([A-Za-z]{3,})[-\s\/.](\d{2}|\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const monthKey = m[2].slice(0, 3).toLowerCase();
    const yearRaw = m[3];
    const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const month = months[monthKey];
    if (month !== undefined) {
      let year = Number(yearRaw);
      if (yearRaw.length === 2) year = year < 50 ? 2000 + year : 1900 + year;
      const d = new Date(Date.UTC(year, month, day));
      return isNaN(d.valueOf()) ? s : d.toISOString().slice(0, 10);
    }
  }
  const d = new Date(s);
  return isNaN(d.valueOf()) ? s : d.toISOString().slice(0, 10);
}
function getHonoreeType(h) {
  const hasAward = (h.awards || []).length > 0;
  const hasComp = (h.completions || []).length > 0;
  if (hasAward && hasComp) return 'both';
  if (hasComp) return 'completer';
  return 'award';
}
function randomToken(len = 24) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  return [...a].map(x => chars[x % chars.length]).join('');
}
async function generateFamilyLink(fam) {
  const existing = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
  const token = randomToken();
  const now = new Date().toISOString();
  try {
    if (existing) {
      if (!confirm(t('links.regenConfirm', 'Regenerate link? The old link will be invalidated.'))) return;
      const [oldToken, oldPortal] = existing;
      const updates = {};
      updates[`publicAshrLinks/${currentEventId}/${token}`] = {
        familyKey: fam.key, familyId: oldPortal.familyId, active: true, createdAt: now,
        members: fam.members.map(m => m.honoreeKey)
      };
      updates[`publicAshrLinks/${currentEventId}/${oldToken}`] = null;
      await update(ref(db), updates);
    } else {
      await set(ref(db, `publicAshrLinks/${currentEventId}/${token}`), {
        familyKey: fam.key, familyId: 'fam_' + randomToken(8), active: true, createdAt: now,
        members: fam.members.map(m => m.honoreeKey)
      });
    }
    showToast(t('toast.linkGen', 'Link generated'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}
async function toggleFamilyLink(fam) {
  const entry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
  if (!entry) return;
  const [token, portal] = entry;
  await update(ref(db, `publicAshrLinks/${currentEventId}/${token}`), { active: portal.active === false });
}
async function generateAllMissingLinks() {
  const familyGroups = buildAshrFamilies();
  let count = 0;
  for (const fam of familyGroups) {
    const exists = Object.values(portalsCache).some(p => p.familyKey === fam.key);
    if (!exists) { await generateFamilyLink(fam); count++; }
  }
  showToast(`${count} ${t('toast.linksGen', 'new link(s) generated')}`, 'success');
}

// ============================================
// 📇 INVITATION CARD
// ============================================
async function openLinkCard(fam) {
  const entry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
  if (!entry) return;
  const [token] = entry;
  const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}ashr-invite.html?e=${encodeURIComponent(currentEventId)}&t=${encodeURIComponent(token)}`;
  applyCardHeaderText();
  $('icDate').textContent = eventSettings.eventDate ? new Date(eventSettings.eventDate).toLocaleDateString('en-GB') : '—';
  $('icVenue').textContent = eventSettings.venue || '—';
  $('icTime').textContent = familyTimeText(fam);
  const famCodeEl = $('icFamilyCode');
  if (famCodeEl) { famCodeEl.textContent = ''; famCodeEl.classList.add('hidden'); }
  const studentsDiv = $('icStudents');
  studentsDiv.innerHTML = '';
  groupMembersForDisplay(fam.members).forEach(m => {
    const div = document.createElement('div');
    div.className = 'inv-student';
    const awardsHtml = (m.awards || []).map(a =>
      `<span class="award-badge award-${(a.tier || 'bronze').toLowerCase()}">${medalFor(a.tier)} ${escapeHtml(a.subject)} ${'★'.repeat(a.stars || 0)}</span>`
    ).join('');
    const completionsHtml = (m.completions || []).map(c =>
      `<span class="award-badge award-completer">🎓 ${escapeHtml(c.subject || c.subjectCanon || '')} ${escapeHtml(t('hon.completerWord', 'Completer'))}</span>`
    ).join('');
    div.innerHTML = `<div class="inv-student-name">${escapeHtml(m.nameCn || m.nameEn || '')}</div> <div class="inv-student-center">${escapeHtml(m.centerName || '')} · #${escapeHtml(m.studentNumber || '')}</div> <div class="inv-student-awards">${awardsHtml}${completionsHtml}</div>`;
    studentsDiv.appendChild(div);
  });
  const barcodesDiv = $('icBarcodes');
  barcodesDiv.innerHTML = '';
  groupMembersForDisplay(fam.members).forEach(m => {
    const item = document.createElement('div');
    item.className = 'inv-barcode-item';
    item.innerHTML = m.barcodes.map(b => {
      const dataUrl = barcodeDataUrl(shortScanCode(b.value));
      return (dataUrl
        ? `<img class="inv-barcode-img" src="${dataUrl}" alt="${escapeHtml(b.value)}" style="image-rendering: pixelated; width: auto; max-width: 100%; height: auto;">`
        : `<div class="inv-barcode-fallback">${escapeHtml(b.value)}</div>`);
    }).join('') +
      `<div class="inv-barcode-student">${escapeHtml(m.nameCn || m.nameEn || m.studentNumber || '')}</div>`;
    barcodesDiv.appendChild(item);
  });
  $('linkCardModal').classList.remove('hidden');
  const qrSection = $('icQr')?.closest('.inv-qr-section');
  if (qrSection) qrSection.classList.add('hidden');
  $('lcCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(url); showToast(t('common.copied', 'Copied!'), 'success'); } catch {}
  };
  $('lcWa').onclick = () => {
    const names = groupMembersForDisplay(fam.members).map(m => m.nameCn || m.nameEn).join(', ');
    window.open(`https://wa.me/?text=${encodeURIComponent(t('links.waShareText', `🏅 ${eventDisplayName()} Invitation for ${names}`, { event: eventDisplayName(), names }))}`, '_blank');
  };
  $('lcDownloadPng').onclick = () => downloadCardAsPng(fam);
}

// ============================================
// 🖼️ PNG EXPORT — manual canvas composition
// ============================================
async function buildCardCanvas(fam) {
  const entry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
  if (!entry) return null;
  try {
    const disp = groupMembersForDisplay(fam.members);
    const bcImgs = [];
    for (const m of disp) {
      for (const b of m.barcodes) {
        const du = barcodeDataUrl(shortScanCode(b.value));
        bcImgs.push({ img: await loadImg(du), name: m.nameCn || m.nameEn || m.studentNumber || '' });
      }
    }
    const W = 500, pad = 24, secPad = 16;
    const headerH = 104, divH = 6, footerH = 58;
    const badgeCount = (m) => (m.awards || []).length + (m.completions || []).length;
    const studentH = (m) => 74 + (badgeCount(m) ? 30 : 0);
    const studentsH = 22 + disp.reduce((s, m) => s + studentH(m) + 12, 0);
    const lineH = 20;
    const mctx = document.createElement('canvas').getContext('2d');
    mctx.font = `700 15px ${CARD_FONT}`;
    const colW = (W - 2 * pad) / 2 - 24;
    const fullW = W - 2 * pad - 32;
    const dateLines = wrapText(mctx, eventSettings.eventDate ? new Date(eventSettings.eventDate).toLocaleDateString('en-GB') : '—', colW);
    const timeLines = wrapText(mctx, familyTimeText(fam), colW);
    const venueLines = wrapText(mctx, eventSettings.venue || '—', fullW);
    const row1H = Math.max(dateLines.length, timeLines.length) * lineH;
    const detH = 112 + row1H + (venueLines.length - 1) * lineH;
    const iw = W - 2 * pad - 2 * secPad;
    const bcItems = bcImgs.map(({ img }) => {
      const bw = Math.min(img.naturalWidth, iw - 32);
      const bh = Math.round(bw * (img.naturalHeight / img.naturalWidth));
      return { bw, bh, itemH: 12 + bh + 24 + 12 };
    });
    const bcH = secPad + 22 + bcItems.reduce((s, it) => s + it.itemH + 12, 0) + secPad;
    const H = headerH + divH + 24 + studentsH + 4 + detH + 16 + bcH + 16 + 8 + footerH;
    const S = 2;
    const canvas = document.createElement('canvas');
    canvas.width = W * S; canvas.height = H * S;
    const ctx = canvas.getContext('2d');
    ctx.scale(S, S);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    let y = 0;
    const g = ctx.createLinearGradient(0, 0, W, headerH);
    g.addColorStop(0, '#4682B4'); g.addColorStop(1, '#87CEEB');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = '#fff'; ctx.font = `40px ${CARD_FONT}`;
    ctx.fillText('🏅', pad, 68);
    const title = CARD_TITLE;
    const titleMax = W - pad - (pad + 64);
    let titleSize = 24;
    ctx.font = `800 ${titleSize}px ${CARD_FONT}`;
    while (ctx.measureText(title).width > titleMax && titleSize > 12) {
      titleSize--; ctx.font = `800 ${titleSize}px ${CARD_FONT}`;
    }
    ctx.fillText(title, pad + 64, 50);
    ctx.font = `500 12px ${CARD_FONT}`;
    ctx.fillText(CARD_SUBTITLE, pad + 64, 74);
    y += headerH;
    ctx.fillStyle = '#FFD700'; ctx.fillRect(0, y, W, divH); y += divH + 24;
    ctx.fillStyle = '#4682B4'; ctx.font = `700 11px ${CARD_FONT}`;
    ctx.fillText('HONOURED STUDENT(S) 獲獎學生', pad, y + 11); y += 22;
    disp.forEach((m) => {
      const h = studentH(m);
      ctx.fillStyle = '#f8fafc'; rr(ctx, pad, y, W - 2 * pad, h, 6); ctx.fill();
      ctx.fillStyle = '#FFD700'; ctx.fillRect(pad, y, 4, h);
      ctx.fillStyle = '#333'; ctx.font = `700 16px ${CARD_FONT}`;
      ctx.fillText(m.nameCn || m.nameEn || '', pad + 14, y + 27);
      ctx.fillStyle = '#666'; ctx.font = `12px ${CARD_FONT}`;
      ctx.fillText(`${m.centerName || ''} · #${m.studentNumber || ''}`, pad + 14, y + 47);
      const badges = [
        ...(m.awards || []).map(a => ({ label: `${medalFor(a.tier)} ${a.subject} ${'★'.repeat(a.stars || 0)}`, kind: (a.tier || 'bronze').toLowerCase() })),
        ...(m.completions || []).map(c => ({ label: `🎓 ${c.subject || c.subjectCanon || ''} Completer`, kind: 'completer' }))
      ];
      if (badges.length) {
        let x = pad + 14;
        ctx.font = `700 11px ${CARD_FONT}`;
        badges.forEach(b => {
          const w = ctx.measureText(b.label).width + 18;
          let bg = '#ffedd5', border = '#fdba74', text = '#c2410c';
          if (b.kind === 'gold') { bg = '#fef3c7'; border = '#fde047'; text = '#92400e'; }
          else if (b.kind === 'silver') { bg = '#f1f5f9'; border = '#cbd5e1'; text = '#475569'; }
          else if (b.kind === 'completer') { bg = '#ecfdf5'; border = '#34d399'; text = '#065f46'; }
          ctx.fillStyle = bg; rr(ctx, x, y + 56, w, 22, 11); ctx.fill();
          ctx.strokeStyle = border; ctx.lineWidth = 1; rr(ctx, x, y + 56, w, 22, 11); ctx.stroke();
          ctx.fillStyle = text; ctx.fillText(b.label, x + 9, y + 71);
          x += w + 6;
        });
      }
      y += h + 12;
    });
    y += 4;
    ctx.fillStyle = '#f1f5f9'; rr(ctx, pad, y, W - 2 * pad, detH, 10); ctx.fill();
    const c1 = pad + 16, c2 = pad + (W - 2 * pad) / 2 + 8;
    ctx.font = `600 10px ${CARD_FONT}`; ctx.fillStyle = '#666';
    ctx.fillText('📅 DATE 日期', c1, y + 26);
    ctx.fillText('🕐 TIME 時間', c2, y + 26);
    ctx.font = `700 15px ${CARD_FONT}`; ctx.fillStyle = '#4682B4';
    dateLines.forEach((ln, i) => ctx.fillText(ln, c1, y + 50 + i * lineH));
    timeLines.forEach((ln, i) => ctx.fillText(ln, c2, y + 50 + i * lineH));
    const venueLabelY = y + 50 + row1H + 16;
    ctx.font = `600 10px ${CARD_FONT}`; ctx.fillStyle = '#666';
    ctx.fillText('📍 VENUE 地點', c1, venueLabelY);
    ctx.font = `700 15px ${CARD_FONT}`; ctx.fillStyle = '#4682B4';
    venueLines.forEach((ln, i) => ctx.fillText(ln, c1, venueLabelY + 24 + i * lineH));
    y += detH + 16;
    ctx.setLineDash([5, 4]); ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1.5;
    rr(ctx, pad, y, W - 2 * pad, bcH, 10); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#4682B4'; ctx.font = `700 11px ${CARD_FONT}`;
    ctx.fillText('CHECK-IN BARCODE(S) 報到條碼', pad + secPad, y + secPad + 11);
    let yy = y + secPad + 22;
    bcImgs.forEach((entry2, i) => {
      const it = bcItems[i];
      ctx.fillStyle = '#fafafa'; rr(ctx, pad + secPad, yy, iw, it.itemH, 6); ctx.fill();
      ctx.drawImage(entry2.img, pad + secPad + 16, yy + 12, it.bw, it.bh);
      ctx.fillStyle = '#333'; ctx.font = `600 12px ${CARD_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(entry2.name, W / 2, yy + 12 + it.bh + 18);
      ctx.textAlign = 'left';
      yy += it.itemH + 12;
    });
    y += bcH + 16;
    y += 8;
    ctx.fillStyle = '#4682B4'; ctx.fillRect(0, y, W, footerH);
    ctx.fillStyle = '#fff'; ctx.font = `500 11px ${CARD_FONT}`;
    ctx.fillText('Please present this card at check-in', pad, y + 25);
    ctx.fillText('請於報到時出示此卡', pad, y + 43);
    const names = disp.map(m => m.nameCn || m.nameEn).join('_').replace(/\s+/g, '');
    return { canvas, filename: `ASHR_Invite_${names || 'family'}.png` };
  } catch (err) {
    console.error('PNG render error:', err);
    throw err;
  }
}
async function downloadCardAsPng(fam) {
  try {
    const out = await buildCardCanvas(fam);
    if (!out) return showToast(t('toast.noLink', 'No invitation link for this family'), 'error');
    const a = document.createElement('a');
    a.download = out.filename;
    a.href = out.canvas.toDataURL('image/png');
    a.click();
    showToast(t('toast.cardDownloaded', 'Card downloaded as PNG!'), 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

// ============================================
// 🎟️ BULK CARD EXPORT — every ATTENDING family
// ============================================
let cardsExporting = false;
function getAttendingFamilies() {
  return buildAshrFamilies().filter(fam => {
    const portalEntry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
    const famRec = portalEntry ? families[portalEntry[1].familyId] : null;
    return famRec?.rsvp?.status === 'attending';
  });
}
async function exportAttendingCards() {
  if (cardsExporting) return;
  const fams = getAttendingFamilies().map(fam => {
    const portalEntry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
    const famRec = portalEntry ? families[portalEntry[1].familyId] : null;
    const att = new Set(attendingIds(famRec));
    const members = fam.members.filter(m => att.has(m.honoreeKey));
    return { ...fam, members: members.length ? members : fam.members };
  });
  if (!fams.length) return showToast(t('toast.noAttending', 'No attending families to export'), 'error');
  cardsExporting = true;
  const useZip = typeof JSZip !== 'undefined';
  const zip = useZip ? new JSZip() : null;
  const usedNames = new Set();
  let done = 0, skipped = 0;
  try {
    for (let i = 0; i < fams.length; i++) {
      showToast(`${t('toast.renderCards', 'Rendering cards…')} ${i + 1}/${fams.length}`);
      let out = null;
      try { out = await buildCardCanvas(fams[i]); } catch (err) { console.error('Card render failed:', err); }
      if (!out) { skipped++; continue; }
      let filename = out.filename;
      let dup = 2;
      while (usedNames.has(filename)) filename = out.filename.replace(/\.png$/, `_${dup++}.png`);
      usedNames.add(filename);
      if (useZip) {
        zip.file(filename, out.canvas.toDataURL('image/png').split(',')[1], { base64: true });
      } else {
        const a = document.createElement('a');
        a.download = filename;
        a.href = out.canvas.toDataURL('image/png');
        document.body.appendChild(a); a.click(); a.remove();
        await new Promise(r => setTimeout(r, 400));
      }
      done++;
    }
    if (useZip && done) {
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ASHR_Cards_Attending_${currentEventId}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    showToast(
      done
        ? `${t('toast.cardsOk', 'Cards exported')}: ${done}${skipped ? ` (${skipped} ${t('toast.skipped', 'skipped')})` : ''}${useZip ? ' 📦 .zip' : ''}`
        : t('toast.cardsFail', 'No cards could be rendered'),
      done ? 'success' : 'error'
    );
  } finally {
    cardsExporting = false;
  }
}

// ============================================
// 📤 EXPORT INVITATION MESSAGES → Excel
// ============================================
function inviteMessageCn(name, url) {
  return `家長您好,

恭喜🎉 ${name} 同學於${currentEventId}年8月的進度達到超越學年的水平並獲得獎項，請問 ${name} 能否出席頒獎典禮呢？

誠邀家長預留時間陪同子女出席，共同見證這項值得驕傲的學習里程碑。

📌 頒獎典禮詳情
活動名稱：公文式${currentEventId}年度最終教材完成者及超越學年頒獎典禮
日期：12月12日（星期六）下午
場次（共三場）：
14:00–15:00
16:00–17:00
17:30–18:30

請於${currentEventId}年11月15日或之前，透過以下連結填妥出席登記及選擇出席場次，以便統籌座位及獎項安排：
${url}

如有任何疑問，歡迎回覆查詢。衷心感謝各位家長一直以來的支持，並再次誠摯祝賀同學取得出色的成就！`;
}
function inviteMessageEn(name, url) {
  return `Dear Parent,

Congratulations! 🎉 As of August ${currentEventId}, ${name} has progressed beyond their school grade level and earned an award. Will ${name} be able to attend the awards ceremony?

We cordially invite you to set aside time to accompany your child and witness this proud learning milestone together.

📌 Awards Ceremony Details
Event Name: Kumon ${currentEventId} Program Completers and Advanced Student Awards Ceremony
Date: Saturday, December 12 (Afternoon)
Sessions (Three available):
14:00–15:00
16:00–17:00
17:30–18:30

Please complete the attendance registration and select your preferred session via the link below on or before November 15, ${currentEventId}, to help us coordinate seating and awards:
${url}

If you have any questions, please feel free to reply. Thank you for your continued support, and congratulations once again to your child on their outstanding achievement!`;
}
function centerExcelTab(centerId, centerName) {
  const hay = `${centerId || ''} ${centerName || ''}`.toLowerCase();
  if (hay.includes('champs')) return 'C';
  if (hay.includes('mei keng') || hay.includes('meikeng')) return 'MK';
  if (hay.includes('pac tat') || hay.includes('paktat')) return 'PT';
  if (hay.includes('tap siac') || hay.includes('tapsiac')) return 'TS';
  return String(centerName || centerId || 'Other').replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || 'Other';
}
function exportInvitationMessages() {
  if (typeof XLSX === 'undefined') return showToast(`${t('toast.err', 'Error')}: ${t('toast.xlsxMissing', 'SheetJS (XLSX) not loaded')}`, 'error');
  const familyGroups = buildAshrFamilies();
  const rows = [];
  familyGroups.forEach(fam => {
    const entry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key && p.active !== false);
    if (!entry) return;
    const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}ashr-invite.html?e=${encodeURIComponent(currentEventId)}&t=${encodeURIComponent(entry[0])}`;
    groupMembersForDisplay(fam.members).forEach(m => rows.push({ ...m, inviteUrl: url }));
  });
  if (!rows.length) return showToast(t('toast.noActiveLinks', 'No students with active invitation links yet — generate links first'), 'error');
  const tabMap = {};
  rows.forEach(r => {
    const tab = centerExcelTab(r.centerId, r.centerName);
    (tabMap[tab] = tabMap[tab] || []).push(r);
  });
  const preferred = ['C', 'MK', 'PT', 'TS'];
  const tabNames = [...preferred.filter(x => tabMap[x]), ...Object.keys(tabMap).filter(x => !preferred.includes(x)).sort()];
  const wb = XLSX.utils.book_new();
  tabNames.forEach(tab => {
    const students = tabMap[tab].sort((a, b) =>
      String(a.nameCn || a.nameEn || '').localeCompare(String(b.nameCn || b.nameEn || '')) ||
      String(a.studentNumber || '').localeCompare(String(b.studentNumber || ''))
    );
    const sheetRows = students.map(s => {
      const cnName = s.nameCn || s.nameEn || '';
      const enName = s.nameEn || s.nameCn || '';
      return {
        'Name': [s.nameCn, s.nameEn].filter(Boolean).join(' ') || '—',
        'Message (Chinese)': inviteMessageCn(cnName, s.inviteUrl),
        'Message (English)': inviteMessageEn(enName, s.inviteUrl)
      };
    });
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    ws['!cols'] = [{ wch: 26 }, { wch: 80 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(wb, ws, tab);
  });
  XLSX.writeFile(wb, `ASHR_Invitation_Messages_${currentEventId}.xlsx`);
  showToast(t('toast.messagesExported', `✅ Exported ${rows.length} message(s) — tabs: ${tabNames.join(', ')}`, { count: rows.length, tabs: tabNames.join(', ') }), 'success');
}

// ============================================
// RSVPS & REPORTS
// ============================================
function setupRSVPs() {
  $('rsvpFilter').addEventListener('change', renderRSVPs);
  $('rsvpCenterFilter').addEventListener('change', renderRSVPs);
  populateRsvpCenterFilter();
  populateRsvpTypeFilter();
  const menuBtn = $('exportMenuBtn');
  const menu = $('exportMenu');
  if (menuBtn && menu) {
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.export-menu-wrap')) menu.classList.add('hidden');
    });
  }
  const excelBtn = $('exportExcelBtn');
  const cardsBtn = $('exportCardsBtn');
  const bothBtn = $('exportBothBtn');
  if (excelBtn) excelBtn.addEventListener('click', () => { closeExportMenu(); exportRSVPs(); });
  if (cardsBtn) cardsBtn.addEventListener('click', () => { closeExportMenu(); exportAttendingCards(); });
  if (bothBtn) bothBtn.addEventListener('click', () => { closeExportMenu(); exportRSVPs(); exportAttendingCards(); });
  if (menuBtn) menuBtn.innerHTML = `📤 ${t('exp.menu', 'Export')} ▾`;
  if (excelBtn) excelBtn.innerHTML = `📊 ${t('exp.excel', 'Export Excel')}<small>${t('exp.excelHint', 'RSVP list — all families')}</small>`;
  if (cardsBtn) cardsBtn.innerHTML = `🎟️ ${t('exp.cards', 'Export Cards')}<small>${t('exp.cardsHint', 'Invitation cards — attending students only')}</small>`;
  if (bothBtn) bothBtn.innerHTML = `📦 ${t('exp.both', 'Export Both')}<small>${t('exp.bothHint', 'Excel + attending cards')}</small>`;
}
function closeExportMenu() { $('exportMenu')?.classList.add('hidden'); }
function populateRsvpCenterFilter() {
  const sel = $('rsvpCenterFilter');
  if (!sel) return;
  sel.innerHTML = '';
  const all = document.createElement('option');
  all.value = '';
  all.textContent = t('filter.allCenters', 'All Centers');
  sel.appendChild(all);
  Object.entries(allCentersData).forEach(([cid, c]) => {
    const opt = document.createElement('option');
    opt.value = cid; opt.textContent = c.name;
    sel.appendChild(opt);
  });
  // 🌐 External / other-center students
  const ext = document.createElement('option');
  ext.value = 'external';
  ext.textContent = t('hon.externalFilter', '🌐 External / Other Centers');
  sel.appendChild(ext);
}
function populateRsvpTypeFilter() {
  if ($('rsvpTypeFilter')) return;
  const anchor = $('rsvpCenterFilter') || $('rsvpFilter');
  if (!anchor) return;
  const sel = document.createElement('select');
  sel.id = 'rsvpTypeFilter';
  sel.className = anchor.className;
  sel.style.cssText = anchor.style.cssText;
  [
    ['all', t('filter.allTypes', 'All Types')],
    ['award', t('hon.typeAward', 'ASHR Award')],
    ['completer', t('hon.typeCompleter', 'Completer')],
    ['both', t('hon.typeBoth', 'Both')]
  ].forEach(([v, label]) => {
    const opt = document.createElement('option');
    opt.value = v; opt.textContent = label;
    sel.appendChild(opt);
  });
  sel.addEventListener('change', renderRSVPs);
  anchor.insertAdjacentElement('afterend', sel);
}
function countGuests(g) {
  if (!g) return 0;
  let c = 0;
  if (g.mom) c++;
  if (g.dad) c++;
  if (g.grandma) c++;
  if (g.grandpa) c++;
  c += parseInt(g.siblings) || 0;
  c += parseInt(g.others) || 0;
  return c;
}
function computeSlotCounts() {
  const counts = {};
  Object.keys(timeslots).forEach(sid => { counts[sid] = { students: 0, guests: 0 }; });
  const ordered = buildRsvpRows().slice().sort((a, b) => {
    const ra = a.rsvp?.status ? 1 : 0;
    const rb = b.rsvp?.status ? 1 : 0;
    if (ra !== rb) return rb - ra;
    return String(b.rsvp?.submittedAt || '').localeCompare(String(a.rsvp?.submittedAt || ''));
  });
  const seenUids = new Set();
  ordered.forEach(row => {
    const rsvp = row.rsvp || {};
    const attending = [];
    groupMembersForDisplay(row.members).forEach(m => {
      const uid = studentUid(m) || m.honoreeKey;
      if (seenUids.has(uid)) return;
      seenUids.add(uid);
      const st = rsvp.status ? rsvpKeyStatus(rsvp, m.honoreeKey) : 'pending';
      if (st === 'attending') attending.push(m);
    });
    if (!attending.length) return;
    const guestCount = countGuests(rsvp.guests);
    if (rsvp.sameTimeslot && rsvp.sharedSlotId) {
      if (counts[rsvp.sharedSlotId]) {
        counts[rsvp.sharedSlotId].students += attending.length;
        counts[rsvp.sharedSlotId].guests += guestCount;
      }
    } else if (rsvp.perStudentSlots) {
      const studentSlot = {};
      attending.forEach(m => {
        const sid = rsvp.perStudentSlots[m.honoreeKey];
        if (!sid) return;
        const uid = studentUid(m) || m.honoreeKey;
        if (!studentSlot[uid]) studentSlot[uid] = sid;
      });
      const seats = Object.keys(studentSlot).length || 1;
      Object.values(studentSlot).forEach(sid => {
        if (counts[sid]) {
          counts[sid].students += 1;
          counts[sid].guests += Math.round(guestCount / seats);
        }
      });
    }
  });
  return counts;
}
function buildRsvpRows() {
  const rows = [];
  const matchedFamIds = new Set();
  const coveredUids = new Set();
  buildAshrFamilies().forEach(fam => {
    const portalEntry = Object.entries(portalsCache).find(([_, p]) => p.familyKey === fam.key);
    const portal = portalEntry ? portalEntry[1] : null;
    const famId = portal ? portal.familyId : null;
    const famRec = famId ? families[famId] : null;
    if (famId) matchedFamIds.add(famId);
    if (!portal && !famRec) return;
    const rsvp = famRec?.rsvp || null;
    if (rsvp) fam.members.forEach(m => coveredUids.add(studentUid(m) || m.honoreeKey));
    rows.push({
      famId: famId || fam.key,
      members: fam.members,
      rsvp,
      hasLink: !!portal,
      linkDisabled: portal?.active === false
    });
  });
  const unmatched = Object.entries(families)
    .filter(([famId, famRec]) => !matchedFamIds.has(famId) && !famRec.mergedInto && !famRec.supersededBy)
    .sort((a, b) => String(b[1].rsvp?.submittedAt || '').localeCompare(String(a[1].rsvp?.submittedAt || '')));
  unmatched.forEach(([famId, famRec]) => {
    const members = (famRec.memberHonoreeIds || [])
      .map(mid => {
        const entry = resolveHonoreeEntry(mid);
        return entry ? { honoreeKey: entry[0], ...entry[1] } : null;
      })
      .filter(Boolean)
      .filter(m => !coveredUids.has(studentUid(m) || m.honoreeKey));
    if (!members.length) return;
    if (famRec.rsvp) members.forEach(m => coveredUids.add(studentUid(m) || m.honoreeKey));
    rows.push({ famId, members, rsvp: famRec.rsvp || null, hasLink: false, linkDisabled: false });
  });
  return rows;
}
function renderRSVPs() {
  const filter = $('rsvpFilter').value;
  const centerFilter = $('rsvpCenterFilter')?.value || '';
  const typeFilter = $('rsvpTypeFilter')?.value || 'all';
  const tbody = $('rsvpTableBody');
  tbody.innerHTML = '';
  let attending = 0, declined = 0, pending = 0, totalGuests = 0;
  const rows = buildRsvpRows();
  rows.forEach(row => {
    const rsvp = row.rsvp;
    const ids = (row.members || []).map(m => m.honoreeKey).filter(Boolean);
    if (!rsvp || !rsvp.status) { pending += countUniqueStudents(row.members) || 1; return; }
    const ps = rsvp.perStudentStatus || {};
    const attIds = ids.filter(k => (ps[k] || rsvp.status) === 'attending');
    const decIds = ids.filter(k => (ps[k] || rsvp.status) === 'declined');
    attending += countUniqueFromIds(attIds);
    declined += countUniqueFromIds(decIds);
    if (rsvp.status === 'attending') totalGuests += countGuests(rsvp.guests);
  });
  $('rsvpStats').innerHTML = `<div class="stat-card"><div class="stat-value">${attending}</div><div class="stat-label">${t('stat.attending', 'Attending (students)')}</div></div> <div class="stat-card"><div class="stat-value">${declined}</div><div class="stat-label">${t('stat.declined', 'Declined (students)')}</div></div> <div class="stat-card"><div class="stat-value">${pending}</div><div class="stat-label">${t('stat.pending', 'No Response (students)')}</div></div> <div class="stat-card"><div class="stat-value">${totalGuests}</div><div class="stat-label">${t('stat.guests', 'Total Guests')}</div></div>`;
  let rowNum = 0;
  rows.forEach(row => {
    const rsvp = row.rsvp || {};
    const status = rsvp.status || 'pending';
    if (filter !== 'all' && status !== filter) return;
    let members = row.members || [];
    if (centerFilter) members = members.filter(m => m.centerId === centerFilter);
    if (typeFilter !== 'all') members = members.filter(m => {
      const type = getHonoreeType(m);
      if (typeFilter === 'completer') return type === 'completer' || type === 'both';
      if (typeFilter === 'award') return type === 'award' || type === 'both';
      return type === 'both';
    });
    if ((centerFilter || typeFilter !== 'all') && !members.length) return;
    rowNum++;
    const disp = groupMembersForDisplay(members);
    const memberNames = disp.map(m => m.nameCn || m.nameEn).join(', ') || row.famId;
    const ps = rsvp.perStudentStatus || null;
    const pr = rsvp.perStudentReasons || {};
    const ids = members.map(m => m.honoreeKey).filter(Boolean);
    const attCount = countUniqueFromIds(ids.filter(k => rsvpKeyStatus(rsvp, k) === 'attending'));
    let breakdown = '';
    if (ps && disp.length > 1) {
      breakdown = '<div class="ps-breakdown">' + disp.map(m => {
        const st = rsvpKeyStatus(rsvp, m.honoreeKey);
        return `<div class="${st === 'attending' ? 'ps-yes' : 'ps-no'}">${st === 'attending' ? '✅' : '❌'} ${escapeHtml(m.nameCn || m.nameEn || '')}</div>`;
      }).join('') + '</div>';
    }
    let slotDisplay = '—';
    if (status === 'attending') {
      if (rsvp.sameTimeslot && rsvp.sharedSlotId) {
        const slot = timeslots[rsvp.sharedSlotId];
        slotDisplay = slot ? `${slot.start}–${slot.end}` : rsvp.sharedSlotId;
      } else if (rsvp.perStudentSlots) {
        if (ps) {
          const seen = new Set();
          const parts = [];
          disp.forEach(m => {
            const sid = rsvp.perStudentSlots[m.honoreeKey];
            if (!sid || rsvpKeyStatus(rsvp, m.honoreeKey) !== 'attending') return;
            const uid = studentUid(m) || m.honoreeKey;
            if (seen.has(uid)) return;
            seen.add(uid);
            const slot = timeslots[sid];
            parts.push(`${m.nameCn || m.nameEn}: ${slot ? slot.start : sid}`);
          });
          slotDisplay = parts.join('; ') || '—';
        } else {
          slotDisplay = Object.values(rsvp.perStudentSlots).map(sid => timeslots[sid] ? timeslots[sid].start : sid).join(', ');
        }
      }
    }
    let reasonDisplay = '—';
    if (ps) {
      const parts = [];
      disp.forEach(m => {
        if (rsvpKeyStatus(rsvp, m.honoreeKey) !== 'declined') return;
        const reason = pr[m.honoreeKey] || (rsvp.status === 'declined' ? rsvp.reason : '') || '';
        if (reason) parts.push(`${m.nameCn || m.nameEn}: ${reason}`);
      });
      if (parts.length) reasonDisplay = parts.join('; ');
      else if (rsvp.status === 'declined' && rsvp.reason) reasonDisplay = rsvp.reason;
    } else if (rsvp.status === 'declined' && rsvp.reason) {
      reasonDisplay = rsvp.reason;
    }
    const statusClass = status === 'attending' ? 'st-attending' : status === 'declined' ? 'st-declined' : 'st-pending';
    const studentCount = (ps && attCount !== disp.length) ? `${attCount}/${disp.length}` : (disp.length || row.rsvp?.memberHonoreeIds?.length || 1);
    const actionsHtml = row.rsvp
      ? `<button class="btn-small danger" data-reset-rsvp="${escapeHtml(row.famId)}">🔄 ${t('rsvp.reset', 'Reset')}</button>`
      : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="row-num">${rowNum}</td> <td>${escapeHtml(memberNames)}</td> <td>${studentCount}</td> <td><span class="status-badge ${statusClass}">${t('st.' + status, status)}</span>${breakdown}</td> <td>${escapeHtml(reasonDisplay)}</td> <td>${escapeHtml(slotDisplay)}</td> <td>${countGuests(rsvp.guests)}</td> <td>${rsvp.submittedAt ? new Date(rsvp.submittedAt).toLocaleDateString() : '—'}</td> <td>${actionsHtml}</td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('[data-reset-rsvp]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const famId = btn.dataset.resetRsvp;
      if (!confirm(t('rsvp.resetConfirm', "Reset this family's RSVP? They will need to fill out the form again using their link."))) return;
      try {
        await remove(ref(db, `ashrEvents/${currentEventId}/families/${famId}/rsvp`));
        showToast(t('toast.rsvpReset', '✅ RSVP reset. The link is now fresh for the parents.'), 'success');
      } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
    });
  });
}
function renderSlotCapacity() {
  const counts = computeSlotCounts();
  const tbody = $('slotCapacityBody');
  tbody.innerHTML = '';
  Object.entries(timeslots).sort((a, b) => (a[1].start || '').localeCompare(b[1].start || '')).forEach(([slotId, slot]) => {
    const c = counts[slotId] || { students: 0, guests: 0 };
    const total = c.students + c.guests;
    const isFull = c.students >= (slot.capacity || 30);
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${escapeHtml(slot.start)} – ${escapeHtml(slot.end)}</td> <td><strong>${c.students}</strong></td> <td>${slot.capacity || 30}</td> <td>${c.guests}</td> <td>${total}</td> <td>${isFull ? `<span class="status-badge st-declined">${t('slot.full', 'FULL')}</span>` : slot.isEnabled === false ? `<span class="status-badge st-pending">${t('slot.disabled', 'Disabled')}</span>` : `<span class="status-badge st-attending">${t('slot.open', 'Open')}</span>`}</td>`;
    tbody.appendChild(tr);
  });
}

// ============================================
// 🏫 SCHOOL GRADE & CURRENT LEVEL (from centers DB)
// ============================================
function dbStudentFor(m) {
  if (!m || m.isExternal) return null; // 🌐 external info lives on the honoree record
  const num = String(m.studentNumber || '').trim();
  const sid = String(m.studentId || '').trim();
  const cid = m.centerId || '';
  return allStudentsFlat.find(s => cid && s.centerId === cid && sid && String(s.id || '') === sid)
    || allStudentsFlat.find(s => cid && s.centerId === cid && num && String(s.studentNumber || '').trim() === num)
    || allStudentsFlat.find(s => sid && String(s.id || '') === sid)
    || allStudentsFlat.find(s => num && String(s.studentNumber || '').trim() === num)
    || null;
}
function schoolGradeText(s) {
  if (!s) return '';
  const v = s.schoolGrade ?? s.schoolgrade ?? s.school_grade ?? s.grade ?? s.schoolYear ?? s.schoolClass ?? '';
  return String(v ?? '').trim();
}
function currentLevelText(s) {
  if (!s) return '';
  const flat = s.currentLevel ?? s.level ?? '';
  if (typeof flat === 'string' && flat.trim()) return flat.trim();
  const parts = [];
  const seen = new Set();
  const add = (label, val) => {
    let v = val;
    if (v && typeof v === 'object') v = v.currentLevel ?? v.level ?? v.current ?? v.materialLevel ?? '';
    const txt = String(v ?? '').trim();
    if (!txt) return;
    const key = String(label).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(label ? `${label} ${txt}` : txt);
  };
  const objSrc = (flat && typeof flat === 'object') ? flat : (s.currentLevels || s.levels || s.subjectLevels || null);
  const norm = {};
  Object.entries(objSrc || {}).forEach(([k, v]) => { norm[String(k).toLowerCase()] = v; });
  if (Array.isArray(s.subjects)) {
    s.subjects.forEach(x => add(String(x?.subject || x?.name || '').trim(), x));
  } else if (s.subjects && typeof s.subjects === 'object') {
    Object.entries(s.subjects).forEach(([k, v]) => {
      const key = String(k).toLowerCase();
      if (norm[key] === undefined) norm[key] = v;
    });
  }
  add('Math', norm.math ?? norm.maths ?? s.mathLevel ?? s.currentMathLevel ?? s.mathCurrentLevel);
  add('English', norm.english ?? norm.erp ?? norm.efl ?? s.englishLevel ?? s.erpLevel ?? s.eflLevel ?? s.currentEnglishLevel);
  add('Chinese', norm.chinese ?? s.chineseLevel ?? s.currentChineseLevel);
  if (!parts.length) Object.entries(norm).forEach(([k, v]) => add(k.charAt(0).toUpperCase() + k.slice(1), v));
  return parts.join('; ');
}
function exportRSVPs() {
  const rows = [];
  const seenUids = new Set();
  const ordered = buildRsvpRows().slice().sort((a, b) => {
    const ra = a.rsvp?.status ? 1 : 0;
    const rb = b.rsvp?.status ? 1 : 0;
    if (ra !== rb) return rb - ra;
    return String(b.rsvp?.submittedAt || '').localeCompare(String(a.rsvp?.submittedAt || ''));
  });
  ordered.forEach(row => {
    const rsvp = row.rsvp || {};
    groupMembersForDisplay(row.members).forEach(m => {
      const uid = studentUid(m) || m.honoreeKey;
      if (seenUids.has(uid)) return;
      seenUids.add(uid);
      const st = rsvp.status ? rsvpKeyStatus(rsvp, m.honoreeKey) : 'pending';
      let slotText = '';
      if (st === 'attending') {
        const sid = (rsvp.sameTimeslot && rsvp.sharedSlotId) ? rsvp.sharedSlotId : (rsvp.perStudentSlots || {})[m.honoreeKey];
        const slot = sid ? timeslots[sid] : null;
        slotText = slot ? `${slot.start}–${slot.end}` : (sid || '');
      }
      const dbStudent = dbStudentFor(m);
      rows.push({
        'Student': m.nameCn || m.nameEn,
        'Pinyin': m.nameEn || '',
        'Center': m.centerName || '',
        'School Grade': schoolGradeText(dbStudent) || (m.isExternal ? (m.schoolGrade || '') : ''),
        'Current Level': currentLevelText(dbStudent) || (m.isExternal ? (m.currentLevel || '') : ''),
        'Awards': (m.awards || []).map(a => `${a.subject} ${a.stars}★`).join('; '),
        'Completions': (m.completions || []).map(c => `${c.subject || c.subjectCanon} Completer`).join('; '),
        'RSVP Status': st,
        'Timeslot': slotText,
        'Guests': st === 'attending' ? countGuests(rsvp.guests) : 0,
        'Submitted': rsvp.submittedAt || '',
        'Decline Reason': st === 'declined' ? ((rsvp.perStudentReasons || {})[m.honoreeKey] || rsvp.reason || '') : ''
      });
    });
  });
  if (!rows.length) return showToast(t('toast.noExport', 'No data to export'), 'error');
  downloadExcel(rows, `ASHR_RSVP_${currentEventId}.xls`);
  showToast(t('toast.exportOk', 'Exported!'), 'success');
}
function downloadExcel(rows, filename) {
  const headers = Object.keys(rows[0]);
  let html = '<table><thead><tr>';
  headers.forEach(h => html += `<th>${escapeHtml(h)}</th>`);
  html += '</tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr>';
    headers.forEach(h => html += `<td>${escapeHtml(r[h] || '')}</td>`);
    html += '</tr>';
  });
  html += '</tbody></table>';
  const blob = new Blob([`<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"></head><body>${html}</body></html>`], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// ============================================
// CHECK-IN MODE
// ============================================
function setupCheckin() {
  $('scanInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { handleScanValue(e.target.value.trim()); e.target.value = ''; }
  });
  $('phoneScanBtn').addEventListener('click', startCameraScan);
  $('closeCameraModal').addEventListener('click', stopCameraScan);

  // ✅ Search before Check-in by Timeslot
  $('checkinSearch').addEventListener('input', renderCheckinSlots);
  $('checkinSearchClear').addEventListener('click', () => {
    $('checkinSearch').value = '';
    renderCheckinSlots();
    $('checkinSearch').focus();
  });

  // ✅ Explicit save for student numbers
  $('saveCheckinNumbersBtn').addEventListener('click', saveCheckinNumbers);

  // ✅ Confirmation modal
  $('ccConfirmBtn').addEventListener('click', confirmPendingCheckin);
  $('ccCancelBtn').addEventListener('click', closeCheckinConfirm);
  $('closeCheckinConfirm').addEventListener('click', closeCheckinConfirm);
  document.addEventListener('keydown', (e) => {
    if ($('checkinConfirmModal').classList.contains('hidden')) return;
    if (e.key === 'Enter') { e.preventDefault(); confirmPendingCheckin(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCheckinConfirm(); }
  });

  // 🏷️ Honoree barcodes (print)
  $('honoreeBarcodesBtn').addEventListener('click', openBarcodeModal);
  $('closeBarcodeModal').addEventListener('click', () => $('barcodeModal').classList.add('hidden'));
  $('printBarcodesBtn').addEventListener('click', () => window.print());
}

// ============================================
// ✅ STUDENT NUMBER HELPERS
// ============================================
function storedNumberFor(keys) {
  for (const k of keys) {
    const v = honorees[k]?.checkinNumber;
    if (v !== undefined && v !== null && v !== '') return String(v);
  }
  return '';
}
function draftOrStoredNumber(keys, h) {
  const uid = studentUid(h) || keys[0];
  const draft = checkinNumberDrafts.get(uid);
  if (draft) return draft.value;
  return storedNumberFor(keys);
}
function updateCheckinSaveBar() {
  const btn = $('saveCheckinNumbersBtn');
  const hint = $('checkinDirtyHint');
  if (!btn || !hint) return;
  const count = checkinNumberDrafts.size;
  btn.disabled = count === 0;
  btn.textContent = count
    ? `${t('ci.saveNumbers', '💾 Save Numbers')} (${count})`
    : t('ci.saveNumbers', '💾 Save Numbers');
  hint.textContent = count
    ? `${count} ${t('ci.unsaved', 'unsaved change(s)')}`
    : t('ci.noUnsaved', 'No changes to save');
  hint.classList.toggle('dirty', count > 0);
}
async function saveCheckinNumbers() {
  if (!checkinNumberDrafts.size) return showToast(t('ci.noUnsaved', 'No changes to save'), 'error');
  const updates = {};
  let n = 0;
  checkinNumberDrafts.forEach(({ value, keys }) => {
    const trimmed = String(value).trim();
    const num = trimmed === '' ? null : Number(trimmed);
    const storedVal = (num === null || !isFinite(num)) ? null : num;
    let touched = false;
    keys.forEach(k => {
      if (!honorees[k]) return;
      updates[`ashrEvents/${currentEventId}/honorees/${k}/checkinNumber`] = storedVal;
      honorees[k].checkinNumber = storedVal; // optimistic local update
      touched = true;
    });
    if (touched) n++;
  });
  if (!Object.keys(updates).length) {
    checkinNumberDrafts.clear();
    renderCheckinSlots();
    return showToast(t('ci.noUnsaved', 'No changes to save'), 'error');
  }
  try {
    await update(ref(db), updates);
    checkinNumberDrafts.clear();
    renderCheckinSlots();
    showToast(`${t('ci.savedNumbers', '✅ Numbers saved')} (${n})`, 'success');
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}

// ============================================
// ✅ CHECK-IN CONFIRMATION MODAL
// ============================================
function openCheckinConfirm(keys, h) {
  pendingCheckin = { keys, h };
  const num = draftOrStoredNumber(keys, h);
  const chip = $('ccNumber');
  chip.textContent = num !== '' ? num : '—';
  chip.classList.toggle('empty', num === '');
  $('ccNumberNote').textContent = num !== '' ? '' : t('ci.noNumber', 'Not assigned yet');
  $('ccName').textContent = h.nameCn || h.nameEn || '';
  $('ccSub').textContent = [
    (h.nameCn && h.nameEn) ? h.nameEn : '',
    h.centerName || '',
    h.studentNumber ? `#${h.studentNumber}` : ''
  ].filter(Boolean).join(' · ');
  const dbStudent = dbStudentFor(h);
  $('ccGrade').textContent = schoolGradeText(dbStudent) || (h.isExternal ? String(h.schoolGrade || '') : '') || '—';
  const awardsHtml = (h.awards || []).map(a =>
    `<span class="award-badge award-${(a.tier || 'bronze').toLowerCase()}">${medalFor(a.tier)} ${escapeHtml(a.subject)} ${'★'.repeat(a.stars || 0)}</span>`
  ).join('');
  const completionsHtml = (h.completions || []).map(c =>
    `<span class="award-badge award-completer">🎓 ${escapeHtml(c.subject || c.subjectCanon || '')} ${escapeHtml(t('hon.completerWord', 'Completer'))}</span>`
  ).join('');
  $('ccAwards').innerHTML = (awardsHtml + completionsHtml) || '<span class="hint" style="margin-bottom:0;">—</span>';
  $('checkinConfirmModal').classList.remove('hidden');
  setTimeout(() => $('ccConfirmBtn').focus(), 50);
}
function closeCheckinConfirm() {
  $('checkinConfirmModal').classList.add('hidden');
  pendingCheckin = null;
  if ($('tab-checkin').classList.contains('active')) $('scanInput').focus();
}
async function confirmPendingCheckin() {
  if (!pendingCheckin) return;
  const { keys, h } = pendingCheckin;
  closeCheckinConfirm();
  await performCheckin(keys, h);
}
async function performCheckin(keys, h) {
  const result = $('scanResult');
  try {
    for (const k of keys) await set(ref(db, `ashrEvents/${currentEventId}/checkins/${k}`), {
      checkedInAt: new Date().toISOString(),
      checkedInBy: auth.currentUser?.email || ''
    });
    result.className = 'success';
    result.textContent = `✅ ${h.nameCn || h.nameEn} ${t('toast.checkedIn', 'checked in!')}`;
  } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
}
async function handleScanValue(value, groupKeys = null) {
  if (!value && !groupKeys) return;
  const result = $('scanResult');
  let keys, h;
  if (groupKeys) {
    keys = groupKeys;
    const e = resolveHonoreeEntry(keys[0]);
    h = e ? e[1] : honorees[keys[0]];
  } else {
    let entry = Object.entries(honorees).find(([key, hh]) => {
      const bv = hh.barcodeValue || `ASHR${currentEventId}_${key}`;
      return bv === value || key === value || hh.studentId === value ||
        String(hh.studentNumber || '') === value || shortScanCode(bv) === value;
    });
    if (!entry) {
      // 🏫 Old-center card: match the stored old key / old barcode hash,
      //    then resolve to the student's current record.
      outer:
      for (const f of Object.values(families)) {
        for (const mid of (f.memberHonoreeIds || [])) {
          if (honorees[mid]) continue;
          const oldBv = `ASHR${currentEventId}_${mid}`;
          if (value === oldBv || value === mid || shortScanCode(oldBv) === value) {
            const ck = currentKeyFor(mid);
            if (ck) { entry = [ck, honorees[ck]]; break outer; }
          }
        }
      }
    }
    if (!entry) {
      result.className = 'error';
      result.textContent = `${t('toast.unknownCode', '❌ Unknown barcode')}: ${value}`;
      return;
    }
    const [key, hh] = entry; h = hh; keys = siblingHonoreeKeys(hh, key);
  }
  if (!h) return;
  const famId = Object.keys(families).find(fid => (families[fid].memberHonoreeIds || []).some(mid => {
    if (keys.includes(mid)) return true;
    const ck = currentKeyFor(mid);
    return ck && keys.includes(ck);
  }));
  const rsvp = famId ? families[famId]?.rsvp : null;
  if (!rsvp || rsvp.status !== 'attending') {
    result.className = 'error';
    result.textContent = `⚠️ ${h.nameCn || h.nameEn} ${t('toast.notConfirmed', 'has not confirmed attendance.')}`;
    return;
  }
  // 🔁 Align keys with the family's stored member keys.
  if (famId) {
    const stored = families[famId].memberHonoreeIds || [];
    keys = keys.map(k => stored.find(mid => currentKeyFor(mid) === k) || k);
  }
  const activeKeys = keys.filter(k => rsvpKeyStatus(rsvp, k) !== 'declined');
  if (!activeKeys.length) {
    result.className = 'error';
    result.textContent = `❌ ${h.nameCn || h.nameEn} ${t('toast.studentDeclined', 'has declined attendance for this event.')}`;
    return;
  }
  keys = activeKeys;
  const anyChecked = keys.some(k => checkins[k]);
  if (anyChecked) {
    // Undo stays instant — no confirmation needed.
    try {
      for (const k of keys) if (checkins[k]) await remove(ref(db, `ashrEvents/${currentEventId}/checkins/${k}`));
      result.className = 'success';
      result.textContent = `↩️ ${h.nameCn || h.nameEn} ${t('toast.checkedOut', 'checked OUT.')}`;
    } catch (err) { showToast(`${t('toast.err', 'Error')}: ${err.message}`, 'error'); }
    return;
  }
  // ✅ Every check-in (scan or button) goes through the confirmation modal.
  result.className = '';
  result.textContent = `🔎 ${h.nameCn || h.nameEn} — ${t('ci.pendingConfirm', 'awaiting confirmation…')}`;
  openCheckinConfirm(keys, h);
}
function getConfirmedAttendeesBySlot() {
  const bySlot = {};
  const slotEntries = Object.entries(timeslots).sort((a, b) => (a[1].start || '').localeCompare(b[1].start || ''));
  const uidOf = mid => { const e = resolveHonoreeEntry(mid); return studentUid(e?.[1]) || currentKeyFor(mid) || mid; };
  // Newest submitted RSVP wins when a student sits in more than one family record.
  const famList = Object.values(families)
    .filter(f => f && f.rsvp && f.rsvp.status === 'attending' && !f.mergedInto && !f.supersededBy)
    .sort((a, b) => String(b.rsvp?.submittedAt || '').localeCompare(String(a.rsvp?.submittedAt || '')));
  const placed = new Map(); // uid -> attendee, global across ALL slots
  famList.forEach(fam => {
    const rsvp = fam.rsvp;
    const memberIds = attendingIds(fam);
    const slotForUid = {};
    if (rsvp.sameTimeslot && rsvp.sharedSlotId) {
      memberIds.forEach(mid => { const uid = uidOf(mid); if (!slotForUid[uid]) slotForUid[uid] = rsvp.sharedSlotId; });
    } else if (rsvp.perStudentSlots) {
      memberIds.forEach(mid => {
        const uid = uidOf(mid);
        const sid = rsvp.perStudentSlots[mid];
        if (sid && !(uid in slotForUid)) slotForUid[uid] = sid;
      });
    }
    Object.entries(slotForUid).forEach(([uid, sid]) => {
      if (!sid || !timeslots[sid] || timeslots[sid].isEnabled === false) return;
      const keys = memberIds.filter(mid => uidOf(mid) === uid);
      const e = resolveHonoreeEntry(keys[0]);
      const first = e?.[1];
      if (!first) return;
      const existing = placed.get(uid);
      if (existing) {
        // Already listed (older family record / stale key) — merge keys, do not add a second row.
        keys.forEach(k => { if (!existing.honoreeKeys.includes(k)) existing.honoreeKeys.push(k); });
        return;
      }
      const att = { uid, honoreeKeys: [...keys], honoreeKey: keys[0], ...first };
      placed.set(uid, att);
      (bySlot[sid] = bySlot[sid] || { slot: timeslots[sid], attendees: [] }).attendees.push(att);
    });
  });
  // Preserve timeslot start-time order.
  const ordered = {};
  slotEntries.forEach(([sid]) => { if (bySlot[sid]) ordered[sid] = bySlot[sid]; });
  return ordered;
}
function renderCheckinSlots() {
  const container = $('checkinSlotList');
  const q = ($('checkinSearch')?.value || '').trim().toLowerCase();
  // Keep focus on a number input if a realtime re-render happens mid-typing.
  const activeEl = document.activeElement;
  const focusUid = (activeEl && activeEl.classList && activeEl.classList.contains('checkin-num-input'))
    ? activeEl.dataset.numUid : null;
  container.innerHTML = '';
  const bySlot = getConfirmedAttendeesBySlot();
  let shown = 0;
  Object.entries(bySlot).forEach(([slotId, { slot, attendees }]) => {
    // ✅ Alphabetical order within each timeslot (pinyin/EN name first).
    attendees.sort((a, b) =>
      String(a.nameEn || a.nameCn || '').localeCompare(String(b.nameEn || b.nameCn || ''), 'en', { sensitivity: 'base', numeric: true })
    );
    // ✅ Live name / ID search.
    const filtered = q
      ? attendees.filter(a => [a.nameCn, a.nameEn, a.studentNumber].filter(Boolean).join(' ').toLowerCase().includes(q))
      : attendees;
    if (!filtered.length) return;
    shown += filtered.length;
    const checkedCount = filtered.filter(a => a.honoreeKeys.some(k => checkins[k])).length;
    const section = document.createElement('div');
    section.className = 'checkin-slot-section';
    section.innerHTML = `<div class="checkin-slot-header"> <h4>${escapeHtml(slot.start)} – ${escapeHtml(slot.end)}</h4> <span>${checkedCount}/${filtered.length} ${t('ci.arrived', 'arrived')}</span> </div> ${filtered.map(a => {
      const isChecked = a.honoreeKeys.some(k => checkins[k]);
      const checkedKey = a.honoreeKeys.find(k => checkins[k]);
      const checkTime = isChecked ? new Date(checkins[checkedKey].checkedInAt).toLocaleTimeString() : '';
      const stored = storedNumberFor(a.honoreeKeys);
      const draft = checkinNumberDrafts.get(a.uid);
      const numVal = draft ? draft.value : stored;
      return `<div class="checkin-student-row ${isChecked ? 'checked-in' : ''}">
        <input type="number" class="checkin-num-input ${draft ? 'dirty' : ''}" min="0" step="1" inputmode="numeric"
          placeholder="${escapeHtml(t('ci.numberPh', 'No.'))}" title="${escapeHtml(t('ci.numberTitle', 'Assign a number to this student'))}"
          data-num-uid="${escapeHtml(a.uid)}" data-num-keys="${escapeHtml(a.honoreeKeys.join(','))}"
          value="${escapeHtml(numVal)}">
        <span class="student-name">${escapeHtml(a.nameCn || a.nameEn)}</span>
        ${isChecked ? `<span class="check-time">✓ ${escapeHtml(checkTime)}</span>` : ''}
        <button class="checkin-toggle ${isChecked ? 'uncheck' : 'check'}" data-checkin-keys="${escapeHtml(a.honoreeKeys.join(','))}">
          ${isChecked ? t('ci.undo', 'Undo') : t('ci.check', 'Check In')}
        </button>
      </div>`;
    }).join('')}`;
    container.appendChild(section);
  });
  if (!shown) {
    container.innerHTML = `<p class="hint">${q ? escapeHtml(t('ci.noMatches', 'No students match your search')) : '—'}</p>`;
  }
  // ✅ Number inputs — drafts only; nothing is written until Save is tapped.
  container.querySelectorAll('.checkin-num-input').forEach(inp => {
    inp.addEventListener('input', () => {
      const uid = inp.dataset.numUid;
      const keys = inp.dataset.numKeys.split(',').filter(Boolean);
      const raw = inp.value.trim();
      const stored = storedNumberFor(keys);
      if (raw === stored) checkinNumberDrafts.delete(uid);
      else checkinNumberDrafts.set(uid, { value: raw, keys });
      inp.classList.toggle('dirty', checkinNumberDrafts.has(uid));
      updateCheckinSaveBar();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveCheckinNumbers(); }
    });
  });
  container.querySelectorAll('[data-checkin-keys]').forEach(btn => {
    btn.addEventListener('click', () => handleScanValue('', btn.dataset.checkinKeys.split(',')));
  });
  if (focusUid) {
    const el = container.querySelector(`[data-num-uid="${CSS.escape(focusUid)}"]`);
    if (el) el.focus();
  }
  updateCheckinSaveBar();
}

// ============================================
// 🏷️ HONOREE BARCODES (PRINT)
// ============================================
function openBarcodeModal() {
  const grid = $('barcodeGrid');
  grid.innerHTML = '';
  const bySlot = getConfirmedAttendeesBySlot();
  const slotTextForUid = {};
  Object.entries(bySlot).forEach(([sid, { slot, attendees }]) => {
    attendees.forEach(a => { slotTextForUid[a.uid] = `${slot.start} – ${slot.end}`; });
  });
  const entries = Object.entries(honorees).sort((a, b) =>
    String(a[1].nameEn || a[1].nameCn || '').localeCompare(String(b[1].nameEn || b[1].nameCn || ''), 'en', { sensitivity: 'base' })
  );
  if (!entries.length) {
    grid.innerHTML = '<p class="hint">—</p>';
  } else {
    const seen = new Set();
    entries.forEach(([key, h]) => {
      const uid = studentUid(h) || key;
      if (seen.has(uid)) return;
      seen.add(uid);
      const bv = h.barcodeValue || `ASHR${currentEventId}_${key}`;
      const du = barcodeDataUrl(shortScanCode(bv), { height: 55, width: 2, fontSize: 12, margin: 6 });
      const item = document.createElement('div');
      item.className = 'barcode-item';
      item.innerHTML = (du
        ? `<img src="${du}" alt="${escapeHtml(bv)}" style="max-width:100%;height:auto;image-rendering:pixelated;">`
        : `<div class="inv-barcode-fallback">${escapeHtml(shortScanCode(bv))}</div>`) +
        `<div class="student-name">${escapeHtml(h.nameCn || h.nameEn || '')}</div> <div class="barcode-slot">${escapeHtml(slotTextForUid[uid] || h.centerName || '')}</div>`;
      grid.appendChild(item);
    });
  }
  $('barcodeModal').classList.remove('hidden');
}

async function startCameraScan() {
  if (typeof Html5Qrcode === 'undefined') {
    showToast(t('toast.scannerMissing', 'Scanner library missing — check the html5-qrcode script tag'), 'error');
    return;
  }
  $('cameraModal').classList.remove('hidden');
  const reader = $('cameraReader');
  reader.style.height = '';
  if (html5QrCode && html5QrCode.isScanning) {
    try { await html5QrCode.stop(); } catch (e) {}
  }
  try {
    if (!html5QrCode) {
      const ctorOpts = {};
      if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        ctorOpts.formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.QR_CODE
        ];
      }
      html5QrCode = new Html5Qrcode('cameraReader', ctorOpts);
    }
    await new Promise(r => requestAnimationFrame(r));
    await html5QrCode.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        qrbox: (vw, vh) => ({
          width: Math.floor(Math.min(vw * 0.85, 420)),
          height: Math.floor(Math.min(vw * 0.85 * 0.45, vh * 0.55))
        }),
        videoConstraints: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      },
      (decodedText) => { handleScanValue(decodedText); stopCameraScan(); },
      (errMsg) => {
        if (!startCameraScan._t || Date.now() - startCameraScan._t > 3000) {
          console.warn('[scanner]', errMsg);
          startCameraScan._t = Date.now();
        }
      }
    );
    cameraActive = true;
    requestAnimationFrame(() => {
      const video = reader.querySelector('video');
      if (!video) return;
      const apply = () => { reader.style.height = video.getBoundingClientRect().height + 'px'; };
      apply();
      video.addEventListener('loadedmetadata', apply, { once: true });
      video.addEventListener('resize', apply, { once: true });
    });
  } catch (err) {
    console.error('Camera start failed:', err);
    showToast(`${t('toast.cameraErr', 'Camera error')}: ${err.message || err}`, 'error');
    $('cameraModal').classList.add('hidden');
  }
}
async function stopCameraScan() {
  $('cameraModal').classList.add('hidden');
  if (html5QrCode) {
    try { if (html5QrCode.isScanning) await html5QrCode.stop(); } catch (e) {}
  }
  cameraActive = false;
  $('cameraReader').style.height = '';
}

// ============================================
// UTILITIES
// ============================================
let toastTimer = null;
function showToast(msg, type = 'success') {
  const toast = $('toast');
  toast.textContent = msg;
  toast.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3500);
}
function applyPlaceholders() {
  const ph = {
    manualSearchInput: 'hon.searchPh',
    honoreeSearch: 'hon.filterPh',
    linkSearch: 'links.searchPh',
    scanInput: 'ci.scanPh',
    umSearch: 'um.searchPh',
    checkinSearch: 'ci.searchPh'
  };
  Object.entries(ph).forEach(([id, key]) => {
    const el = $(id);
    if (el) el.placeholder = t(key, el.placeholder);
  });
}
window.addEventListener('beforeunload', () => {
  unsubscribers.forEach(fn => fn());
  if (html5QrCode && cameraActive) html5QrCode.stop().catch(() => {});
});