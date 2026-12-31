// center-management-xlsx.js
// Pure SheetJS workbook parser & exporter for "All Centers' Info.xlsx"
// Runs entirely in the browser (no sensitive credentials are ever stored in Git).

export const ACCOUNT_SERVICES = [
  { key: 'classNavi', label: 'Class Navi', icon: '🎓', group: 'portals', hasUrl: true, defaultUrl: 'https://class-navi.digital.kumon.com/mo/index.html', userLabel: 'ID / User' },
  { key: 'kumonApp', label: 'Kumon App', icon: '📱', group: 'portals', hasUrl: true, defaultUrl: 'https://kumonapp.com.hk/admin', userLabel: 'ID / User' },
  { key: 'markTech', label: 'MarkTech', icon: '📊', group: 'portals', hasUrl: true, defaultUrl: 'https://kumon-hk.marktech.tech/login/', userLabel: 'ID / User' },
  { key: 'orderForm', label: 'Order Form (Posify)', icon: '📦', group: 'portals', hasUrl: true, defaultUrl: 'https://cdn21.posify.me/posify-custom-adaptor/9.3.01.2501.0625/index.html?p=b2b-procurement-registration&local=ZH_HK', userLabel: 'Username' },
  { key: 'ksis', label: 'KSIS', icon: '🏫', group: 'portals', hasUrl: true, defaultUrl: 'https://kcn.ksis.kumon.com/kcn', userLabel: 'Username' },
  { key: 'email', label: 'Center Email', icon: '✉️', group: 'email', hasUrl: false, userLabel: 'Email / User' },
  { key: 'gmail', label: 'Gmail', icon: '📧', group: 'email', hasUrl: false, userLabel: 'Gmail' },
  { key: 'office365', label: 'Office 365', icon: '💼', group: 'email', hasUrl: false, userLabel: 'Account' },
  { key: 'icloud', label: 'iCloud', icon: '☁️', group: 'email', hasUrl: false, userLabel: 'Apple ID' },
  { key: 'synology', label: 'Synology NAS', icon: '🗄️', group: 'email', hasUrl: true, userLabel: 'Username' },
  { key: 'zoom', label: 'Zoom', icon: '🎥', group: 'email', hasUrl: false, userLabel: 'Account' },
  { key: 'facebook', label: 'Facebook', icon: '📘', group: 'social', hasUrl: true, userLabel: 'Email / User' },
  { key: 'instagram', label: 'Instagram', icon: '📸', group: 'social', hasUrl: false, userLabel: 'Username' },
  { key: 'tiktok', label: 'TikTok', icon: '🎵', group: 'social', hasUrl: false, userLabel: 'Username' },
  { key: 'linkTree', label: 'LinkTree', icon: '🌳', group: 'social', hasUrl: false, userLabel: 'Username' },
  { key: 'wechat', label: 'WeChat', icon: '💬', group: 'social', hasUrl: false, userLabel: 'WeChat ID' },
  { key: 'mpay', label: 'mPay', icon: '💳', group: 'infra', hasUrl: false, userLabel: 'Phone' },
  { key: 'cctv', label: 'CCTV', icon: '📹', group: 'infra', hasUrl: false, userLabel: 'Username' },
  { key: 'wifi', label: 'Wi-Fi & Router', icon: '📶', group: 'infra', isWifi: true },
  { key: 'admin', label: 'Center Admin', icon: '🛡️', group: 'infra', isAdmin: true }
];

function cleanStr(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return Number.isInteger(val) ? String(val) : String(val);
  }
  const s = String(val).replace(/\r\n/g, '\n').trim();
  if (s === '-' || s === '—') return '';
  return s;
}

function isUrlLike(str) {
  const s = cleanStr(str);
  return /^(https?:\/\/|fb\.com\/|fb\.me\/|www\.)/i.test(s);
}

function normalizeUrl(str) {
  const s = cleanStr(str);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(fb\.com\/|fb\.me\/|www\.)/i.test(s)) return 'https://' + s;
  return s;
}

function isEmailLike(str) {
  const s = cleanStr(str);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/→/g, '-to-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function encodeCoord(r, c, XLSX) {
  if (XLSX?.utils?.encode_cell) return XLSX.utils.encode_cell({ r, c });
  let col = '';
  let n = c + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return `${col}${r + 1}`;
}

function buildMergeLookup(ws) {
  const merges = Array.isArray(ws?.['!merges']) ? ws['!merges'] : [];
  return (r, c) => {
    for (const m of merges) {
      if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
        return { anchorR: m.s.r, anchorC: m.s.c, isAnchor: r === m.s.r && c === m.s.c, spanRows: m.e.r - m.s.r + 1, spanCols: m.e.c - m.s.c + 1 };
      }
    }
    return null;
  };
}

function getCellObj(ws, r, c, XLSX) {
  return ws?.[encodeCoord(r, c, XLSX)] || null;
}

function getCellText(ws, r, c, XLSX, { allowMerged = false, mergeLookup = null } = {}) {
  let cell = getCellObj(ws, r, c, XLSX);
  if ((!cell || (cell.v === undefined && !cell.w)) && allowMerged && mergeLookup) {
    const m = mergeLookup(r, c);
    if (m) cell = getCellObj(ws, m.anchorR, m.anchorC, XLSX);
  }
  if (!cell || (cell.v === undefined && !cell.w)) return '';
  if (typeof cell.v === 'number') {
    if (Number.isInteger(cell.v)) return String(cell.v);
    if (cell.w && !/e\+/i.test(cell.w)) return cleanStr(cell.w);
    return String(cell.v);
  }
  return cleanStr(cell.v !== undefined ? cell.v : cell.w);
}

