/* 🕵️🔗 INQUIRIES HUB — Verify + Share tabs for inquiries.html.
   Centers: MK / PT (Taipa) + C (Macau peninsula). Contact app (WhatsApp /
   WeChat + optional WeChat ID) is captured on the public form and carried
   through the queue, drawer, CSV export and the student's inquiry note. */
import { auth, db } from './auth.js';
import { ref, get, set, push, update, remove, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInAnonymously, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const LOGO_HIDE_WORDMARK = true;
const LOGO_CANDIDATES = [
  'kumonlogo.png','resources/kumonlogo.png','assets/kumonlogo.png','images/kumonlogo.png',
  'img/kumonlogo.png','kumonLogo.png','resources/kumonLogo.png','resources/kumonlogo.PNG'
];
let logoUrlCache = null;
function resolveLogoUrl() {
  if (logoUrlCache !== null) return Promise.resolve(logoUrlCache);
  return new Promise(resolve => {
    let i = 0;
    const tryNext = () => {
      if (i >= LOGO_CANDIDATES.length) { logoUrlCache = ''; return resolve(''); }
      const url = LOGO_CANDIDATES[i++];
      const probe = new Image();
      probe.onload = () => { logoUrlCache = url; resolve(url); };
      probe.onerror = tryNext;
      probe.src = url;
    };
    tryNext();
  });
}

const CENTERS = [
  { id:'MK', group:'taipa', en:'Kumon Mei Keng', zh:'公文式氹仔美景', color:'#457b9d', aliases:['mei keng','meikeng','美景'] },
  { id:'PT', group:'taipa', en:'Kumon Pac Tat',  zh:'公文式氹仔百達', color:'#ec4899', aliases:['pac tat','paktat','百達','北立'] },
  { id:'C',  group:'macau', en:'Kumon Champs',   zh:'公文式卓思',    color:'#059669', aliases:['champs','卓思'] }
];
const centerDef = code => CENTERS.find(c => c.id === code) || null;
const centerShort = code => { const c = centerDef(code); return c ? `${c.id} · ${c.en.replace('Kumon ','')}` : (code || '—'); };
const centerLabel = code => { const c = centerDef(code); return c ? `${c.en} ${c.zh}` : (code || '—'); };

/* 💬 contact apps */
const APPS = {
  whatsapp:{ label:'WhatsApp', cls:'wa', icon:'💬' },
  wechat:{ label:'WeChat 微信', cls:'wc', icon:'🟢' }
};
const appsOf = r => Array.isArray(r?.contactApps) ? r.contactApps.filter(k => APPS[k]) : [];
const appsText = r => appsOf(r).map(k => APPS[k].label).join(' · ');

const RULES_JSON = `{
  "rules": {
    ".read": false,
    ".write": false,

    "users": {
      ".read": "auth != null",
      "$uid": { ".write": "auth != null && (auth.uid === $uid || auth.token.email != null)" }
    },
    "employees": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.email != null"
    },
    "centers": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.email != null",
      "$cid": {
        "students": { ".indexOn": ["studentNumber", "namePinyin", "overallStatus"] },
        "inquiryNotes": {
          ".read": "auth != null",
          ".write": "auth != null && auth.token.email != null"
        }
      }
    },
    "ashrEvents": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.email != null",
      "$event": { "families": { "$family": { ".write": "auth != null" } } }
    },
    "publicAshrLinks": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.email != null"
    },
    "publicFamilyLinks": {
      ".read": "auth != null",
      ".write": "auth != null"
    },

    "publicInquiryQueue": {
      ".read": "auth != null && auth.token.email != null",
      ".indexOn": ["status", "createdDate", "center"],
      "$id": {
        ".write": "(auth != null && auth.token.email != null) || (auth != null && !data.exists() && newData.exists())",
        ".validate": "newData.hasChildren(['name','birthday','phone','center','createdAt','status'])",
        "name": { ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 120" },
        "birthday": { ".validate": "newData.isString() && newData.val().length <= 10" },
        "phone": { ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 40" },
        "center": { ".validate": "newData.isString() && newData.val().length <= 8" },
        "createdAt": { ".validate": "newData.isString() && newData.val().length <= 40" },
        "status": { ".validate": "newData.val() === 'pending' || newData.val() === 'verified' || newData.val() === 'rejected'" },
        "consent": { ".validate": "newData.isBoolean()" }
      }
    },
    "publicInquiryStats": {
      ".read": "auth != null && auth.token.email != null",
      ".write": "auth != null",
      "totals": { "$key": { ".validate": "newData.isNumber() && newData.val() >= 0" } },
      "daily": { "$day": { "$key": { ".validate": "newData.isNumber() && newData.val() >= 0" } } },
      "channels": { "$key": { ".validate": "newData.isNumber() && newData.val() >= 0" } },
      "health": { "$uid": { ".validate": "newData.isNumber()" } }
    },

    "$other": {
      ".read": "auth != null",
      ".write": "auth != null && auth.token.email != null"
    }
  }
}`;

const PUBLIC_NODES = `"publicInquiryQueue": {
  ".read": "auth != null && auth.token.email != null",
  ".indexOn": ["status", "createdDate", "center"],
  "$id": {
    ".write": "(auth != null && auth.token.email != null) || (auth != null && !data.exists() && newData.exists())",
    ".validate": "newData.hasChildren(['name','birthday','phone','center','createdAt','status'])"
  }
},
"publicInquiryStats": {
  ".read": "auth != null && auth.token.email != null",
  ".write": "auth != null"
}`;

const $ = id => document.getElementById(id);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2,'0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const todayIso = () => dkey(new Date());
const digits = s => String(s || '').replace(/\D/g,'');
const debounce = (fn,ms) => { let t; return (...a)=>{clearTimeout(t);t=setTimeout(()=>fn(...a),ms);}; };
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtDate = iso => { const p=String(iso||'').slice(0,10).split('-'); return p.length===3?`${+p[2]}-${MONTHS[+p[1]-1]||p[1]}-${p[0]}`:String(iso||''); };
const fmtDateTime = iso => { if(!iso)return''; const d=new Date(iso); return isNaN(d)?String(iso):`${fmtDate(dkey(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const isDenied = e => /permission_denied|permission denied/i.test(String(e?.code || e?.message || ''));

const GRADE_ORDER = ['K0','K1','K2','K3','1','2','3','4','5','6','7','8','9','10','11','12','13','Over F6'];
const SCHOOLS = ['聯國 SON','培華 PUI WA','培道幼稚園 POOI TO','婦聯小白兔托兒所 Creche','氹仔坊衆學校 FONG CHONG','澳大附小 ASUM','澳門培正 Pui Ching Macau','培正路環校部 Pui Ching Middle School-Coloane','濠江英才幼稚園 HKP','澳門三育 SAMYUK-英','澳門三育 SAMYUK-中','聖公會中學 MAC','澳門國際學校 TIS','澳門葡文學校 EPM','庇道學校 BRITO','氹仔中葡學校 LUSO-TAIPA','聖保祿學校 Escola São Paulo','澳門粵華-英文 YUET WA','澳門粵華-中文 YUET WA','鮑思高 DON BOSCO','二龍喉公立學校 Escola Oficial','聖羅撒女子-英文 Santa Rosa','聖羅撒女子-中文 Santa Rosa','嘉諾撒聖心 Sacred Heart','澳門浸信中學 MBC','濠江中學 Hou Kong','教業中學 KAO YIP','鏡平學校 Keang Peng','澳門嶺南中學 Ling Nam','化地瑪聖母女子學校 Fatima','東南學校 Tong Nam',"勞工子弟學校 The Workers'",'澳門慈幼中學 IS','聖公會蔡高中學 Sheng Kung Hui'];
const SUBJ = [
  { k:'math', cls:'math', label:'Math', db:'Math' },
  { k:'english', cls:'erp', label:'English', db:'English ERP' },
  { k:'chinese', cls:'chi', label:'Chinese', db:'Chinese (Trad)' }
];
const LANGS = [{k:'mandarin',l:'Mandarin 普通話'},{k:'english',l:'English 英語'},{k:'cantonese',l:'Cantonese 粵語'}];
const SRC = { facebook:['📘','Facebook'], instagram:['📸','Instagram'], tv:['📺','TV'], youtube:['▶️','YouTube'], newspaper:['📰','Newspaper'], magazine:['📖','Magazine'], friend:['🧑‍🤝‍🧑','Friend referral'], whatsapp:['💬','WhatsApp'], booth:['🏫','School / Booth'], other:['✨','Other'] };
const SRC_COLORS = ['#457b9d','#059669','#d97706','#8b5cf6','#ec4899','#0284c7','#14b8a6','#64748b','#f59e0b','#ef4444'];
const ST = { pending:['Awaiting','pending'], verified:['Verified','verified'], rejected:['Rejected','rejected'] };

const H = {
  queue:{}, stats:{ totals:{}, daily:{}, channels:{} }, centers:[], centerMap:{},
  filters:{ q:'', status:'pending', center:'all', sort:'new' },
  selection:new Set(), viewIds:[], drawerId:'', tab:'report',
  prevPending:null, studentsCache:{}, unsubs:[], qrUrl:'', baseUrl:'',
  readOk:null, publicWrite:null, probing:false, connOpen:false
};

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
function confirmBox(title,msg,{ok='Confirm',danger=false}={}){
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
  toast(msg||'📋 Copied to clipboard.','ok');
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

  /* 💬 contact app badges + quick actions */
  .iqh-app-tag{display:inline-flex;align-items:center;gap:.25rem;border-radius:6px;padding:.06rem .45rem;
    font-size:.68rem;font-weight:800;border:1px solid transparent;white-space:nowrap}
  .iqh-app-tag.wa{background:#dcf7ee;color:#065f46;border-color:#a7f3d0}
  .iqh-app-tag.wc{background:#e9f7e6;color:#256d33;border-color:#bb e0c0;border-color:#bbe0c0}
  .iqh-wx-id{display:inline-block;background:#f6fbf7;border:1px dashed #bbe0c0;color:#256d33;
    border-radius:6px;padding:.02rem .45rem;font-size:.7rem;font-weight:800;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .iqh-contact-actions{display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.55rem}
  .iqh-mini-act{display:inline-flex;align-items:center;gap:.3rem;font:inherit;font-size:.74rem;font-weight:700;
    border-radius:999px;padding:.3rem .75rem;cursor:pointer;text-decoration:none;border:1px solid var(--border);
    background:#fff;color:var(--primary-mid);transition:filter .15s,transform .15s}
  .iqh-mini-act:hover{transform:translateY(-1px);filter:brightness(1.04)}
  .iqh-mini-act.wa{background:#dcf7ee;border-color:#a7f3d0;color:#065f46}
  .iqh-mini-act.wc{background:#e9f7e6;border-color:#bbe0c0;color:#256d33}`;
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
      <span class="iqh-conn-t">Public form connection</span>
      <span class="iqh-conn-s">Testing…</span>
      <span class="iqh-conn-actions">
        <button type="button" class="btn iq-refresh-btn iqh-conn-retest">↻ Re-test</button>
        <button type="button" class="btn iq-discard-btn iqh-conn-toggle">Rules</button>
      </span>
    </div>
    <div class="iqh-conn-checks"></div>
    <div class="iqh-conn-body">
      <ol class="iqh-conn-steps">
        <li>Open <a href="https://console.firebase.google.com/project/kumondb-f4377/database/kumondb-f4377-default-rtdb/rules" target="_blank" rel="noopener">Firebase console → Realtime Database → Rules</a>.</li>
        <li>Paste the full ruleset below (it keeps every existing page working and adds the two public nodes), then press Publish.</li>
        <li>Make sure Authentication → Sign-in method → Anonymous is enabled.</li>
        <li>Come back here and press Re-test. Parents' saved inquiries send themselves automatically.</li>
      </ol>
      <div class="iqh-conn-tabs">
        <button type="button" class="iqh-conn-tab active" data-rules="full">Full ruleset</button>
        <button type="button" class="iqh-conn-tab" data-rules="nodes">Just the two new nodes</button>
      </div>
      <pre class="iqh-conn-pre"></pre>
      <button type="button" class="btn iq-save-btn iqh-conn-copy">📋 Copy rules</button>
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
  el.querySelector('.iqh-conn-copy').onclick=()=>copyText(pre.textContent,'📋 Rules copied — paste them into the Firebase console.');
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
    const t=el.querySelector('.iqh-conn-t'), s=el.querySelector('.iqh-conn-s');
    t.textContent = good?'Public form is connected':bad?'Action needed — parents cannot save inquiries':'Public form connection';
    s.textContent = good?'Anonymous submissions and QR statistics are being written normally.'
      : bad?'The database rules are missing the public inquiry nodes. Deploy the rules below — nothing else on your site changes.'
      : 'Testing anonymous write access…';
    el.querySelector('.iqh-conn-toggle').textContent = (H.connOpen||bad)?'Hide rules':'Rules';
    const checks=el.querySelector('.iqh-conn-checks');
    const chip=(label,state)=>`<span class="iqh-chk ${state===true?'ok':state===false?'bad':''}">${state===true?'✓':state===false?'✕':'…'} ${esc(label)}</span>`;
    checks.innerHTML = chip('Staff read queue',H.readOk)+chip('Public write (anonymous)',H.publicWrite)+chip('QR statistics readable',H.readOk);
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
  if(manual) toast(H.readOk&&H.publicWrite?'✓ Connected — the public form can save inquiries.':'⚠ Still blocked — publish the rules, then re-test.',H.readOk&&H.publicWrite?'ok':'err',5000);
}

/* ---------- tabs ---------- */
function setTab(tab){
  H.tab=tab;
  $$('.iqh-tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  $('iqPanelReport').classList.toggle('active',tab==='report');
  $('iqPanelVerify').classList.toggle('active',tab==='verify');
  $('iqPanelShare').classList.toggle('active',tab==='share');
  if(tab==='verify'){$('iqhBadge').classList.remove('pulse');renderQueue();}
  if(tab==='share'){renderShare();ensureQr();}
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
      toast('📨 New public inquiry received — check the Verify tab.','ok');
      $('iqhBadge').classList.add('pulse');
    }
    H.prevPending=pending;
    renderBadge();renderQueue();renderShareStats();syncConn();
  },err=>{console.warn('[hub] queue read:',err?.code||err?.message);H.readOk=false;syncConn();$('iqhQueueError').classList.remove('hidden');}));
  H.unsubs.push(onValue(ref(db,'publicInquiryStats'),snap=>{H.stats=snap.val()||{totals:{},daily:{},channels:{}};renderShareStats();renderShareCharts();},()=>{}));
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
  sel.innerHTML=`<option value="all">All</option>`+CENTERS.map(c=>`<option value="${c.id}">${esc(centerShort(c.id))}</option>`).join('');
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
  if(q)rows=rows.filter(r=>[r.name,r.phone,r.school,r.source,r.otherCenterName,r.wechatId,appsText(r),centerLabel(r.center),(SRC[r.source]||[])[1]].join(' ').toLowerCase().includes(q));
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
function renderQueue(){
  const all=Object.values(H.queue);
  $('iqhQPending').textContent=all.filter(r=>r.status==='pending').length;
  $('iqhQVerified').textContent=all.filter(r=>r.status==='verified').length;
  $('iqhQRejected').textContent=all.filter(r=>r.status==='rejected').length;
  $('iqhQTotal').textContent=all.length;
  $('iqhStatusChips').innerHTML=[['pending','Awaiting'],['verified','Verified'],['rejected','Rejected'],['all','All']].map(([k,l])=>{
    const n=k==='all'?all.length:all.filter(r=>(r.status||'pending')===k).length;
    return `<button type="button" class="tab-btn${H.filters.status===k?' active':''}" data-qf="${k}">${l}<span class="iq-chip-n">${n}</span></button>`;
  }).join('');
  $$('#iqhStatusChips [data-qf]').forEach(b=>b.onclick=()=>{H.filters.status=b.dataset.qf;renderQueue();});
  const rows=queueRows();
  H.viewIds=rows.map(r=>r.id);
  H.selection=new Set([...H.selection].filter(id=>H.viewIds.includes(id)));
  $('iqhShowing').textContent=`Showing ${rows.length} of ${all.length} submissions`;
  $('iqhQueueEmpty').classList.toggle('hidden',rows.length>0);
  $('iqhEmptyTitle').textContent=all.length?'No submissions match the current filters':'No submissions yet';
  $('iqhQueueList').innerHTML=rows.map(r=>{
    const st=ST[r.status||'pending'];
    const subs=(r.subjects||[]).map(k=>{const d=SUBJ.find(x=>x.k===k);return d?`<span class="subj-chip ${d.cls}">${d.label}</span>`:'';}).join('');
    const src=SRC[r.source]||['',''];
    const disc=r.discussion==='yes'?'<span class="iqh-f2f-tag">🤝 Face-to-face</span>':`<span class="iqh-call-tag">📞 ${esc(r.callbackTime||'call')}</span>`;
    const tel=digits(r.phone);
    const canVerify=(r.status||'pending')==='pending';
    return `<div class="iqh-card st-${st[1]}" data-id="${esc(r.id)}">
      <div class="iqh-card-top">
        <input type="checkbox" class="iqh-sel" data-id="${esc(r.id)}"${H.selection.has(r.id)?' checked':''}>
        <div>
          <span class="iqh-card-name" data-open="${esc(r.id)}">${esc(r.name)}</span>
          <div class="iqh-card-sub">${r.ageYears!==''&&r.ageYears!=null?esc(r.ageYears+' yr')+' · ':''}${esc(r.grade||'')} · ${esc(r.school||'')}</div>
        </div>
        <span class="iqh-card-status"><span class="iqh-st ${st[1]}">${st[0]}</span></span>
      </div>
      <div class="iqh-card-meta">${subs}<span class="iq-center-pill" title="${esc(centerLabel(r.center))}">${esc(r.center||'—')}</span>${tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(r.phone)}</a>`:''}</div>
      ${appsOf(r).length||r.wechatId?`<div class="iqh-card-line">${appTags(r)}${r.wechatId?`<span class="iqh-wx-id">ID ${esc(r.wechatId)}</span>`:''}</div>`:''}
      <div class="iqh-card-line">${disc}<span class="iqh-src-tag">${src[0]} ${esc(r.source==='other'?(r.sourceOther||'Other'):src[1])}</span><span>${esc(fmtDateTime(r.createdAt))}</span></div>
      ${r.status==='verified'&&r.studentId?`<div class="iqh-card-line"><span class="iqh-verified-link">✓ In database · ${esc(r.centerName||r.centerId||'')}</span></div>`:''}
      ${r.status==='rejected'&&r.rejectReason?`<div class="iqh-card-line"><b>Reason:</b> ${esc(r.rejectReason)}</div>`:''}
      <div class="iqh-card-actions">
        <button type="button" class="iqh-btn-sm ghost" data-open="${esc(r.id)}">👁 Review</button>
        ${canVerify?`<button type="button" class="iqh-btn-sm ok" data-verify="${esc(r.id)}">✓ Verify</button>
        <button type="button" class="iqh-btn-sm warn" data-reject="${esc(r.id)}">✕ Reject</button>`:''}
        ${r.status==='rejected'?`<button type="button" class="iqh-btn-sm ghost" data-reopen="${esc(r.id)}">↩ Reopen</button>`:''}
        <button type="button" class="iqh-btn-sm danger" data-del="${esc(r.id)}">🗑</button>
      </div>
    </div>`;
  }).join('');
  const sel=H.selection.size;
  $('iqhBulkBar').classList.toggle('hidden',!sel);
  $('iqhBulkCount').textContent=`${sel} selected`;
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
  if(!cid)throw new Error(`No database center matches "${code}" (${centerLabel(code)}). Open Review and pick a center.`);
  const v={...r,...edits};
  if(!v.name||!v.birthday||!v.grade||!v.school||!digits(v.phone)||!(v.subjects||[]).length)
    throw new Error('Missing name, birthday, grade, school, phone or subjects — open Review to complete.');
  if(!skipDup){
    const list=await centerStudents(cid);
    const nm=(v.name||'').toLowerCase(),ph=digits(v.phone);
    const dup=list.find(s=>(s.nameCn||'').toLowerCase()===nm||(s.namePinyin||'').toLowerCase()===nm||(v.birthday&&s.birthday===v.birthday)||(ph&&digits(s.phone?.mom)===ph));
    if(dup){
      const ok=await confirmBox('⚠️ Similar student exists',
        `${dup.nameCn||dup.namePinyin} (${dup.studentNumber||dup.id}) already exists in this center with a matching name, birthday or phone. Add this inquiry as a new student anyway?`,
        {ok:'Add anyway',danger:true});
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
  refreshReport();toast('↩ Verification undone — students removed, back in the queue.','ok');
}
async function quickVerify(id){
  const r=H.queue[id];if(!r)return;
  try{
    const res=await verifyOne(r);
    if(!res)return;
    refreshReport();
    toast(`✓ ${r.name} added to the database — now in the Report tab.`,'ok',{label:'Undo',fn:()=>undoVerify([res])},8000);
  }catch(err){toast('⚠ '+err.message,'err',null,5000);openDrawer(id);}
}
async function bulkVerify(){
  const ids=[...H.selection].filter(id=>H.queue[id]?.status==='pending');
  if(!ids.length)return;
  const ok=await confirmBox('✓ Verify selected',`Add ${ids.length} inquiry(ies) to the database as pending students? Each goes to the center the parent chose.`,{ok:'Verify all'});
  if(!ok)return;
  const results=[];let failed=0;
  for(const id of ids){
    try{const res=await verifyOne(H.queue[id],{},true);if(res)results.push(res);}catch(err){console.error(err);failed++;}
  }
  H.selection.clear();refreshReport();
  toast(`✓ Verified ${results.length}${failed?` · ${failed} skipped (open Review to fix)`:''}.`,'ok',results.length?{label:'Undo',fn:()=>undoVerify(results)}:null,8000);
}
async function rejectOne(id,reason=''){
  const r=H.queue[id];if(!r)return;
  const prev=r.status||'pending';
  await update(ref(db,`publicInquiryQueue/${id}`),{status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:auth.currentUser?.email||'',rejectReason:reason||null});
  toast(`✕ ${r.name} rejected.`,'',{label:'Undo',fn:async()=>{await update(ref(db,`publicInquiryQueue/${id}`),{status:prev,rejectedAt:null,rejectedBy:null,rejectReason:null});toast('↩ Reopened.','ok');}},8000);
}
async function bulkReject(){
  const ids=[...H.selection];if(!ids.length)return;
  const ok=await confirmBox('✕ Reject selected',`Reject ${ids.length} submission(s)? They stay in the queue for reference and are NOT added to the database.`,{ok:'Reject',danger:true});
  if(!ok)return;
  for(const id of ids)await update(ref(db,`publicInquiryQueue/${id}`),{status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:auth.currentUser?.email||''});
  H.selection.clear();toast(`✕ ${ids.length} rejected.`,'ok');
}
async function reopen(id){await update(ref(db,`publicInquiryQueue/${id}`),{status:'pending',rejectedAt:null,rejectedBy:null,rejectReason:null});toast('↩ Back in the awaiting queue.','ok');}
async function deleteOne(id){
  const r=H.queue[id];if(!r)return;
  const ok=await confirmBox('🗑 Delete submission',`Permanently delete ${r.name}'s submission from the queue?${r.status==='verified'?' The student record already created is NOT deleted.':''}`,{ok:'Delete',danger:true});
  if(!ok)return;
  const copy=JSON.parse(JSON.stringify(r));
  await remove(ref(db,`publicInquiryQueue/${id}`));
  if(H.drawerId===id)closeDrawer();
  toast('🗑 Submission deleted.','',{label:'Undo',fn:async()=>{const{id:_,...data}=copy;await set(ref(db,`publicInquiryQueue/${id}`),data);toast('↩ Restored.','ok');}},8000);
}
async function bulkDelete(){
  const ids=[...H.selection];if(!ids.length)return;
  const ok=await confirmBox('🗑 Delete selected',`Permanently delete ${ids.length} submission(s) from the queue? Verified student records are NOT deleted.`,{ok:'Delete',danger:true});
  if(!ok)return;
  const copies=ids.map(id=>JSON.parse(JSON.stringify(H.queue[id]))).filter(Boolean);
  for(const id of ids)await remove(ref(db,`publicInquiryQueue/${id}`));
  H.selection.clear();
  toast(`🗑 ${ids.length} deleted.`,'',{label:'Undo',fn:async()=>{for(const c of copies){const{id:_,...d}=c;await set(ref(db,`publicInquiryQueue/${c.id}`),d);}toast('↩ Restored.','ok');}},8000);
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
  const st=ST[r.status||'pending'];
  const v={...r,...(r.verified||{})};
  const names=splitName(v.name);
  const gradeOpts=`<option value="">—</option>`+GRADE_ORDER.map(g=>`<option value="${esc(g)}"${v.grade===g?' selected':''}>${esc(g)}</option>`).join('')+(v.grade&&!GRADE_ORDER.includes(v.grade)?`<option value="${esc(v.grade)}" selected>${esc(v.grade)}</option>`:'');
  const centerOpts=H.centers.map(c=>`<option value="${esc(c.id)}"${H.centerMap[v.center]===c.id?' selected':''}>${esc(c.name)}</option>`).join('');
  const subjRow=SUBJ.map(d=>`<label class="iqh-subj-opt subj-chip ${d.cls}"><input type="checkbox" class="iqh-subj-cb" data-subj="${d.k}"${(v.subjects||[]).includes(d.k)?' checked':''}>${d.label}</label>`).join('');
  const kv=(k,val)=>`<dt>${esc(k)}</dt><dd>${val||'—'}</dd>`;
  const editable=(r.status||'pending')==='pending';
  const tel=digits(r.phone);
  const acts=[];
  if(appsOf(r).includes('whatsapp')&&tel) acts.push(`<a class="iqh-mini-act wa" href="https://wa.me/${esc(tel)}" target="_blank" rel="noopener">💬 Open WhatsApp</a>`);
  if(r.wechatId) acts.push(`<button type="button" class="iqh-mini-act wc" id="iqhCopyWx">📋 Copy WeChat ID</button>`);
  if(tel) acts.push(`<a class="iqh-mini-act" href="tel:${esc(tel)}">📞 Call</a>`);
  $('iqhDrawer').innerHTML=`
    <div class="iq-dr-head">
      <div class="iq-dr-toprow">
        <div class="iq-dr-badges"><span class="iqh-st ${st[1]}">${st[0]}</span><span class="iq-center-pill" title="${esc(centerLabel(r.center))}">${esc(r.center||'—')}</span></div>
        <div class="iq-dr-nav">
          <button type="button" id="iqhDrPrev"${idx<=0?' disabled':''}>‹</button><span class="iq-dr-pos">${pos}</span>
          <button type="button" id="iqhDrNext"${idx===-1||idx>=H.viewIds.length-1?' disabled':''}>›</button>
          <button type="button" class="iq-dr-close" id="iqhDrClose">×</button>
        </div>
      </div>
      <h3>${esc(r.name)}</h3>
      <div class="iq-dr-sub">Submitted ${esc(fmtDateTime(r.createdAt))} · via ${esc(r.channel||'direct')} · ref ${esc(r.id.slice(-6).toUpperCase())}</div>
    </div>
    <div class="iq-dr-body">
      ${editable?`
      <div class="iq-dr-sec"><h4>Verify details — edit before adding</h4>
        <div class="iqh-form-grid">
          <div class="field full"><label>Student name (as submitted)</label><input id="iqhFName" type="text" value="${esc(v.name||'')}"></div>
          <div class="field"><label>Chinese name</label><input id="iqhFNameCn" type="text" value="${esc(v.nameCn!==undefined?v.nameCn:names.nameCn)}"></div>
          <div class="field"><label>Pinyin / English</label><input id="iqhFNameEn" type="text" value="${esc(v.namePinyin!==undefined?v.namePinyin:names.namePinyin)}"></div>
          <div class="field"><label>Birthday</label><input id="iqhFDob" type="date" value="${esc(v.birthday||'')}"></div>
          <div class="field"><label>Grade</label><select id="iqhFGrade">${gradeOpts}</select></div>
          <div class="field full"><label>School</label><input id="iqhFSchool" type="text" list="iqhSchoolList" value="${esc(v.school||'')}"><datalist id="iqhSchoolList">${SCHOOLS.map(s=>`<option value="${esc(s)}">`).join('')}</datalist></div>
          <div class="field"><label>Contact number</label><input id="iqhFPhone" type="tel" value="${esc(v.phone||'')}"></div>
          <div class="field"><label>Center (database)</label><select id="iqhFCenter">${centerOpts||'<option value="">No centers loaded</option>'}</select></div>
          <div class="field full"><label>Subjects of interest</label><div class="iqh-subj-row">${subjRow}</div></div>
          <div class="field full"><label>Staff note (saved with the student)</label><textarea id="iqhFNotes" placeholder="Call log, follow-up…">${esc(v.notes||'')}</textarea></div>
        </div>
      </div>`:`
      <div class="iq-dr-sec"><h4>Details</h4><dl class="iq-dr-kv">
        ${kv('Birthday',esc(fmtDate(v.birthday)))}${kv('Age',v.ageYears!==''&&v.ageYears!=null?esc(v.ageYears+' yr'):'')}
        ${kv('Grade',esc(v.grade))}${kv('School',esc(v.school))}
        ${kv('Subjects',(v.subjects||[]).map(k=>{const d=SUBJ.find(x=>x.k===k);return d?`<span class="subj-chip ${d.cls}">${d.label}</span>`:'';}).join(' '))}
        ${kv('Phone',tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(v.phone)}</a>`:'')}
      </dl></div>`}
      <div class="iq-dr-sec"><h4>Contact &amp; parent's answers</h4><dl class="iq-dr-kv">
        ${kv('Center',esc(centerLabel(r.center)))}
        ${kv('Phone',tel?`<a class="iq-tel" href="tel:${esc(tel)}">${esc(r.phone)}</a>`:'')}
        ${kv('App',appTags(r)||'—')}
        ${r.wechatId?kv('WeChat ID',`<span class="iqh-wx-id">${esc(r.wechatId)}</span>`):''}
        ${kv('After assessment',r.discussion==='yes'?'<span class="iqh-f2f-tag">🤝 Face-to-face</span>':`<span class="iqh-call-tag">📞 ${esc(r.callbackTime||'')}</span>`)}
        ${kv('Languages',esc((r.languages||[]).map(k=>(LANGS.find(x=>x.k===k)||{}).l||k).join(' · ')))}
        ${kv('Heard via',esc((SRC[r.source]||['',''])[1])+(r.sourceOther?' — '+esc(r.sourceOther):''))}
        ${kv('Other center',r.otherCenter==='yes'?esc(r.otherCenterName||'Yes'):'No')}
        ${kv('Consent',r.consent?'✓ Given':'—')}
      </dl>${acts.length?`<div class="iqh-contact-actions">${acts.join('')}</div>`:''}</div>
      ${r.status==='verified'?`<div class="iq-dr-sec"><h4>Database record</h4>
        <span class="iqh-verified-link">✓ Verified ${esc(fmtDateTime(r.verifiedAt))} by ${esc(r.verifiedBy||'staff')}</span>
        <div class="iq-dr-sub">${esc(r.centerName||'')} · student ${esc(r.studentId||'')}</div></div>`:''}
      ${r.status==='rejected'?`<div class="iq-dr-sec"><h4>Rejected</h4>
        <div class="iq-dr-sub">${esc(fmtDateTime(r.rejectedAt))} by ${esc(r.rejectedBy||'staff')}${r.rejectReason?' · '+esc(r.rejectReason):''}</div></div>`:''}
      ${editable?`<div class="iq-dr-sec"><h4>Reject instead</h4>
        <div class="iqh-reject-wrap"><textarea id="iqhRejectReason" placeholder="Reason (optional) — kept for reference, not added to the database"></textarea></div></div>`:''}
    </div>
    <div class="iq-dr-foot">
      ${editable?`<button type="button" id="iqhDrSave" class="btn iq-refresh-btn">💾 Save edits</button>
      <button type="button" id="iqhDrVerify" class="btn iq-save-btn">✓ Verify &amp; add</button>
      <button type="button" id="iqhDrReject" class="btn iq-discard-btn">✕ Reject</button>`:''}
      ${r.status==='rejected'?`<button type="button" id="iqhDrReopen" class="btn iq-save-btn">↩ Reopen</button>`:''}
      ${r.status==='verified'&&r.studentId&&r.centerId===sessionStorage.getItem('selectedCenter')?`<a class="btn" href="student-form.html?id=${encodeURIComponent(r.studentId)}&returnUrl=inquiries.html">✏️ Student form</a>`:''}
      <button type="button" id="iqhDrCopy" class="btn iq-refresh-btn">📋 Copy</button>
      <button type="button" id="iqhDrDelete" class="btn iqh-danger-btn">🗑</button>
    </div>`;
  const d=$('iqhDrawer');
  d.querySelector('#iqhDrClose').onclick=closeDrawer;
  d.querySelector('#iqhDrPrev').onclick=()=>drawerNav(-1);
  d.querySelector('#iqhDrNext').onclick=()=>drawerNav(1);
  d.querySelector('#iqhCopyWx')?.addEventListener('click',()=>copyText(r.wechatId,'📋 WeChat ID copied.'));
  d.querySelector('#iqhDrCopy').onclick=()=>copyText([
    r.name,
    `DOB: ${r.birthday||'—'} · Grade ${r.grade||'—'} · ${r.school||''}`,
    `Subjects: ${(r.subjects||[]).map(k=>(SUBJ.find(x=>x.k===k)||{}).label).join(', ')}`,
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
    if(!e.subjects.length){toast('⚠ Choose at least one subject.','err');bad=true;}
    return bad;
  };
  d.querySelector('#iqhDrSave')?.addEventListener('click',async()=>{
    const e=readEdits();
    try{await update(ref(db,`publicInquiryQueue/${r.id}`),{...e,editedAt:new Date().toISOString(),editedBy:auth.currentUser?.email||''});toast('💾 Edits saved to the queue (not yet in the database).','ok');}
    catch(err){toast('⚠ Save failed — '+err.message,'err');}
  });
  d.querySelector('#iqhDrVerify')?.addEventListener('click',async()=>{
    if(markInvalid()){toast('⚠ Complete the highlighted fields.','err');return;}
    const e=readEdits();
    if(!H.centerMap[e.center]){toast('⚠ Pick a database center.','err');return;}
    try{
      const res=await verifyOne({...r,...e},e,false);
      if(!res)return;
      closeDrawer();refreshReport();
      toast(`✓ ${r.name} added to the database — now in the Report tab.`,'ok',{label:'Undo',fn:()=>undoVerify([res])},8000);
    }catch(err){toast('⚠ '+err.message,'err',null,5000);}
  });
  d.querySelector('#iqhDrReject')?.addEventListener('click',()=>rejectOne(r.id,d.querySelector('#iqhRejectReason')?.value.trim()||''));
}

/* ---------- share ---------- */
function buildLinks(){
  H.baseUrl=location.protocol==='file:'?'':location.origin+location.pathname.replace(/[^/]*$/,'')+'inquiry-form.html';
  H.qrUrl=H.baseUrl?H.baseUrl+'?src=qr':'';
  $('iqhPublicLink').value=H.qrUrl||'Deploy the site to generate the permanent link';
  $('iqhOpenLink').href=H.qrUrl||'#';
  $('iqhPosterUrl').textContent=H.baseUrl||'—';
  $('iqhShareNote').textContent=H.baseUrl?'Channel links add ?src=… so visits are attributed in the stats below. The QR itself always uses ?src=qr and never changes.':'file:// has no public URL — open this page from your deployed website to generate the QR.';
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
  if(!H.qrUrl){toast('⚠ No public URL yet.','err');return;}
  if(!(await ensureQrLib())){toast('⚠ QR library unavailable.','err');return;}
  const tmp=document.createElement('div');tmp.style.cssText='position:fixed;left:-9999px;top:0';document.body.appendChild(tmp);
  new window.QRCode(tmp,{text:H.qrUrl,width:1024,height:1024,correctLevel:window.QRCode.CorrectLevel.H,colorDark:'#1d3557',colorLight:'#ffffff'});
  await new Promise(r=>setTimeout(r,220));
  const cv=tmp.querySelector('canvas'),img=tmp.querySelector('img');
  const url=cv?cv.toDataURL('image/png'):(img?img.src:'');tmp.remove();
  if(!url){toast('⚠ Could not render PNG.','err');return;}
  const a=document.createElement('a');a.href=url;a.download='kumon-inquiry-qr.png';a.click();
  toast('⬇ QR downloaded (1024px).','ok');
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
  if(!H.qrUrl){toast('⚠ No public URL yet.','err');return;}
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
  const t=H.stats.totals||{};
  const scans=t.scans||0,visits=t.visits||0,starts=t.starts||0,subs=t.submissions||Object.keys(H.queue).length;
  $('iqhStScans').textContent=scans;$('iqhStVisits').textContent=visits;$('iqhStStarts').textContent=starts;$('iqhStSubs').textContent=subs;
  const basis=scans||visits;
  $('iqhStConv').textContent=(basis?Math.round(subs/basis*100):0)+'%';
  $('iqhStPending').textContent=Object.values(H.queue).filter(r=>r.status==='pending').length;
}
function sbar(label,n,max,color){
  return `<div class="iq-sbar-row"><span class="subj-chip" style="min-width:110px;justify-content:center;background:#f8fafc;color:var(--text);border-color:var(--border)">${esc(label)}</span><span class="iq-sbar-track"><span class="iq-sbar-fill" style="width:${max?Math.round(n/max*100):0}%;background:${color};display:block"></span></span><span class="iq-sbar-n">${n}</span></div>`;
}
function renderShareCharts(){
  const t=H.stats.totals||{},daily=H.stats.daily||{};
  const days=last14();
  const data=days.map(k=>({k,v:(daily[k]||{}).visits||0,s:(daily[k]||{}).submissions||0}));
  const max=Math.max(1,...data.map(d=>d.v));
  $('iqhTrendEmpty').classList.toggle('hidden',data.some(d=>d.v||d.s));
  $('iqhTrend').innerHTML=data.map(d=>{
    const segH=n=>n>0?Math.max(3,Math.round(n/max*110)):0;
    const stack=(d.v||d.s)?`${d.s?`<span class="seg s-green" style="height:${segH(d.s)}px"></span>`:''}${d.v?`<span class="seg iqh-s-blue" style="height:${segH(d.v)}px"></span>`:''}`:'<span class="seg s-zero" style="height:2px"></span>';
    const label=`${+d.k.slice(8)}/${+d.k.slice(5,7)}`;
    return `<button type="button" class="iq-bar-col iqh-bar-col" title="${d.k} · ${d.v} visits · ${d.s} submissions"><span class="iq-bar-total">${d.v||'·'}</span><span class="iq-bar-stack">${stack}</span><span class="iq-bar-month">${label}</span></button>`;
  }).join('');
  const scans=t.scans||0,visits=t.visits||0,starts=t.starts||0,subs=t.submissions||Object.keys(H.queue).length;
  const fmax=Math.max(1,scans,visits);
  $('iqhFunnel').innerHTML=[['QR scans',scans,'#457b9d'],['Visits',visits,'#0284c7'],['Started',starts,'#d97706'],['Submitted',subs,'#059669']].map(([l,n,c])=>sbar(l,n,fmax,c)).join('');
  const rows=Object.values(H.queue);
  const srcCount={};rows.forEach(r=>{srcCount[r.source||'other']=(srcCount[r.source||'other']||0)+1;});
  const srcArr=Object.entries(srcCount).sort((a,b)=>b[1]-a[1]).slice(0,8);
  const smax=Math.max(1,...srcArr.map(x=>x[1]));
  $('iqhSources').innerHTML=srcArr.length?srcArr.map(([k,n],i)=>sbar((SRC[k]||['','Other'])[1],n,smax,SRC_COLORS[i%SRC_COLORS.length])).join(''):'<p class="hint">No submissions yet.</p>';
  const cCounts=CENTERS.map(c=>({c,n:rows.filter(r=>r.center===c.id).length}));
  const cmax=Math.max(1,...cCounts.map(x=>x.n));
  $('iqhCenters').innerHTML=cCounts.map(({c,n})=>sbar(centerShort(c.id),n,cmax,c.color)).join('')
    + [['WhatsApp',rows.filter(r=>appsOf(r).includes('whatsapp')).length,'#087f5b'],['WeChat',rows.filter(r=>appsOf(r).includes('wechat')).length,'#2f9e44']]
      .map(([l,n,c])=>sbar(l,n,Math.max(1,rows.length),c)).join('');
  $('iqhLangs').innerHTML=LANGS.map(d=>{const n=rows.filter(r=>(r.languages||[]).includes(d.k)).length;return `<span class="iqh-lang-chip">${esc(d.l)} <b>${n}</b></span>`;}).join('');
}
function renderShare(){buildLinks();renderShareStats();renderShareCharts();}

/* ---------- export ---------- */
function exportQueue(){
  const rows=queueRows();
  if(!rows.length){toast('Nothing to export.','err');return;}
  const cell=v=>{const s=String(v??'');return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;};
  const head=['Received','Name','DOB','Age','Grade','School','Subjects','Center','Phone','Contact app','WeChat ID','Face-to-face','Callback','Languages','Source','Other center','Status','Notes','Ref'];
  const lines=[head.join(',')];
  rows.forEach(r=>lines.push([r.createdDate||String(r.createdAt).slice(0,10),r.name,r.birthday,r.ageYears,r.grade,r.school,
    (r.subjects||[]).map(k=>(SUBJ.find(x=>x.k===k)||{}).label).join('; '),centerLabel(r.center),r.phone,
    appsText(r),r.wechatId||'',
    r.discussion==='yes'?'Yes':'No',r.callbackTime,(r.languages||[]).join('; '),
    r.source==='other'?(r.sourceOther||'Other'):(SRC[r.source]||['',''])[1],
    r.otherCenter==='yes'?(r.otherCenterName||'Yes'):'No',ST[r.status||'pending'][0],r.notes,r.id].map(cell).join(',')));
  const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8;'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`Public_Inquiries_${todayIso()}.csv`;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  toast(`⬇ Exported ${rows.length} submissions.`,'ok');
}

/* ---------- init ---------- */
let hubStarted=false;
onAuthStateChanged(auth,async user=>{
  if(!user||hubStarted)return; hubStarted=true;
  await loadCenters();
  fillCenterFilter();
  subscribe();
  buildLinks();renderShare();renderQueue();renderBadge();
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
  document.addEventListener('keydown',e=>{
    const typing=['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName);
    if(e.key==='Escape'&&H.drawerId){closeDrawer();return;}
    if(H.drawerId&&!typing){
      if(e.key==='ArrowLeft'){e.preventDefault();drawerNav(-1);}
      if(e.key==='ArrowRight'){e.preventDefault();drawerNav(1);}
    }
  });
});