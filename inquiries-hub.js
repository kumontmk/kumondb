/* 🕵️🔗 INQUIRIES HUB — Verify + Share tabs for inquiries.html.
   📧 Manager alerts via EmailJS. The header logo is served from THIS deployed
   site (public https), so no Firebase Storage / CORS setup is needed.
   Storage upload remains only as a localhost fallback. */
import { auth, db } from './auth.js';
import { ref, get, set, push, update, remove, onValue, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInAnonymously, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { i18nReady, t } from './inquiries-i18n.js';

await i18nReady.catch(() => {});

/* ============================================================
   📧 EMAIL — managers only
============================================================ */
const EMAILJS_SERVICE_ID   = 'service_xiorqac';
const EMAILJS_PUBLIC_KEY   = 'h6ZUxpNW1GViOnq32';
const EMAILJS_TEMPLATE_DEFAULT = 'template_inquiry';
const EMAIL_TPL_KEY        = 'iqhEmailTemplate';
const EMAIL_LOGO_SENT_KEY  = 'iqhLastLogoSent';
const EMAIL_NOTIFICATIONS_ENABLED = true;
const AUTHORIZED_EMAIL     = 'kumonchamps@gmail.com';
const NOTIFY_PREF_KEY      = 'iqhNotifyEnabled';
const NOTIFY_LOG_KEY       = 'iqhNotifyLog';
const NOTIFY_ERR_KEY       = 'iqhNotifyLastErr';
const NOTIFY_CATCHUP_HOURS = 24;
const NOTIFY_MAX_ATTEMPTS  = 3;
const LOGO_CONFIG_PATH     = 'inquiryEmailConfig/logo';

const CORS_JSON = `[
  {
    "origin": ["https://kumontmk.github.io"],
    "method": ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"],
    "responseHeader": ["Content-Type", "Authorization", "x-goog-resumable"],
    "maxAgeSeconds": 3600
  }
]`;
const CORS_CMD = 'gsutil cors set cors.json gs://kumondb-f4377.firebasestorage.app';

const EMAIL_TEMPLATE_HTML = `<div style="margin:0;padding:0;background:#eef2f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f7;padding:26px 12px;">
<tr><td align="center">

<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dbe4ee;border-radius:14px;overflow:hidden;font-family:'Segoe UI',Roboto,'PingFang TC','Microsoft JhengHei',Helvetica,Arial,sans-serif;">

  <tr><td style="background:#35618a;background-image:linear-gradient(135deg,#1d3557 0%,#457b9d 58%,#87CEEB 100%);padding:20px 26px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td align="left" valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="line-height:0;font-size:0;">
            <img src="{{logo_url}}" alt="KUMON" height="60" border="0" style="display:block;height:60px;width:auto;max-width:320px;border:0;border-radius:10px;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;font-family:'Segoe UI',Helvetica,Arial,sans-serif;font-size:26px;font-weight:800;letter-spacing:3px;color:#ffffff;line-height:60px;">
          </td>
        </tr></table>
      </td>
      <td align="right" valign="middle" style="font-size:11px;font-weight:700;letter-spacing:1px;color:#dceefb;">澳門 MACAU</td>
    </tr></table>
    <div style="margin-top:14px;font-size:22px;font-weight:700;color:#ffffff;">📨 New inquiry received</div>
    <div style="margin-top:8px;">
      <span style="display:inline-block;background:#ffd166;color:#7a4b00;font-size:11px;font-weight:800;letter-spacing:1px;padding:4px 11px;border-radius:20px;">AWAITING VERIFICATION</span>
    </div>
  </td></tr>

  <tr><td style="padding:24px 26px 6px;">
    <div style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:#8aa0b6;">STUDENT</div>
    <div style="margin-top:5px;font-size:24px;font-weight:700;color:#1d3557;line-height:1.25;">{{student_name}}</div>
    <div style="margin-top:5px;font-size:14px;color:#5a7288;">{{student_age}} &nbsp;·&nbsp; Grade {{student_grade}} &nbsp;·&nbsp; {{school}}</div>
  </td></tr>

  <tr><td style="padding:16px 26px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e8f4fb;border:1px solid #b8d8ef;border-radius:10px;">
      <tr>
        <td style="padding:12px 16px;">
          <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#5a7288;">CENTER</div>
          <div style="margin-top:3px;font-size:15px;font-weight:700;color:#1d3557;">{{center_name}}</div>
        </td>
        <td style="padding:12px 16px;border-left:1px solid #cfe4f4;">
          <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#5a7288;">SUBJECTS OF INTEREST</div>
          <div style="margin-top:3px;font-size:15px;font-weight:700;color:#1d3557;">{{subjects}}</div>
        </td>
      </tr>
    </table>
  </td></tr>

  <tr><td style="padding:22px 26px 0;">
    <div style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:#8aa0b6;padding-bottom:8px;border-bottom:2px solid #eef2f7;">CONTACT</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;">
      <tr>
        <td width="130" style="padding:9px 0;color:#7b8fa3;font-weight:600;border-bottom:1px solid #f2f6fa;">Phone</td>
        <td style="padding:9px 0;border-bottom:1px solid #f2f6fa;"><a href="tel:{{phone}}" style="color:#35618a;font-weight:700;text-decoration:none;">{{phone}}</a></td>
      </tr>
      <tr>
        <td style="padding:9px 0;color:#7b8fa3;font-weight:600;border-bottom:1px solid #f2f6fa;">Reach them on</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;border-bottom:1px solid #f2f6fa;">{{contact_app}}</td>
      </tr>
      <tr>
        <td style="padding:9px 0;color:#7b8fa3;font-weight:600;">WeChat ID</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;">{{wechat_id}}</td>
      </tr>
    </table>
  </td></tr>

  <tr><td style="padding:20px 26px 0;">
    <div style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:#8aa0b6;padding-bottom:8px;border-bottom:2px solid #eef2f7;">ASSESSMENT &amp; BACKGROUND</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;">
      <tr>
        <td width="130" style="padding:9px 0;color:#7b8fa3;font-weight:600;border-bottom:1px solid #f2f6fa;">After assessment</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;border-bottom:1px solid #f2f6fa;">{{discussion}}</td>
      </tr>
      <tr>
        <td style="padding:9px 0;color:#7b8fa3;font-weight:600;border-bottom:1px solid #f2f6fa;">Languages</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;border-bottom:1px solid #f2f6fa;">{{languages}}</td>
      </tr>
      <tr>
        <td style="padding:9px 0;color:#7b8fa3;font-weight:600;border-bottom:1px solid #f2f6fa;">Heard about us</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;border-bottom:1px solid #f2f6fa;">{{source}}</td>
      </tr>
      <tr>
        <td style="padding:9px 0;color:#7b8fa3;font-weight:600;">Another center</td>
        <td style="padding:9px 0;color:#1e293b;font-weight:700;">{{other_center}}</td>
      </tr>
    </table>
  </td></tr>

  <tr><td style="padding:20px 26px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7fafc;border:1px dashed #cfdce8;border-radius:10px;font-size:12px;color:#5a7288;">
      <tr><td style="padding:11px 16px;">
        Received <strong style="color:#1d3557;">{{received_at}}</strong>
        &nbsp;·&nbsp; via <strong style="color:#1d3557;">{{channel}}</strong>
        &nbsp;·&nbsp; ref <strong style="color:#1d3557;letter-spacing:1px;">{{ref}}</strong>
      </td></tr>
    </table>
  </td></tr>

  <tr><td align="center" style="padding:24px 26px 8px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td bgcolor="#059669" style="border-radius:9px;">
        <a href="{{verify_url}}" style="display:inline-block;padding:13px 30px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9px;">✓ &nbsp;Review &amp; verify this inquiry</a>
      </td>
    </tr></table>
    <div style="margin-top:10px;font-size:12px;color:#8aa0b6;">Nothing enters the database until you verify it.</div>
  </td></tr>

  <tr><td style="padding:18px 26px 22px;">
    <div style="border-top:1px solid #eef2f7;padding-top:14px;font-size:11px;color:#93a6b8;line-height:1.6;">
      Sent automatically by Kumon DB to managers only.<br>
      Mei Keng 美景 &nbsp;·&nbsp; Pac Tat 百達 &nbsp;·&nbsp; Champs 卓思
    </div>
  </td></tr>

</table>

</td></tr>
</table>
</div>`;

function templateId(){
  try { return (localStorage.getItem(EMAIL_TPL_KEY) || EMAILJS_TEMPLATE_DEFAULT).trim(); }
  catch { return EMAILJS_TEMPLATE_DEFAULT; }
}
function setTemplateId(v){
  try { localStorage.setItem(EMAIL_TPL_KEY, String(v||'').trim() || EMAILJS_TEMPLATE_DEFAULT); } catch {}
  renderNotifyPanel();
}
function lastNotifyError(){ try { return localStorage.getItem(NOTIFY_ERR_KEY) || ''; } catch { return ''; } }
function setLastNotifyError(msg){
  try { msg ? localStorage.setItem(NOTIFY_ERR_KEY, msg) : localStorage.removeItem(NOTIFY_ERR_KEY); } catch {}
  renderNotifyPanel();
}

const LOGO_HIDE_WORDMARK = true;
const LOGO_CANDIDATES = [
  'kumonlogo.png','resources/kumonlogo.png','assets/kumonlogo.png','images/kumonlogo.png',
  'img/kumonlogo.png','kumonLogo.png','resources/kumonLogo.png','resources/kumonlogo.PNG'
];
let logoUrlCache = null;
function resolveLogoUrl(force = false) {
  if (force) logoUrlCache = null;
  if (logoUrlCache !== null) return Promise.resolve(logoUrlCache);
  return new Promise(resolve => {
    let i = 0;
    const tryNext = () => {
      if (i >= LOGO_CANDIDATES.length) { logoUrlCache = ''; return resolve(''); }
      const url = LOGO_CANDIDATES[i++];
      const probe = new Image();
      probe.onload = () => { logoUrlCache = url; resolve(url); };
      probe.onerror = tryNext;
      probe.src = url + '?cb=' + Date.now();
    };
    tryNext();
  });
}
const isLocalHost = () => location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const isPublicHttps = u => /^https:\/\//i.test(String(u||'')) && !/localhost|127\.0\.0\.1/i.test(String(u||''));
function probeImage(url){
  return new Promise(res => {
    if (!url) return res(false);
    const img = new Image();
    const done = v => { img.onload = img.onerror = null; res(v); };
    img.onload = () => done(img.naturalWidth > 0);
    img.onerror = () => done(false);
    img.src = url + (url.includes('?') ? '&' : '?') + 'cb=' + Date.now();
    setTimeout(() => done(false), 8000);
  });
}
/* 🖼️ The deployed site already serves the logo publicly — use it directly. */
async function deployedLogoUrl(force = false){
  if (location.protocol === 'file:') return '';
  const rel = (await resolveLogoUrl(force)) || LOGO_CANDIDATES[0];
  try { return new URL(rel, location.href).href; } catch { return ''; }
}
function sameLogoFile(a, b){
  try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && x.pathname === y.pathname; }
  catch { return false; }
}
/* Gmail caches images by exact URL — a ?v= stamp forces it to fetch the new file. */
function versionedLogoUrl(url){
  const u = String(url||'').trim();
  if (!u) return '';
  const v = H.emailLogo?.v || Date.parse(H.emailLogo?.updatedAt || '') || 0;
  if (!v) return u;
  try {
    const p = new URL(u);
    const versionable = p.origin === location.origin || /firebasestorage\.googleapis\.com$/i.test(p.hostname);
    if (!versionable) return u;
    p.searchParams.set('v', String(v));
    return p.href;
  } catch { return u; }
}
/* Fingerprint the actual bytes so a replaced file is detected automatically. */
async function logoSignature(url){
  try {
    const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'sig=' + Date.now(), { cache:'no-store' });
    if (!res.ok) return '';
    const buf = await res.arrayBuffer();
    if (crypto?.subtle?.digest) {
      const h = await crypto.subtle.digest('SHA-256', buf);
      return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2,'0')).join('').slice(0,32);
    }
    return 'len-' + buf.byteLength;
  } catch { return ''; }
}
async function resolveEmailLogoUrl(){
  const stored = String(H.emailLogo?.url || '').trim();
  if (isPublicHttps(stored)) return versionedLogoUrl(stored);
  const deployed = await deployedLogoUrl();
  if (isPublicHttps(deployed)) return versionedLogoUrl(deployed);
  return stored;
}

const CENTERS = [
  { id:'MK', group:'taipa', en:'Kumon Mei Keng', zh:'公文式氹仔美景', color:'#457b9d', aliases:['mei keng','meikeng','美景'] },
  { id:'PT', group:'taipa', en:'Kumon Pac Tat',  zh:'公文式氹仔百達', color:'#ec4899', aliases:['pac tat','paktat','百達','北立'] },
  { id:'C',  group:'macau', en:'Kumon Champs',   zh:'公文式卓思',    color:'#059669', aliases:['champs','卓思'] }
];
const centerDef = code => CENTERS.find(c => c.id === code) || null;
const centerShort = code => { const c = centerDef(code); return c ? `${c.id} · ${c.en.replace('Kumon ','')}` : (code || '—'); };
const centerLabel = code => { const c = centerDef(code); return c ? `${c.en} ${c.zh}` : (code || '—'); };

const APPS = {
  whatsapp:{ label:'WhatsApp', cls:'wa', icon:'💬' },
  wechat:{ label:'WeChat 微信', cls:'wc', icon:'🟢' }
};
const appsOf = r => Array.isArray(r?.contactApps) ? r.contactApps.filter(k => APPS[k]) : [];
const appsText = r => appsOf(r).map(k => APPS[k].label).join(' · ');

const RULES_JSON = `{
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

    "$everythingElse": {
      ".read": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'",
      ".write": "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'"
    }
  }
}`;

const PUBLIC_NODES = `"publicInquiryQueue": {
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
}`;