function getCellLink(ws, r, c, XLSX, { allowMerged = false, mergeLookup = null } = {}) {
  let cell = getCellObj(ws, r, c, XLSX);
  if ((!cell || !cell.l) && allowMerged && mergeLookup) {
    const m = mergeLookup(r, c);
    if (m) cell = getCellObj(ws, m.anchorR, m.anchorC, XLSX);
  }
  const target = cleanStr(cell?.l?.Target || '');
  if (!target) return '';
  if (/^mailto:/i.test(target)) return target.replace(/^mailto:/i, '').trim();
  return target;
}

function getCellComment(ws, r, c, XLSX) {
  const cell = getCellObj(ws, r, c, XLSX);
  if (!cell || !Array.isArray(cell.c) || !cell.c.length) return '';
  return cell.c
    .map((cm) => String(cm.t || '').replace(/={3,}/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function findHeaderCol(ws, rowIdx, maxCol, XLSX, matchers) {
  for (let c = 0; c <= maxCol; c++) {
    const text = getCellText(ws, rowIdx, c, XLSX).toLowerCase();
    if (!text) continue;
    for (const m of matchers) {
      if (typeof m === 'string' ? text.includes(m.toLowerCase()) : m.test(text)) {
        return c;
      }
    }
  }
  return -1;
}

function autoMatchKumonDbId(entry, existingCenters) {
  if (entry.brand !== 'kumon') return '';
  if (entry.status === 'archived' || entry.status === 'planned_close') return '';
  const centerEntries = Object.entries(existingCenters || {});
  const code = (entry.code || '').toUpperCase();
  const hay = `${entry.name} ${entry.nameZh} ${entry.code}`.toLowerCase();

  // Direct known-center keywords matched against existing RTDB keys/names
  const rules = [
    { match: () => code === 'CH' || hay.includes('champs') || hay.includes('卓思'), targetTokens: ['champs', '卓思'] },
    { match: () => code === 'PT' || hay.includes('pac tat') || hay.includes('百達'), targetTokens: ['pac-tat', 'pac tat', '百達'] },
    { match: () => code === 'AM→AU' || code === 'AU' || hay.includes('mei keng') || hay.includes('美景'), targetTokens: ['mei-keng', 'mei keng', '美景'] },
    { match: () => code === 'TS' || hay.includes('tap siac') || hay.includes('塔石'), targetTokens: ['tap-siac', 'tap siac', '塔石'] },
    { match: () => code === 'A' || hay.includes('arriaga') || hay.includes('雅廉訪'), targetTokens: ['arriaga', '雅廉訪'] }
  ];

  for (const rule of rules) {
    if (!rule.match()) continue;
    for (const [id, c] of centerEntries) {
      const targetHay = `${id} ${c?.name || ''} ${c?.nameZh || ''}`.toLowerCase();
      if (rule.targetTokens.some((tok) => targetHay.includes(tok))) {
        return id;
      }
    }
  }
  return '';
}

function cleanAccountsObject(accounts) {
  const out = {};
  for (const [key, val] of Object.entries(accounts || {})) {
    if (!val || typeof val !== 'object') continue;
    if (key === 'custom') {
      const list = (Array.isArray(val) ? val : []).filter((x) => x && (x.label || x.username || x.password || x.url));
      if (list.length) out.custom = list;
      continue;
    }
    const cleaned = {};
    let hasContent = false;
    for (const [k, v] of Object.entries(val)) {
      const s = cleanStr(v);
      if (s) {
        cleaned[k] = s;
        hasContent = true;
      }
    }
    if (hasContent) out[key] = cleaned;
  }
  return out;
}

export function countEntryCredentials(entry) {
  if (!entry) return 0;
  let count = 0;
  if (entry.access?.doorPw || entry.access?.doorPwAlt) count += 1;
  const accounts = entry.accounts || {};
  for (const [k, v] of Object.entries(accounts)) {
    if (k === 'custom' && Array.isArray(v)) {
      count += v.filter((x) => x && (x.username || x.password || x.url)).length;
    } else if (v && typeof v === 'object') {
      const hasVal = Object.entries(v).some(([fk, fv]) => fk !== 'url' && cleanStr(fv));
      const hasUrlOnly = !hasVal && cleanStr(v.url);
      if (hasVal || hasUrlOnly) count += 1;
    }
  }
  return count;
}

function parseIcloudSheet(ws, XLSX) {
  if (!ws || !ws['!ref']) return null;
  const range = XLSX.utils.decode_range(ws['!ref']);
  const chunks = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const txt = getCellText(ws, r, c, XLSX);
      if (txt) chunks.push(txt);
    }
  }
  const raw = chunks.join('\n').trim();
  if (!raw) return null;

  const result = {
    email: '',
    password: '',
    screenTimePw: '',
    devices: [],
    notes: ''
  };

  const lines = raw.split(/\n/).map((l) => l.trim());
  let mode = 'main';
  let currentDevice = null;

  const flushDevice = () => {
    if (currentDevice && (currentDevice.name || currentDevice.email || currentDevice.phone)) {
      result.devices.push(currentDevice);
    }
    currentDevice = null;
  };

  for (const line of lines) {
    if (!line) continue;
    if (/^icloud\s*account/i.test(line)) {
      mode = 'main';
      continue;
    }
    if (/^kids\s*:/i.test(line)) {
      mode = 'kids';
      continue;
    }

    const kv = line.match(/^([^:：]+)[:：]\s*(.+)$/);
    if (mode === 'main') {
      if (kv) {
        const k = kv[1].trim().toLowerCase();
        const v = kv[2].trim();
        if (k.includes('email')) result.email = v;
        else if (k.includes('screentime') || k.includes('screen time')) result.screenTimePw = v;
        else if (k.includes('pass')) result.password = v;
        else result.notes = result.notes ? `${result.notes}\n${line}` : line;
      } else {
        result.notes = result.notes ? `${result.notes}\n${line}` : line;
      }
    } else {
      if (!kv) {
        // New device header like "iPad 1 (MK)"
        flushDevice();
        currentDevice = { name: line, phone: '', email: '', birthday: '', password: '', notes: '' };
      } else {
        if (!currentDevice) currentDevice = { name: 'Device', phone: '', email: '', birthday: '', password: '', notes: '' };
        const k = kv[1].trim().toLowerCase();
        const v = kv[2].trim();
        if (k.includes('phone') || k.includes('tel')) currentDevice.phone = v;
        else if (k.includes('email')) currentDevice.email = v;
        else if (k.includes('bday') || k.includes('birth')) currentDevice.birthday = v;
        else if (k.includes('pass')) currentDevice.password = v;
        else currentDevice.notes = currentDevice.notes ? `${currentDevice.notes}; ${line}` : line;
      }
    }
  }
  flushDevice();
  return result;
}

function parseSynologySheet(ws, XLSX) {
  if (!ws || !ws['!ref']) return null;
  const range = XLSX.utils.decode_range(ws['!ref']);
  const result = { webUrl: '', serverName: '', pcPath: '', macPath: '', driveUrl: '', notes: '' };
  const extraLines = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const txt = getCellText(ws, r, c, XLSX);
      const link = getCellLink(ws, r, c, XLSX);
      if (link && link.includes('drive.google.com') && !result.driveUrl) {
        result.driveUrl = link;
      }
      if (!txt) continue;
      for (const rawLine of txt.split('\n')) {
        const line = rawLine.trim();
        if (!line || /^synology\s*:?$/i.test(line)) continue;
        if (/^pc\s*[:：]/i.test(line)) {
          result.pcPath = line.replace(/^pc\s*[:：]\s*/i, '').trim();
        } else if (/^mac\s*[:：]/i.test(line)) {
          result.macPath = line.replace(/^mac\s*[:：]\s*/i, '').trim();
        } else if (/^https?:\/\/drive\.google\.com/i.test(line)) {
          if (!result.driveUrl) result.driveUrl = line;
        } else if (/^https?:\/\//i.test(line)) {
          if (!result.webUrl) result.webUrl = line;
        } else {
          extraLines.push(line);
        }
      }
    }
  }
  result.notes = extraLines.join('\n').trim();
  return result;
}

