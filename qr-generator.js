// qr-generator.js — Dynamic QR Code Generator & Live Scan Analytics (Managers Only)
import { db, auth, firebaseConfig, getCentersMeta } from './auth.js';
import {
  ref,
  get,
  set,
  update,
  remove,
  onValue,
  query,
  orderByChild,
  limitToLast
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';
import {
  onAuthStateChanged,
  getAuth,
  signInAnonymously,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';
import { i18nReady, t, currentLanguage } from './qr-generator-i18n.js';
import { logActivity } from './activity-logger.js';

const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const $ = (id) => document.getElementById(id);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* =========================================================
   FIREBASE RTDB RULES TEMPLATES (for Setup Helper)
========================================================= */
const QR_RULES_SNIPPET = `"qrPublicLinks": {
  ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  "$code": {
    ".read": "auth != null"
  }
},
"qrStats": {
  ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  "$qrId": {
    "totals": {
      ".read": "auth != null",
      "$key": { ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "daily": {
      "$day": {
        "$key": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
      }
    },
    "hours": {
      "$hour": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "devices": {
      "$k": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "os": {
      "$k": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "browsers": {
      "$k": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "langs": {
      "$k": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    },
    "channels": {
      "$k": { ".read": "auth != null", ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" }
    }
  }
},
"qrScanLogs": {
  ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
  "$qrId": {
    ".indexOn": ["ts"],
    "$scanId": {
      ".write": "(auth != null && auth.token.firebase.sign_in_provider !== 'anonymous') || (auth != null && !data.exists() && newData.exists())",
      ".validate": "newData.hasChildren(['ts','date','device'])"
    }
  }
},
"qrHealth": {
  "$uid": {
    ".read": "auth != null && auth.uid == $uid",
    ".write": "auth != null && auth.uid == $uid",
    ".validate": "!newData.exists() || newData.isNumber()"
  }
}`;

const FULL_MERGED_RULES = `{
  "rules": {
    "publicFamilyLinks": {
      "$centerId": {
        ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
        "$token": {
          ".read": "auth != null",
          ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
          "students": {
            ".read": "auth != null",
            ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
          },
          "meta": {
            ".read": "auth != null",
            ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
          },
          "requests": { ".read": "auth != null", ".write": "auth != null" }
        }
      }
    },
    "publicAshrLinks": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      "$eventId": { "$token": { ".read": "auth != null" } }
    },
    "ashrEvents": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      "$eventId": {
        "settings": { ".read": "auth != null" },
        "timeslots": { ".read": "auth != null" },
        "honorees": { ".read": "auth != null" },
        "families": { ".read": "auth != null", "$familyId": { ".write": "auth != null" } },
        "checkins": {
          ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
          ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
        }
      }
    },
    "publicInquiryQueue": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".indexOn": ["status", "createdDate", "center"],
      "$inquiryId": {
        ".write": "(auth != null && auth.token.firebase.sign_in_provider !== 'anonymous') || (auth != null && !data.exists() && newData.exists())",
        ".validate": "newData.hasChildren(['name','birthday','phone','center','createdAt','status'])"
      }
    },
    "publicInquiryStats": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      "totals": { ".read": "auth != null", "$key": { ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" } },
      "daily": { ".read": "auth != null", "$day": { "$key": { ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" } } },
      "channels": { ".read": "auth != null", "$key": { ".write": "auth != null", ".validate": "newData.isNumber() && newData.val() >= 0" } },
      "health": { "$uid": { ".write": "auth != null", ".validate": "newData.isNumber()" } }
    },
    "boothIndex": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
    },
    "boothCodes": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
    },
    "boothEvents": {
      "$eventId": {
        ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
        "config": { ".read": "auth != null" },
        "games": { ".read": "auth != null" },
        "counts": {
          ".read": "auth != null", ".write": "auth != null",
          "$gameId": { "$slotId": { ".validate": "newData.isNumber() && newData.val() >= 0" } }
        },
        "registrations": {
          ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
          ".write": "auth != null"
        },
        "seq": {
          ".read": "auth != null", ".write": "auth != null",
          ".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= 999"
        }
      }
    },
${QR_RULES_SNIPPET.split('\n').map((l) => '    ' + l).join('\n')},
    "$everythingElse": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
    }
  }
}`;

/* =========================================================
   STATE
========================================================= */
const state = {
  user: null,
  displayName: '',
  centers: [],
  centerMap: {},
  qrCodes: {},
  qrStats: {},
  drawerLogs: [],
  drawerLogUnsub: null,

  // Filters & view
  search: '',
  centerFilter: 'all',
  statusFilter: 'all',
  categoryFilter: 'all',
  sortBy: 'most_scans',
  viewMode: localStorage.getItem('kumonQrViewMode') === 'table' ? 'table' : 'cards',
  bulkMode: false,
  selectedIds: new Set(),

  // Editor state
  editingId: null,
  editorModuleStyle: 'classic',
  editorCustomLogoDataUrl: '',

  // Drawer & Share state
  activeDrawerId: null,
  drawerTab: 'overview',
  trendDays: 14,
  shareQrId: null,

  // Health probe
  probe: { staffOk: null, publicReadOk: null, publicTrackOk: null, running: false },
  rulesBannerDismissed: false,
  ruleTab: 'snippet',

  // Cached Kumon logo image
  kumonLogoImg: null,
  kumonLogoLoaded: false
};

/* =========================================================
   HELPERS
========================================================= */
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function getEmpPositions(obj) {
  if (!obj) return [];
  if (Array.isArray(obj.positions)) return obj.positions.filter(Boolean);
  if (obj.position) return [obj.position];
  return [];
}

function normalizeText(v) {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function lastNDays(n) {
  const days = [];
  const d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    days.push(localDateKey(dt));
  }
  return days;
}

function randomCode(len = 6) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return [...arr].map((x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
}

function makeQrId() {
  return `qr_${Date.now().toString(36)}_${randomCode(4).toLowerCase()}`;
}

function sanitizeCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

function sanitizeChannel(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
}

function getBaseSiteUrl() {
  const url = new URL('./', window.location.href);
  return url.href.replace(/\/+$/, '');
}

function getTrackingUrl(code, channel = '') {
  const base = `${getBaseSiteUrl()}/qr.html?c=${encodeURIComponent(code || '')}`;
  const ch = sanitizeChannel(channel);
  return ch && ch !== 'qr' ? `${base}&ch=${encodeURIComponent(ch)}` : base;
}

function normalizeUrlInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let candidate = s;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    candidate = 'https://' + candidate;
  }
  try {
    const u = new URL(candidate);
    if (!['http:', 'https:', 'mailto:', 'tel:'].includes(u.protocol)) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function fmtDateTime(val) {
  if (!val) return '—';
  const d = typeof val === 'number' ? new Date(val) : new Date(String(val));
  if (isNaN(d.getTime())) return '—';
  const locale = currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d);
}

function timeAgo(ts) {
  const ms = typeof ts === 'number' ? ts : Date.parse(ts || '');
  if (!Number.isFinite(ms) || ms <= 0) return t('qr.neverScanned');
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const zh = currentLanguage() === 'zh-TW';
  if (sec < 60) return zh ? '剛剛' : 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return zh ? `${min} 分鐘前` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return zh ? `${hr} 小時前` : `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return zh ? `${days} 天前` : `${days}d ago`;
  return fmtDateTime(ms);
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (isNaN(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  }
  showToast(t('qr.toastCopied'), 'ok');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

function downloadDataUrl(dataUrl, filename) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function slugFilename(str) {
  return String(str || 'qr-code')
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'qr-code';
}

let toastTimer = null;
function showToast(msg, tone = '') {
  const el = $('qrToast');
  if (!el) return;
  clearTimeout(toastTimer);
  el.textContent = msg;
  el.className = 'toast' + (tone ? ` ${tone}` : '');
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

/* =========================================================
   STATUS & STATS COMPUTATION
========================================================= */
function getStats(qrId) {
  return state.qrStats[qrId] || { totals: {}, daily: {}, hours: {}, devices: {}, os: {}, browsers: {}, langs: {}, channels: {} };
}

function getEffectiveStatus(qr) {
  const raw = String(qr?.status || 'active').toLowerCase();
  if (raw === 'archived') return 'archived';
  if (raw === 'paused') return 'paused';
  const now = Date.now();
  if (qr?.startsAt) {
    const startMs = Date.parse(qr.startsAt);
    if (Number.isFinite(startMs) && now < startMs) return 'scheduled';
  }
  if (qr?.expiresAt) {
    const expMs = Date.parse(qr.expiresAt);
    if (Number.isFinite(expMs) && now > expMs) return 'expired';
  }
  const maxScans = Number(qr?.maxScans || 0);
  if (maxScans > 0) {
    const total = Number(getStats(qr.id)?.totals?.scans || 0);
    if (total >= maxScans) return 'limit_reached';
  }
  return 'active';
}

function statusLabel(st) {
  const map = {
    active: 'qr.statusActive',
    paused: 'qr.statusPaused',
    scheduled: 'qr.statusScheduled',
    expired: 'qr.statusExpired',
    limit_reached: 'qr.statusLimitReached',
    archived: 'qr.statusArchived'
  };
  return t(map[st] || 'qr.statusActive');
}

function categoryLabel(cat) {
  const map = {
    marketing: 'qr.catMarketing',
    event: 'qr.catEvent',
    inquiry: 'qr.catInquiry',
    portal: 'qr.catPortal',
    internal: 'qr.catInternal',
    other: 'qr.catOther'
  };
  return t(map[cat] || 'qr.catOther');
}

function centerDisplayName(qr) {
  if (!qr?.centerId || qr.centerId === 'all') return t('qr.centerAllTag');
  return state.centerMap[qr.centerId] || qr.centerName || qr.centerId;
}

/* =========================================================
   QR RENDERING ENGINE (Canvas + SVG + Branded Card)
========================================================= */
function preloadKumonLogo() {
  if (state.kumonLogoLoaded) return Promise.resolve(state.kumonLogoImg);
  return new Promise((resolve) => {
    const trySrc = (srcs, idx = 0) => {
      if (idx >= srcs.length) {
        state.kumonLogoLoaded = true;
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        state.kumonLogoImg = img;
        state.kumonLogoLoaded = true;
        resolve(img);
      };
      img.onerror = () => trySrc(srcs, idx + 1);
      img.src = srcs[idx];
    };
    trySrc(['dblogo-192.png', 'kumonlogo.png', 'logo.png']);
  });
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function isFinderCell(r, c, n) {
  const topLeft = r < 7 && c < 7;
  const topRight = r < 7 && c >= n - 7;
  const bottomLeft = r >= n - 7 && c < 7;
  return topLeft || topRight || bottomLeft;
}

function buildQrMatrix(text, ecc = 'M') {
  if (typeof window.qrcode !== 'function' || !text) return null;
  const level = ['L', 'M', 'Q', 'H'].includes(ecc) ? ecc : 'M';
  const qr = window.qrcode(0, level);
  qr.addData(text, 'Byte');
  qr.make();
  return qr;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

async function renderStyledQrCanvas(text, style = {}, px = 280) {
  const fg = style.fg || '#16233b';
  const bg = style.bg || '#ffffff';
  const moduleStyle = style.moduleStyle || 'classic';
  const logoMode = style.logoMode || 'none';
  const ecc = logoMode !== 'none' && (!style.ecc || style.ecc === 'M') ? 'H' : (style.ecc || 'M');

  const qr = buildQrMatrix(text, ecc);
  if (!qr) return null;

  const n = qr.getModuleCount();
  const quiet = 4;
  const totalModules = n + quiet * 2;
  const cell = px / totalModules;

  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = fg;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      const x = (c + quiet) * cell;
      const y = (r + quiet) * cell;
      if (isFinderCell(r, c, n) || moduleStyle === 'classic') {
        ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(cell), Math.ceil(cell));
      } else if (moduleStyle === 'dots') {
        ctx.beginPath();
        ctx.arc(x + cell / 2, y + cell / 2, cell * 0.44, 0, Math.PI * 2);
        ctx.fill();
      } else {
        drawRoundedRect(ctx, x + cell * 0.06, y + cell * 0.06, cell * 0.88, cell * 0.88, cell * 0.34);
        ctx.fill();
      }
    }
  }

  // Center Logo Overlay
  let logoImg = null;
  if (logoMode === 'kumon') {
    logoImg = await preloadKumonLogo();
  } else if (logoMode === 'custom' && style.customLogoDataUrl) {
    logoImg = await loadImage(style.customLogoDataUrl);
  }

  if (logoImg) {
    const boxSize = Math.round(px * 0.22);
    const boxX = Math.round((px - boxSize) / 2);
    const boxY = Math.round((px - boxSize) / 2);
    const pad = Math.max(4, Math.round(boxSize * 0.14));

    ctx.fillStyle = bg;
    drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, Math.round(boxSize * 0.22));
    ctx.fill();

    // Aspect-ratio fit inside logo box
    const inner = boxSize - pad * 2;
    const iw = logoImg.naturalWidth || inner;
    const ih = logoImg.naturalHeight || inner;
    const ratio = Math.min(inner / iw, inner / ih);
    const dw = iw * ratio;
    const dh = ih * ratio;
    ctx.drawImage(logoImg, boxX + (boxSize - dw) / 2, boxY + (boxSize - dh) / 2, dw, dh);
  }

  return canvas;
}

function buildStyledQrSvg(text, style = {}, size = 1024) {
  const fg = style.fg || '#16233b';
  const bg = style.bg || '#ffffff';
  const moduleStyle = style.moduleStyle || 'classic';
  const logoMode = style.logoMode || 'none';
  const ecc = logoMode !== 'none' && (!style.ecc || style.ecc === 'M') ? 'H' : (style.ecc || 'M');
  const qr = buildQrMatrix(text, ecc);
  if (!qr) return '';

  const n = qr.getModuleCount();
  const quiet = 4;
  const total = n + quiet * 2;
  const cell = size / total;
  const shapes = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      const x = ((c + quiet) * cell).toFixed(2);
      const y = ((r + quiet) * cell).toFixed(2);
      if (isFinderCell(r, c, n) || moduleStyle === 'classic') {
        shapes.push(`<rect x="${x}" y="${y}" width="${(cell + 0.15).toFixed(2)}" height="${(cell + 0.15).toFixed(2)}"/>`);
      } else if (moduleStyle === 'dots') {
        const cx = ((c + quiet + 0.5) * cell).toFixed(2);
        const cy = ((r + quiet + 0.5) * cell).toFixed(2);
        shapes.push(`<circle cx="${cx}" cy="${cy}" r="${(cell * 0.44).toFixed(2)}"/>`);
      } else {
        const rx = (cell * 0.34).toFixed(2);
        shapes.push(`<rect x="${((c + quiet + 0.06) * cell).toFixed(2)}" y="${((r + quiet + 0.06) * cell).toFixed(2)}" width="${(cell * 0.88).toFixed(2)}" height="${(cell * 0.88).toFixed(2)}" rx="${rx}"/>`);
      }
    }
  }

  let logoDataUrl = '';
  if (logoMode === 'custom' && style.customLogoDataUrl) {
    logoDataUrl = style.customLogoDataUrl;
  } else if (logoMode === 'kumon' && state.kumonLogoImg) {
    try {
      const c = document.createElement('canvas');
      c.width = state.kumonLogoImg.naturalWidth || 192;
      c.height = state.kumonLogoImg.naturalHeight || 192;
      c.getContext('2d').drawImage(state.kumonLogoImg, 0, 0);
      logoDataUrl = c.toDataURL('image/png');
    } catch {
      logoDataUrl = '';
    }
  }

  let logoSvg = '';
  if (logoDataUrl) {
    const box = Math.round(size * 0.22);
    const pos = Math.round((size - box) / 2);
    const pad = Math.round(box * 0.14);
    const inner = box - pad * 2;
    logoSvg = `<rect x="${pos}" y="${pos}" width="${box}" height="${box}" rx="${Math.round(box * 0.22)}" fill="${bg}"/>` +
      `<image href="${logoDataUrl}" x="${pos + pad}" y="${pos + pad}" width="${inner}" height="${inner}" preserveAspectRatio="xMidYMid meet"/>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" fill="${bg}"/>` +
    `<g fill="${fg}">${shapes.join('')}</g>${logoSvg}</svg>`;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

async function renderBrandedCardCanvas(qrObj, trackingUrl) {
  const W = 1200;
  const H = 1600;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Soft background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#eef7fd');
  bgGrad.addColorStop(1, '#ffffff');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Header gradient ribbon
  const hdrGrad = ctx.createLinearGradient(0, 0, W, 240);
  hdrGrad.addColorStop(0, '#1d3557');
  hdrGrad.addColorStop(0.6, '#4682B4');
  hdrGrad.addColorStop(1, '#87CEEB');
  ctx.fillStyle = hdrGrad;
  ctx.fillRect(0, 0, W, 240);

  // Brand logo in header
  const logo = await loadImage('kumonlogo.png');
  if (logo) {
    const maxH = 110;
    const scale = Math.min(maxH / logo.naturalHeight, 420 / logo.naturalWidth);
    const lw = logo.naturalWidth * scale;
    const lh = logo.naturalHeight * scale;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    drawRoundedRect(ctx, (W - lw - 48) / 2, (240 - lh - 28) / 2, lw + 48, lh + 28, 22);
    ctx.fill();
    ctx.drawImage(logo, (W - lw) / 2, (240 - lh) / 2, lw, lh);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 64px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('KUMON', W / 2, 145);
  }

  // Headline & Subtitle
  const headline = (qrObj.style?.frameLabel || qrObj.title || 'Scan QR Code').trim();
  const subtitle = (qrObj.style?.frameSub || centerDisplayName(qrObj)).trim();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#1d3557';
  ctx.font = '800 54px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif';
  const headLines = wrapCanvasText(ctx, headline, W - 160);
  let y = 345;
  headLines.forEach((line) => {
    ctx.fillText(line, W / 2, y);
    y += 68;
  });

  if (subtitle) {
    ctx.fillStyle = '#475569';
    ctx.font = '600 32px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(subtitle.slice(0, 64), W / 2, y + 12);
    y += 58;
  }

  // Framed QR Box
  const qrSize = 760;
  const qrY = Math.max(y + 30, 500);
  const framePad = 36;
  ctx.save();
  ctx.shadowColor = 'rgba(29, 53, 87, 0.14)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = qrObj.style?.bg || '#ffffff';
  drawRoundedRect(ctx, (W - qrSize) / 2 - framePad, qrY - framePad, qrSize + framePad * 2, qrSize + framePad * 2, 36);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = '#bfdbfe';
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, (W - qrSize) / 2 - framePad, qrY - framePad, qrSize + framePad * 2, qrSize + framePad * 2, 36);
  ctx.stroke();

  const qrCanvas = await renderStyledQrCanvas(trackingUrl, qrObj.style || {}, qrSize);
  if (qrCanvas) {
    ctx.drawImage(qrCanvas, (W - qrSize) / 2, qrY);
  }

  // Bottom hint
  const footY = qrY + qrSize + framePad + 75;
  ctx.fillStyle = '#1d3557';
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(t('qr.posterScanHint'), W / 2, Math.min(footY, H - 105));

  ctx.fillStyle = '#64748b';
  ctx.font = '500 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(trackingUrl.replace(/^https?:\/\//, ''), W / 2, Math.min(footY + 46, H - 52));

  return canvas;
}

/* =========================================================
   AUTHORIZATION (Managers & Master Admin Only)
========================================================= */
async function checkManagerAuthorization(user) {
  if (!user || user.isAnonymous) return { ok: false, displayName: '' };

  const email = String(user.email || '').toLowerCase();
  let userData = null;
  try {
    const snap = await get(ref(db, `users/${user.uid}`));
    userData = snap.exists() ? snap.val() : null;
  } catch (err) {
    console.warn('Failed reading users/{uid}:', err);
  }

  let preferredNick = '';
  try {
    const nickSnap = await get(ref(db, `teacherProfiles/${user.uid}/nickname`));
    if (nickSnap.exists()) preferredNick = String(nickSnap.val() || '').trim();
  } catch (_) {}

  const displayName =
    preferredNick ||
    String(userData?.displayName || '').trim() ||
    userData?.name ||
    userData?.englishName ||
    user.displayName ||
    user.email ||
    '';

  if (email === MASTER_ADMIN_EMAIL) {
    return { ok: true, isAdmin: true, displayName };
  }

  if (userData && userData.isDisabled !== true) {
    const positions = getEmpPositions(userData).map((p) => normalizeText(p));
    if (positions.includes('manager') || positions.includes('master admin')) {
      return { ok: true, isAdmin: false, displayName };
    }
  }

  try {
    const empSnap = await get(ref(db, 'employees'));
    const allEmp = empSnap.exists() ? empSnap.val() : {};
    const entry = Object.entries(allEmp || {}).find(
      ([, e]) => e && e.isDisabled !== true && normalizeText(e.email) === normalizeText(email)
    );
    if (entry) {
      const [empId, match] = entry;
      const positions = getEmpPositions(match).map((p) => normalizeText(p));
      if (positions.includes('manager') || positions.includes('master admin')) {
        let empNick = preferredNick;
        if (!empNick && empId !== user.uid) {
          try {
            const ns = await get(ref(db, `teacherProfiles/${empId}/nickname`));
            if (ns.exists()) empNick = String(ns.val() || '').trim();
          } catch (_) {}
        }
        const resolved = empNick || String(match.displayName || '').trim() || displayName || match.englishName || match.name || email;
        return { ok: true, isAdmin: false, displayName: resolved };
      }
    }
  } catch (err) {
    console.warn('Failed checking employees role:', err);
  }

  return { ok: false, displayName };
}

/* =========================================================
   PUBLIC TRACKING HEALTH PROBE (Anonymous RTDB Check)
========================================================= */
async function runHealthProbe(manual = false) {
  if (state.probe.running) return;
  state.probe.running = true;
  updateHealthUI();

  // 1. Staff access check
  try {
    await get(ref(db, 'qrCodes'));
    state.probe.staffOk = true;
  } catch {
    state.probe.staffOk = false;
  }

  // 2. Anonymous public read + write probe via isolated named app
  let probeApp;
  try {
    probeApp = initializeApp(firebaseConfig, 'qr-rules-probe-' + Date.now());
    const pa = getAuth(probeApp);
    const pd = getDatabase(probeApp);
    const cred = await signInAnonymously(pa);

    try {
      await get(ref(pd, 'qrPublicLinks/__health_check__'));
      state.probe.publicReadOk = true;
    } catch {
      state.probe.publicReadOk = false;
    }

    try {
      const hRef = ref(pd, `qrHealth/${cred.user.uid}`);
      await set(hRef, Date.now());
      await remove(hRef).catch(() => {});
      state.probe.publicTrackOk = true;
    } catch {
      state.probe.publicTrackOk = false;
    }

    await signOut(pa).catch(() => {});
  } catch (err) {
    console.warn('Anonymous probe failed:', err);
    state.probe.publicReadOk = false;
    state.probe.publicTrackOk = false;
  }

  state.probe.running = false;
  updateHealthUI();

  if (manual) {
    const allOk = state.probe.staffOk && state.probe.publicReadOk && state.probe.publicTrackOk;
    showToast(allOk ? t('qr.toastRulesOk') : t('qr.toastRulesFail'), allOk ? 'ok' : 'err');
  }
}

function updateHealthUI() {
  const pill = $('trackingHealthBtn');
  const label = $('trackingHealthLabel');
  const banner = $('rulesWarningBanner');
  const allOk = state.probe.staffOk === true && state.probe.publicReadOk === true && state.probe.publicTrackOk === true;
  const anyBad = state.probe.staffOk === false || state.probe.publicReadOk === false || state.probe.publicTrackOk === false;

  if (pill && label) {
    pill.classList.remove('checking', 'ok', 'bad');
    if (state.probe.running) {
      pill.classList.add('checking');
      label.textContent = t('qr.healthChecking');
    } else if (allOk) {
      pill.classList.add('ok');
      label.textContent = t('qr.healthOk');
    } else if (anyBad) {
      pill.classList.add('bad');
      label.textContent = t('qr.healthNeedsRules');
    }
  }

  if (banner) {
    banner.classList.toggle('hidden', !anyBad || state.rulesBannerDismissed);
  }

  const chips = $('probeChips');
  if (chips) {
    const mk = (lbl, st) => `<span class="probe-chip ${st === true ? 'ok' : st === false ? 'bad' : ''}">${st === true ? '✓' : st === false ? '✕' : '…'} ${escapeHtml(lbl)}</span>`;
    chips.innerHTML =
      mk(t('qr.chkStaffDb'), state.probe.staffOk) +
      mk(t('qr.chkPublicRead'), state.probe.publicReadOk) +
      mk(t('qr.chkPublicTrack'), state.probe.publicTrackOk);
  }
}

/* =========================================================
   DATA SUBSCRIPTIONS
========================================================= */
async function loadCentersList() {
  try {
    const meta = await getCentersMeta();
    state.centers = [];
    state.centerMap = {};
    Object.entries(meta || {}).forEach(([id, c]) => {
      if (c?.isDisabled === true) return;
      const name = c?.name || c?.centerName || id;
      state.centers.push({ id, name });
      state.centerMap[id] = name;
    });
    state.centers.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    console.warn('Could not load centers:', err);
  }
  populateCenterSelects();
}

function populateCenterSelects() {
  const filterEl = $('centerFilter');
  const formEl = $('fCenter');

  if (filterEl) {
    const prev = filterEl.value || 'all';
    filterEl.innerHTML = `<option value="all">${escapeHtml(t('qr.filterCenterAll'))}</option>` +
      state.centers.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    filterEl.value = prev;
  }

  if (formEl) {
    const prev = formEl.value || 'all';
    formEl.innerHTML = `<option value="all">${escapeHtml(t('qr.centerAllTag'))}</option>` +
      state.centers.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    formEl.value = prev;
  }
}

function subscribeRealtime() {
  onValue(ref(db, 'qrCodes'), (snap) => {
    const raw = snap.val() || {};
    const normalized = {};
    Object.entries(raw).forEach(([id, val]) => {
      if (val && typeof val === 'object') {
        normalized[id] = { id, ...val };
      }
    });
    state.qrCodes = normalized;
    renderAll();
    if (state.activeDrawerId) {
      if (state.qrCodes[state.activeDrawerId]) renderDrawer();
      else closeDrawer();
    }
  });

  onValue(ref(db, 'qrStats'), (snap) => {
    state.qrStats = snap.val() || {};
    renderAll();
    if (state.activeDrawerId && state.qrCodes[state.activeDrawerId]) {
      renderDrawer();
    }
  });
}

/* =========================================================
   FILTERING, SORTING & KPIs
========================================================= */
function getFilteredList() {
  const q = normalizeText(state.search);
  const list = Object.values(state.qrCodes).filter((qr) => {
    if (state.centerFilter !== 'all' && (qr.centerId || 'all') !== state.centerFilter) return false;
    const effStatus = getEffectiveStatus(qr);
    if (state.statusFilter !== 'all' && effStatus !== state.statusFilter) return false;
    if (state.categoryFilter !== 'all' && (qr.category || 'other') !== state.categoryFilter) return false;
    if (q) {
      const hay = normalizeText([
        qr.title,
        qr.code,
        qr.destinationUrl,
        qr.notes,
        centerDisplayName(qr),
        Array.isArray(qr.tags) ? qr.tags.join(' ') : ''
      ].join(' '));
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    const sa = getStats(a.id);
    const sb = getStats(b.id);
    if (state.sortBy === 'most_scans') {
      const diff = Number(sb.totals?.scans || 0) - Number(sa.totals?.scans || 0);
      if (diff !== 0) return diff;
    } else if (state.sortBy === 'recent_scan') {
      const diff = Number(sb.totals?.lastScanAt || 0) - Number(sa.totals?.lastScanAt || 0);
      if (diff !== 0) return diff;
    } else if (state.sortBy === 'title') {
      return String(a.title || '').localeCompare(String(b.title || ''));
    }
    return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
  });

  return list;
}

function renderKPIs() {
  const all = Object.values(state.qrCodes);
  const today = localDateKey();
  const days14 = lastNDays(14);
  const prev7 = new Set(days14.slice(0, 7));
  const curr7 = new Set(days14.slice(7));

  let activeCount = 0;
  let totalScans = 0;
  let totalUnique = 0;
  let scansToday = 0;
  let scans7d = 0;
  let scansPrev7d = 0;
  let topQr = null;
  let topScans = 0;

  all.forEach((qr) => {
    if (getEffectiveStatus(qr) === 'active') activeCount++;
    const st = getStats(qr.id);
    const sc = Number(st.totals?.scans || 0);
    const uq = Number(st.totals?.unique || 0);
    totalScans += sc;
    totalUnique += uq;
    if (sc > topScans) {
      topScans = sc;
      topQr = qr;
    }
    const daily = st.daily || {};
    scansToday += Number(daily[today]?.scans || 0);
    Object.entries(daily).forEach(([day, d]) => {
      const c = Number(d?.scans || 0);
      if (curr7.has(day)) scans7d += c;
      else if (prev7.has(day)) scansPrev7d += c;
    });
  });

  $('kpiTotalCodes').textContent = String(all.length);
  $('kpiActiveCodes').textContent = t('qr.kpiActiveSub', { count: activeCount });
  $('kpiTotalScans').textContent = totalScans.toLocaleString();
  $('kpiScansToday').textContent = t('qr.kpiTodaySub', { count: scansToday });
  $('kpiUniqueScans').textContent = totalUnique.toLocaleString();
  const uniqueRate = totalScans > 0 ? Math.min(100, Math.round((totalUnique / totalScans) * 100)) : 0;
  $('kpiUniqueRate').textContent = t('qr.kpiUniqueRateSub', { rate: uniqueRate });
  $('kpiScans7d').textContent = scans7d.toLocaleString();

  const trendEl = $('kpiTrend7d');
  trendEl.className = 'kpi-sub';
  if (scansPrev7d === 0 && scans7d === 0) {
    trendEl.textContent = t('qr.kpiTrendFlat');
  } else if (scansPrev7d === 0) {
    trendEl.textContent = t('qr.kpiTrendUp', { pct: 100 });
    trendEl.classList.add('accent-green');
  } else {
    const delta = Math.round(((scans7d - scansPrev7d) / scansPrev7d) * 100);
    if (delta > 0) {
      trendEl.textContent = t('qr.kpiTrendUp', { pct: delta });
      trendEl.classList.add('accent-green');
    } else if (delta < 0) {
      trendEl.textContent = t('qr.kpiTrendDown', { pct: Math.abs(delta) });
      trendEl.classList.add('accent-red');
    } else {
      trendEl.textContent = t('qr.kpiTrendFlat');
    }
  }

  const topCard = $('kpiTopCard');
  if (topQr) {
    $('kpiTopTitle').textContent = topQr.title || topQr.code;
    $('kpiTopScans').textContent = t('qr.kpiScansCount', { count: topScans.toLocaleString() });
    topCard.dataset.topId = topQr.id;
  } else {
    $('kpiTopTitle').textContent = t('qr.kpiTopNone');
    $('kpiTopScans').textContent = t('qr.kpiScansCount', { count: 0 });
    delete topCard.dataset.topId;
  }
}

/* =========================================================
   RENDER CARDS & TABLE
========================================================= */
function buildSparklineHtml(stats) {
  const days = lastNDays(7);
  const vals = days.map((d) => Number(stats?.daily?.[d]?.scans || 0));
  const max = Math.max(1, ...vals);
  return `<div class="sparkline" title="7d trend">${vals.map((v, i) => {
    const h = v > 0 ? Math.max(4, Math.round((v / max) * 26)) : 3;
    return `<span class="spark-bar ${v === 0 ? 'zero' : ''}" style="height:${h}px" title="${days[i]}: ${v}"></span>`;
  }).join('')}</div>`;
}

function renderAll() {
  renderKPIs();

  const totalAll = Object.keys(state.qrCodes).length;
  const list = getFilteredList();
  $('resultsCount').textContent = t('qr.showingCount', { shown: list.length, total: totalAll });

  // Clean selectedIds that no longer exist
  for (const id of [...state.selectedIds]) {
    if (!state.qrCodes[id]) state.selectedIds.delete(id);
  }
  updateBulkBar(list);

  const cardsEl = $('qrCardsGrid');
  const tableWrap = $('qrTableWrap');
  const emptyEl = $('emptyState');

  $('viewCardsBtn').classList.toggle('active', state.viewMode === 'cards');
  $('viewTableBtn').classList.toggle('active', state.viewMode === 'table');

  if (!list.length) {
    cardsEl.innerHTML = '';
    $('qrTableBody').innerHTML = '';
    cardsEl.classList.add('hidden');
    tableWrap.classList.add('hidden');
    emptyEl.classList.remove('hidden');

    const isFiltered = totalAll > 0;
    $('emptyTitle').textContent = t(isFiltered ? 'qr.emptyFilteredTitle' : 'qr.emptyTitle');
    $('emptyDesc').textContent = t(isFiltered ? 'qr.emptyFilteredDesc' : 'qr.emptyDesc');
    $('emptyClearFiltersBtn').classList.toggle('hidden', !isFiltered);
    return;
  }

  emptyEl.classList.add('hidden');

  if (state.viewMode === 'cards') {
    cardsEl.classList.remove('hidden');
    tableWrap.classList.add('hidden');
    renderCards(list);
  } else {
    cardsEl.classList.add('hidden');
    tableWrap.classList.remove('hidden');
    renderTable(list);
  }
}

function renderCards(list) {
  const grid = $('qrCardsGrid');
  grid.innerHTML = list.map((qr) => {
    const eff = getEffectiveStatus(qr);
    const st = getStats(qr.id);
    const scans = Number(st.totals?.scans || 0);
    const unique = Number(st.totals?.unique || 0);
    const lastAt = st.totals?.lastScanAt || 0;
    const maxScans = Number(qr.maxScans || 0);
    const limitPct = maxScans > 0 ? Math.min(100, Math.round((scans / maxScans) * 100)) : 0;
    const isPaused = qr.status === 'paused';
    const tags = Array.isArray(qr.tags) ? qr.tags.slice(0, 3) : [];
    const selected = state.selectedIds.has(qr.id);

    let limitHtml = '';
    if (maxScans > 0) {
      limitHtml = `
        <div class="qr-limit-wrap">
          <div class="qr-limit-meta">
            <span>${escapeHtml(t('qr.limitProgress', { used: scans, max: maxScans }))}</span>
            <span>${limitPct}%</span>
          </div>
          <div class="qr-limit-track"><div class="qr-limit-fill ${scans >= maxScans ? 'full' : ''}" style="width:${limitPct}%"></div></div>
        </div>`;
    }

    let scheduleHint = '';
    if (eff === 'scheduled' && qr.startsAt) {
      scheduleHint = `<span class="pill tag">🗓️ ${escapeHtml(t('qr.startsPrefix'))}: ${escapeHtml(fmtDateTime(qr.startsAt))}</span>`;
    } else if (qr.expiresAt) {
      scheduleHint = `<span class="pill tag">⏳ ${escapeHtml(t('qr.expiresPrefix'))}: ${escapeHtml(fmtDateTime(qr.expiresAt))}</span>`;
    }

    return `
      <article class="qr-card ${selected ? 'selected' : ''}" data-qr-id="${escapeHtml(qr.id)}">
        <div class="qr-card-top">
          <div class="qr-thumb-box" data-action="share" data-id="${escapeHtml(qr.id)}" title="${escapeHtml(t('qr.btnShare'))}">
            <div class="qr-thumb-slot" data-thumb-id="${escapeHtml(qr.id)}"></div>
          </div>
          <div class="qr-card-info">
            <div class="qr-card-head-line">
              <h3 class="qr-card-title" data-action="analytics" data-id="${escapeHtml(qr.id)}" title="${escapeHtml(qr.title)}">${escapeHtml(qr.title || qr.code)}</h3>
              ${state.bulkMode ? `<input type="checkbox" class="qr-card-bulk-cb" data-bulk-id="${escapeHtml(qr.id)}" ${selected ? 'checked' : ''}>` : ''}
            </div>
            <div class="qr-code-row">
              <button type="button" class="code-pill" data-action="copy" data-id="${escapeHtml(qr.id)}" title="${escapeHtml(t('qr.btnCopyLink'))}">#${escapeHtml(qr.code)} 📋</button>
              <span class="pill status-${escapeHtml(eff)}">${escapeHtml(statusLabel(eff))}</span>
            </div>
            <a class="qr-dest-line" href="${escapeHtml(qr.destinationUrl || '#')}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(qr.destinationUrl || '')}">${escapeHtml(qr.destinationUrl || '—')}</a>
          </div>
        </div>

        <div class="qr-meta-pills">
          <span class="pill center">🏢 ${escapeHtml(centerDisplayName(qr))}</span>
          <span class="pill cat">${escapeHtml(categoryLabel(qr.category))}</span>
          ${scheduleHint}
          ${tags.map((tg) => `<span class="pill tag">#${escapeHtml(tg)}</span>`).join('')}
        </div>

        ${limitHtml}

        <div class="qr-metrics-bar">
          <div>
            <div class="qr-metric-nums">
              <span><strong class="qm-big">${scans.toLocaleString()}</strong><span class="qm-unit">${escapeHtml(t('qr.scansLabel'))}</span></span>
              <span class="qm-sub">${unique.toLocaleString()} ${escapeHtml(t('qr.uniqueLabel'))}</span>
            </div>
            <div class="qm-sub">${lastAt ? `${escapeHtml(t('qr.lastScanPrefix'))}: ${escapeHtml(timeAgo(lastAt))}` : escapeHtml(t('qr.neverScanned'))}</div>
          </div>
          ${buildSparklineHtml(st)}
        </div>

        <div class="qr-card-actions">
          <button type="button" class="btn primary" data-action="analytics" data-id="${escapeHtml(qr.id)}">📊 ${escapeHtml(t('qr.btnAnalytics'))}</button>
          <button type="button" class="btn ghost" data-action="share" data-id="${escapeHtml(qr.id)}">⬇ ${escapeHtml(t('qr.btnShare'))}</button>
          <button type="button" class="btn ghost icon-only" data-action="edit" data-id="${escapeHtml(qr.id)}" title="${escapeHtml(t('qr.btnEdit'))}">✏️</button>
          <button type="button" class="btn ${isPaused ? 'ok' : 'warn'} icon-only" data-action="toggle-pause" data-id="${escapeHtml(qr.id)}" title="${escapeHtml(t(isPaused ? 'qr.btnResume' : 'qr.btnPause'))}">${isPaused ? '▶' : '⏸'}</button>
        </div>
      </article>`;
  }).join('');

  // Render live crisp thumbnails
  list.forEach(async (qr) => {
    const slot = grid.querySelector(`[data-thumb-id="${CSS.escape(qr.id)}"]`);
    if (!slot) return;
    const canvas = await renderStyledQrCanvas(getTrackingUrl(qr.code), qr.style || {}, 144);
    if (canvas && slot.isConnected) {
      slot.innerHTML = '';
      slot.appendChild(canvas);
    }
  });
}

function renderTable(list) {
  const tbody = $('qrTableBody');
  const bulkTh = document.querySelector('#qrTableWrap th.col-bulk');
  bulkTh?.classList.toggle('hidden', !state.bulkMode);

  tbody.innerHTML = list.map((qr) => {
    const eff = getEffectiveStatus(qr);
    const st = getStats(qr.id);
    const scans = Number(st.totals?.scans || 0);
    const unique = Number(st.totals?.unique || 0);
    const lastAt = st.totals?.lastScanAt || 0;
    const selected = state.selectedIds.has(qr.id);
    const isPaused = qr.status === 'paused';

    return `
      <tr>
        <td class="${state.bulkMode ? '' : 'hidden'}">
          <input type="checkbox" class="qr-card-bulk-cb" data-bulk-id="${escapeHtml(qr.id)}" ${selected ? 'checked' : ''}>
        </td>
        <td>
          <div class="tbl-qr-cell">
            <div class="tbl-qr-thumb" data-action="share" data-id="${escapeHtml(qr.id)}" data-tbl-thumb="${escapeHtml(qr.id)}"></div>
            <div>
              <div class="tbl-title" data-action="analytics" data-id="${escapeHtml(qr.id)}">${escapeHtml(qr.title || qr.code)}</div>
              <button type="button" class="code-pill" data-action="copy" data-id="${escapeHtml(qr.id)}">#${escapeHtml(qr.code)} 📋</button>
            </div>
          </div>
        </td>
        <td>
          <a class="tbl-dest" href="${escapeHtml(qr.destinationUrl || '#')}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(qr.destinationUrl || '')}">${escapeHtml(qr.destinationUrl || '—')}</a>
          <span class="tiny-muted">${escapeHtml(getTrackingUrl(qr.code).replace(/^https?:\/\//, ''))}</span>
        </td>
        <td>
          <div class="qr-meta-pills">
            <span class="pill center">${escapeHtml(centerDisplayName(qr))}</span>
            <span class="pill cat">${escapeHtml(categoryLabel(qr.category))}</span>
          </div>
        </td>
        <td><span class="pill status-${escapeHtml(eff)}">${escapeHtml(statusLabel(eff))}</span></td>
        <td>
          <strong>${scans.toLocaleString()}</strong>
          <div class="tiny-muted">${unique.toLocaleString()} ${escapeHtml(t('qr.uniqueLabel'))}</div>
        </td>
        <td class="tiny-muted">${lastAt ? escapeHtml(timeAgo(lastAt)) : escapeHtml(t('qr.neverScanned'))}</td>
        <td>
          <div class="tbl-actions">
            <button type="button" class="btn small primary" data-action="analytics" data-id="${escapeHtml(qr.id)}">📊</button>
            <button type="button" class="btn small ghost" data-action="share" data-id="${escapeHtml(qr.id)}">⬇</button>
            <button type="button" class="btn small ghost" data-action="edit" data-id="${escapeHtml(qr.id)}">✏️</button>
            <button type="button" class="btn small ${isPaused ? 'ok' : 'warn'}" data-action="toggle-pause" data-id="${escapeHtml(qr.id)}">${isPaused ? '▶' : '⏸'}</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  list.forEach(async (qr) => {
    const slot = tbody.querySelector(`[data-tbl-thumb="${CSS.escape(qr.id)}"]`);
    if (!slot) return;
    const canvas = await renderStyledQrCanvas(getTrackingUrl(qr.code), qr.style || {}, 72);
    if (canvas && slot.isConnected) {
      slot.innerHTML = '';
      slot.appendChild(canvas);
    }
  });
}

function updateBulkBar(visibleList) {
  const bar = $('bulkBar');
  const toggleBtn = $('toggleBulkBtn');
  if (toggleBtn) toggleBtn.textContent = t(state.bulkMode ? 'qr.bulkDone' : 'qr.bulkSelect');

  if (!state.bulkMode) {
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  const count = state.selectedIds.size;
  $('bulkSelectedCount').textContent = t('qr.bulkSelected', { count });
  const allVisSelected = visibleList.length > 0 && visibleList.every((q) => state.selectedIds.has(q.id));
  $('bulkSelectAllCb').checked = allVisSelected;
  const tblCb = $('tableSelectAllCb');
  if (tblCb) tblCb.checked = allVisSelected;

  ['bulkActivateBtn', 'bulkPauseBtn', 'bulkArchiveBtn', 'bulkDeleteBtn'].forEach((id) => {
    const b = $(id);
    if (b) b.disabled = count === 0;
  });
}

/* =========================================================
   EDITOR MODAL (Create / Edit Dynamic QR)
========================================================= */
function readEditorStyle() {
  return {
    fg: $('fFgColor').value || '#16233b',
    bg: $('fBgColor').value || '#ffffff',
    moduleStyle: state.editorModuleStyle,
    ecc: $('fEcc').value || 'M',
    logoMode: $('fLogoMode').value || 'none',
    customLogoDataUrl: state.editorCustomLogoDataUrl || '',
    frameLabel: $('fFrameLabel').value.trim(),
    frameSub: $('fFrameSub').value.trim()
  };
}

async function refreshEditorPreview() {
  const code = sanitizeCode($('fCode').value) || 'PREVIEW';
  const trackUrl = getTrackingUrl(code);
  $('fTrackingUrlPreview').textContent = trackUrl;

  const style = readEditorStyle();
  const ratio = contrastRatio(style.fg, style.bg);
  const contrastEl = $('contrastStatus');
  if (ratio >= 3.5) {
    contrastEl.className = 'contrast-pill ok';
    contrastEl.textContent = t('qr.contrastGood');
  } else {
    contrastEl.className = 'contrast-pill low';
    contrastEl.textContent = t('qr.contrastLow');
  }

  const wrap = $('editorQrPreview');
  const canvas = await renderStyledQrCanvas(trackUrl, style, 220);
  if (canvas) {
    wrap.innerHTML = '';
    wrap.appendChild(canvas);
  }

  const capEl = $('editorFrameCaption');
  const subEl = $('editorFrameSub');
  if (style.frameLabel) {
    capEl.textContent = style.frameLabel;
    capEl.classList.remove('hidden');
  } else {
    capEl.classList.add('hidden');
  }
  if (style.frameSub) {
    subEl.textContent = style.frameSub;
    subEl.classList.remove('hidden');
  } else {
    subEl.classList.add('hidden');
  }
}

function generateUniqueShortCode() {
  const used = new Set(Object.values(state.qrCodes).map((q) => String(q.code || '').toUpperCase()));
  for (let i = 0; i < 30; i++) {
    const c = randomCode(6);
    if (!used.has(c)) return c;
  }
  return randomCode(8);
}

function openEditorModal(qrId = null) {
  state.editingId = qrId;
  const qr = qrId ? state.qrCodes[qrId] : null;
  $('editorError').textContent = '';

  $('editorModalTitle').textContent = t(qr ? 'qr.editorEditTitle' : 'qr.editorCreateTitle');
  $('saveQrBtn').textContent = t(qr ? 'qr.saveUpdateBtn' : 'qr.saveCreateBtn');

  $('fTitle').value = qr?.title || '';
  $('fDestUrl').value = qr?.destinationUrl || '';
  $('fCode').value = qr?.code || generateUniqueShortCode();
  $('fCode').disabled = !!qr;
  $('randomizeCodeBtn').disabled = !!qr;
  $('unlockCodeWrap').classList.toggle('hidden', !qr);
  $('unlockCodeCb').checked = false;

  $('fCenter').value = qr?.centerId || 'all';
  $('fCategory').value = qr?.category || 'marketing';
  $('fTags').value = Array.isArray(qr?.tags) ? qr.tags.join(', ') : '';
  $('fNotes').value = qr?.notes || '';
  $('fStatus').value = qr?.status || 'active';
  $('fMaxScans').value = Number(qr?.maxScans || 0);
  $('fStartsAt').value = qr?.startsAt || '';
  $('fExpiresAt').value = qr?.expiresAt || '';
  $('fUtmSource').value = qr?.utm?.source || '';
  $('fUtmMedium').value = qr?.utm?.medium || '';
  $('fUtmCampaign').value = qr?.utm?.campaign || '';
  $('fPausedMsg').value = qr?.pausedMessage || '';
  $('fExpiredMsg').value = qr?.expiredMessage || '';

  const st = qr?.style || {};
  $('fFgColor').value = st.fg || '#16233b';
  $('fBgColor').value = st.bg || '#ffffff';
  state.editorModuleStyle = st.moduleStyle || 'classic';
  $$('#moduleStyleGroup .opt-chip').forEach((b) =>
    b.classList.toggle('active', b.dataset.style === state.editorModuleStyle)
  );
  $('fEcc').value = st.ecc || 'M';
  $('fLogoMode').value = st.logoMode || 'none';
  state.editorCustomLogoDataUrl = st.customLogoDataUrl || '';
  $('customLogoRow').classList.toggle('hidden', $('fLogoMode').value !== 'custom');
  $('customLogoName').textContent = state.editorCustomLogoDataUrl ? '✓ Logo loaded' : '';
  $('fFrameLabel').value = st.frameLabel || '';
  $('fFrameSub').value = st.frameSub || '';

  $('qrEditorModal').classList.remove('hidden');
  refreshEditorPreview();
  setTimeout(() => $('fTitle').focus(), 40);
}

function closeEditorModal() {
  $('qrEditorModal').classList.add('hidden');
  state.editingId = null;
}

function buildPublicLinkPayload(qrObj) {
  return {
    qrId: qrObj.id,
    title: qrObj.title,
    destinationUrl: qrObj.destinationUrl,
    utm: qrObj.utm || null,
    status: qrObj.status || 'active',
    startsAt: qrObj.startsAt || '',
    expiresAt: qrObj.expiresAt || '',
    maxScans: Number(qrObj.maxScans || 0),
    pausedMessage: qrObj.pausedMessage || '',
    expiredMessage: qrObj.expiredMessage || '',
    updatedAt: qrObj.updatedAt
  };
}

async function saveQrFromEditor(e) {
  e.preventDefault();
  const errEl = $('editorError');
  errEl.textContent = '';

  const title = $('fTitle').value.trim();
  const destUrl = normalizeUrlInput($('fDestUrl').value);
  const code = sanitizeCode($('fCode').value);

  if (!title) {
    errEl.textContent = t('qr.errTitleRequired');
    $('fTitle').focus();
    return;
  }
  if (!destUrl) {
    errEl.textContent = t('qr.errUrlInvalid');
    $('fDestUrl').focus();
    return;
  }
  if (code.length < 3 || code.length > 32) {
    errEl.textContent = t('qr.errCodeInvalid');
    $('fCode').focus();
    return;
  }

  const isEdit = !!state.editingId;
  const existing = isEdit ? state.qrCodes[state.editingId] : null;
  const qrId = isEdit ? state.editingId : makeQrId();
  const oldCode = existing?.code || '';

  // Check uniqueness of short code
  const conflict = Object.values(state.qrCodes).find(
    (q) => q.id !== qrId && String(q.code || '').toUpperCase() === code
  );
  if (conflict) {
    errEl.textContent = t('qr.errCodeTaken', { code });
    return;
  }

  const saveBtn = $('saveQrBtn');
  saveBtn.disabled = true;

  try {
    const nowIso = new Date().toISOString();
    const centerId = $('fCenter').value || 'all';
    const centerName = centerId === 'all' ? 'All Centers' : (state.centerMap[centerId] || centerId);
    const tags = $('fTags').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    const destHistory = Array.isArray(existing?.destinationHistory) ? [...existing.destinationHistory] : [];
    if (existing && existing.destinationUrl && existing.destinationUrl !== destUrl) {
      destHistory.unshift({
        url: existing.destinationUrl,
        changedAt: nowIso,
        changedBy: state.displayName
      });
    }

    const qrObj = {
      id: qrId,
      code,
      title,
      destinationUrl: destUrl,
      utm: {
        source: $('fUtmSource').value.trim(),
        medium: $('fUtmMedium').value.trim(),
        campaign: $('fUtmCampaign').value.trim()
      },
      centerId,
      centerName,
      category: $('fCategory').value || 'marketing',
      tags,
      notes: $('fNotes').value.trim(),
      status: $('fStatus').value || 'active',
      startsAt: $('fStartsAt').value || '',
      expiresAt: $('fExpiresAt').value || '',
      maxScans: Math.max(0, parseInt($('fMaxScans').value || '0', 10) || 0),
      pausedMessage: $('fPausedMsg').value.trim(),
      expiredMessage: $('fExpiredMsg').value.trim(),
      style: readEditorStyle(),
      destinationHistory: destHistory.slice(0, 20),
      createdAt: existing?.createdAt || nowIso,
      createdByUid: existing?.createdByUid || state.user.uid,
      createdByName: existing?.createdByName || state.displayName,
      updatedAt: nowIso,
      updatedByName: state.displayName
    };

    const updates = {
      [`qrCodes/${qrId}`]: qrObj,
      [`qrPublicLinks/${code}`]: buildPublicLinkPayload(qrObj)
    };
    if (oldCode && oldCode !== code) {
      updates[`qrPublicLinks/${oldCode}`] = null;
    }

    await update(ref(db), updates);

    logActivity(isEdit ? 'qr_updated' : 'qr_created', {
      qrId,
      code,
      title,
      center: centerName,
      destinationUrl: destUrl
    });

    closeEditorModal();
    showToast(t(isEdit ? 'qr.toastUpdated' : 'qr.toastCreated'), 'ok');
  } catch (err) {
    console.error('Save QR failed:', err);
    errEl.textContent = t('qr.errSaveFailed');
  } finally {
    saveBtn.disabled = false;
  }
}

/* =========================================================
   QUICK ACTIONS (Pause/Resume, Duplicate, Delete, Bulk)
========================================================= */
async function togglePauseQr(qrId) {
  const qr = state.qrCodes[qrId];
  if (!qr) return;
  const nextStatus = qr.status === 'paused' ? 'active' : 'paused';
  const nowIso = new Date().toISOString();
  const updated = { ...qr, status: nextStatus, updatedAt: nowIso, updatedByName: state.displayName };
  await update(ref(db), {
    [`qrCodes/${qrId}/status`]: nextStatus,
    [`qrCodes/${qrId}/updatedAt`]: nowIso,
    [`qrCodes/${qrId}/updatedByName`]: state.displayName,
    [`qrPublicLinks/${qr.code}`]: buildPublicLinkPayload(updated)
  });
  logActivity('qr_status_toggled', { qrId, code: qr.code, status: nextStatus });
  showToast(t(nextStatus === 'paused' ? 'qr.toastPaused' : 'qr.toastActivated'), 'ok');
}

async function duplicateQr(qrId) {
  const src = state.qrCodes[qrId];
  if (!src) return;
  const newId = makeQrId();
  const newCode = generateUniqueShortCode();
  const nowIso = new Date().toISOString();
  const clone = {
    ...src,
    id: newId,
    code: newCode,
    title: `${src.title} (Copy)`,
    status: 'active',
    destinationHistory: [],
    createdAt: nowIso,
    createdByUid: state.user.uid,
    createdByName: state.displayName,
    updatedAt: nowIso,
    updatedByName: state.displayName
  };
  await update(ref(db), {
    [`qrCodes/${newId}`]: clone,
    [`qrPublicLinks/${newCode}`]: buildPublicLinkPayload(clone)
  });
  logActivity('qr_duplicated', { fromId: qrId, newId, newCode });
  showToast(t('qr.toastDuplicated'), 'ok');
}

async function deleteQr(qrId) {
  const qr = state.qrCodes[qrId];
  if (!qr) return;
  if (!confirm(t('qr.confirmDelete', { title: qr.title || qr.code, code: qr.code }))) return;

  await update(ref(db), {
    [`qrCodes/${qrId}`]: null,
    [`qrPublicLinks/${qr.code}`]: null,
    [`qrStats/${qrId}`]: null,
    [`qrScanLogs/${qrId}`]: null
  });
  if (state.activeDrawerId === qrId) closeDrawer();
  state.selectedIds.delete(qrId);
  logActivity('qr_deleted', { qrId, code: qr.code, title: qr.title });
  showToast(t('qr.toastDeleted'), 'ok');
}

async function runBulkStatus(nextStatus) {
  const ids = [...state.selectedIds].filter((id) => state.qrCodes[id]);
  if (!ids.length) return;
  const nowIso = new Date().toISOString();
  const updates = {};
  ids.forEach((id) => {
    const qr = state.qrCodes[id];
    const upd = { ...qr, status: nextStatus, updatedAt: nowIso, updatedByName: state.displayName };
    updates[`qrCodes/${id}/status`] = nextStatus;
    updates[`qrCodes/${id}/updatedAt`] = nowIso;
    updates[`qrCodes/${id}/updatedByName`] = state.displayName;
    updates[`qrPublicLinks/${qr.code}`] = buildPublicLinkPayload(upd);
  });
  await update(ref(db), updates);
  state.selectedIds.clear();
  showToast(t('qr.toastBulkDone', { count: ids.length }), 'ok');
  renderAll();
}

async function runBulkDelete() {
  const ids = [...state.selectedIds].filter((id) => state.qrCodes[id]);
  if (!ids.length) return;
  if (!confirm(t('qr.confirmBulkDelete', { count: ids.length }))) return;
  const updates = {};
  ids.forEach((id) => {
    const qr = state.qrCodes[id];
    updates[`qrCodes/${id}`] = null;
    if (qr?.code) updates[`qrPublicLinks/${qr.code}`] = null;
    updates[`qrStats/${id}`] = null;
    updates[`qrScanLogs/${id}`] = null;
  });
  await update(ref(db), updates);
  state.selectedIds.clear();
  if (state.activeDrawerId && ids.includes(state.activeDrawerId)) closeDrawer();
  showToast(t('qr.toastBulkDone', { count: ids.length }), 'ok');
  renderAll();
}

/* =========================================================
   ANALYTICS DRAWER
========================================================= */
function openDrawer(qrId) {
  if (!state.qrCodes[qrId]) return;
  state.activeDrawerId = qrId;
  state.drawerLogs = [];
  if (state.drawerLogUnsub) {
    state.drawerLogUnsub();
    state.drawerLogUnsub = null;
  }

  $('drawerScrim').classList.remove('hidden');
  $('analyticsDrawer').classList.remove('hidden');
  $('quickDestEditBox').classList.add('hidden');
  setDrawerTab(state.drawerTab || 'overview');
  renderDrawer();

  // Live subscribe to latest 50 scan logs for this QR
  const logQuery = query(ref(db, `qrScanLogs/${qrId}`), orderByChild('ts'), limitToLast(50));
  state.drawerLogUnsub = onValue(logQuery, (snap) => {
    const items = [];
    snap.forEach((child) => {
      items.push({ id: child.key, ...(child.val() || {}) });
    });
    items.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
    state.drawerLogs = items;
    renderScanLogTable();
  });
}

function closeDrawer() {
  state.activeDrawerId = null;
  if (state.drawerLogUnsub) {
    state.drawerLogUnsub();
    state.drawerLogUnsub = null;
  }
  $('drawerScrim').classList.add('hidden');
  $('analyticsDrawer').classList.add('hidden');
}

function setDrawerTab(tab) {
  state.drawerTab = tab;
  $$('.d-tab').forEach((b) => b.classList.toggle('active', b.dataset.dtab === tab));
  $('dPanelOverview').classList.toggle('hidden', tab !== 'overview');
  $('dPanelHistory').classList.toggle('hidden', tab !== 'history');
  $('dPanelChannels').classList.toggle('hidden', tab !== 'channels');
}

function prettyLabel(group, key) {
  const k = String(key || 'other').toLowerCase();
  const labels = {
    devices: { mobile: '📱 Mobile', tablet: '📟 Tablet', desktop: '💻 Desktop' },
    os: { ios: 'iOS', android: 'Android', macos: 'macOS', windows: 'Windows', linux: 'Linux', other: 'Other' },
    browsers: {
      wechat: 'WeChat', whatsapp: 'WhatsApp', line: 'LINE', instagram: 'Instagram',
      facebook: 'Facebook', safari: 'Safari', chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', other: 'Other'
    }
  };
  return labels[group]?.[k] || key;
}

const BD_COLORS = ['#4682B4', '#059669', '#d97706', '#7c3aed', '#0284c7', '#db2777', '#0d9488', '#64748b'];

function renderBreakdown(elId, obj, group = '') {
  const el = $(elId);
  if (!el) return;
  const entries = Object.entries(obj || {})
    .map(([k, v]) => [k, Number(v || 0)])
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  if (!entries.length) {
    el.innerHTML = `<p class="bd-empty">${escapeHtml(t('qr.noDataYet'))}</p>`;
    return;
  }

  const total = entries.reduce((sum, [, v]) => sum + v, 0);
  const max = entries[0][1];
  el.innerHTML = entries.map(([k, v], i) => {
    const pct = total ? Math.round((v / total) * 100) : 0;
    const width = max ? Math.round((v / max) * 100) : 0;
    const color = BD_COLORS[i % BD_COLORS.length];
    return `
      <div class="bd-row">
        <span class="bd-name" title="${escapeHtml(k)}">${escapeHtml(prettyLabel(group, k))}</span>
        <span class="bd-track"><span class="bd-fill" style="width:${width}%;background:${color};display:block;"></span></span>
        <span class="bd-num">${v} (${pct}%)</span>
      </div>`;
  }).join('');
}

function renderDrawer() {
  const qr = state.qrCodes[state.activeDrawerId];
  if (!qr) return;
  const eff = getEffectiveStatus(qr);
  const st = getStats(qr.id);
  const totals = st.totals || {};
  const daily = st.daily || {};
  const hours = st.hours || {};

  // Header
  $('drawerQrTitle').textContent = qr.title || qr.code;
  $('drawerBadges').innerHTML =
    `<span class="pill status-${escapeHtml(eff)}">${escapeHtml(statusLabel(eff))}</span>` +
    `<span class="pill center">🏢 ${escapeHtml(centerDisplayName(qr))}</span>` +
    `<span class="pill cat">${escapeHtml(categoryLabel(qr.category))}</span>` +
    `<span class="code-pill">#${escapeHtml(qr.code)}</span>`;

  $('drawerMeta').textContent =
    t('qr.metaCreatedBy', { name: qr.createdByName || t('common.unknown'), date: fmtDateTime(qr.createdAt) }) +
    (qr.updatedAt ? ` · ${t('qr.metaUpdatedAt', { date: fmtDateTime(qr.updatedAt) })}` : '');

  const pauseBtn = $('drawerToggleStatusBtn');
  const isPaused = qr.status === 'paused';
  pauseBtn.className = `btn small ${isPaused ? 'ok' : 'warn'}`;
  pauseBtn.textContent = isPaused ? `▶ ${t('qr.btnResume')}` : `⏸ ${t('qr.btnPause')}`;

  // Per-QR KPIs
  const todayKey = localDateKey();
  const scansToday = Number(daily[todayKey]?.scans || 0);
  const scans7d = lastNDays(7).reduce((s, d) => s + Number(daily[d]?.scans || 0), 0);

  let peakHour = '—';
  let peakVal = 0;
  Object.entries(hours).forEach(([h, count]) => {
    const c = Number(count || 0);
    if (c > peakVal) {
      peakVal = c;
      peakHour = `${h}:00`;
    }
  });

  $('drawerKpis').innerHTML = [
    [t('qr.statTotal'), Number(totals.scans || 0).toLocaleString(), false],
    [t('qr.statUnique'), Number(totals.unique || 0).toLocaleString(), false],
    [t('qr.statToday'), scansToday.toLocaleString(), false],
    [t('qr.stat7d'), scans7d.toLocaleString(), false],
    [t('qr.statLastScan'), totals.lastScanAt ? timeAgo(totals.lastScanAt) : t('qr.neverScanned'), true],
    [t('qr.statPeakHour'), peakHour, true]
  ].map(([lbl, val, sm]) => `
    <div class="dk-box">
      <div class="dk-label">${escapeHtml(lbl)}</div>
      <div class="dk-val ${sm ? 'small' : ''}">${escapeHtml(val)}</div>
    </div>`).join('');

  // Trend Chart
  const days = lastNDays(state.trendDays);
  const series = days.map((d) => ({
    d,
    scans: Number(daily[d]?.scans || 0),
    unique: Number(daily[d]?.unique || 0)
  }));
  const maxTrend = Math.max(1, ...series.map((x) => x.scans));
  $('drawerTrendChart').innerHTML = series.map((item, idx) => {
    const hT = item.scans > 0 ? Math.max(4, Math.round((item.scans / maxTrend) * 100)) : 2;
    const hU = item.unique > 0 ? Math.max(4, Math.round((item.unique / maxTrend) * 100)) : 2;
    const showLbl = state.trendDays <= 14 || idx % 3 === 0 || idx === series.length - 1;
    const lbl = showLbl ? `${+item.d.slice(8)}/${+item.d.slice(5, 7)}` : '';
    return `
      <div class="tc-col" title="${item.d}: ${item.scans} scans, ${item.unique} unique">
        <span class="tc-val">${item.scans || ''}</span>
        <div class="tc-bars">
          <span class="tc-bar total ${item.scans === 0 ? 'zero' : ''}" style="height:${hT}px"></span>
          <span class="tc-bar unique ${item.unique === 0 ? 'zero' : ''}" style="height:${hU}px"></span>
        </div>
        <span class="tc-lbl">${lbl}</span>
      </div>`;
  }).join('');

  // 24h Peak Hours Chart
  const maxHr = Math.max(1, ...Array.from({ length: 24 }, (_, h) => Number(hours[pad2(h)] || 0)));
  $('drawerHoursChart').innerHTML = Array.from({ length: 24 }, (_, h) => {
    const hk = pad2(h);
    const val = Number(hours[hk] || 0);
    const barH = val > 0 ? Math.max(5, Math.round((val / maxHr) * 86)) : 3;
    const isPeak = val > 0 && val === maxHr;
    const lbl = h % 3 === 0 ? hk : '';
    return `
      <div class="hc-col" title="${hk}:00 – ${hk}:59 · ${val} scans">
        <span class="hc-bar ${val === 0 ? 'zero' : isPeak ? 'peak' : ''}" style="height:${barH}px"></span>
        <span class="hc-lbl">${lbl}</span>
      </div>`;
  }).join('');

  // Breakdowns
  renderBreakdown('bdDevices', st.devices, 'devices');
  renderBreakdown('bdOs', st.os, 'os');
  renderBreakdown('bdBrowsers', st.browsers, 'browsers');
  renderBreakdown('bdLangs', st.langs);
  renderBreakdown('bdChannels', st.channels);

  // Channels & Link panel
  const trackUrl = getTrackingUrl(qr.code);
  $('drawerTrackingUrl').textContent = trackUrl;
  $('drawerTestScanLink').href = trackUrl;
  $('drawerDestUrl').textContent = qr.destinationUrl || '—';
  $('drawerDestUrl').href = qr.destinationUrl || '#';

  const hist = Array.isArray(qr.destinationHistory) ? qr.destinationHistory : [];
  const histWrap = $('drawerDestHistoryWrap');
  if (hist.length) {
    histWrap.classList.remove('hidden');
    $('drawerDestHistoryTitle').textContent = t('qr.quickDestHistory', { count: hist.length });
    $('drawerDestHistoryList').innerHTML = hist.map((h) => `
      <li>
        <span>${escapeHtml(h.url)}</span>
        <span class="dh-meta">${escapeHtml(h.changedBy || '')} · ${escapeHtml(fmtDateTime(h.changedAt))}</span>
      </li>`).join('');
  } else {
    histWrap.classList.add('hidden');
  }

  const notesCard = $('drawerNotesCard');
  if (qr.notes) {
    notesCard.classList.remove('hidden');
    $('drawerNotesText').textContent = qr.notes;
  } else {
    notesCard.classList.add('hidden');
  }

  updateChannelPreview();
  renderScanLogTable();
}

function renderScanLogTable() {
  const tbody = $('scanLogBody');
  if (!tbody) return;
  if (!state.drawerLogs.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:1.5rem;">${escapeHtml(t('qr.noDataYet'))}</td></tr>`;
    return;
  }
  tbody.innerHTML = state.drawerLogs.map((log) => `
    <tr>
      <td>${escapeHtml(fmtDateTime(log.ts))}</td>
      <td><span class="visitor-pill ${log.isUnique ? 'new' : 'ret'}">${escapeHtml(t(log.isUnique ? 'qr.visitorNew' : 'qr.visitorReturning'))}</span></td>
      <td>${escapeHtml(prettyLabel('devices', log.device))} · ${escapeHtml(prettyLabel('os', log.os))}</td>
      <td>${escapeHtml(prettyLabel('browsers', log.browser))}</td>
      <td>${escapeHtml(log.lang || '—')}</td>
      <td><span class="pill tag">${escapeHtml(log.channel || 'qr')}</span></td>
      <td class="tiny-muted">${escapeHtml([log.tz, log.screen].filter(Boolean).join(' · ') || '—')}</td>
    </tr>`).join('');
}

function getSelectedChannelValue() {
  const sel = $('channelSelect').value;
  if (sel === 'custom') {
    return sanitizeChannel($('channelCustomInput').value) || 'custom';
  }
  return sanitizeChannel(sel) || 'poster';
}

function updateChannelPreview() {
  const qr = state.qrCodes[state.activeDrawerId];
  if (!qr) return;
  const ch = getSelectedChannelValue();
  $('channelPreviewUrl').textContent = getTrackingUrl(qr.code, ch);
}

async function saveQuickDestination() {
  const qr = state.qrCodes[state.activeDrawerId];
  if (!qr) return;
  const newUrl = normalizeUrlInput($('quickDestInput').value);
  if (!newUrl) {
    showToast(t('qr.errUrlInvalid'), 'err');
    return;
  }
  if (newUrl === qr.destinationUrl) {
    $('quickDestEditBox').classList.add('hidden');
    return;
  }

  const nowIso = new Date().toISOString();
  const hist = Array.isArray(qr.destinationHistory) ? [...qr.destinationHistory] : [];
  hist.unshift({ url: qr.destinationUrl, changedAt: nowIso, changedBy: state.displayName });

  const updated = {
    ...qr,
    destinationUrl: newUrl,
    destinationHistory: hist.slice(0, 20),
    updatedAt: nowIso,
    updatedByName: state.displayName
  };

  await update(ref(db), {
    [`qrCodes/${qr.id}/destinationUrl`]: newUrl,
    [`qrCodes/${qr.id}/destinationHistory`]: updated.destinationHistory,
    [`qrCodes/${qr.id}/updatedAt`]: nowIso,
    [`qrCodes/${qr.id}/updatedByName`]: state.displayName,
    [`qrPublicLinks/${qr.code}`]: buildPublicLinkPayload(updated)
  });

  $('quickDestEditBox').classList.add('hidden');
  logActivity('qr_destination_updated', { qrId: qr.id, code: qr.code, newUrl });
  showToast(t('qr.toastDestUpdated'), 'ok');
}

async function resetQrStats() {
  const qr = state.qrCodes[state.activeDrawerId];
  if (!qr) return;
  if (!confirm(t('qr.confirmResetStats', { title: qr.title || qr.code }))) return;
  await update(ref(db), {
    [`qrStats/${qr.id}`]: null,
    [`qrScanLogs/${qr.id}`]: null
  });
  logActivity('qr_stats_reset', { qrId: qr.id, code: qr.code });
  showToast(t('qr.toastStatsReset'), 'ok');
}

/* =========================================================
   SHARE / DOWNLOAD / POSTER MODAL
========================================================= */
async function openShareModal(qrId) {
  const qr = state.qrCodes[qrId];
  if (!qr) return;
  state.shareQrId = qrId;
  const trackUrl = getTrackingUrl(qr.code);

  $('shareModalSubtitle').textContent = `${qr.title || qr.code} · #${qr.code}`;
  $('shareUrlInput').value = trackUrl;

  const headline = qr.style?.frameLabel || '';
  const sub = qr.style?.frameSub || '';
  $('shareQrHeadline').textContent = headline;
  $('shareQrHeadline').classList.toggle('hidden', !headline);
  $('shareQrSub').textContent = sub;
  $('shareQrSub').classList.toggle('hidden', !sub);

  const canvas = await renderStyledQrCanvas(trackUrl, qr.style || {}, 440);
  const wrap = $('shareQrCanvasWrap');
  wrap.innerHTML = '';
  if (canvas) wrap.appendChild(canvas);

  $('shareModal').classList.remove('hidden');
}

function closeShareModal() {
  $('shareModal').classList.add('hidden');
  state.shareQrId = null;
}

/* =========================================================
   CSV EXPORTS
========================================================= */
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportAllCsv() {
  const list = getFilteredList();
  if (!list.length) return;
  const headers = [
    'Title', 'Short Code', 'Tracking URL', 'Destination URL', 'Center', 'Category',
    'Status', 'Total Scans', 'Unique Scanners', 'Last Scanned', 'Max Scans',
    'Starts At', 'Expires At', 'Tags', 'Created By', 'Created At', 'Notes'
  ];
  const rows = [headers.join(',')];
  list.forEach((qr) => {
    const st = getStats(qr.id);
    rows.push([
      qr.title,
      qr.code,
      getTrackingUrl(qr.code),
      qr.destinationUrl,
      centerDisplayName(qr),
      categoryLabel(qr.category),
      statusLabel(getEffectiveStatus(qr)),
      Number(st.totals?.scans || 0),
      Number(st.totals?.unique || 0),
      st.totals?.lastScanAt ? new Date(st.totals.lastScanAt).toISOString() : '',
      Number(qr.maxScans || 0) || '',
      qr.startsAt || '',
      qr.expiresAt || '',
      Array.isArray(qr.tags) ? qr.tags.join('; ') : '',
      qr.createdByName || '',
      qr.createdAt || '',
      qr.notes || ''
    ].map(csvCell).join(','));
  });
  downloadBlob(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' }), `Kumon_QR_Codes_${localDateKey()}.csv`);
  showToast(t('qr.toastCsvExported', { count: list.length }), 'ok');
}

function exportScansCsv() {
  const qr = state.qrCodes[state.activeDrawerId];
  if (!qr || !state.drawerLogs.length) return;
  const headers = ['Timestamp', 'Date', 'Hour', 'Visitor Type', 'Device', 'OS', 'Browser', 'Language', 'Channel', 'Referrer', 'Timezone', 'Screen'];
  const rows = [headers.join(',')];
  state.drawerLogs.forEach((log) => {
    rows.push([
      log.ts ? new Date(log.ts).toISOString() : '',
      log.date || '',
      log.hour || '',
      log.isUnique ? 'New' : 'Returning',
      log.device || '',
      log.os || '',
      log.browser || '',
      log.lang || '',
      log.channel || 'qr',
      log.referrer || '',
      log.tz || '',
      log.screen || ''
    ].map(csvCell).join(','));
  });
  downloadBlob(
    new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' }),
    `QR_Scans_${slugFilename(qr.code)}_${localDateKey()}.csv`
  );
  showToast(t('qr.toastCsvExported', { count: state.drawerLogs.length }), 'ok');
}

/* =========================================================
   SETUP MODAL
========================================================= */
function openSetupModal() {
  $('setupModal').classList.remove('hidden');
  renderRulesCode();
  updateHealthUI();
}

function closeSetupModal() {
  $('setupModal').classList.add('hidden');
}

function renderRulesCode() {
  $('rulesCodePre').textContent = state.ruleTab === 'full' ? FULL_MERGED_RULES : QR_RULES_SNIPPET;
  $$('[data-ruletab]').forEach((b) => b.classList.toggle('active', b.dataset.ruletab === state.ruleTab));
}

/* =========================================================
   EVENT BINDING
========================================================= */
function bindEvents() {
  // Header & Create
  $('newQrHeaderBtn').addEventListener('click', () => openEditorModal(null));
  $('emptyCreateBtn').addEventListener('click', () => openEditorModal(null));
  $('trackingHealthBtn').addEventListener('click', openSetupModal);
  $('openRulesFromBannerBtn').addEventListener('click', openSetupModal);
  $('dismissRulesBannerBtn').addEventListener('click', () => {
    state.rulesBannerDismissed = true;
    $('rulesWarningBanner').classList.add('hidden');
  });

  // KPI quick clicks
  $$('#kpiStrip [data-kpi-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      const f = el.dataset.kpiFilter;
      if (f === 'all') {
        state.statusFilter = 'all';
        $('statusFilter').value = 'all';
      } else if (f === 'most_scans') {
        state.sortBy = 'most_scans';
        $('sortSelect').value = 'most_scans';
      }
      renderAll();
    });
  });
  $('kpiTopCard').addEventListener('click', () => {
    const id = $('kpiTopCard').dataset.topId;
    if (id && state.qrCodes[id]) openDrawer(id);
  });

  // Toolbar filters
  let searchTimer = null;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      renderAll();
    }, 120);
  });
  $('centerFilter').addEventListener('change', (e) => { state.centerFilter = e.target.value; renderAll(); });
  $('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
  $('categoryFilter').addEventListener('change', (e) => { state.categoryFilter = e.target.value; renderAll(); });
  $('sortSelect').addEventListener('change', (e) => { state.sortBy = e.target.value; renderAll(); });

  $('emptyClearFiltersBtn').addEventListener('click', () => {
    state.search = '';
    state.centerFilter = 'all';
    state.statusFilter = 'all';
    state.categoryFilter = 'all';
    $('searchInput').value = '';
    $('centerFilter').value = 'all';
    $('statusFilter').value = 'all';
    $('categoryFilter').value = 'all';
    renderAll();
  });

  $('viewCardsBtn').addEventListener('click', () => {
    state.viewMode = 'cards';
    localStorage.setItem('kumonQrViewMode', 'cards');
    renderAll();
  });
  $('viewTableBtn').addEventListener('click', () => {
    state.viewMode = 'table';
    localStorage.setItem('kumonQrViewMode', 'table');
    renderAll();
  });

  // Bulk
  $('toggleBulkBtn').addEventListener('click', () => {
    state.bulkMode = !state.bulkMode;
    if (!state.bulkMode) state.selectedIds.clear();
    renderAll();
  });
  const toggleAllVisible = (checked) => {
    const vis = getFilteredList();
    vis.forEach((q) => checked ? state.selectedIds.add(q.id) : state.selectedIds.delete(q.id));
    renderAll();
  };
  $('bulkSelectAllCb').addEventListener('change', (e) => toggleAllVisible(e.target.checked));
  $('tableSelectAllCb').addEventListener('change', (e) => toggleAllVisible(e.target.checked));
  $('bulkActivateBtn').addEventListener('click', () => runBulkStatus('active'));
  $('bulkPauseBtn').addEventListener('click', () => runBulkStatus('paused'));
  $('bulkArchiveBtn').addEventListener('click', () => runBulkStatus('archived'));
  $('bulkDeleteBtn').addEventListener('click', runBulkDelete);
  $('bulkClearBtn').addEventListener('click', () => { state.selectedIds.clear(); renderAll(); });
  $('exportAllCsvBtn').addEventListener('click', exportAllCsv);

  // Card & Table delegated actions
  const handleListClick = (e) => {
    const act = e.target.closest('[data-action]');
    if (!act) return;
    const id = act.dataset.id;
    const action = act.dataset.action;
    if (!id || !state.qrCodes[id]) return;
    if (action === 'analytics') openDrawer(id);
    else if (action === 'share') openShareModal(id);
    else if (action === 'edit') openEditorModal(id);
    else if (action === 'copy') copyText(getTrackingUrl(state.qrCodes[id].code));
    else if (action === 'toggle-pause') togglePauseQr(id);
  };
  const handleListChange = (e) => {
    if (!e.target.classList.contains('qr-card-bulk-cb')) return;
    const id = e.target.dataset.bulkId;
    if (!id) return;
    if (e.target.checked) state.selectedIds.add(id);
    else state.selectedIds.delete(id);
    renderAll();
  };
  $('qrCardsGrid').addEventListener('click', handleListClick);
  $('qrCardsGrid').addEventListener('change', handleListChange);
  $('qrTableBody').addEventListener('click', handleListClick);
  $('qrTableBody').addEventListener('change', handleListChange);

  // Editor modal
  $('closeEditorBtn').addEventListener('click', closeEditorModal);
  $('cancelEditorBtn').addEventListener('click', closeEditorModal);
  $('qrEditorModal').addEventListener('click', (e) => { if (e.target === $('qrEditorModal')) closeEditorModal(); });
  $('qrForm').addEventListener('submit', saveQrFromEditor);

  // Kumon presets
  $('presetChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-preset]');
    if (!chip) return;
    const base = getBaseSiteUrl();
    const map = {
      inquiry: `${base}/inquiry-form.html?src=qr`,
      booth: `${base}/booth-register.html`,
      student: `${base}/student.html`,
      parent: `${base}/parent-request.html`
    };
    const url = map[chip.dataset.preset];
    if (url) {
      $('fDestUrl').value = url;
      if (!$('fCategory').value || $('fCategory').value === 'marketing') {
        if (chip.dataset.preset === 'inquiry') $('fCategory').value = 'inquiry';
        else if (chip.dataset.preset === 'booth') $('fCategory').value = 'event';
        else $('fCategory').value = 'portal';
      }
    }
  });

  $('testDestUrlBtn').addEventListener('click', () => {
    const u = normalizeUrlInput($('fDestUrl').value);
    if (!u) { showToast(t('qr.errUrlInvalid'), 'err'); return; }
    window.open(u, '_blank', 'noopener,noreferrer');
  });

  $('randomizeCodeBtn').addEventListener('click', () => {
    $('fCode').value = generateUniqueShortCode();
    refreshEditorPreview();
  });

  $('unlockCodeCb').addEventListener('change', (e) => {
    $('fCode').disabled = !e.target.checked;
    $('randomizeCodeBtn').disabled = !e.target.checked;
  });

  $('fCode').addEventListener('input', () => {
    const pos = $('fCode').selectionStart;
    $('fCode').value = sanitizeCode($('fCode').value);
    try { $('fCode').setSelectionRange(pos, pos); } catch {}
    refreshEditorPreview();
  });

  ['fFgColor', 'fBgColor', 'fEcc', 'fFrameLabel', 'fFrameSub'].forEach((id) => {
    $(id).addEventListener('input', refreshEditorPreview);
    $(id).addEventListener('change', refreshEditorPreview);
  });

  $('fgSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-color]');
    if (!sw) return;
    $('fFgColor').value = sw.dataset.color;
    refreshEditorPreview();
  });
  $('bgSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-bg]');
    if (!sw) return;
    $('fBgColor').value = sw.dataset.bg;
    refreshEditorPreview();
  });
  $('moduleStyleGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-style]');
    if (!btn) return;
    state.editorModuleStyle = btn.dataset.style;
    $$('#moduleStyleGroup .opt-chip').forEach((b) => b.classList.toggle('active', b === btn));
    refreshEditorPreview();
  });
  $('fLogoMode').addEventListener('change', (e) => {
    const mode = e.target.value;
    $('customLogoRow').classList.toggle('hidden', mode !== 'custom');
    if (mode !== 'none' && $('fEcc').value === 'M') {
      $('fEcc').value = 'H';
    }
    refreshEditorPreview();
  });
  $('fLogoFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressLogoFile(file, 180);
      state.editorCustomLogoDataUrl = dataUrl;
      $('customLogoName').textContent = `✓ ${file.name}`;
      refreshEditorPreview();
    } catch {
      showToast('Failed to load logo image', 'err');
    }
  });

  // Analytics Drawer
  $('closeDrawerBtn').addEventListener('click', closeDrawer);
  $('drawerScrim').addEventListener('click', closeDrawer);
  $$('.d-tab').forEach((b) => b.addEventListener('click', () => setDrawerTab(b.dataset.dtab)));
  $('trendRangeGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-days]');
    if (!btn) return;
    state.trendDays = Number(btn.dataset.days) || 14;
    $$('#trendRangeGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderDrawer();
  });

  $('drawerToggleStatusBtn').addEventListener('click', () => state.activeDrawerId && togglePauseQr(state.activeDrawerId));
  $('drawerShareBtn').addEventListener('click', () => state.activeDrawerId && openShareModal(state.activeDrawerId));
  $('drawerEditBtn').addEventListener('click', () => state.activeDrawerId && openEditorModal(state.activeDrawerId));
  $('drawerDuplicateBtn').addEventListener('click', () => state.activeDrawerId && duplicateQr(state.activeDrawerId));
  $('drawerDeleteBtn').addEventListener('click', () => state.activeDrawerId && deleteQr(state.activeDrawerId));
  $('drawerCopyTrackBtn').addEventListener('click', () => {
    const qr = state.qrCodes[state.activeDrawerId];
    if (qr) copyText(getTrackingUrl(qr.code));
  });

  $('quickDestToggleBtn').addEventListener('click', () => {
    const qr = state.qrCodes[state.activeDrawerId];
    if (!qr) return;
    $('quickDestInput').value = qr.destinationUrl || '';
    $('quickDestEditBox').classList.toggle('hidden');
    $('quickDestInput').focus();
  });
  $('quickDestCancelBtn').addEventListener('click', () => $('quickDestEditBox').classList.add('hidden'));
  $('quickDestSaveBtn').addEventListener('click', saveQuickDestination);

  $('channelSelect').addEventListener('change', (e) => {
    $('channelCustomWrap').classList.toggle('hidden', e.target.value !== 'custom');
    updateChannelPreview();
  });
  $('channelCustomInput').addEventListener('input', updateChannelPreview);
  $('copyChannelUrlBtn').addEventListener('click', () => copyText($('channelPreviewUrl').textContent));
  $('downloadChannelQrBtn').addEventListener('click', async () => {
    const qr = state.qrCodes[state.activeDrawerId];
    if (!qr) return;
    const ch = getSelectedChannelValue();
    const url = getTrackingUrl(qr.code, ch);
    const canvas = await renderStyledQrCanvas(url, qr.style || {}, 1024);
    if (canvas) {
      downloadDataUrl(canvas.toDataURL('image/png'), `QR_${slugFilename(qr.code)}_${ch}.png`);
      showToast(t('qr.toastPngDownloaded'), 'ok');
    }
  });

  $('exportScansCsvBtn').addEventListener('click', exportScansCsv);
  $('resetStatsBtn').addEventListener('click', resetQrStats);

  // Share Modal
  $('closeShareBtn').addEventListener('click', closeShareModal);
  $('shareModal').addEventListener('click', (e) => { if (e.target === $('shareModal')) closeShareModal(); });
  $('shareCopyBtn').addEventListener('click', () => copyText($('shareUrlInput').value));

  $('dlPngBtn').addEventListener('click', async () => {
    const qr = state.qrCodes[state.shareQrId];
    if (!qr) return;
    const size = Number($('downloadSizeSelect').value || 1024);
    const canvas = await renderStyledQrCanvas(getTrackingUrl(qr.code), qr.style || {}, size);
    if (canvas) {
      downloadDataUrl(canvas.toDataURL('image/png'), `QR_${slugFilename(qr.title || qr.code)}_${size}px.png`);
      showToast(t('qr.toastPngDownloaded'), 'ok');
    }
  });

  $('dlSvgBtn').addEventListener('click', () => {
    const qr = state.qrCodes[state.shareQrId];
    if (!qr) return;
    const svg = buildStyledQrSvg(getTrackingUrl(qr.code), qr.style || {}, 1024);
    if (svg) {
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `QR_${slugFilename(qr.title || qr.code)}.svg`);
      showToast(t('qr.toastSvgDownloaded'), 'ok');
    }
  });

  $('dlCardBtn').addEventListener('click', async () => {
    const qr = state.qrCodes[state.shareQrId];
    if (!qr) return;
    const cardCanvas = await renderBrandedCardCanvas(qr, getTrackingUrl(qr.code));
    downloadDataUrl(cardCanvas.toDataURL('image/png'), `QR_Card_${slugFilename(qr.title || qr.code)}.png`);
    showToast(t('qr.toastCardDownloaded'), 'ok');
  });

  $('printPosterBtn').addEventListener('click', async () => {
    const qr = state.qrCodes[state.shareQrId];
    if (!qr) return;
    const trackUrl = getTrackingUrl(qr.code);
    $('ppTitle').textContent = qr.style?.frameLabel || qr.title || qr.code;
    $('ppSub').textContent = qr.style?.frameSub || centerDisplayName(qr);
    $('ppUrl').textContent = trackUrl;
    const qrCanvas = await renderStyledQrCanvas(trackUrl, qr.style || {}, 900);
    const wrap = $('ppQrWrap');
    wrap.innerHTML = '';
    if (qrCanvas) wrap.appendChild(qrCanvas);
    document.body.classList.add('printing-poster');
    setTimeout(() => window.print(), 140);
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-poster'));

  // Setup modal
  $('closeSetupBtn').addEventListener('click', closeSetupModal);
  $('setupModal').addEventListener('click', (e) => { if (e.target === $('setupModal')) closeSetupModal(); });
  $$('[data-ruletab]').forEach((b) => b.addEventListener('click', () => {
    state.ruleTab = b.dataset.ruletab;
    renderRulesCode();
  }));
  $('copyRulesBtn').addEventListener('click', () => copyText($('rulesCodePre').textContent));
  $('retestRulesBtn').addEventListener('click', () => runHealthProbe(true));

  // Global ESC key
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('qrEditorModal').classList.contains('hidden')) closeEditorModal();
    else if (!$('shareModal').classList.contains('hidden')) closeShareModal();
    else if (!$('setupModal').classList.contains('hidden')) closeSetupModal();
    else if (state.activeDrawerId) closeDrawer();
  });
}

function compressLogoFile(file, maxDim = 180) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* =========================================================
   BOOT
========================================================= */
let appInitialized = false;

onAuthStateChanged(auth, async (user) => {
  await i18nReady.catch(() => {});

  if (!user || user.isAnonymous) {
    window.location.href = 'index.html';
    return;
  }

  if (appInitialized) return;

  const authResult = await checkManagerAuthorization(user);
  const loader = $('page-loader');

  if (!authResult.ok) {
    $('deniedEmailLine').textContent = t('qr.accessDeniedEmail', { email: user.email || '' });
    $('accessDenied').classList.remove('hidden');
    loader?.classList.add('hidden');
    return;
  }

  appInitialized = true;
  state.user = user;
  state.displayName = authResult.displayName || user.email;

  $('appShell').classList.remove('hidden');
  loader?.classList.add('hidden');

  bindEvents();
  await loadCentersList();
  subscribeRealtime();
  preloadKumonLogo();
  runHealthProbe(false);
});