const $ = id => document.getElementById(id);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2,'0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const todayIso = () => dkey(new Date());
const digits = s => String(s || '').replace(/\D/g,'');
const debounce = (fn,ms) => { let timer; return (...a)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...a),ms);}; };
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtDate = iso => { const p=String(iso||'').slice(0,10).split('-'); return p.length===3?`${+p[2]}-${MONTHS[+p[1]-1]||p[1]}-${p[0]}`:String(iso||''); };
const fmtDateTime = iso => { if(!iso)return''; const d=new Date(iso); return isNaN(d)?String(iso):`${fmtDate(dkey(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const isDenied = e => /permission_denied|permission denied/i.test(String(e?.code || e?.message || ''));
const isCorsError = e => /cors|preflight|ERR_FAILED|Failed to fetch|retry-limit|storage\/unknown|network/i.test(String(e?.code || e?.message || e));

const GRADE_ORDER = ['K0','K1','K2','K3','1','2','3','4','5','6','7','8','9','10','11','12','13','Over F6'];
const SCHOOLS = ['聯國 SON','培華 PUI WA','培道幼稚園 POOI TO','婦聯小白兔托兒所 Creche','氹仔坊衆學校 FONG CHONG','澳大附小 ASUM','澳門培正 Pui Ching Macau','培正路環校部 Pui Ching Middle School-Coloane','濠江英才幼稚園 HKP','澳門三育 SAMYUK-英','澳門三育 SAMYUK-中','聖公會中學 MAC','澳門國際學校 TIS','澳門葡文學校 EPM','庇道學校 BRITO','氹仔中葡學校 LUSO-TAIPA','聖保祿學校 Escola São Paulo','澳門粵華-英文 YUET WA','澳門粵華-中文 YUET WA','鮑思高 DON BOSCO','二龍喉公立學校 Escola Oficial','聖羅撒女子-英文 Santa Rosa','聖羅撒女子-中文 Santa Rosa','嘉諾撒聖心 Sacred Heart','澳門浸信中學 MBC','濠江中學 Hou Kong','教業中學 KAO YIP','鏡平學校 Keang Peng','澳門嶺南中學 Ling Nam','化地瑪聖母女子學校 Fatima','東南學校 Tong Nam',"勞工子弟學校 The Workers'",'澳門慈幼中學 IS','聖公會蔡高中學 Sheng Kung Hui'];
const SUBJ = [
  { k:'math', cls:'math', label:'Math', db:'Math', i18n:'inquiries.hub.subjMath' },
  { k:'english', cls:'erp', label:'English', db:'English ERP', i18n:'inquiries.hub.subjEnglish' },
  { k:'chinese', cls:'chi', label:'Chinese', db:'Chinese (Trad)', i18n:'inquiries.hub.subjChinese' }
];
const subjLabel = k => { const d = SUBJ.find(x => x.k === k); return d ? t(d.i18n) : k; };
const LANGS = [
  { k:'mandarin', l:'Mandarin 普通話', i18n:'inquiries.hub.langMandarin' },
  { k:'english', l:'English 英語', i18n:'inquiries.hub.langEnglish' },
  { k:'cantonese', l:'Cantonese 粵語', i18n:'inquiries.hub.langCantonese' }
];
const langLabel = k => { const d = LANGS.find(x => x.k === k); return d ? t(d.i18n) : k; };
const SRC = { facebook:['📘','Facebook'], instagram:['📸','Instagram'], tv:['📺','TV'], youtube:['▶️','YouTube'], newspaper:['📰','Newspaper'], magazine:['📖','Magazine'], friend:['🧑‍🤝‍🧑','Friend referral'], whatsapp:['💬','WhatsApp'], booth:['🏫','School / Booth'], other:['✨','Other'] };
const srcLabel = k => (SRC[k] ? t(`inquiries.hub.src.${k}`) : t('inquiries.hub.src.other'));
const SRC_COLORS = ['#457b9d','#059669','#d97706','#8b5cf6','#ec4899','#0284c7','#14b8a6','#64748b','#f59e0b','#ef4444'];
const ST = { pending:['Awaiting','pending'], verified:['Verified','verified'], rejected:['Rejected','rejected'] };
const qStatusLabel = k => t(`inquiries.hub.qStatus.${k}`);

const H = {
  queue:{}, stats:{ totals:{}, daily:{}, channels:{} }, centers:[], centerMap:{}, employees:{},
  emailLogo:{ url:'', source:'', updatedAt:'', updatedBy:'' },
  filters:{ q:'', status:'pending', center:'all', sort:'new' },
  selection:new Set(), viewIds:[], drawerId:'', tab:'report',
  prevPending:null, studentsCache:{}, unsubs:[], qrUrl:'', baseUrl:'',
  readOk:null, publicWrite:null, probing:false, connOpen:false,
  notifying:false, emailjsState:'idle', logoBusy:false, corsHelp:false, logoProbe:null
};

/* ---------- favicon (removes the /favicon.ico 404) ---------- */
function ensureFavicon(){
  if (document.querySelector('link[rel~="icon"]')) return;
  const l = document.createElement('link');
  l.rel = 'icon';
  l.href = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#457b9d"/><text x="16" y="22" font-family="Segoe UI,sans-serif" font-size="16" font-weight="700" fill="#fff" text-anchor="middle">K</text></svg>');
  document.head.appendChild(l);
}

/* ---------- toast + confirm ---------- */
let toastT=null;
function toast(msg,type='',action=null,dur=3400){
  const el=$('iqhToast'); if(!el)return; clearTimeout(toastT);
  el.className='toast'+(type?' '+type:''); el.innerHTML=`<span>${esc(msg)}</span>`;
  if(action){const b=document.createElement('button');b.type='button';b.textContent=action.label;
    b.style.cssText='margin-left:.8rem;border:none;background:#fff;color:#1e293b;font-weight:800;font-size:.76rem;border-radius:999px;padding:.25rem .8rem;cursor:pointer';
    b.onclick=()=>{el.classList.add('hidden');action.fn();};el.appendChild(b);}
  el.classList.remove('hidden'); toastT=setTimeout(()=>el.classList.add('hidden'),dur);
}
function confirmBox(title,msg,{ok=t('inquiries.confirmBtn'),danger=false}={}){
  return new Promise(res=>{
    const ov=$('iqhConfirm'),okB=$('iqhConfirmOk'),caB=$('iqhConfirmCancel');
    $('iqhConfirmTitle').textContent=title;$('iqhConfirmMsg').textContent=msg;
    okB.textContent=ok;okB.className='btn'+(danger?' iqh-danger-btn':' iq-save-btn');
    ov.classList.remove('hidden');
    const done=v=>{ov.classList.add('hidden');okB.onclick=caB.onclick=ov.onclick=null;document.removeEventListener('keydown',onKey);res(v);};
    const onKey=e=>{if(e.key==='Escape')done(false);};
    okB.onclick=()=>done(true);caB.onclick=()=>done(false);ov.onclick=e=>{if(e.target===ov)done(false);};
    document.addEventListener('keydown',onKey);okB.focus();
  });
}
async function copyText(text,msg){
  try{await navigator.clipboard.writeText(text);}catch{const ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;left:-9999px';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch{}ta.remove();}
  toast(msg||t('inquiries.hub.copiedToast'),'ok');
}

/* ============================================================
   🖼️ EMAIL HEADER LOGO
============================================================ */
let autoLogoDone = false;
function subscribeEmailLogo(){
  H.unsubs.push(onValue(ref(db, LOGO_CONFIG_PATH), snap => {
    H.emailLogo = snap.val() || { url:'', source:'', updatedAt:'', updatedBy:'' };
    renderLogoPanel();
    ensureEmailLogoAuto();
  }, err => { console.warn('[logo] config read:', err?.code || err?.message); ensureEmailLogoAuto(); }));
}
async function ensureEmailLogoAuto(){
  if (autoLogoDone) return;
  autoLogoDone = true;
  const stored = String(H.emailLogo?.url || '').trim();
  const deployed = await deployedLogoUrl();
  if (isPublicHttps(stored)) {
    /* Same file on this site? Re-fingerprint it — if the bytes changed,
       bump the version so every mail client reloads the new logo. */
    if (deployed && sameLogoFile(stored, deployed)) {
      const sig = await logoSignature(deployed);
      if (sig && sig !== String(H.emailLogo?.sig || '')) {
        try { await saveEmailLogo(deployed, 'this site (auto-refreshed)', sig); }
        catch (err){ console.warn('[logo] auto-refresh failed:', err?.message); }
      }
    }
    renderLogoPanel();
    return;
  }
  if (!isPublicHttps(deployed)) { renderLogoPanel(); return; }
  if (!(await probeImage(deployed))) { renderLogoPanel(); return; }
  const sig = await logoSignature(deployed);
  try { await saveEmailLogo(deployed, 'this site (auto)', sig); }
  catch (err){ console.warn('[logo] auto-save failed:', err?.message); }
  renderLogoPanel();
}
async function saveEmailLogo(url, source, sig = ''){
  const payload = {
    url: String(url||'').trim(), source,
    v: Date.now(), sig: sig || '',
    updatedAt: new Date().toISOString(), updatedBy: auth.currentUser?.email || ''
  };
  await update(ref(db, LOGO_CONFIG_PATH), payload);
  H.emailLogo = payload;
  renderLogoPanel();
}
/* Primary action: use the logo this deployed site already serves. */
async function useSiteLogo(){
  if (H.logoBusy) return;
  H.logoBusy = true; renderLogoPanel();
  try {
    const url = await deployedLogoUrl(true);
    if (isPublicHttps(url)) {
      if (await probeImage(url)) {
        const sig = await logoSignature(url);
        await saveEmailLogo(url, 'this site', sig);
        H.corsHelp = false;
        toast(t('inquiries.hub.logoRefreshedToast'),'ok',6000);
        return;
      }
      toast(t('inquiries.hub.logoNotLoadedToast', { url }),'err',11000);
      return;
    }
    await uploadSiteLogoToStorage();
  } catch (err){
    toast('⚠ ' + String(err?.message || err),'err',9000);
  } finally { H.logoBusy = false; renderLogoPanel(); }
}
function blobToOptimisedPng(blob, maxW = 380){
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / (img.naturalWidth || maxW));
      const w = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 60) * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.clearRect(0,0,w,h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('Could not encode image')), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')); };
    img.src = url;
  });
}
async function uploadBlobToStorage(blob, label){
  const optimised = await blobToOptimisedPng(blob);
  const storage = getStorage(db.app);
  const path = `emailAssets/inquiry-logo-${Date.now()}.png`;
  const snap = await uploadBytes(storageRef(storage, path), optimised, {
    contentType:'image/png', cacheControl:'public, max-age=31536000'
  });
  const url = await getDownloadURL(snap.ref);
  await saveEmailLogo(url, label);
  return url;
}
async function uploadSiteLogoToStorage(){
  const rel = (await resolveLogoUrl()) || LOGO_CANDIDATES[0];
  const res = await fetch(rel, { cache:'no-store' });
  if (!res.ok) throw new Error(`${rel} not found (${res.status})`);
  await uploadBlobToStorage(await res.blob(), rel);
  toast(t('inquiries.hub.logoUploadedStorageToast'),'ok',5000);
}
async function onLogoFile(e){
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || H.logoBusy) return;
  if (!file.type.startsWith('image/')) return toast(t('inquiries.hub.logoChooseImgToast'),'err');
  H.logoBusy = true; renderLogoPanel();
  try {
    await uploadBlobToStorage(file, file.name);
    H.corsHelp = false;
    toast(t('inquiries.hub.logoUploadedToast'),'ok',5000);
  } catch (err){
    if (isCorsError(err)) {
      H.corsHelp = true;
      toast(t('inquiries.hub.logoCorsToast'),'err',11000);
    } else {
      toast(t('inquiries.hub.logoUploadFailToast', { message: String(err?.message || err) }), 'err', 9000);
    }
  } finally { H.logoBusy = false; renderLogoPanel(); }
}
async function saveLogoUrlFromField(){
  const v = String($('iqhLogoUrl')?.value || '').trim();
  if (!v) return toast(t('inquiries.hub.logoPasteUrlToast'),'err');
  if (!isPublicHttps(v)) return toast(t('inquiries.hub.logoNotPublicToast'),'err',7000);
  try { await saveEmailLogo(v, 'manual URL'); H.corsHelp = false; toast(t('inquiries.hub.logoUrlSavedToast'),'ok'); }
  catch (err){ toast(t('inquiries.hub.logoSaveFailToast', { message: String(err?.message||err) }),'err',8000); }
}
function ensureLogoPanel(){
  const host = $('iqPanelShare');
  if (!host || $('iqhLogoCard')) return;
  injectConnStyles();
  const el = document.createElement('div');
  el.id = 'iqhLogoCard';
  el.className = 'iqh-logo-card';
  el.innerHTML = `
    <div class="iqh-logo-head">
      <span class="iqh-notify-ic">🖼️</span>
      <span class="iqh-notify-t">${esc(t('inquiries.hub.logoTitle'))}</span>
      <span class="iqh-logo-status" id="iqhLogoStatus"></span>
    </div>
    <div class="iqh-logo-body">
      <div class="iqh-logo-preview" id="iqhLogoPreview"></div>
      <div class="iqh-logo-tools">
        <p class="iqh-logo-note" id="iqhLogoNote"></p>
        <div class="iqh-logo-actions">
          <button type="button" class="btn iq-save-btn" id="iqhLogoUse">${esc(t('inquiries.hub.logoUseSiteBtn'))}</button>
          <button type="button" class="btn iq-refresh-btn" id="iqhLogoTpl">${esc(t('inquiries.hub.logoCopyTplBtn'))}</button>
          <label class="btn iq-discard-btn iqh-logo-pick" title="${esc(t('inquiries.hub.logoUploadTitle'))}">${esc(t('inquiries.hub.logoUploadBtn'))}<input type="file" id="iqhLogoFile" accept="image/*"></label>
        </div>
        <div class="iqh-logo-urlrow">
          <input type="text" id="iqhLogoUrl" spellcheck="false" placeholder="${esc(t('inquiries.hub.logoUrlPlaceholder'))}">
          <button type="button" class="btn iq-refresh-btn" id="iqhLogoUrlSave">${esc(t('inquiries.hub.logoSaveUrlBtn'))}</button>
        </div>
        <div class="iqh-logo-meta" id="iqhLogoMeta"></div>
        <div class="iqh-cors hidden" id="iqhCors">
          <div class="iqh-cors-t">${esc(t('inquiries.hub.logoCorsTitle'))}</div>
          <p>${esc(t('inquiries.hub.logoCorsDesc'))}</p>
          <pre id="iqhCorsPre"></pre>
          <div class="iqh-cors-actions">
            <button type="button" class="btn iq-refresh-btn" id="iqhCorsCopy">${esc(t('inquiries.hub.logoCorsCopyBtn'))}</button>
            <button type="button" class="btn iq-discard-btn" id="iqhCorsHide">${esc(t('inquiries.hub.logoCorsHideBtn'))}</button>
          </div>
        </div>
      </div>
    </div>`;
  const notify = $('iqhNotify');
  if (notify && notify.parentNode === host) host.insertBefore(el, notify.nextSibling);
  else host.insertBefore(el, host.querySelector('.iqh-share-grid') || null);
  $('iqhLogoUse').addEventListener('click', useSiteLogo);
  $('iqhLogoFile').addEventListener('change', onLogoFile);
  $('iqhLogoTpl').addEventListener('click', () => copyText(EMAIL_TEMPLATE_HTML, t('inquiries.hub.logoTplCopiedToast')));
  $('iqhLogoUrlSave').addEventListener('click', saveLogoUrlFromField);
  $('iqhLogoUrl').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); saveLogoUrlFromField(); } });
  $('iqhCorsPre').textContent = CORS_JSON + '\n\n' + CORS_CMD;
  $('iqhCorsCopy').addEventListener('click', () => copyText(CORS_JSON, t('inquiries.hub.logoCorsCopiedToast', { cmd: CORS_CMD })));
  $('iqhCorsHide').addEventListener('click', () => { H.corsHelp = false; renderLogoPanel(); });
  renderLogoPanel();
}
async function renderLogoPanel(){
  const card = $('iqhLogoCard');
  if (!card) return;
  const url = await resolveEmailLogoUrl();
  const stored = String(H.emailLogo?.url || '').trim();
  const status = $('iqhLogoStatus');
  const preview = $('iqhLogoPreview');
  const meta = $('iqhLogoMeta');
  const note = $('iqhLogoNote');
  const useBtn = $('iqhLogoUse');
  if (useBtn){ useBtn.disabled = H.logoBusy; useBtn.textContent = H.logoBusy ? t('inquiries.hub.logoWorkingBtn') : (isLocalHost() ? t('inquiries.hub.logoUploadSiteBtn') : t('inquiries.hub.logoUseSiteBtn')); }
  const field = $('iqhLogoUrl');
  if (field && document.activeElement !== field) field.value = stored;
  $('iqhCors')?.classList.toggle('hidden', !H.corsHelp);
if (note) note.textContent = isLocalHost()
  ? t('inquiries.hub.logoNoteLocal')
  : t('inquiries.hub.logoNoteLive');

  let cls = 'warn', txt = t('inquiries.hub.logoStatusNone');
  if (url && isPublicHttps(url)) { cls = 'ok'; txt = t('inquiries.hub.logoStatusReady'); }
  else if (url) { cls = 'bad'; txt = t('inquiries.hub.logoStatusLocal'); }
  if (status){ status.className = 'iqh-logo-status ' + cls; status.textContent = (cls==='ok'?'✓ ':cls==='bad'?'✕ ':'⚠ ') + txt; }

  if (preview){
    preview.innerHTML = `
      <div class="iqh-logo-grad">
        <span class="iqh-logo-plate">${url ? `<img src="${esc(url)}" alt="KUMON">` : '<span class="iqh-logo-alt">KUMON</span>'}</span>
        <span class="iqh-logo-macau">澳門 MACAU</span>
      </div>
      <div class="iqh-logo-caption">${url ? esc(url) : esc(t('inquiries.hub.logoFallbackCaption'))}</div>`;
    const img = preview.querySelector('img');
    if (img) img.addEventListener('error', () => {
      img.replaceWith(Object.assign(document.createElement('span'), { className:'iqh-logo-alt', textContent:'KUMON' }));
      const c = preview.querySelector('.iqh-logo-caption');
      if (c) c.textContent = t('inquiries.hub.logoNotReachable', { url });
      if (status){ status.className = 'iqh-logo-status bad'; status.textContent = t('inquiries.hub.logoStatusUnpublished'); }
    }, { once:true });
  }
  if (meta){
    let last = '';
    try { last = localStorage.getItem(EMAIL_LOGO_SENT_KEY) || ''; } catch {}
    const bits = [];
    if (H.emailLogo?.updatedAt) {
      bits.push(t('inquiries.hub.logoMetaSaved', {
        time: fmtDateTime(H.emailLogo.updatedAt),
        by: H.emailLogo.updatedBy ? t('inquiries.hub.logoMetaBy', { user: H.emailLogo.updatedBy }) : '',
        source: H.emailLogo.source ? ' · ' + H.emailLogo.source : ''
      }));
    }
    if (last) bits.push(t('inquiries.hub.logoMetaLastSent', { url: last }));
    meta.textContent = bits.join(' · ');
  }
}

/* ============================================================
   📧 MANAGER EMAIL ALERTS
============================================================ */
function getEmpPositions(emp){
  if (Array.isArray(emp?.positions)) return emp.positions;
  if (emp?.position) return [emp.position];
  return [];
}
function getManagerEmails(){
  const tos = new Set([AUTHORIZED_EMAIL.toLowerCase()]);
  Object.values(H.employees || {}).forEach(e => {
    if (!e || e.isDisabled) return;
    const email = String(e.email || '').trim().toLowerCase();
    if (!email) return;
    const pos = getEmpPositions(e).map(p => String(p || '').trim().toLowerCase());
    if (pos.includes('manager') || pos.includes('master admin')) tos.add(email);
  });
  return [...tos];
}
function notifyEnabled(){
  if (!EMAIL_NOTIFICATIONS_ENABLED) return false;
  try { return localStorage.getItem(NOTIFY_PREF_KEY) !== '0'; } catch { return true; }
}
function setNotifyEnabled(on){
  try { localStorage.setItem(NOTIFY_PREF_KEY, on ? '1' : '0'); } catch {}
  renderNotifyPanel();
  if (on) processNotifications();
}
function notifyLog(){ try { return JSON.parse(localStorage.getItem(NOTIFY_LOG_KEY) || '[]'); } catch { return []; } }
function pushNotifyLog(entry){
  try {
    const list = notifyLog();
    list.unshift({ at:new Date().toISOString(), ...entry });
    localStorage.setItem(NOTIFY_LOG_KEY, JSON.stringify(list.slice(0,6)));
  } catch {}
  renderNotifyPanel();
}
let emailjsPromise = null;
function loadEmailJs(){
  if (window.emailjs) { H.emailjsState='ready'; return Promise.resolve(window.emailjs); }
  if (emailjsPromise) return emailjsPromise;
  H.emailjsState='loading'; renderNotifyPanel();
  emailjsPromise = new Promise((resolve,reject)=>{
    const s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js';
    s.async=true;
    s.onload=()=>{ if(window.emailjs){H.emailjsState='ready';renderNotifyPanel();resolve(window.emailjs);} else {H.emailjsState='error';renderNotifyPanel();reject(new Error('EmailJS global not found'));} };
    s.onerror=()=>{ H.emailjsState='error'; renderNotifyPanel(); reject(new Error('EmailJS SDK failed to load')); };
    document.head.appendChild(s);
  });
  return emailjsPromise;
}
function emailjsConfigured(){
  return !EMAILJS_SERVICE_ID.startsWith('YOUR_') && !!templateId() && !EMAILJS_PUBLIC_KEY.startsWith('YOUR_');
}
function verifyUrl(){
  if (location.protocol === 'file:') return 'inquiries.html#verify';
  return location.origin + location.pathname + '#verify';
}
function inquiryEmailParams(r, tos, isTest=false){
  const name = r.name || '—';
  const age = (r.ageYears !== '' && r.ageYears != null) ? `${r.ageYears} yr${r.ageMonths ? ' ' + r.ageMonths + ' mo' : ''}` : '—';
  const subjects = (r.subjects||[]).map(k => (SUBJ.find(x=>x.k===k)||{}).label || k).join(', ') || '—';
  const languages = (r.languages||[]).map(k => (LANGS.find(x=>x.k===k)||{}).l || k).join(', ') || '—';
  const source = r.source === 'other' ? (r.sourceOther || 'Other') : ((SRC[r.source]||['',''])[1] || '—');
  const disc = r.discussion === 'yes' ? 'Face-to-face after assessment' : `Call back: ${r.callbackTime || '—'}`;
  const apps = appsText(r) || '—';
  const other = r.otherCenter === 'yes' ? (r.otherCenterName || 'Yes') : 'No';
  const ref = String(r.id || '').slice(-6).toUpperCase();
  const senderName = 'Kumon DB · Inquiries';
  const senderEmail = (auth.currentUser?.email || AUTHORIZED_EMAIL).toLowerCase();
  const message = [
    'A new inquiry arrived from the public Kumon form and is awaiting verification.',
    '',
    `Student: ${name}`,
    `Age: ${age}`,
    `Grade / School: ${r.grade || '—'} · ${r.school || '—'}`,
    `Subjects of interest: ${subjects}`,
    `Center: ${centerLabel(r.center)}`,
    `Contact number: ${r.phone || '—'}`,
    `Contact app: ${apps}`,
    r.wechatId ? `WeChat ID: ${r.wechatId}` : '',
    `After assessment: ${disc}`,
    `Preferred languages: ${languages}`,
    `Heard about Kumon via: ${source}`,
    `Currently at another center: ${other}`,
    `Received: ${fmtDateTime(r.createdAt)} · channel ${r.channel || 'direct'}`,
    `Reference: ${ref}`,
    '',
    `Verify and add to the database: ${verifyUrl()}`
  ].filter(Boolean).join('\n');
  return {
    name: senderName, email: senderEmail, from_name: senderName, reply_to: senderEmail,
    to_name: 'Kumon Managers', to_email: tos.join(','),
    subject: `${isTest ? '[TEST] ' : ''}📨 New inquiry — ${name} (${r.center || '—'})`,
    action: isTest ? 'Test notification' : 'New public inquiry (AWAITING VERIFICATION)',
    acted_by: 'Public inquiry form',
    logo_url: '',
    student_name: name, student_age: age, student_grade: r.grade || '—', school: r.school || '—',
    subjects, center: r.center || '—', center_name: centerLabel(r.center),
    phone: r.phone || '—', contact_app: apps, wechat_id: r.wechatId || '—',
    discussion: disc, languages, source, other_center: other,
    received_at: fmtDateTime(r.createdAt), channel: r.channel || 'direct', ref,
    verify_url: verifyUrl(), message
  };
}
function errText(err){
  const msg = err?.text || err?.message || String(err);
  const st = err?.status ? ` (HTTP ${err.status})` : '';
  return `${msg}${st}`;
}
async function deliverEmail(params){
  if (!emailjsConfigured()) throw new Error('EmailJS is not configured — set the Template ID.');
  const sdk = await loadEmailJs();
  params.logo_url = await resolveEmailLogoUrl();
  try { localStorage.setItem(EMAIL_LOGO_SENT_KEY, params.logo_url || '(none — KUMON text)'); } catch {}
  renderLogoPanel();
  return sdk.send(EMAILJS_SERVICE_ID, templateId(), params, { publicKey: EMAILJS_PUBLIC_KEY });
}
async function sendInquiryEmail(r, { manual=false } = {}){
  const tos = getManagerEmails();
  if (!tos.length){
    setLastNotifyError(t('inquiries.hub.notifyNoManagersErr'));
    pushNotifyLog({ name:r.name, ok:false, note:t('inquiries.hub.notifyNoManagersErr') });
    return false;
  }
  if (!manual){
    let claimed = false;
    try {
      const res = await runTransaction(ref(db, `publicInquiryQueue/${r.id}/notifiedAt`), cur => cur ? undefined : new Date().toISOString());
      claimed = !!res.committed;
    } catch (err){ console.warn('[notify] claim failed:', err?.message); return false; }
    if (!claimed) return false;
  }
  try {
    await deliverEmail(inquiryEmailParams(r, tos));
    setLastNotifyError('');
    await update(ref(db, `publicInquiryQueue/${r.id}`), {
      notifiedAt: new Date().toISOString(), notifiedTo: tos.length,
      notifiedBy: auth.currentUser?.email || '', notifyError: null, notifyAttempts: 0
    }).catch(()=>{});
    pushNotifyLog({ name:r.name, ok:true, to:tos.length, manual });
    toast(manual
      ? t('inquiries.hub.notifyManualSentToast', { count: tos.length, name: r.name })
      : t('inquiries.hub.notifyAutoSentToast', { name: r.name }), 'ok');
    return true;
  } catch (err){
    const note = errText(err);
    console.warn('[notify] send failed:', note);
    setLastNotifyError(note);
    const attempts = (Number(r.notifyAttempts) || 0) + 1;
    await update(ref(db, `publicInquiryQueue/${r.id}`), {
      notifiedAt: null, notifyError: note, notifyAttempts: attempts, notifyFailedAt: new Date().toISOString()
    }).catch(()=>{});
    pushNotifyLog({ name:r.name, ok:false, note, manual });
    if (manual) toast(t('inquiries.hub.notifyFailToast', { note }), 'err', 9000);
    return false;
  }
}
async function processNotifications(){
  if (!notifyEnabled() || H.notifying || !emailjsConfigured()) return;
  H.notifying = true;
  try {
    const cutoff = Date.now() - NOTIFY_CATCHUP_HOURS * 3600000;
    const list = Object.values(H.queue)
      .filter(r => (r.status || 'pending') === 'pending')
      .filter(r => !r.notifiedAt)
      .filter(r => (Number(r.notifyAttempts) || 0) < NOTIFY_MAX_ATTEMPTS)
      .filter(r => { const ts = Date.parse(r.createdAt || ''); return isFinite(ts) && ts >= cutoff; })
      .sort((a,b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    for (const r of list) await sendInquiryEmail(r, { manual:false });
  } finally { H.notifying = false; }
}
async function sendUnsentNow(){
  const list = Object.values(H.queue)
    .filter(r => (r.status || 'pending') === 'pending' && !r.notifiedAt)
    .sort((a,b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  if (!list.length) return toast(t('inquiries.hub.notifyNothingUnsentToast'),'ok');
  const btn = $('iqhNotifyUnsent');
  if (btn){ btn.disabled = true; btn.textContent = t('inquiries.hub.notifySendingBtn'); }
  let ok = 0;
  for (const r of list){ if (await sendInquiryEmail(r, { manual:true })) ok++; }
  if (btn){ btn.disabled = false; btn.textContent = t('inquiries.hub.notifySendUnsentBtn'); }
  renderNotifyPanel();
  toast(t('inquiries.hub.notifySentSummaryToast', { ok, total: list.length }), ok === list.length ? 'ok' : 'err', 6000);
}
async function sendTestEmail(){
  const tos = getManagerEmails();
  if (!tos.length) return toast(t('inquiries.hub.notifyNoManagersToast'),'err');
  const btn = $('iqhNotifyTest');
  if (btn){ btn.disabled = true; btn.textContent = t('inquiries.hub.notifySendingBtn'); }
  const sample = {
    id:'TEST000000', name:'測試學生 Test Student', ageYears:5, ageMonths:2, grade:'K3',
    school:'澳大附小 ASUM', subjects:['math','english'], center:'MK', phone:'+853 6000 0000',
    contactApps:['whatsapp'], wechatId:'', discussion:'yes', callbackTime:'',
    languages:['cantonese','english'], source:'instagram', otherCenter:'no', otherCenterName:'',
    createdAt:new Date().toISOString(), channel:'qr'
  };
  try {
    await deliverEmail(inquiryEmailParams(sample, tos, true));
    setLastNotifyError('');
    pushNotifyLog({ name:'Test email', ok:true, to:tos.length, manual:true });
    toast(t('inquiries.hub.notifyTestSentToast', { count: tos.length, tpl: templateId() }),'ok',6000);
  } catch (err){
    const note = errText(err);
    setLastNotifyError(note);
    pushNotifyLog({ name:'Test email', ok:false, note, manual:true });
    toast(t('inquiries.hub.notifyTestFailToast', { note }), 'err', 10000);
  } finally {
    if (btn){ btn.disabled = false; btn.textContent = t('inquiries.hub.notifySendTestBtn'); }
    renderNotifyPanel();
  }
}
function ensureNotifyPanel(){
  const host = $('iqPanelShare');
  if (!host || $('iqhNotify')) return;
  injectConnStyles();
  const el = document.createElement('div');
  el.id = 'iqhNotify';
  el.className = 'iqh-notify';
  el.innerHTML = `
    <div class="iqh-notify-row">
      <span class="iqh-notify-ic">📧</span>
      <span class="iqh-notify-t">${esc(t('inquiries.hub.notifyTitle'))}</span>
      <span class="iqh-notify-s" id="iqhNotifyStatus"></span>
      <label class="iqh-switch" title="${esc(t('inquiries.hub.notifySwitchTitle'))}">
        <input type="checkbox" id="iqhNotifyToggle"><span class="iqh-switch-track"></span>
      </label>
      <button type="button" class="btn iq-refresh-btn" id="iqhNotifyTest">${esc(t('inquiries.hub.notifySendTestBtn'))}</button>
      <button type="button" class="btn iq-save-btn" id="iqhNotifyUnsent">${esc(t('inquiries.hub.notifySendUnsentBtn'))}</button>
    </div>
    <div class="iqh-notify-cfg">
      <span class="iqh-notify-label">${esc(t('inquiries.hub.notifyTplIdLabel'))}</span>
      <input type="text" id="iqhTplId" spellcheck="false" autocomplete="off">
      <button type="button" class="btn iq-refresh-btn" id="iqhTplSave">${esc(t('inquiries.hub.notifySaveIdBtn'))}</button>
      <span class="iqh-notify-svc">${esc(t('inquiries.hub.notifyServiceLabel', { id: EMAILJS_SERVICE_ID }))}</span>
    </div>
    <div class="iqh-notify-err" id="iqhNotifyErr"></div>
    <div class="iqh-notify-recips" id="iqhNotifyRecips"></div>
    <div class="iqh-notify-log" id="iqhNotifyLog"></div>`;
  const grid = host.querySelector('.iqh-share-grid');
  host.insertBefore(el, grid || null);
  $('iqhNotifyToggle').addEventListener('change', e => setNotifyEnabled(e.target.checked));
  $('iqhNotifyTest').addEventListener('click', sendTestEmail);
  $('iqhNotifyUnsent').addEventListener('click', sendUnsentNow);
  $('iqhTplSave').addEventListener('click', () => {
    setTemplateId($('iqhTplId').value);
    toast(t('inquiries.hub.notifyTplSavedToast', { id: templateId() }),'ok',5000);
  });
  $('iqhTplId').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); $('iqhTplSave').click(); } });
  renderNotifyPanel();
}
function renderNotifyPanel(){
  const el = $('iqhNotify');
  if (!el) return;
  const on = notifyEnabled();
  const toggle = $('iqhNotifyToggle');
  if (toggle) toggle.checked = on;
  el.classList.toggle('off', !on);
  const tpl = $('iqhTplId');
  if (tpl && document.activeElement !== tpl) tpl.value = templateId();
  const sdkTxt = H.emailjsState === 'ready' ? t('inquiries.hub.notifySdkReady')
    : H.emailjsState === 'loading' ? t('inquiries.hub.notifySdkLoading')
    : H.emailjsState === 'error' ? t('inquiries.hub.notifySdkError') : t('inquiries.hub.notifySdkIdle');
  const unsent = Object.values(H.queue).filter(r => (r.status||'pending') === 'pending' && !r.notifiedAt).length;
  const unsentSuffix = unsent ? t('inquiries.hub.notifyStatusUnsent', { count: unsent }) : '';
  const status = $('iqhNotifyStatus');
  if (status) status.textContent = on
    ? t('inquiries.hub.notifyStatusOn', { sdk: sdkTxt, unsent: unsentSuffix })
    : t('inquiries.hub.notifyStatusPaused', { unsent: unsentSuffix });
  const errBox = $('iqhNotifyErr');
  if (errBox){
    const e = lastNotifyError();
    errBox.innerHTML = e
      ? `<strong>${esc(t('inquiries.hub.notifyLastErrLabel'))}</strong> ${esc(e)}<br><span class="iqh-notify-fix">${esc(t('inquiries.hub.notifyLastErrFix', { email: '{{email}}', name: '{{name}}' }))}</span>`
      : '';
    errBox.classList.toggle('hidden', !e);
  }
  const recips = $('iqhNotifyRecips');
  if (recips){
    const list = getManagerEmails();
    const recipsLabel = t(list.length === 1 ? 'inquiries.hub.notifyRecipsOne' : 'inquiries.hub.notifyRecipsMany', { count: list.length });
    recips.innerHTML = `<span class="iqh-notify-label">${esc(recipsLabel)}</span>` +
      list.map(e => `<span class="iqh-recip">${esc(e)}</span>`).join('');
  }
  const logEl = $('iqhNotifyLog');
  if (logEl){
    const log = notifyLog();
    logEl.innerHTML = log.length
      ? `<span class="iqh-notify-label">${esc(t('inquiries.hub.notifyRecentLabel'))}</span>` + log.map(x =>
          `<span class="iqh-logline ${x.ok?'ok':'bad'}">${x.ok?'✓':'✕'} ${esc(fmtDateTime(x.at))} · ${esc(x.name||'')} · ${x.ok?`${esc(t('inquiries.hub.notifyRecipientsCount', { count: x.to }))}${x.manual?esc(t('inquiries.hub.notifyManualTag')):''}`:esc(x.note||t('inquiries.hub.notifyFailedWord'))}</span>`).join('')
      : '';
  }
}

/* ---------- connection panel + shared injected styles ---------- */
function injectConnStyles(){
  if($('iqhConnStyle'))return;
  const st=document.createElement('style'); st.id='iqhConnStyle';
  st.textContent=`
  .iqh-conn{background:#fff;border:1px solid var(--border);border-left:4px solid var(--slate);border-radius:var(--radius);
    box-shadow:var(--shadow);padding:.85rem 1rem;margin-bottom:1rem;animation:fadeIn .3s ease both}
  .iqh-conn.ok{border-left-color:var(--success)}
  .iqh-conn.bad{border-left-color:var(--danger);background:#fff7f7}
  .iqh-conn-row{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
  .iqh-conn-dot{width:11px;height:11px;border-radius:50%;background:var(--slate);flex-shrink:0}
  .iqh-conn.ok .iqh-conn-dot{background:var(--success);box-shadow:0 0 0 4px rgba(5,150,105,.16)}
  .iqh-conn.bad .iqh-conn-dot{background:var(--danger);box-shadow:0 0 0 4px rgba(220,38,38,.16);animation:iqhPulse 1.6s infinite}
  .iqh-conn-t{font-weight:800;font-size:.92rem;color:var(--primary-dark)}
  .iqh-conn-s{font-size:.78rem;color:var(--text-light);flex:1;min-width:200px}
  .iqh-conn-actions{display:flex;gap:.4rem;flex-wrap:wrap}
  .iqh-conn-body{margin-top:.75rem;display:none}
  .iqh-conn.open .iqh-conn-body{display:block}
  .iqh-conn-steps{margin:.2rem 0 .7rem;padding-left:1.1rem;font-size:.82rem;color:var(--text);line-height:1.6}
  .iqh-conn-steps a{color:var(--primary-mid);font-weight:700}
  .iqh-conn-pre{background:#0f2233;color:#c9e8f5;border-radius:10px;padding:.8rem .9rem;font-size:.7rem;line-height:1.5;
    max-height:280px;overflow:auto;margin:0 0 .6rem;scrollbar-width:thin;scrollbar-color:#457b9d #0f2233}
  .iqh-conn-pre::-webkit-scrollbar{width:9px;height:9px}
  .iqh-conn-pre::-webkit-scrollbar-track{background:#0f2233;border-radius:999px}
  .iqh-conn-pre::-webkit-scrollbar-thumb{background:#457b9d;border-radius:999px;border:2px solid #0f2233}
  .iqh-conn-pre::-webkit-scrollbar-thumb:hover{background:#6096ba}
  .iqh-conn-tabs{display:flex;gap:.35rem;margin-bottom:.5rem;flex-wrap:wrap}
  .iqh-conn-tab{font:inherit;font-size:.74rem;font-weight:700;border:1px solid var(--border);background:#fff;color:var(--text-light);
    border-radius:999px;padding:.25rem .7rem;cursor:pointer}
  .iqh-conn-tab.active{background:var(--primary);border-color:var(--primary);color:#fff}
  .iqh-conn-checks{display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.5rem}
  .iqh-chk{display:inline-flex;align-items:center;gap:.35rem;font-size:.72rem;font-weight:700;border-radius:999px;
    padding:.2rem .65rem;border:1px solid var(--border);background:#f8fafc;color:var(--text-light)}
  .iqh-chk.ok{background:#d1fae5;border-color:#a7f3d0;color:#065f46}
  .iqh-chk.bad{background:#fee2e2;border-color:#fecaca;color:#991b1b}

  .iqh-app-tag{display:inline-flex;align-items:center;gap:.25rem;border-radius:6px;padding:.06rem .45rem;
    font-size:.68rem;font-weight:800;border:1px solid transparent;white-space:nowrap}
  .iqh-app-tag.wa{background:#dcf7ee;color:#065f46;border-color:#a7f3d0}
  .iqh-app-tag.wc{background:#e9f7e6;color:#256d33;border-color:#bbe0c0}
  .iqh-wx-id{display:inline-block;background:#f6fbf7;border:1px dashed #bbe0c0;color:#256d33;
    border-radius:6px;padding:.02rem .45rem;font-size:.7rem;font-weight:800;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .iqh-contact-actions{display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.55rem}
  .iqh-mini-act{display:inline-flex;align-items:center;gap:.3rem;font:inherit;font-size:.74rem;font-weight:700;
    border-radius:999px;padding:.3rem .75rem;cursor:pointer;text-decoration:none;border:1px solid var(--border);
    background:#fff;color:var(--primary-mid);transition:filter .15s,transform .15s}
  .iqh-mini-act:hover{transform:translateY(-1px);filter:brightness(1.04)}
  .iqh-mini-act.wa{background:#dcf7ee;border-color:#a7f3d0;color:#065f46}
  .iqh-mini-act.wc{background:#e9f7e6;border-color:#bbe0c0;color:#256d33}

  .iqh-notify{background:#fff;border:1px solid var(--border);border-left:4px solid var(--primary);
    border-radius:var(--radius);box-shadow:var(--shadow);padding:.85rem 1rem;margin-bottom:1rem;animation:fadeIn .3s ease both}
  .iqh-notify.off{border-left-color:var(--slate);background:#f8fafc}
  .iqh-notify-row{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
  .iqh-notify-ic{font-size:1.05rem}
  .iqh-notify-t{font-weight:800;font-size:.92rem;color:var(--primary-dark)}
  .iqh-notify-s{font-size:.78rem;color:var(--text-light);flex:1;min-width:150px}
  .iqh-switch{display:inline-flex;align-items:center;cursor:pointer}
  .iqh-switch input{position:absolute;opacity:0;width:0;height:0}
  .iqh-switch-track{width:40px;height:22px;border-radius:999px;background:#cbd5e1;position:relative;transition:background .2s}
  .iqh-switch-track::after{content:'';position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;
    background:#fff;transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.25)}
  .iqh-switch input:checked + .iqh-switch-track{background:var(--success)}
  .iqh-switch input:checked + .iqh-switch-track::after{transform:translateX(18px)}
  .iqh-switch input:focus-visible + .iqh-switch-track{outline:2px solid var(--info);outline-offset:2px}
  .iqh-notify-cfg{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin-top:.7rem;
    padding-top:.6rem;border-top:1px dashed var(--border)}
  .iqh-notify-cfg input{font:inherit;font-size:.8rem;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
    border:1px solid var(--border);border-radius:8px;padding:.4rem .6rem;min-width:210px;background:#fff;color:var(--text)}
  .iqh-notify-cfg input:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 3px rgba(69,123,157,.18)}
  .iqh-notify-svc{font-size:.72rem;color:var(--text-light);font-weight:700}
  .iqh-notify-err{margin-top:.6rem;background:#fee2e2;border:1px solid #fecaca;color:#991b1b;
    border-radius:8px;padding:.55rem .7rem;font-size:.78rem;line-height:1.5;word-break:break-word}
  .iqh-notify-err.hidden{display:none}
  .iqh-notify-fix{color:#7f1d1d;font-weight:600}
  .iqh-notify-recips{display:flex;align-items:center;gap:.35rem;flex-wrap:wrap;margin-top:.6rem}
  .iqh-notify-label{font-size:.72rem;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:var(--text-light)}
  .iqh-recip{display:inline-block;background:var(--primary-light);border:1px solid #b8d8ef;color:var(--primary-dark);
    border-radius:999px;padding:.12rem .6rem;font-size:.72rem;font-weight:700}
  .iqh-notify-log{display:flex;flex-direction:column;gap:.2rem;margin-top:.5rem}
  .iqh-notify-log:empty{display:none}
  .iqh-logline{font-size:.72rem;font-weight:600;color:var(--text-light);word-break:break-word}
  .iqh-logline.ok{color:var(--success-dark)}
  .iqh-logline.bad{color:#991b1b}
  .iqh-notified-tag{display:inline-block;background:#e0ecff;color:#1e40af;border:1px solid #bfdbfe;
    border-radius:5px;padding:.02rem .35rem;font-size:.62rem;font-weight:800;cursor:default}
  .iqh-notify-fail{display:inline-block;background:#fee2e2;color:#991b1b;border:1px solid #fecaca;
    border-radius:5px;padding:.02rem .35rem;font-size:.62rem;font-weight:800;cursor:default}

  /* email header logo manager */
  .iqh-logo-card{background:#fff;border:1px solid var(--border);border-left:4px solid #8b5cf6;
    border-radius:var(--radius);box-shadow:var(--shadow);padding:.85rem 1rem;margin-bottom:1rem;animation:fadeIn .3s ease both}
  .iqh-logo-head{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-bottom:.7rem}
  .iqh-logo-status{font-size:.74rem;font-weight:800;border-radius:999px;padding:.2rem .7rem;border:1px solid var(--border)}
  .iqh-logo-status.ok{background:#d1fae5;border-color:#a7f3d0;color:#065f46}
  .iqh-logo-status.warn{background:#fef3c7;border-color:#fcd34d;color:#92400e}
  .iqh-logo-status.bad{background:#fee2e2;border-color:#fecaca;color:#991b1b}
  .iqh-logo-body{display:grid;grid-template-columns:270px 1fr;gap:1rem;align-items:start}
  .iqh-logo-preview{min-width:0}
  .iqh-logo-grad{display:flex;align-items:center;justify-content:space-between;gap:.6rem;
    background:linear-gradient(135deg,#1d3557 0%,#457b9d 58%,#87CEEB 100%);
    border-radius:12px 12px 0 0;padding:14px 16px}
  .iqh-logo-plate{display:inline-flex;align-items:center;background:transparent;border-radius:10px;padding:0;line-height:0}
  .iqh-logo-plate img{display:block;height:54px;width:auto;max-width:280px;border-radius:10px}
  .iqh-logo-alt{font-size:22px;font-weight:800;letter-spacing:3px;color:#ffffff;line-height:54px;display:block}
  .iqh-logo-macau{font-size:10px;font-weight:700;letter-spacing:1px;color:#dceefb;white-space:nowrap}
  .iqh-logo-caption{background:#f8fafc;border:1px solid var(--border);border-top:none;border-radius:0 0 12px 12px;
    padding:.5rem .65rem;font-size:.68rem;color:var(--text-light);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
    word-break:break-all;max-height:86px;overflow:auto;scrollbar-width:thin;scrollbar-color:#cbd5e1 #f1f5f9}
  .iqh-logo-caption::-webkit-scrollbar{width:7px}
  .iqh-logo-caption::-webkit-scrollbar-track{background:#f1f5f9}
  .iqh-logo-caption::-webkit-scrollbar-thumb{background:#cbd5e1;border-radius:999px}
  .iqh-logo-note{margin:0 0 .6rem;font-size:.78rem;color:var(--text-light);line-height:1.55}
  .iqh-logo-actions{display:flex;gap:.45rem;flex-wrap:wrap;margin-bottom:.6rem}
  .iqh-logo-pick{position:relative;overflow:hidden;cursor:pointer}
  .iqh-logo-pick input{position:absolute;inset:0;opacity:0;cursor:pointer;font-size:0}
  .iqh-logo-urlrow{display:flex;gap:.45rem;flex-wrap:wrap}
  .iqh-logo-urlrow input{flex:1;min-width:200px;font:inherit;font-size:.78rem;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--border);
    border-radius:8px;padding:.45rem .6rem;background:#fff;color:var(--text)}
  .iqh-logo-urlrow input:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 3px rgba(69,123,157,.18)}
  .iqh-logo-meta{margin-top:.55rem;font-size:.7rem;color:var(--text-light);font-weight:600;word-break:break-word}
  .iqh-cors{margin-top:.7rem;background:#fff7ed;border:1px solid #fdba74;border-radius:10px;padding:.7rem .8rem}
  .iqh-cors.hidden{display:none}
  .iqh-cors-t{font-weight:800;font-size:.84rem;color:#9a3412;margin-bottom:.3rem}
  .iqh-cors p{margin:0 0 .5rem;font-size:.76rem;color:#7c2d12;line-height:1.5}
  .iqh-cors pre{background:#0f2233;color:#c9e8f5;border-radius:8px;padding:.6rem .7rem;font-size:.68rem;
    line-height:1.45;overflow:auto;margin:0 0 .5rem;scrollbar-width:thin;scrollbar-color:#457b9d #0f2233}
  .iqh-cors pre::-webkit-scrollbar{height:8px;width:8px}
  .iqh-cors pre::-webkit-scrollbar-thumb{background:#457b9d;border-radius:999px}
  .iqh-cors-actions{display:flex;gap:.4rem;flex-wrap:wrap}
  @media (max-width:820px){ .iqh-logo-body{grid-template-columns:1fr} }`;
  document.head.appendChild(st);
}
function connPanel(host){
  injectConnStyles();
  let el=host.querySelector('.iqh-conn');
  if(el) return el;
  el=document.createElement('div');
  el.className='iqh-conn';
  el.innerHTML=`
    <div class="iqh-conn-row">
      <span class="iqh-conn-dot"></span>
      <span class="iqh-conn-t">${esc(t('inquiries.hub.connTitleDefault'))}</span>
      <span class="iqh-conn-s">${esc(t('inquiries.hub.connStatusTesting'))}</span>
      <span class="iqh-conn-actions">
        <button type="button" class="btn iq-refresh-btn iqh-conn-retest">${esc(t('inquiries.hub.connRetestBtn'))}</button>
        <button type="button" class="btn iq-discard-btn iqh-conn-toggle">${esc(t('inquiries.hub.connRulesBtn'))}</button>
      </span>
    </div>
    <div class="iqh-conn-checks"></div>
    <div class="iqh-conn-body">
      <ol class="iqh-conn-steps">
        <li>${esc(t('inquiries.hub.connStep1Prefix'))}<a href="https://console.firebase.google.com/project/kumondb-f4377/database/kumondb-f4377-default-rtdb/rules" target="_blank" rel="noopener">${esc(t('inquiries.hub.connStep1Link'))}</a>${esc(t('inquiries.hub.connStep1Suffix'))}</li>
        <li>${esc(t('inquiries.hub.connStep2'))}</li>
        <li>${esc(t('inquiries.hub.connStep3'))}</li>
        <li>${esc(t('inquiries.hub.connStep4'))}</li>
      </ol>
      <div class="iqh-conn-tabs">
        <button type="button" class="iqh-conn-tab active" data-rules="full">${esc(t('inquiries.hub.connTabFull'))}</button>
        <button type="button" class="iqh-conn-tab" data-rules="nodes">${esc(t('inquiries.hub.connTabNodes'))}</button>
      </div>
      <pre class="iqh-conn-pre"></pre>
      <button type="button" class="btn iq-save-btn iqh-conn-copy">${esc(t('inquiries.hub.connCopyRulesBtn'))}</button>
    </div>`;
  host.insertBefore(el, host.firstChild);
  const pre=el.querySelector('.iqh-conn-pre');
  let mode='full';
  const paint=()=>{ pre.textContent = mode==='full'?RULES_JSON:PUBLIC_NODES; };
  paint();
  el.querySelectorAll('.iqh-conn-tab').forEach(b=>b.onclick=()=>{
    mode=b.dataset.rules;
    el.querySelectorAll('.iqh-conn-tab').forEach(x=>x.classList.toggle('active',x===b));
    paint();
  });
  el.querySelector('.iqh-conn-copy').onclick=()=>copyText(pre.textContent,t('inquiries.hub.connRulesCopiedToast'));
  el.querySelector('.iqh-conn-toggle').onclick=()=>{ H.connOpen=!H.connOpen; syncConn(); };
  el.querySelector('.iqh-conn-retest').onclick=()=>runChecks(true);
  return el;
}
function syncConn(){
  const hosts=[$('iqPanelVerify'),$('iqPanelShare')].filter(Boolean);
  hosts.forEach(host=>{
    const el=connPanel(host);
    const good=H.readOk===true&&H.publicWrite===true;
    const bad=H.readOk===false||H.publicWrite===false;
    el.classList.toggle('ok',good);
    el.classList.toggle('bad',bad);
    el.classList.toggle('open',H.connOpen||bad);
    const titleEl=el.querySelector('.iqh-conn-t'), s=el.querySelector('.iqh-conn-s');
    titleEl.textContent = good?t('inquiries.hub.connTitleOk'):bad?t('inquiries.hub.connTitleBad'):t('inquiries.hub.connTitleDefault');
    s.textContent = good?t('inquiries.hub.connStatusOk')
      : bad?t('inquiries.hub.connStatusBad')
      : t('inquiries.hub.connStatusTestingAnon');
    el.querySelector('.iqh-conn-toggle').textContent = (H.connOpen||bad)?t('inquiries.hub.connHideRulesBtn'):t('inquiries.hub.connRulesBtn');
    const checks=el.querySelector('.iqh-conn-checks');
    const chip=(label,state)=>`<span class="iqh-chk ${state===true?'ok':state===false?'bad':''}">${state===true?'✓':state===false?'✕':'…'} ${esc(label)}</span>`;
    checks.innerHTML = chip(t('inquiries.hub.connChkRead'),H.readOk)+chip(t('inquiries.hub.connChkWrite'),H.publicWrite)+chip(t('inquiries.hub.connChkStats'),H.readOk);
  });
}
async function probePublicWrite(){
  const cfg = db.app.options;
  let probeApp;
  try { probeApp = initializeApp(cfg, 'iq-public-probe'); }
  catch { probeApp = initializeApp(cfg, 'iq-public-probe-' + Date.now()); }
  const pa=getAuth(probeApp), pd=getDatabase(probeApp);
  try{
    const cred=await signInAnonymously(pa);
    const p=ref(pd,`publicInquiryStats/health/${cred.user.uid}`);
    await set(p,Date.now());
    await remove(p).catch(()=>{});
    return true;
  }catch(err){
    if(!isDenied(err)) console.warn('[hub] public write probe:',err?.code||err?.message);
    return false;
  }finally{ try{ await signOut(pa); }catch{} }
}
async function runChecks(manual=false){
  if(H.probing)return; H.probing=true; syncConn();
  try{
    const snap=await get(ref(db,'publicInquiryQueue')).then(()=>true).catch(()=>false);
    H.readOk=snap;
  }catch{ H.readOk=false; }
  H.publicWrite=await probePublicWrite();
  H.probing=false; syncConn();
  if(manual) toast(H.readOk&&H.publicWrite?t('inquiries.hub.connCheckOkToast'):t('inquiries.hub.connCheckBadToast'),H.readOk&&H.publicWrite?'ok':'err',5000);
}

/* ---------- tabs ---------- */
function setTab(tab){
  H.tab=tab;
  $$('.iqh-tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  $('iqPanelReport').classList.toggle('active',tab==='report');
  $('iqPanelVerify').classList.toggle('active',tab==='verify');
  $('iqPanelShare').classList.toggle('active',tab==='share');
  if(tab==='verify'){$('iqhBadge').classList.remove('pulse');renderQueue();}
  if(tab==='share'){renderShare();ensureQr();ensureNotifyPanel();ensureLogoPanel();}
  if(tab!=='report') syncConn();
  const url=new URL(location.href);url.hash=tab==='report'?'':tab;history.replaceState({},'',url);
  window.scrollTo({top:0,behavior:'smooth'});
}

/* ---------- data ---------- */
function subscribe(){
  if(H.unsubs.length)return;
  H.unsubs.push(onValue(ref(db,'publicInquiryQueue'),snap=>{
    H.readOk=true;
    const q={};snap.forEach(c=>{const v=c.val()||{};q[c.key]={id:c.key,...v,subjects:v.subjects||[],languages:v.languages||[],contactApps:v.contactApps||[]};});
    H.queue=q;
    const pending=Object.values(q).filter(r=>r.status==='pending').length;
    if(H.prevPending!==null&&pending>H.prevPending){
      toast(t('inquiries.hub.newInquiryToast'),'ok');
      $('iqhBadge').classList.add('pulse');
    }
    H.prevPending=pending;
    renderBadge();renderQueue();renderShareStats();renderNotifyPanel();syncConn();
    processNotifications();
  },err=>{console.warn('[hub] queue read:',err?.code||err?.message);H.readOk=false;syncConn();$('iqhQueueError').classList.remove('hidden');}));
  H.unsubs.push(onValue(ref(db,'publicInquiryStats'),snap=>{H.stats=snap.val()||{totals:{},daily:{},channels:{}};renderShareStats();renderShareCharts();},()=>{}));
  H.unsubs.push(onValue(ref(db,'employees'),snap=>{H.employees=snap.val()||{};renderNotifyPanel();},err=>console.warn('[hub] employees read:',err?.code||err?.message)));
}
async function loadCenters(){
  try{
    const snap=await get(ref(db,'centers'));
    H.centers=[];H.centerMap={};
    snap.forEach(c=>{
      const v=c.val()||{}; if(v.isDisabled===true)return;
      const name=v.name||c.key;
      H.centers.push({id:c.key,name});
      const hay=`${c.key} ${name} ${v.nameCn||v.chineseName||v.centerNameCn||''}`.toLowerCase();
      CENTERS.forEach(def=>{
        if(H.centerMap[def.id])return;
        if(def.aliases.some(a=>hay.includes(String(a).toLowerCase()))) H.centerMap[def.id]=c.key;
      });
    });
    H.centers.sort((a,b)=>a.name.localeCompare(b.name));
  }catch(err){console.error('Centers load:',err);}
}
function fillCenterFilter(){
  const sel=$('iqhCenter'); if(!sel)return;
  const prev=sel.value||H.filters.center||'all';
  sel.innerHTML=`<option value="all">${esc(t('inquiries.hub.allOption'))}</option>`+CENTERS.map(c=>`<option value="${c.id}">${esc(centerShort(c.id))}</option>`).join('');
  sel.value=Array.from(sel.options).some(o=>o.value===prev)?prev:'all';
  H.filters.center=sel.value;
}
function renderBadge(){
  const n=Object.values(H.queue).filter(r=>r.status==='pending').length;
  const b=$('iqhBadge');b.textContent=n;b.classList.toggle('hidden',n===0);
}

/* ---------- queue ---------- */
function queueRows(){
  let rows=Object.values(H.queue);
  const f=H.filters;
  if(f.status!=='all')rows=rows.filter(r=>(r.status||'pending')===f.status);
  if(f.center!=='all')rows=rows.filter(r=>r.center===f.center);
  const q=f.q.trim().toLowerCase();
  if(q)rows=rows.filter(r=>[r.name,r.phone,r.school,r.source,r.otherCenterName,r.wechatId,appsText(r),centerLabel(r.center),(SRC[r.source]||[])[1],srcLabel(r.source)].join(' ').toLowerCase().includes(q));
  rows.sort((a,b)=>{
    if(f.sort==='old')return String(a.createdAt).localeCompare(String(b.createdAt));
    if(f.sort==='name')return String(a.name).localeCompare(String(b.name),'zh-Hant');
    if(f.sort==='age')return (a.ageYears||99)-(b.ageYears||99);
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
  return rows;
}
function appTags(r){
  return appsOf(r).map(k=>`<span class="iqh-app-tag ${APPS[k].cls}">${APPS[k].icon} ${esc(APPS[k].label)}</span>`).join('');
}
function notifyTag(r){
  if (r.notifiedAt) return `<span class="iqh-notified-tag" title="${esc(t('inquiries.hub.emailSentTitle', { time: fmtDateTime(r.notifiedAt), count: String(r.notifiedTo||0) }))}">${esc(t('inquiries.hub.emailSentTag'))}</span>`;
  if (r.notifyError) return `<span class="iqh-notify-fail" title="${esc(r.notifyError)}">${esc(t('inquiries.hub.emailFailedTag'))}</span>`;
  return '';
}
function renderQueue(){
  const all=Object.values(H.queue);
  $('iqhQPending').textContent=all.filter(r=>r.status==='pending').length;
  $('iqhQVerified').textContent=all.filter(r=>r.status==='verified').length;
  $('iqhQRejected').textContent=all.filter(r=>r.status==='rejected').length;
  $('iqhQTotal').textContent=all.length;
  $('iqhStatusChips').innerHTML=['pending','verified','rejected','all'].map(k=>{
    const n=k==='all'?all.length:all.filter(r=>(r.status||'pending')===k).length;
    return `<button type="button" class="tab-btn${H.filters.status===k?' active':''}" data-qf="${k}">${esc(qStatusLabel(k))}<span class="iq-chip-n">${n}</span></button>`;
  }).join('');
  $$('#iqhStatusChips [data-qf]').forEach(b=>b.onclick=()=>{H.filters.status=b.dataset.qf;renderQueue();});
  const rows=queueRows();
  H.viewIds=rows.map(r=>r.id);
  H.selection=new Set([...H.selection].filter(id=>H.viewIds.includes(id)));
  $('iqhShowing').textContent=t('inquiries.hub.showingSubmissions', { shown: rows.length, total: all.length });
  $('iqhQueueEmpty').classList.toggle('hidden',rows.length>0);
  $('iqhEmptyTitle').textContent=all.length?t('inquiries.hub.emptyNoMatch'):t('inquiries.hub.emptyNoSubmissions');
  $('iqhQueueList').innerHTML=rows.map(r=>{
    const stKey = r.status || 'pending';
    const st=ST[stKey];
    const subs=(r.subjects||[]).map(k=>{const d=SUBJ.find(x=>x.k===k);return d?`<span class="subj-chip ${d.cls}">${esc(t(d.i18n))}</span>`:'';}).join('');
    const src=SRC[r.source]||['',''];
    const disc=r.discussion==='yes'?`<span class="iqh-f2f-tag">${esc(t('inquiries.hub.tagFaceToFace'))}</span>`:`<span class="iqh-call-tag">📞 ${esc(r.callbackTime||t('inquiries.hub.callFallback'))}</span>`;
    const tel=digits(r.phone);
    const canVerify=stKey==='pending';
    return `<div class="iqh-card st-${st[1]}" data-id="${esc(r.id)}">
      <div class="iqh-card-top">
        <input type="checkbox" class="iqh-sel" data-id="${esc(r.id)}"${H.selection.has(r.id)?' checked':''}>
        <div>
          <span class="iqh-card-name" data-open="${esc(r.id)}">${esc(r.name)}</span>
          <div class="iqh-card-sub">${r.ageYears!==''&&r.ageYears!=null?esc(t('inquiries.ageYr', { age: r.ageYears }))+' · ':''}${esc(r.grade||'')} · ${esc(r.school||'')}</div>
        </div>
        <span class="iqh-card-status"><span class="iqh-st ${st[1]}">${esc(qStatusLabel(stKey))}</span></span>
      </div>
      <div class="iqh-card-meta">${subs}<span class="iq-center-pill" title="${esc(centerLabel(r.center))}">${esc(r.center||'—')}</span>${tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(r.phone)}</a>`:''}</div>
      ${appsOf(r).length||r.wechatId?`<div class="iqh-card-line">${appTags(r)}${r.wechatId?`<span class="iqh-wx-id">ID ${esc(r.wechatId)}</span>`:''}</div>`:''}
      <div class="iqh-card-line">${disc}<span class="iqh-src-tag">${src[0]} ${esc(r.source==='other'?(r.sourceOther||t('inquiries.hub.src.other')):srcLabel(r.source))}</span><span>${esc(fmtDateTime(r.createdAt))}</span>${notifyTag(r)}</div>
      ${r.status==='verified'&&r.studentId?`<div class="iqh-card-line"><span class="iqh-verified-link">${esc(t('inquiries.hub.tagInDb', { center: r.centerName||r.centerId||'' }))}</span></div>`:''}
      ${r.status==='rejected'&&r.rejectReason?`<div class="iqh-card-line"><b>${esc(t('inquiries.hub.reasonLabel'))}</b> ${esc(r.rejectReason)}</div>`:''}
      <div class="iqh-card-actions">
        <button type="button" class="iqh-btn-sm ghost" data-open="${esc(r.id)}">${esc(t('inquiries.hub.btnReview'))}</button>
        ${canVerify?`<button type="button" class="iqh-btn-sm ok" data-verify="${esc(r.id)}">${esc(t('inquiries.hub.btnVerify'))}</button>
        <button type="button" class="iqh-btn-sm warn" data-reject="${esc(r.id)}">${esc(t('inquiries.hub.btnReject'))}</button>`:''}
        ${r.status==='rejected'?`<button type="button" class="iqh-btn-sm ghost" data-reopen="${esc(r.id)}">${esc(t('inquiries.hub.btnReopen'))}</button>`:''}
        <button type="button" class="iqh-btn-sm danger" data-del="${esc(r.id)}">🗑</button>
      </div>
    </div>`;
  }).join('');
  const sel=H.selection.size;
  $('iqhBulkBar').classList.toggle('hidden',!sel);
  $('iqhBulkCount').textContent=t('inquiries.hub.bulkSelectedCount', { count: sel });
  $('iqhBulkVerify').disabled=!rows.some(r=>H.selection.has(r.id)&&r.status==='pending');
}

/* ---------- verify → student ---------- */
function splitName(name){
  const cn=/[\u4e00-\u9fff]/.test(name||'');
  return cn?{nameCn:name,namePinyin:''}:{nameCn:'',namePinyin:name};
}
async function centerStudents(cid){
  if(H.studentsCache[cid]&&Date.now()-H.studentsCache[cid].at<60000)return H.studentsCache[cid].list;
  const list=[];
  try{const snap=await get(ref(db,`centers/${cid}/students`));snap.forEach(c=>list.push({id:c.key,...c.val()}));}catch{}
  H.studentsCache[cid]={at:Date.now(),list};
  return list;
}
function contactLine(v){
  const apps=appsText(v);
  if(!apps && !v.wechatId) return '';
  return `Contact via: ${apps||'—'}${v.wechatId?` · WeChat ID ${v.wechatId}`:''}`;
}
function buildStudent(r,edits){
  const v={...r,...edits};
  const names=splitName(v.name);
  const now=new Date();
  const inqDate=v.createdDate||todayIso();
  const subjects=(v.subjects||[]).map(k=>{const d=SUBJ.find(x=>x.k===k);return d?{
    name:d.db,status:'inquiry',inquiryDate:inqDate,startLevel:'',startWS:0,currentLevel:'',enrolDate:'',
    timeslots:[],progress:[],worksheetType:'Paper',pauseFromMonth:'',pauseFromYear:'',pauseToMonth:'',pauseToYear:'',
    pauseReason:'',dropMonth:'',dropYear:'',dropReason:'',completerMonth:'',completerYear:'',
    completerForStudent:false,completerForTeacher:false,completerTestDate:'',completerTestTime:'',pendingRequest:null
  }:null;}).filter(Boolean);
  const academicYear=now.getMonth()>=7?now.getFullYear():now.getFullYear()-1;
  return {
    student:{
      gender:'',overallStatus:'Inquiry',studentNumber:'',nickname:'',
      nameCn:edits.nameCn!==undefined?edits.nameCn:names.nameCn,
      namePinyin:edits.namePinyin!==undefined?edits.namePinyin:names.namePinyin,
      grade:v.grade||'',school:v.school||'',address:'',nationality:'',email:'',birthday:v.birthday||'',
      parentOrientation:'No',poDate:'',poReason:'Pending inquiry (online form)',poLanguages:[],
      phone:{mom:v.phone||'',dad:'',own:''},
      qrCode:'',registeredQrCode:'',generatedQrCode:'',qrCodeMode:'registered',kcNo:'',
      subjects,diagnosticTests:[],achievementTests:[],assignedTeachers:{},
      createdAt:now.toISOString(),updatedAt:now.toISOString(),lastGradeUpdateYear:academicYear,
      source:'public-inquiry-form',publicInquiryId:r.id
    },
    note:[
      `Online inquiry ${fmtDate(inqDate)} · ${(SRC[v.source]||['',''])[1]}${v.source==='other'?' ('+(v.sourceOther||'')+')':''}`,
      contactLine(v),
      `Languages: ${(v.languages||[]).map(k=>(LANGS.find(x=>x.k===k)||{}).l||k).join(', ')||'—'}`,
      v.discussion==='yes'?'Face-to-face after assessment: Yes':`Callback: ${v.callbackTime||'—'}`,
      v.otherCenter==='yes'?`Other center: ${v.otherCenterName||'yes'}`:'',
      v.notes||''
    ].filter(Boolean).join('\n')
  };
}
async function verifyOne(r,edits={},skipDup=false){
  const code=edits.center||r.center;
  const cid=H.centerMap[code];
  if(!cid)throw new Error(t('inquiries.hub.errNoDbCenter', { code, label: centerLabel(code) }));
  const v={...r,...edits};
  if(!v.name||!v.birthday||!v.grade||!v.school||!digits(v.phone)||!(v.subjects||[]).length)
    throw new Error(t('inquiries.hub.errMissingFields'));
  if(!skipDup){
    const list=await centerStudents(cid);
    const nm=(v.name||'').toLowerCase(),ph=digits(v.phone);
    const dup=list.find(s=>(s.nameCn||'').toLowerCase()===nm||(s.namePinyin||'').toLowerCase()===nm||(v.birthday&&s.birthday===v.birthday)||(ph&&digits(s.phone?.mom)===ph));
    if(dup){
      const ok=await confirmBox(t('inquiries.hub.dupTitle'),
        t('inquiries.hub.dupMsg', { name: dup.nameCn||dup.namePinyin, id: dup.studentNumber||dup.id }),
        {ok:t('inquiries.hub.dupOk'),danger:true});
      if(!ok)return null;
    }
  }
  const {student,note}=buildStudent(r,edits);
  const newRef=push(ref(db,`centers/${cid}/students`));
  await set(newRef,student);
  await set(ref(db,`centers/${cid}/inquiryNotes/${newRef.key}`),{text:note,updatedAt:new Date().toISOString(),updatedBy:auth.currentUser?.uid||''});
  const centerName=(H.centers.find(c=>c.id===cid)||{}).name||cid;
  await update(ref(db,`publicInquiryQueue/${r.id}`),{
    status:'verified',verifiedAt:new Date().toISOString(),verifiedBy:auth.currentUser?.email||'',
    studentId:newRef.key,centerId:cid,centerName,verified:{...edits}
  });
  delete H.studentsCache[cid];
  return {id:r.id,studentId:newRef.key,centerId:cid};
}
function refreshReport(){$('refreshBtn')?.click();}
async function undoVerify(results){
  for(const res of results){
    try{
      await remove(ref(db,`centers/${res.centerId}/students/${res.studentId}`));
      await remove(ref(db,`centers/${res.centerId}/inquiryNotes/${res.studentId}`));
      await update(ref(db,`publicInquiryQueue/${res.id}`),{status:'pending',studentId:null,centerId:null,centerName:null,verifiedAt:null,verifiedBy:null,verified:null});
    }catch(err){console.error(err);}
  }
  refreshReport();toast(t('inquiries.hub.undoVerifyToast'),'ok');
}
async function quickVerify(id){
  const r=H.queue[id];if(!r)return;
  try{
    const res=await verifyOne(r);
    if(!res)return;
    refreshReport();
    toast(t('inquiries.hub.verifiedAddedToast', { name: r.name }),'ok',{label:t('inquiries.hub.undoBtn'),fn:()=>undoVerify([res])},8000);
  }catch(err){toast('⚠ '+err.message,'err',null,5000);openDrawer(id);}
}
async function bulkVerify(){
  const ids=[...H.selection].filter(id=>H.queue[id]?.status==='pending');
  if(!ids.length)return;
  const ok=await confirmBox(t('inquiries.hub.bulkVerifyTitle'),t('inquiries.hub.bulkVerifyMsg', { count: ids.length }),{ok:t('inquiries.hub.bulkVerifyOk')});
  if(!ok)return;
  const results=[];let failed=0;
  for(const id of ids){
    try{const res=await verifyOne(H.queue[id],{},true);if(res)results.push(res);}catch(err){console.error(err);failed++;}
  }
  H.selection.clear();refreshReport();
  toast(failed
    ? t('inquiries.hub.bulkVerifiedWithFailedToast', { ok: results.length, failed })
    : t('inquiries.hub.bulkVerifiedToast', { ok: results.length }),
    'ok',results.length?{label:t('inquiries.hub.undoBtn'),fn:()=>undoVerify(results)}:null,8000);
}
async function rejectOne(id,reason=''){
  const r=H.queue[id];if(!r)return;
  const prev=r.status||'pending';
  await update(ref(db,`publicInquiryQueue/${id}`),{status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:auth.currentUser?.email||'',rejectReason:reason||null});
  toast(t('inquiries.hub.rejectedOneToast', { name: r.name }),'',{label:t('inquiries.hub.undoBtn'),fn:async()=>{await update(ref(db,`publicInquiryQueue/${id}`),{status:prev,rejectedAt:null,rejectedBy:null,rejectReason:null});toast(t('inquiries.hub.reopenedToast'),'ok');}},8000);
}
async function bulkReject(){
  const ids=[...H.selection];if(!ids.length)return;
  const ok=await confirmBox(t('inquiries.hub.bulkRejectTitle'),t('inquiries.hub.bulkRejectMsg', { count: ids.length }),{ok:t('inquiries.hub.bulkRejectOk'),danger:true});
  if(!ok)return;
  for(const id of ids)await update(ref(db,`publicInquiryQueue/${id}`),{status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:auth.currentUser?.email||''});
  H.selection.clear();toast(t('inquiries.hub.bulkRejectedToast', { count: ids.length }),'ok');
}
async function reopen(id){await update(ref(db,`publicInquiryQueue/${id}`),{status:'pending',rejectedAt:null,rejectedBy:null,rejectReason:null});toast(t('inquiries.hub.reopenQueueToast'),'ok');}
async function deleteOne(id){
  const r=H.queue[id];if(!r)return;
  const msg = t('inquiries.hub.deleteOneMsg', { name: r.name }) + (r.status==='verified' ? t('inquiries.hub.deleteOneVerifiedNote') : '');
  const ok=await confirmBox(t('inquiries.hub.deleteOneTitle'),msg,{ok:t('inquiries.hub.deleteOk'),danger:true});
  if(!ok)return;
  const copy=JSON.parse(JSON.stringify(r));
  await remove(ref(db,`publicInquiryQueue/${id}`));
  if(H.drawerId===id)closeDrawer();
  toast(t('inquiries.hub.deletedOneToast'),'',{label:t('inquiries.hub.undoBtn'),fn:async()=>{const{id:_,...data}=copy;await set(ref(db,`publicInquiryQueue/${id}`),data);toast(t('inquiries.hub.restoredToast'),'ok');}},8000);
}
async function bulkDelete(){
  const ids=[...H.selection];if(!ids.length)return;
  const ok=await confirmBox(t('inquiries.hub.bulkDeleteTitle'),t('inquiries.hub.bulkDeleteMsg', { count: ids.length }),{ok:t('inquiries.hub.deleteOk'),danger:true});
  if(!ok)return;
  const copies=ids.map(id=>JSON.parse(JSON.stringify(H.queue[id]))).filter(Boolean);
  for(const id of ids)await remove(ref(db,`publicInquiryQueue/${id}`));
  H.selection.clear();
  toast(t('inquiries.hub.bulkDeletedToast', { count: ids.length }),'',{label:t('inquiries.hub.undoBtn'),fn:async()=>{for(const c of copies){const{id:_,...d}=c;await set(ref(db,`publicInquiryQueue/${c.id}`),d);}toast(t('inquiries.hub.restoredToast'),'ok');}},8000);
}

/* ---------- drawer ---------- */
let lastFocus=null;
function openDrawer(id){
  H.drawerId=id;lastFocus=document.activeElement;
  renderDrawer();
  $('iqhDrawerScrim').classList.remove('hidden');
  $('iqhDrawer').classList.add('open');$('iqhDrawer').setAttribute('aria-hidden','false');
  document.body.classList.add('iq-no-scroll');
  $('iqhDrawer').querySelector('.iq-dr-close')?.focus();
}
function closeDrawer(){
  H.drawerId='';
  $('iqhDrawer').classList.remove('open');$('iqhDrawer').setAttribute('aria-hidden','true');
  $('iqhDrawerScrim').classList.add('hidden');
  document.body.classList.remove('iq-no-scroll');
  lastFocus?.focus?.();
}
function drawerNav(dir){
  const i=H.viewIds.indexOf(H.drawerId),n=i+dir;
  if(i===-1||n<0||n>=H.viewIds.length)return;
  H.drawerId=H.viewIds[n];renderDrawer();
}
function renderDrawer(){
  const r=H.queue[H.drawerId];if(!r){closeDrawer();return;}
  const idx=H.viewIds.indexOf(r.id),pos=idx>=0?`${idx+1} / ${H.viewIds.length}`:'—';
  const stKey = r.status || 'pending';
  const st=ST[stKey];
  const v={...r,...(r.verified||{})};
  const names=splitName(v.name);
  const gradeOpts=`<option value="">—</option>`+GRADE_ORDER.map(g=>`<option value="${esc(g)}"${v.grade===g?' selected':''}>${esc(g)}</option>`).join('')+(v.grade&&!GRADE_ORDER.includes(v.grade)?`<option value="${esc(v.grade)}" selected>${esc(v.grade)}</option>`:'');
  const centerOpts=H.centers.map(c=>`<option value="${esc(c.id)}"${H.centerMap[v.center]===c.id?' selected':''}>${esc(c.name)}</option>`).join('');
  const subjRow=SUBJ.map(d=>`<label class="iqh-subj-opt subj-chip ${d.cls}"><input type="checkbox" class="iqh-subj-cb" data-subj="${d.k}"${(v.subjects||[]).includes(d.k)?' checked':''}>${esc(t(d.i18n))}</label>`).join('');
  const kv=(k,val)=>`<dt>${esc(k)}</dt><dd>${val||'—'}</dd>`;
  const editable=stKey==='pending';
  const tel=digits(r.phone);
  const acts=[];
  if(appsOf(r).includes('whatsapp')&&tel) acts.push(`<a class="iqh-mini-act wa" href="https://wa.me/${esc(tel)}" target="_blank" rel="noopener">${esc(t('inquiries.hub.drOpenWhatsapp'))}</a>`);
  if(r.wechatId) acts.push(`<button type="button" class="iqh-mini-act wc" id="iqhCopyWx">${esc(t('inquiries.hub.drCopyWx'))}</button>`);
  if(tel) acts.push(`<a class="iqh-mini-act" href="tel:${esc(tel)}">${esc(t('inquiries.hub.drCall'))}</a>`);
  $('iqhDrawer').innerHTML=`
    <div class="iq-dr-head">
      <div class="iq-dr-toprow">
        <div class="iq-dr-badges"><span class="iqh-st ${st[1]}">${esc(qStatusLabel(stKey))}</span><span class="iq-center-pill" title="${esc(centerLabel(r.center))}">${esc(r.center||'—')}</span>${notifyTag(r)}</div>
        <div class="iq-dr-nav">
          <button type="button" id="iqhDrPrev"${idx<=0?' disabled':''}>‹</button><span class="iq-dr-pos">${pos}</span>
          <button type="button" id="iqhDrNext"${idx===-1||idx>=H.viewIds.length-1?' disabled':''}>›</button>
          <button type="button" class="iq-dr-close" id="iqhDrClose">×</button>
        </div>
      </div>
      <h3>${esc(r.name)}</h3>
      <div class="iq-dr-sub">${esc(t('inquiries.hub.drSubmittedLine', { date: fmtDateTime(r.createdAt), channel: r.channel||'direct', ref: r.id.slice(-6).toUpperCase() }))}</div>
    </div>
    <div class="iq-dr-body">
      ${editable?`
      <div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecVerifyEdit'))}</h4>
        <div class="iqh-form-grid">
          <div class="field full"><label>${esc(t('inquiries.hub.drFieldStudentName'))}</label><input id="iqhFName" type="text" value="${esc(v.name||'')}"></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldChineseName'))}</label><input id="iqhFNameCn" type="text" value="${esc(v.nameCn!==undefined?v.nameCn:names.nameCn)}"></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldPinyin'))}</label><input id="iqhFNameEn" type="text" value="${esc(v.namePinyin!==undefined?v.namePinyin:names.namePinyin)}"></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldBirthday'))}</label><input id="iqhFDob" type="date" value="${esc(v.birthday||'')}"></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldGrade'))}</label><select id="iqhFGrade">${gradeOpts}</select></div>
          <div class="field full"><label>${esc(t('inquiries.hub.drFieldSchool'))}</label><input id="iqhFSchool" type="text" list="iqhSchoolList" value="${esc(v.school||'')}"><datalist id="iqhSchoolList">${SCHOOLS.map(s=>`<option value="${esc(s)}">`).join('')}</datalist></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldPhone'))}</label><input id="iqhFPhone" type="tel" value="${esc(v.phone||'')}"></div>
          <div class="field"><label>${esc(t('inquiries.hub.drFieldDbCenter'))}</label><select id="iqhFCenter">${centerOpts||`<option value="">${esc(t('inquiries.hub.drNoCentersLoaded'))}</option>`}</select></div>
          <div class="field full"><label>${esc(t('inquiries.hub.drFieldSubjects'))}</label><div class="iqh-subj-row">${subjRow}</div></div>
          <div class="field full"><label>${esc(t('inquiries.hub.drFieldStaffNote'))}</label><textarea id="iqhFNotes" placeholder="${esc(t('inquiries.hub.drStaffNotePlaceholder'))}">${esc(v.notes||'')}</textarea></div>
        </div>
      </div>`:`
      <div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecDetails'))}</h4><dl class="iq-dr-kv">
        ${kv(t('inquiries.hub.drFieldBirthday'),esc(fmtDate(v.birthday)))}${kv(t('inquiries.hub.drFieldAge'),v.ageYears!==''&&v.ageYears!=null?esc(t('inquiries.ageYr', { age: v.ageYears })):'')}
        ${kv(t('inquiries.hub.drFieldGrade'),esc(v.grade))}${kv(t('inquiries.hub.drFieldSchool'),esc(v.school))}
        ${kv(t('inquiries.hub.drFieldSubjectsShort'),(v.subjects||[]).map(k=>{const d=SUBJ.find(x=>x.k===k);return d?`<span class="subj-chip ${d.cls}">${esc(t(d.i18n))}</span>`:'';}).join(' '))}
        ${kv(t('inquiries.hub.drFieldPhoneShort'),tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(v.phone)}</a>`:'')}
      </dl></div>`}
      <div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecContactAnswers'))}</h4><dl class="iq-dr-kv">
        ${kv(t('inquiries.hub.drFieldCenter'),esc(centerLabel(r.center)))}
        ${kv(t('inquiries.hub.drFieldPhoneShort'),tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(r.phone)}</a>`:'')}
        ${kv(t('inquiries.hub.drFieldApp'),appTags(r)||'—')}
        ${r.wechatId?kv(t('inquiries.hub.drFieldWechatId'),`<span class="iqh-wx-id">${esc(r.wechatId)}</span>`):''}
        ${kv(t('inquiries.hub.drFieldAfterAssessment'),r.discussion==='yes'?`<span class="iqh-f2f-tag">${esc(t('inquiries.hub.tagFaceToFace'))}</span>`:`<span class="iqh-call-tag">📞 ${esc(r.callbackTime||'')}</span>`)}
        ${kv(t('inquiries.hub.drFieldLanguages'),esc((r.languages||[]).map(k=>langLabel(k)).join(' · ')))}
        ${kv(t('inquiries.hub.drFieldHeardVia'),esc(srcLabel(r.source))+(r.sourceOther?' — '+esc(r.sourceOther):''))}
        ${kv(t('inquiries.hub.drFieldOtherCenter'),r.otherCenter==='yes'?esc(r.otherCenterName||t('inquiries.hub.drYes')):esc(t('inquiries.hub.drNo')))}
        ${kv(t('inquiries.hub.drFieldConsent'),r.consent?esc(t('inquiries.hub.drConsentGiven')):'—')}
      </dl>${acts.length?`<div class="iqh-contact-actions">${acts.join('')}</div>`:''}</div>
      <div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecManagerEmail'))}</h4>
        ${r.notifiedAt
          ? `<div class="iq-dr-sub">${esc(t('inquiries.hub.drEmailSentLine', { time: fmtDateTime(r.notifiedAt), count: String(r.notifiedTo||0), by: r.notifiedBy ? t('inquiries.hub.drEmailSentBy', { user: r.notifiedBy }) : '' }))}</div>`
          : r.notifyError
            ? `<div class="iq-dr-sub" style="color:#991b1b;">${esc(t('inquiries.hub.drEmailFailedLine', { error: r.notifyError }))}</div>`
            : `<div class="iq-dr-sub">${esc(t('inquiries.hub.drEmailNotYetLine'))}</div>`}
      </div>
      ${r.status==='verified'?`<div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecDbRecord'))}</h4>
        <span class="iqh-verified-link">${esc(t('inquiries.hub.drVerifiedByLine', { time: fmtDateTime(r.verifiedAt), user: r.verifiedBy||t('inquiries.hub.drStaffFallback') }))}</span>
        <div class="iq-dr-sub">${esc(r.centerName||'')} · ${esc(t('inquiries.hub.drStudentIdPrefix', { id: r.studentId||'' }))}</div></div>`:''}
      ${r.status==='rejected'?`<div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecRejected'))}</h4>
        <div class="iq-dr-sub">${esc(t('inquiries.hub.drRejectedByLine', { time: fmtDateTime(r.rejectedAt), user: r.rejectedBy||t('inquiries.hub.drStaffFallback') }))}${r.rejectReason?' · '+esc(r.rejectReason):''}</div></div>`:''}
      ${editable?`<div class="iq-dr-sec"><h4>${esc(t('inquiries.hub.drSecRejectInstead'))}</h4>
        <div class="iqh-reject-wrap"><textarea id="iqhRejectReason" placeholder="${esc(t('inquiries.hub.drRejectPlaceholder'))}"></textarea></div></div>`:''}
    </div>
    <div class="iq-dr-foot">
      ${editable?`<button type="button" id="iqhDrSave" class="btn iq-refresh-btn">${esc(t('inquiries.hub.drSaveEditsBtn'))}</button>
      <button type="button" id="iqhDrVerify" class="btn iq-save-btn">${esc(t('inquiries.hub.drVerifyAddBtn'))}</button>
      <button type="button" id="iqhDrReject" class="btn iq-discard-btn">${esc(t('inquiries.hub.drRejectBtn'))}</button>`:''}
      ${r.status==='rejected'?`<button type="button" id="iqhDrReopen" class="btn iq-save-btn">${esc(t('inquiries.hub.drReopenBtn'))}</button>`:''}
      ${r.status==='verified'&&r.studentId&&r.centerId===sessionStorage.getItem('selectedCenter')?`<a class="btn" href="student-form.html?id=${encodeURIComponent(r.studentId)}&returnUrl=inquiries.html">${esc(t('inquiries.hub.drStudentFormBtn'))}</a>`:''}
      <button type="button" id="iqhDrEmail" class="btn iq-refresh-btn">${esc(r.notifiedAt?t('inquiries.hub.drResendBtn'):t('inquiries.hub.drEmailBtn'))}</button>
      <button type="button" id="iqhDrCopy" class="btn iq-refresh-btn">${esc(t('inquiries.hub.drCopyBtn'))}</button>
      <button type="button" id="iqhDrDelete" class="btn iqh-danger-btn">🗑</button>
    </div>`;
  const d=$('iqhDrawer');
  d.querySelector('#iqhDrClose').onclick=closeDrawer;
  d.querySelector('#iqhDrPrev').onclick=()=>drawerNav(-1);
  d.querySelector('#iqhDrNext').onclick=()=>drawerNav(1);
  d.querySelector('#iqhCopyWx')?.addEventListener('click',()=>copyText(r.wechatId,t('inquiries.hub.drWxCopied')));
  d.querySelector('#iqhDrEmail').onclick=async()=>{
    const b=d.querySelector('#iqhDrEmail'); b.disabled=true; b.textContent=t('inquiries.hub.drSendingBtn');
    await sendInquiryEmail(r,{manual:true});
    b.disabled=false; b.textContent=t('inquiries.hub.drResendBtn');
  };
  d.querySelector('#iqhDrCopy').onclick=()=>copyText([
    r.name,
    `DOB: ${r.birthday||'—'} · Grade ${r.grade||'—'} · ${r.school||''}`,
    `Subjects: ${(r.subjects||[]).map(k=>subjLabel(k)).join(', ')}`,
    `Center: ${centerLabel(r.center)} · Phone: ${r.phone}`,
    appsText(r)?`App: ${appsText(r)}`:'',
    r.wechatId?`WeChat ID: ${r.wechatId}`:'',
    `Discussion: ${r.discussion==='yes'?'face-to-face':r.callbackTime}`,
    `Languages: ${(r.languages||[]).join(', ')}`,
    `Source: ${r.source}`,
    r.notes?`Notes: ${r.notes}`:''
  ].filter(Boolean).join('\n'));
  d.querySelector('#iqhDrDelete').onclick=()=>deleteOne(r.id);
  d.querySelector('#iqhDrReopen')?.addEventListener('click',()=>reopen(r.id));
  const readEdits=()=>{
    if(!editable)return{};
    const centerId=d.querySelector('#iqhFCenter')?.value||'';
    const centerKey=Object.keys(H.centerMap).find(k=>H.centerMap[k]===centerId)||r.center;
    return{
      name:d.querySelector('#iqhFName').value.trim(),
      nameCn:d.querySelector('#iqhFNameCn').value.trim(),
      namePinyin:d.querySelector('#iqhFNameEn').value.trim(),
      birthday:d.querySelector('#iqhFDob').value,
      grade:d.querySelector('#iqhFGrade').value,
      school:d.querySelector('#iqhFSchool').value.trim(),
      phone:d.querySelector('#iqhFPhone').value.trim(),
      center:centerKey,
      subjects:Array.from(d.querySelectorAll('.iqh-subj-cb:checked')).map(cb=>cb.dataset.subj),
      notes:d.querySelector('#iqhFNotes').value.trim()
    };
  };
  const markInvalid=()=>{
    const e=readEdits();let bad=false;
    [['#iqhFName',e.name],['#iqhFDob',e.birthday],['#iqhFGrade',e.grade],['#iqhFSchool',e.school],['#iqhFPhone',digits(e.phone)]].forEach(([sel,val])=>{
      const el=d.querySelector(sel);if(!el)return;el.classList.toggle('iqh-field-err',!val);if(!val)bad=true;});
    if(!e.subjects.length){toast(t('inquiries.hub.errChooseSubject'),'err');bad=true;}
    return bad;
  };
  d.querySelector('#iqhDrSave')?.addEventListener('click',async()=>{
    const e=readEdits();
    try{await update(ref(db,`publicInquiryQueue/${r.id}`),{...e,editedAt:new Date().toISOString(),editedBy:auth.currentUser?.email||''});toast(t('inquiries.hub.savedQueueToast'),'ok');}
    catch(err){toast(t('inquiries.hub.saveQueueFailedToast', { message: err.message }),'err');}
  });
  d.querySelector('#iqhDrVerify')?.addEventListener('click',async()=>{
    if(markInvalid()){toast(t('inquiries.hub.errCompleteHighlighted'),'err');return;}
    const e=readEdits();
    if(!H.centerMap[e.center]){toast(t('inquiries.hub.errPickDbCenter'),'err');return;}
    try{
      const res=await verifyOne({...r,...e},e,false);
      if(!res)return;
      closeDrawer();refreshReport();
      toast(t('inquiries.hub.verifiedAddedToast', { name: r.name }),'ok',{label:t('inquiries.hub.undoBtn'),fn:()=>undoVerify([res])},8000);
    }catch(err){toast('⚠ '+err.message,'err',null,5000);}
  });
  d.querySelector('#iqhDrReject')?.addEventListener('click',()=>rejectOne(r.id,d.querySelector('#iqhRejectReason')?.value.trim()||''));
}

/* ---------- share ---------- */
function buildLinks(){
  H.baseUrl=location.protocol==='file:'?'':location.origin+location.pathname.replace(/[^/]*$/,'')+'inquiry-form.html';
  H.qrUrl=H.baseUrl?H.baseUrl+'?src=qr':'';
  $('iqhPublicLink').value=H.qrUrl||t('inquiries.hub.publicLinkPlaceholder');
  $('iqhOpenLink').href=H.qrUrl||'#';
  $('iqhPosterUrl').textContent=H.baseUrl||'—';
  $('iqhShareNote').textContent=H.baseUrl?t('inquiries.hub.shareNoteLive'):t('inquiries.hub.shareNoteFile');
  const pc=document.querySelector('.iqh-poster-centers');
  if(pc) pc.textContent=CENTERS.map(c=>c.en).join(' · ');
  updateChannelLink();
}
function updateChannelLink(){
  const ch=$('iqhChannel').value||'qr';
  $('iqhChannelLink').value=H.baseUrl?`${H.baseUrl}?src=${ch}`:'';
}
async function ensureQrLib(){for(let i=0;i<60;i++){if(window.QRCode)return true;await new Promise(r=>setTimeout(r,60));}return false;}
let qrRendered=false;
async function ensureQr(){
  if(qrRendered||!H.qrUrl)return;
  const box=$('iqhQrBox');box.innerHTML='';
  if(await ensureQrLib()){
    new window.QRCode(box,{text:H.qrUrl,width:206,height:206,correctLevel:window.QRCode.CorrectLevel.H,colorDark:'#1d3557',colorLight:'#ffffff'});
    qrRendered=true;
  }else{
    const img=document.createElement('img');img.alt='QR';img.width=206;img.height=206;
    img.src=`https://api.qrserver.com/v1/create-qr-code/?size=412x412&color=1d3557&data=${encodeURIComponent(H.qrUrl)}`;
    box.appendChild(img);
  }
}
async function downloadQr(){
  if(!H.qrUrl){toast(t('inquiries.hub.qrNoUrlToast'),'err');return;}
  if(!(await ensureQrLib())){toast(t('inquiries.hub.qrNoLibToast'),'err');return;}
  const tmp=document.createElement('div');tmp.style.cssText='position:fixed;left:-9999px;top:0';document.body.appendChild(tmp);
  new window.QRCode(tmp,{text:H.qrUrl,width:1024,height:1024,correctLevel:window.QRCode.CorrectLevel.H,colorDark:'#1d3557',colorLight:'#ffffff'});
  await new Promise(r=>setTimeout(r,220));
  const cv=tmp.querySelector('canvas'),img=tmp.querySelector('img');
  const url=cv?cv.toDataURL('image/png'):(img?img.src:'');tmp.remove();
  if(!url){toast(t('inquiries.hub.qrRenderFailToast'),'err');return;}
  const a=document.createElement('a');a.href=url;a.download='kumon-inquiry-qr.png';a.click();
  toast(t('inquiries.hub.qrDownloadedToast'),'ok');
}
async function ensurePosterLogo(){
  const inner=document.querySelector('.iqh-poster-inner');
  if(!inner||inner.querySelector('.iqh-poster-logo'))return;
  const url=await resolveLogoUrl();
  if(!url)return;
  const img=document.createElement('img');
  img.className='iqh-poster-logo'; img.alt='Kumon'; img.src=url;
  img.style.cssText='height:64px;width:auto;max-width:280px;object-fit:contain;margin:0 auto .5rem;display:block';
  inner.insertBefore(img, inner.firstChild);
  const b=inner.querySelector('.iqh-poster-brand');
  if(b&&LOGO_HIDE_WORDMARK)b.style.display='none';
  await new Promise(r=>{ if(img.complete)r(); else { img.onload=r; img.onerror=r; } });
}
async function printPoster(){
  if(!H.qrUrl){toast(t('inquiries.hub.qrNoUrlToast'),'err');return;}
  await ensurePosterLogo();
  const box=$('iqhPosterQr');
  if(!box.childElementCount){
    if(await ensureQrLib()){new window.QRCode(box,{text:H.qrUrl,width:380,height:380,correctLevel:window.QRCode.CorrectLevel.H,colorDark:'#1d3557',colorLight:'#ffffff'});await new Promise(r=>setTimeout(r,180));}
    else{const img=document.createElement('img');img.width=380;img.height=380;img.src=`https://api.qrserver.com/v1/create-qr-code/?size=760x760&color=1d3557&data=${encodeURIComponent(H.qrUrl)}`;box.appendChild(img);await new Promise(r=>setTimeout(r,400));}
  }
  await new Promise(r=>setTimeout(r,120));
  document.body.classList.add('iqh-print-poster');
  setTimeout(()=>window.print(),160);
}
function last14(){const out=[];for(let i=13;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);out.push(dkey(d));}return out;}
function renderShareStats(){
  const totals=H.stats.totals||{};
  const scans=totals.scans||0,visits=totals.visits||0,starts=totals.starts||0,subs=totals.submissions||Object.keys(H.queue).length;
  $('iqhStScans').textContent=scans;$('iqhStVisits').textContent=visits;$('iqhStStarts').textContent=starts;$('iqhStSubs').textContent=subs;
  const basis=scans||visits;
  $('iqhStConv').textContent=(basis?Math.round(subs/basis*100):0)+'%';
  $('iqhStPending').textContent=Object.values(H.queue).filter(r=>r.status==='pending').length;
}
function sbar(label,n,max,color){
  return `<div class="iq-sbar-row"><span class="subj-chip" style="min-width:110px;justify-content:center;background:#f8fafc;color:var(--text);border-color:var(--border)">${esc(label)}</span><span class="iq-sbar-track"><span class="iq-sbar-fill" style="width:${max?Math.round(n/max*100):0}%;background:${color};display:block"></span></span><span class="iq-sbar-n">${n}</span></div>`;
}
function renderShareCharts(){
  const totals=H.stats.totals||{},daily=H.stats.daily||{};
  const days=last14();
  const data=days.map(k=>({k,v:(daily[k]||{}).visits||0,s:(daily[k]||{}).submissions||0}));
  const max=Math.max(1,...data.map(d=>d.v));
  $('iqhTrendEmpty').classList.toggle('hidden',data.some(d=>d.v||d.s));
  $('iqhTrend').innerHTML=data.map(d=>{
    const segH=n=>n>0?Math.max(3,Math.round(n/max*110)):0;
    const stack=(d.v||d.s)?`${d.s?`<span class="seg s-green" style="height:${segH(d.s)}px"></span>`:''}${d.v?`<span class="seg iqh-s-blue" style="height:${segH(d.v)}px"></span>`:''}`:'<span class="seg s-zero" style="height:2px"></span>';
    const label=`${+d.k.slice(8)}/${+d.k.slice(5,7)}`;
    return `<button type="button" class="iq-bar-col iqh-bar-col" title="${esc(t('inquiries.hub.shareDayTooltip', { date: d.k, visits: d.v, subs: d.s }))}"><span class="iq-bar-total">${d.v||'·'}</span><span class="iq-bar-stack">${stack}</span><span class="iq-bar-month">${label}</span></button>`;
  }).join('');
  const scans=totals.scans||0,visits=totals.visits||0,starts=totals.starts||0,subs=totals.submissions||Object.keys(H.queue).length;
  const fmax=Math.max(1,scans,visits);
  $('iqhFunnel').innerHTML=[[t('inquiries.hub.funnelQrScans'),scans,'#457b9d'],[t('inquiries.hub.funnelVisits'),visits,'#0284c7'],[t('inquiries.hub.funnelStarted'),starts,'#d97706'],[t('inquiries.hub.funnelSubmitted'),subs,'#059669']].map(([l,n,c])=>sbar(l,n,fmax,c)).join('');
  const rows=Object.values(H.queue);
  const srcCount={};rows.forEach(r=>{srcCount[r.source||'other']=(srcCount[r.source||'other']||0)+1;});
  const srcArr=Object.entries(srcCount).sort((a,b)=>b[1]-a[1]).slice(0,8);
  const smax=Math.max(1,...srcArr.map(x=>x[1]));
  $('iqhSources').innerHTML=srcArr.length?srcArr.map(([k,n],i)=>sbar(srcLabel(k),n,smax,SRC_COLORS[i%SRC_COLORS.length])).join(''):`<p class="hint">${esc(t('inquiries.hub.noSubmissionsYetPeriod'))}</p>`;
  const cCounts=CENTERS.map(c=>({c,n:rows.filter(r=>r.center===c.id).length}));
  const cmax=Math.max(1,...cCounts.map(x=>x.n));
  $('iqhCenters').innerHTML=cCounts.map(({c,n})=>sbar(centerShort(c.id),n,cmax,c.color)).join('')
    + [['WhatsApp',rows.filter(r=>appsOf(r).includes('whatsapp')).length,'#087f5b'],['WeChat',rows.filter(r=>appsOf(r).includes('wechat')).length,'#2f9e44']]
      .map(([l,n,c])=>sbar(l,n,Math.max(1,rows.length),c)).join('');
  $('iqhLangs').innerHTML=LANGS.map(d=>{const n=rows.filter(r=>(r.languages||[]).includes(d.k)).length;return `<span class="iqh-lang-chip">${esc(t(d.i18n))} <b>${n}</b></span>`;}).join('');
}
function renderShare(){buildLinks();renderShareStats();renderShareCharts();ensureNotifyPanel();ensureLogoPanel();}

/* ---------- export ---------- */
function exportQueue(){
  const rows=queueRows();
  if(!rows.length){toast(t('inquiries.hub.exportEmptyToast'),'err');return;}
  const cell=v=>{const s=String(v??'');return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;};
  const head=['Received','Name','DOB','Age','Grade','School','Subjects','Center','Phone','Contact app','WeChat ID','Face-to-face','Callback','Languages','Source','Other center','Status','Managers emailed','Notes','Ref'];
  const lines=[head.join(',')];
  rows.forEach(r=>lines.push([r.createdDate||String(r.createdAt).slice(0,10),r.name,r.birthday,r.ageYears,r.grade,r.school,
    (r.subjects||[]).map(k=>(SUBJ.find(x=>x.k===k)||{}).label).join('; '),centerLabel(r.center),r.phone,
    appsText(r),r.wechatId||'',
    r.discussion==='yes'?'Yes':'No',r.callbackTime,(r.languages||[]).join('; '),
    r.source==='other'?(r.sourceOther||'Other'):(SRC[r.source]||['',''])[1],
    r.otherCenter==='yes'?(r.otherCenterName||'Yes'):'No',ST[r.status||'pending'][0],
    r.notifiedAt?fmtDateTime(r.notifiedAt):'',r.notes,r.id].map(cell).join(',')));
  const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8;'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`Public_Inquiries_${todayIso()}.csv`;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  toast(t('inquiries.hub.exportCsvToast', { count: rows.length }),'ok');
}

/* ---------- init ---------- */
let hubStarted=false;
onAuthStateChanged(auth,async user=>{
  if(!user||hubStarted)return; hubStarted=true;
  ensureFavicon();
  await loadCenters();
  fillCenterFilter();
  subscribe();
  subscribeEmailLogo();
  buildLinks();renderShare();renderQueue();renderBadge();
  ensureNotifyPanel();ensureLogoPanel();
  syncConn();runChecks();
  const hash=location.hash.replace('#','');
  if(hash==='verify'||hash==='share')setTab(hash);
  $$('.iqh-tab').forEach(b=>b.onclick=()=>setTab(b.dataset.tab));
  $('iqhGoShare').onclick=()=>setTab('share');
  $('iqhStPendingCard').onclick=()=>setTab('verify');
  $('iqhStPendingCard').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setTab('verify');}});
  $('iqhSearch').addEventListener('input',debounce(()=>{H.filters.q=$('iqhSearch').value;renderQueue();},150));
  $('iqhCenter').addEventListener('change',()=>{H.filters.center=$('iqhCenter').value;renderQueue();});
  $('iqhSort').addEventListener('change',()=>{H.filters.sort=$('iqhSort').value;renderQueue();});
  $('iqhExportQueue').onclick=exportQueue;
  $('iqhQueueList').addEventListener('click',e=>{
    const open=e.target.closest('[data-open]');if(open){openDrawer(open.dataset.open);return;}
    const ver=e.target.closest('[data-verify]');if(ver){quickVerify(ver.dataset.verify);return;}
    const rej=e.target.closest('[data-reject]');if(rej){rejectOne(rej.dataset.reject);return;}
    const reo=e.target.closest('[data-reopen]');if(reo){reopen(reo.dataset.reopen);return;}
    const del=e.target.closest('[data-del]');if(del){deleteOne(del.dataset.del);return;}
  });
  $('iqhQueueList').addEventListener('change',e=>{
    if(!e.target.classList.contains('iqh-sel'))return;
    const id=e.target.dataset.id;
    e.target.checked?H.selection.add(id):H.selection.delete(id);
    renderQueue();
  });
  $('iqhBulkVerify').onclick=bulkVerify;
  $('iqhBulkReject').onclick=bulkReject;
  $('iqhBulkDelete').onclick=bulkDelete;
  $('iqhBulkClear').onclick=()=>{H.selection.clear();renderQueue();};
  $('iqhDrawerScrim').onclick=closeDrawer;
  $('iqhCopyLink').onclick=()=>{if($('iqhPublicLink').value)copyText($('iqhPublicLink').value);};
  $('iqhCopyChannel').onclick=()=>{if($('iqhChannelLink').value)copyText($('iqhChannelLink').value);};
  $('iqhChannel').addEventListener('change',updateChannelLink);
  $('iqhQrPng').onclick=downloadQr;
  $('iqhQrPoster').onclick=printPoster;
  addEventListener('afterprint',()=>document.body.classList.remove('iqh-print-poster'));
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') processNotifications(); });
  addEventListener('online',()=>processNotifications());
  document.addEventListener('keydown',e=>{
    const typing=['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName);
    if(e.key==='Escape'&&H.drawerId){closeDrawer();return;}
    if(H.drawerId&&!typing){
      if(e.key==='ArrowLeft'){e.preventDefault();drawerNav(-1);}
      if(e.key==='ArrowRight'){e.preventDefault();drawerNav(1);}
    }
  });
});