export function parseCentersWorkbook(workbook, existingCenters = {}, XLSX = globalThis.XLSX) {
  if (!workbook || !Array.isArray(workbook.SheetNames)) {
    throw new Error('Invalid Excel workbook');
  }

  const sheetMeta = workbook.Workbook?.Sheets || [];
  const visibleSheets = [];
  const skippedHiddenSheets = [];

  workbook.SheetNames.forEach((name, idx) => {
    const meta = sheetMeta[idx];
    if (meta && (meta.Hidden === 1 || meta.Hidden === 2)) {
      skippedHiddenSheets.push(name);
    } else {
      visibleSheets.push(name);
    }
  });

  const centersSheetName =
    visibleSheets.find((n) => /各中心|center/i.test(n)) ||
    visibleSheets[0] ||
    workbook.SheetNames[0];
  const icloudSheetName = visibleSheets.find((n) => /icloud|screen\s*time/i.test(n)) || null;
  const synologySheetName = visibleSheets.find((n) => /synology/i.test(n)) || null;

  const ws = workbook.Sheets[centersSheetName];
  if (!ws || !ws['!ref']) {
    throw new Error(`Sheet "${centersSheetName}" is empty`);
  }

  const range = XLSX.utils.decode_range(ws['!ref']);
  const maxCol = Math.max(range.e.c, 58);
  const mergeLookup = buildMergeLookup(ws);

  // Locate header columns dynamically (with fallback to exact template indices)
  const col = {
    code: 0,
    nameZh: findHeaderCol(ws, 0, maxCol, XLSX, ['公司中文名']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['公司中文名']) : 1,
    nameEn: findHeaderCol(ws, 0, maxCol, XLSX, ['公司名稱']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['公司名稱']) : 2,
    sme: findHeaderCol(ws, 0, maxCol, XLSX, ['sme', '中小企']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['sme', '中小企']) : 3,
    bizReg: findHeaderCol(ws, 0, maxCol, XLSX, ['biz reg', '營業編號']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['biz reg', '營業編號']) : 4,
    licensee: findHeaderCol(ws, 0, maxCol, XLSX, ['licensee', '持牌人']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['licensee', '持牌人']) : 5,
    tax: findHeaderCol(ws, 0, maxCol, XLSX, ['tax', '納稅人']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['tax', '納稅人']) : 6,
    entity: findHeaderCol(ws, 0, maxCol, XLSX, ['entity', '實體編號']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['entity', '實體編號']) : 7,
    ss: findHeaderCol(ws, 0, maxCol, XLSX, ['ss #', '社保']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['ss #', '社保']) : 8,
    addrZh: findHeaderCol(ws, 0, maxCol, XLSX, ['公司地址']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['公司地址']) : 9,
    addrEn: findHeaderCol(ws, 0, maxCol, XLSX, [/^address$/i]) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, [/^address$/i]) : 10,
    maps: findHeaderCol(ws, 0, maxCol, XLSX, ['google maps']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['google maps']) : 11,
    tel: findHeaderCol(ws, 0, maxCol, XLSX, ['tel phone']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['tel phone']) : 12,
    mobile: findHeaderCol(ws, 0, maxCol, XLSX, ['mobile phone']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['mobile phone']) : 13,
    doorPw: findHeaderCol(ws, 0, maxCol, XLSX, ['door pw']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['door pw']) : 14,
    classNavi: findHeaderCol(ws, 0, maxCol, XLSX, ['class navi']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['class navi']) : 16,
    kumonApp: findHeaderCol(ws, 0, maxCol, XLSX, ['kumon app']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['kumon app']) : 18,
    markTech: findHeaderCol(ws, 0, maxCol, XLSX, ['marktech']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['marktech']) : 20,
    email: findHeaderCol(ws, 0, maxCol, XLSX, [/^email$/i]) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, [/^email$/i]) : 22,
    gmail: findHeaderCol(ws, 0, maxCol, XLSX, [/^gmail$/i]) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, [/^gmail$/i]) : 24,
    facebook: findHeaderCol(ws, 0, maxCol, XLSX, ['facebook']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['facebook']) : 26,
    instagram: findHeaderCol(ws, 0, maxCol, XLSX, ['instagram']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['instagram']) : 28,
    tiktok: findHeaderCol(ws, 0, maxCol, XLSX, ['tiktok']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['tiktok']) : 30,
    orderForm: findHeaderCol(ws, 0, maxCol, XLSX, ['order form']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['order form']) : 32,
    ksis: findHeaderCol(ws, 0, maxCol, XLSX, ['ksis']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['ksis']) : 34,
    synology: findHeaderCol(ws, 0, maxCol, XLSX, ['synology']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['synology']) : 36,
    office365: findHeaderCol(ws, 0, maxCol, XLSX, ['office 365']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['office 365']) : 38,
    linkTree: findHeaderCol(ws, 0, maxCol, XLSX, ['linktree']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['linktree']) : 40,
    icloud: findHeaderCol(ws, 0, maxCol, XLSX, ['icloud']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['icloud']) : 42,
    mpay: findHeaderCol(ws, 0, maxCol, XLSX, ['mpay']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['mpay']) : 44,
    zoom: findHeaderCol(ws, 0, maxCol, XLSX, ['zoom']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['zoom']) : 46,
    cctv: findHeaderCol(ws, 0, maxCol, XLSX, ['cctv']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['cctv']) : 48,
    wifi: findHeaderCol(ws, 0, maxCol, XLSX, ['wifi']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['wifi']) : 50,
    admin: findHeaderCol(ws, 0, maxCol, XLSX, [/^admin$/i]) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, [/^admin$/i]) : 54,
    wechat: findHeaderCol(ws, 0, maxCol, XLSX, ['wechat']) !== -1 ? findHeaderCol(ws, 0, maxCol, XLSX, ['wechat']) : 58
  };

  // Extract Shared Portals & Master Logins from Rows 2-3 (0-indexed: rows 1 & 2)
  const portalUrl = (c) => normalizeUrl(getCellLink(ws, 1, c, XLSX) || getCellText(ws, 1, c, XLSX));
  const sharedPortals = [];
  const pushPortal = (id, name, url, username = '', password = '', notes = '') => {
    if (url || username || password || notes) {
      sharedPortals.push({ id, name, url, username, password, notes });
    }
  };

  const classNaviUrl = portalUrl(col.classNavi);
  const kumonAppUrl = portalUrl(col.kumonApp);
  const markTechUrl = portalUrl(col.markTech);
  const orderFormUrl = portalUrl(col.orderForm);
  const ksisUrl = portalUrl(col.ksis);
  const synologyWebUrl = portalUrl(col.synology);
  const synologyServerNote = getCellText(ws, 1, col.synology + 1, XLSX);

  pushPortal('class-navi', 'Class Navi', classNaviUrl, '', getCellText(ws, 3, col.classNavi + 1, XLSX), 'Shared Kumon Class Navi portal');
  pushPortal('kumon-app', 'Kumon App Admin', kumonAppUrl, '', getCellText(ws, 3, col.kumonApp + 1, XLSX), 'Shared Kumon App admin portal');
  pushPortal('marktech', 'MarkTech', markTechUrl);
  pushPortal('order-form', 'Order Form (Posify B2B)', orderFormUrl);
  pushPortal('ksis', 'KSIS Portal', ksisUrl);
  pushPortal('synology-web', 'Synology Web Portal', synologyWebUrl, '', '', synologyServerNote);

  const fbMasterUser = getCellText(ws, 2, col.facebook, XLSX);
  const fbMasterPw = getCellText(ws, 2, col.facebook + 1, XLSX);
  if (fbMasterUser || fbMasterPw) {
    pushPortal('facebook-master', 'Facebook Master Admin', 'https://www.facebook.com/', fbMasterUser, fbMasterPw, 'Master Admin Login');
  }

  const cctvHeaderUserRaw = getCellText(ws, 1, col.cctv, XLSX);
  const cctvHeaderPwRaw = getCellText(ws, 1, col.cctv + 1, XLSX);
  if (cctvHeaderUserRaw || cctvHeaderPwRaw) {
    const uMatch = cctvHeaderUserRaw.match(/[:：]\s*(\S+)/);
    const pMatch = cctvHeaderPwRaw.match(/[:：]\s*(\S+)/);
    pushPortal(
      'cctv-master',
      'CCTV Master Login',
      '',
      uMatch ? uMatch[1].trim() : cctvHeaderUserRaw,
      pMatch ? pMatch[1].trim() : cctvHeaderPwRaw,
      [cctvHeaderUserRaw, cctvHeaderPwRaw].filter(Boolean).join(' · ')
    );
  }

  // First pass: collect center codes so we can detect relocated origins (e.g., "AM" when "AM→AU" exists)
  const relocatedOrigins = new Set();
  for (let r = 3; r <= range.e.r; r++) {
    const code = getCellText(ws, r, col.code, XLSX);
    const arrow = code.match(/^([A-Za-z0-9]+)\s*[→\->]+\s*([A-Za-z0-9]+)$/);
    if (arrow) relocatedOrigins.add(arrow[1].toUpperCase());
  }

  const entries = [];
  const deviceNotes = [];
  let currentBrand = 'kumon';
  let sortIdx = 0;

  for (let r = 3; r <= range.e.r; r++) {
    const codeRaw = getCellText(ws, r, col.code, XLSX);
    const nameZh = getCellText(ws, r, col.nameZh, XLSX);
    const nameEn = getCellText(ws, r, col.nameEn, XLSX);
    const tel = getCellText(ws, r, col.tel, XLSX);
    const mobile = getCellText(ws, r, col.mobile, XLSX);

    // Check if entirely blank row
    let rowHasAny = Boolean(codeRaw || nameZh || nameEn || tel || mobile);
    if (!rowHasAny) {
      for (let c = 0; c <= maxCol; c++) {
        if (getCellText(ws, r, c, XLSX)) { rowHasAny = true; break; }
      }
    }
    if (!rowHasAny) continue;

    // Section divider row (e.g. "EYELEVEL")
    if (/^eye\s*level$/i.test(codeRaw) && !nameZh && !nameEn) {
      currentBrand = 'eyelevel';
      continue;
    }

    // Standalone device / misc note row (e.g., "Laptop" | numeric code | Mobile note)
    if (codeRaw && !nameEn && (!nameZh || /^\d+$/.test(nameZh)) && /laptop|ipad|device|note/i.test(codeRaw)) {
      deviceNotes.push({
        id: slugify(codeRaw) || `note-${r}`,
        title: codeRaw,
        value: nameZh,
        notes: ''
      });
      if (mobile) {
        const missMatch = mobile.match(/^([^:：]+)[:：]\s*(.+)$/);
        deviceNotes.push({
          id: `note-mobile-${r}`,
          title: missMatch ? `${missMatch[1].trim()} Phone` : 'Phone Note',
          value: missMatch ? missMatch[2].trim() : mobile,
          notes: mobile
        });
      }
      continue;
    }

    // Determine Brand & Status
    let brand = currentBrand;
    if (/art\s*center/i.test(codeRaw) || /art\s*center/i.test(nameEn)) {
      brand = 'art';
    } else if (/cleaning/i.test(nameZh) || /cleaning/i.test(nameEn) || (!codeRaw && /long kei/i.test(nameEn))) {
      brand = 'other';
    }

    let status = 'active';
    const isRelocatedOld = codeRaw && relocatedOrigins.has(codeRaw.toUpperCase());
    if (/planned\s*close/i.test(codeRaw) || /planned\s*close/i.test(nameEn)) {
      status = 'planned_close';
    } else if (isRelocatedOld || brand === 'art' || (brand === 'kumon' && codeRaw.toUpperCase() === 'A')) {
      status = 'archived';
    } else {
      // Also check cell fill if SheetJS build supports cellStyles
      const cellS = getCellObj(ws, r, col.nameZh, XLSX)?.s;
      const fg = String(cellS?.fgColor?.rgb || cellS?.bgColor?.rgb || '').toUpperCase();
      if (fg.endsWith('666666')) status = 'archived';
    }

    // Pair helper with smart merged password propagation (only if username exists on this row)
    const readPair = (cStart, { url = '', propagateMergedPw = false } = {}) => {
      const u = getCellText(ws, r, cStart, XLSX);
      const uLink = getCellLink(ws, r, cStart, XLSX);
      const pDirect = getCellText(ws, r, cStart + 1, XLSX);
      const pMerged = propagateMergedPw && u ? getCellText(ws, r, cStart + 1, XLSX, { allowMerged: true, mergeLookup }) : '';
      const p = pDirect || pMerged;
      const userVal = u || (uLink && !isUrlLike(uLink) ? uLink : '');
      if (!userVal && !p) return null;
      return { ...(url ? { url } : {}), username: userVal, password: p };
    };

    // Email column (W/X) — handle rows where email address was placed in X (e.g. Row 12) or password-only in X (Rows 9, 20)
    let emailAcc = null;
    {
      const wVal = getCellText(ws, r, col.email, XLSX) || getCellLink(ws, r, col.email, XLSX);
      const xVal = getCellText(ws, r, col.email + 1, XLSX);
      const xLink = getCellLink(ws, r, col.email + 1, XLSX);
      if (wVal) {
        emailAcc = { username: wVal, password: xVal };
      } else if (xVal) {
        if (isEmailLike(xVal) || isEmailLike(xLink)) {
          emailAcc = { username: xVal || xLink, password: '' };
        } else {
          emailAcc = { username: '', password: xVal };
        }
      }
    }

    // Facebook column (AA/AB) — could be URL in AA, AB, or an email placed in AB
    let fbAcc = null;
    {
      const aaText = getCellText(ws, r, col.facebook, XLSX);
      const aaLink = getCellLink(ws, r, col.facebook, XLSX);
      const abText = getCellText(ws, r, col.facebook + 1, XLSX);
      const abLink = getCellLink(ws, r, col.facebook + 1, XLSX);
      const rawUrl = [aaLink, abLink, aaText, abText].find((v) => isUrlLike(v));
      if (rawUrl) {
        fbAcc = { url: normalizeUrl(rawUrl), username: '', password: '' };
      } else if (isEmailLike(abText) || isEmailLike(abLink)) {
        const extraEmail = abText || abLink;
        if (!emailAcc) {
          emailAcc = { username: extraEmail, password: '' };
        } else if (!emailAcc.username) {
          emailAcc.username = extraEmail;
        } else {
          fbAcc = { url: '', username: extraEmail, password: '' };
        }
      }
    }

    // Wi-Fi (AY..BB = col.wifi .. col.wifi+3) & Admin (BC..BF = col.admin .. col.admin+3)
    const wifiRaw = [
      getCellText(ws, r, col.wifi, XLSX),
      getCellText(ws, r, col.wifi + 1, XLSX),
      getCellText(ws, r, col.wifi + 2, XLSX),
      getCellText(ws, r, col.wifi + 3, XLSX)
    ];
    const wifiLinks = [
      getCellLink(ws, r, col.wifi, XLSX),
      getCellLink(ws, r, col.wifi + 1, XLSX),
      getCellLink(ws, r, col.wifi + 2, XLSX),
      getCellLink(ws, r, col.wifi + 3, XLSX)
    ];
    const adminRaw = [
      getCellText(ws, r, col.admin, XLSX),
      getCellText(ws, r, col.admin + 1, XLSX),
      getCellText(ws, r, col.admin + 2, XLSX),
      getCellText(ws, r, col.admin + 3, XLSX)
    ];
    const adminLinks = [
      getCellLink(ws, r, col.admin, XLSX),
      getCellLink(ws, r, col.admin + 1, XLSX),
      getCellLink(ws, r, col.admin + 2, XLSX),
      getCellLink(ws, r, col.admin + 3, XLSX)
    ];

    const wifiAcc = { password: '', routerUrl: '', routerUsername: '', routerPassword: '' };
    const adminAcc = { password: '', username: '', email: '', notes: '' };

    // Handle shifted router URL in BA (col.wifi+2, like Row 9 Kumon Arriaga) vs standard AZ (col.wifi+1)
    if (isUrlLike(wifiLinks[2] || wifiRaw[2])) {
      wifiAcc.password = wifiRaw[0];
      wifiAcc.routerUrl = normalizeUrl(wifiLinks[2] || wifiRaw[2]);
      wifiAcc.routerUsername = wifiRaw[3];
      wifiAcc.routerPassword = adminRaw[0];
      adminAcc.password = adminRaw[1];
      adminAcc.username = adminRaw[2];
      adminAcc.notes = adminRaw[3];
    } else {
      wifiAcc.password = wifiRaw[0];
      wifiAcc.routerUrl = normalizeUrl(wifiLinks[1] || (isUrlLike(wifiRaw[1]) ? wifiRaw[1] : ''));
      wifiAcc.routerUsername = wifiRaw[2];
      wifiAcc.routerPassword = wifiRaw[3];
      if (!wifiAcc.password && !wifiAcc.routerUrl && !wifiAcc.routerUsername && wifiAcc.routerPassword) {
        // When only the last Wi-Fi sub-column has a value (no URL/user), treat it as Wi-Fi password
        wifiAcc.password = wifiAcc.routerPassword;
        wifiAcc.routerPassword = '';
      }
      adminAcc.password = adminRaw[0];
      if (isEmailLike(adminRaw[1])) {
        adminAcc.email = adminRaw[1];
      } else {
        adminAcc.username = adminRaw[1];
      }
      const beVal = adminRaw[2] || adminLinks[2];
      if (isEmailLike(beVal)) {
        adminAcc.email = beVal;
      } else if (beVal) {
        adminAcc.notes = adminAcc.notes ? `${adminAcc.notes} · ${beVal}` : beVal;
      }
      if (adminRaw[3]) {
        adminAcc.notes = adminAcc.notes ? `${adminAcc.notes} · ${adminRaw[3]}` : adminRaw[3];
      }
    }

    const accounts = cleanAccountsObject({
      classNavi: readPair(col.classNavi, { url: classNaviUrl, propagateMergedPw: true }),
      kumonApp: readPair(col.kumonApp, { url: kumonAppUrl, propagateMergedPw: true }),
      markTech: readPair(col.markTech, { url: markTechUrl }),
      email: emailAcc,
      gmail: readPair(col.gmail),
      facebook: fbAcc,
      instagram: readPair(col.instagram),
      tiktok: readPair(col.tiktok),
      orderForm: readPair(col.orderForm, { url: orderFormUrl }),
      ksis: readPair(col.ksis, { url: ksisUrl }),
      synology: readPair(col.synology, { url: synologyWebUrl }),
      office365: readPair(col.office365),
      linkTree: readPair(col.linkTree),
      icloud: readPair(col.icloud),
      mpay: readPair(col.mpay),
      zoom: readPair(col.zoom),
      cctv: readPair(col.cctv),
      wifi: wifiAcc,
      admin: adminAcc,
      wechat: readPair(col.wechat)
    });

    const mapsRaw = getCellLink(ws, r, col.maps, XLSX) || getCellText(ws, r, col.maps, XLSX);
    const smeComment = getCellComment(ws, r, col.sme, XLSX);

    const entry = {
      id: '',
      linkedCenterId: '',
      brand,
      code: codeRaw,
      status,
      name: nameEn || nameZh || codeRaw,
      legalName: nameEn || '',
      nameZh,
      registration: {
        smeProfile: getCellText(ws, r, col.sme, XLSX),
        smeNote: smeComment,
        bizRegNo: getCellText(ws, r, col.bizReg, XLSX),
        licensee: getCellText(ws, r, col.licensee, XLSX),
        taxNo: getCellText(ws, r, col.tax, XLSX),
        entityNo: getCellText(ws, r, col.entity, XLSX),
        ssNo: getCellText(ws, r, col.ss, XLSX)
      },
      contact: {
        addressZh: getCellText(ws, r, col.addrZh, XLSX),
        addressEn: getCellText(ws, r, col.addrEn, XLSX),
        mapsUrl: normalizeUrl(mapsRaw),
        telPhone: tel,
        mobilePhone: mobile,
        hours: '',
        lat: null,
        lng: null
      },
      access: {
        doorPw: getCellText(ws, r, col.doorPw, XLSX),
        doorPwAlt: getCellText(ws, r, col.doorPw + 1, XLSX)
      },
      accounts,
      notes: isRelocatedOld ? 'Relocated to new address (AM→AU)' : '',
      sortOrder: sortIdx++
    };

    entry.linkedCenterId = autoMatchKumonDbId(entry, existingCenters);
    if (entry.linkedCenterId) {
      entry.id = entry.linkedCenterId;
      const existing = existingCenters[entry.linkedCenterId];
      if (existing) {
        if (existing.name) entry.name = existing.name;
        entry.contact.lat = existing.lat ?? null;
        entry.contact.lng = existing.lng ?? null;
        entry.contact.hours = existing.hours || '';
      }
    } else {
      const baseSlug = slugify(`${brand}-${codeRaw || nameEn || nameZh}`) || `center-${r}`;
      entry.id = baseSlug;
    }

    entries.push(entry);
  }

  // Ensure unique IDs across parsed entries
  const seenIds = new Set();
  entries.forEach((e, i) => {
    let candidate = e.id || `entry-${i + 1}`;
    let n = 2;
    while (seenIds.has(candidate)) {
      candidate = `${e.id}-${n++}`;
    }
    seenIds.add(candidate);
    e.id = candidate;
  });

  // Parse Sheet 3 (iCloud Details Screen time) and Sheet 4 (Synology Set up)
  const icloudData = icloudSheetName ? parseIcloudSheet(workbook.Sheets[icloudSheetName], XLSX) : null;
  const synologyData = synologySheetName ? parseSynologySheet(workbook.Sheets[synologySheetName], XLSX) : null;

  const synologyMerged = {
    webUrl: synologyData?.webUrl || synologyWebUrl || '',
    serverName: synologyData?.serverName || synologyServerNote.replace(/^server\s*[:：]\s*/i, '').trim() || '',
    pcPath: synologyData?.pcPath || '',
    macPath: synologyData?.macPath || '',
    driveUrl: synologyData?.driveUrl || '',
    notes: synologyData?.notes || ''
  };

  return {
    centersSheetName,
    icloudSheetName,
    synologySheetName,
    skippedHiddenSheets,
    entries,
    sharedResources: {
      portals: sharedPortals,
      icloud: icloudData || { email: '', password: '', screenTimePw: '', devices: [], notes: '' },
      synology: synologyMerged,
      deviceNotes
    }
  };
}

export function buildCentersWorkbook(entries = [], sharedResources = {}, XLSX = globalThis.XLSX) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Centers Directory
  const centerRows = entries.map((e) => {
    const a = e.accounts || {};
    const reg = e.registration || {};
    const ct = e.contact || {};
    const ac = e.access || {};
    return {
      Code: e.code || '',
      Brand: e.brand || '',
      Status: e.status || '',
      'Linked Kumon DB ID': e.linkedCenterId || '',
      'Chinese Name': e.nameZh || '',
      'English/PT Name': e.name || '',
      'SME Profile': reg.smeProfile || '',
      'SME Note': reg.smeNote || '',
      'Biz Reg #': reg.bizRegNo || '',
      Licensee: reg.licensee || '',
      'Tax #': reg.taxNo || '',
      'Entity #': reg.entityNo || '',
      'SS #': reg.ssNo || '',
      'Chinese Address': ct.addressZh || '',
      'English Address': ct.addressEn || '',
      'Google Maps': ct.mapsUrl || '',
      'GPS Lat': ct.lat ?? '',
      'GPS Lng': ct.lng ?? '',
      'Tel Phone': ct.telPhone || '',
      'Mobile Phone': ct.mobilePhone || '',
      'Operating Hours': ct.hours || '',
      'NFC UID': e.nfcUid || '',
      'Door PW': ac.doorPw || '',
      'Door PW Alt': ac.doorPwAlt || '',
      'Class Navi ID': a.classNavi?.username || '',
      'Class Navi PW': a.classNavi?.password || '',
      'Kumon App ID': a.kumonApp?.username || '',
      'Kumon App PW': a.kumonApp?.password || '',
      'MarkTech ID': a.markTech?.username || '',
      'MarkTech PW': a.markTech?.password || '',
      'Email User': a.email?.username || '',
      'Email PW': a.email?.password || '',
      'Gmail User': a.gmail?.username || '',
      'Gmail PW': a.gmail?.password || '',
      Facebook: a.facebook?.url || a.facebook?.username || '',
      'Instagram User': a.instagram?.username || '',
      'Instagram PW': a.instagram?.password || '',
      'TikTok User': a.tiktok?.username || '',
      'TikTok PW': a.tiktok?.password || '',
      'Order Form User': a.orderForm?.username || '',
      'Order Form PW': a.orderForm?.password || '',
      'KSIS User': a.ksis?.username || '',
      'KSIS PW': a.ksis?.password || '',
      'Synology User': a.synology?.username || '',
      'Synology PW': a.synology?.password || '',
      'Office 365 User': a.office365?.username || '',
      'Office 365 PW': a.office365?.password || '',
      'LinkTree User': a.linkTree?.username || '',
      'LinkTree PW': a.linkTree?.password || '',
      'iCloud User': a.icloud?.username || '',
      'iCloud PW': a.icloud?.password || '',
      'mPay Phone': a.mpay?.username || '',
      'mPay PW': a.mpay?.password || '',
      'Zoom User': a.zoom?.username || '',
      'Zoom PW': a.zoom?.password || '',
      'CCTV User': a.cctv?.username || '',
      'CCTV PW': a.cctv?.password || '',
      'Wi-Fi PW': a.wifi?.password || '',
      'Router URL': a.wifi?.routerUrl || '',
      'Router User': a.wifi?.routerUsername || '',
      'Router PW': a.wifi?.routerPassword || '',
      'Admin User': a.admin?.username || '',
      'Admin PW': a.admin?.password || '',
      'Admin Email': a.admin?.email || '',
      'Admin Notes': a.admin?.notes || '',
      'WeChat ID': a.wechat?.username || '',
      'WeChat PW': a.wechat?.password || '',
      Notes: e.notes || ''
    };
  });
  const ws1 = XLSX.utils.json_to_sheet(centerRows.length ? centerRows : [{ Code: '' }]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Centers Info');

  // Sheet 2: Shared Portals & Device Notes
  const portalRows = (sharedResources.portals || []).map((p) => ({
    Type: 'Portal',
    Name: p.name || '',
    URL: p.url || '',
    Username: p.username || '',
    Password: p.password || '',
    Notes: p.notes || ''
  }));
  const noteRows = (sharedResources.deviceNotes || []).map((n) => ({
    Type: 'Device / Note',
    Name: n.title || '',
    URL: '',
    Username: '',
    Password: n.value || '',
    Notes: n.notes || ''
  }));
  const ws2 = XLSX.utils.json_to_sheet([...portalRows, ...noteRows].length ? [...portalRows, ...noteRows] : [{ Type: '' }]);
  XLSX.utils.book_append_sheet(wb, ws2, 'Shared Portals & Notes');

  // Sheet 3: iCloud & iPads
  const ic = sharedResources.icloud || {};
  const icloudRows = [
    {
      Item: 'Main iCloud Account',
      Email: ic.email || '',
      Phone: '',
      Birthday: '',
      Password: ic.password || '',
      'Screen Time PW': ic.screenTimePw || '',
      Notes: ic.notes || ''
    },
    ...(ic.devices || []).map((d) => ({
      Item: d.name || '',
      Email: d.email || '',
      Phone: d.phone || '',
      Birthday: d.birthday || '',
      Password: d.password || '',
      'Screen Time PW': '',
      Notes: d.notes || ''
    }))
  ];
  const ws3 = XLSX.utils.json_to_sheet(icloudRows);
  XLSX.utils.book_append_sheet(wb, ws3, 'iCloud & Screen Time');

  // Sheet 4: Synology Setup
  const syn = sharedResources.synology || {};
  const ws4 = XLSX.utils.json_to_sheet([{
    'Web Portal URL': syn.webUrl || '',
    'Server Name': syn.serverName || '',
    'PC Path': syn.pcPath || '',
    'Mac SMB Path': syn.macPath || '',
    'Google Drive Folder': syn.driveUrl || '',
    Notes: syn.notes || ''
  }]);
  XLSX.utils.book_append_sheet(wb, ws4, 'Synology Setup');

  return wb;
}
