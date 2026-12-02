/* 📨 PUBLIC inquiry form — parents never log in.
   Anonymous session (ashr-invite pattern) + connection probe + durable outbox.
   Writes only to publicInquiryQueue/{id} and publicInquiryStats/*.
   Centers: MK / PT (Taipa) and C (Macau peninsula). */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, push, set, remove, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

window.__iqfBooted = true;

/* ---------- brand logo ----------
   kumonlogo.png can live in the project root or any of these folders.
   The first path that actually loads wins; if none exist the KUMON
   wordmark stays. Set LOGO_HIDE_WORDMARK to false if your file is an
   icon only and you want the word beside it. */
const LOGO_HIDE_WORDMARK = true;
const LOGO_CANDIDATES = [
  'kumonlogo.png',
  'resources/kumonlogo.png',
  'assets/kumonlogo.png',
  'images/kumonlogo.png',
  'img/kumonlogo.png',
  'kumonLogo.png',
  'resources/kumonLogo.png',
  'resources/kumonlogo.PNG'
];
let logoUrlCache = null;
function resolveLogoUrl() {
  if (logoUrlCache !== null) return Promise.resolve(logoUrlCache);
  return new Promise(resolve => {
    let i = 0;
    const tryNext = () => {
      if (i >= LOGO_CANDIDATES.length) {
        logoUrlCache = '';
        console.info('[logo] kumonlogo.png not found — keeping the KUMON wordmark.');
        return resolve('');
      }
      const url = LOGO_CANDIDATES[i++];
      const probe = new Image();
      probe.onload = () => { logoUrlCache = url; resolve(url); };
      probe.onerror = tryNext;
      probe.src = url;
    };
    tryNext();
  });
}

const firebaseConfig = {
  apiKey: "AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA",
  authDomain: "kumondb-f4377.firebaseapp.com",
  databaseURL: "https://kumondb-f4377-default-rtdb.firebaseio.com",
  projectId: "kumondb-f4377",
  storageBucket: "kumondb-f4377.firebasestorage.app",
  messagingSenderId: "838725994916",
  appId: "1:838725994916:web:87326ba7bec87a0e6b5931"
};
const app = initializeApp(firebaseConfig, 'inquiry-public');
const db = getDatabase(app);
const auth = getAuth(app);

/* ---------- session ---------- */
let authBootstrapped = false;
const authReady = new Promise(res => { const u = onAuthStateChanged(auth, x => { u(); res(x); }); });
async function ensureAuth({ force = false } = {}) {
  await authReady;
  let user = auth.currentUser;
  if (!user) user = (await signInAnonymously(auth)).user;
  let refreshed = force;
  try {
    if (force) await user.getIdToken(true);
    else {
      const tr = await user.getIdTokenResult();
      if (new Date(tr.expirationTime).getTime() - Date.now() < 300000) { await user.getIdToken(true); refreshed = true; }
    }
  } catch {
    user = (await signInAnonymously(auth)).user;
    await user.getIdToken(true); refreshed = true;
  }
  if (refreshed) await new Promise(r => setTimeout(r, 180));
  authBootstrapped = true;
  return user;
}
onAuthStateChanged(auth, u => { if (!u && authBootstrapped) signInAnonymously(auth).catch(() => {}); });

/* ---------- i18n ---------- */
const T = {
  eyebrow:['Free assessment · No obligation','免費評估 · 無需報名'],
  h1:['Every child can shine.','每個孩子都能發光。'],
  brandSub:['Tell us about your child and we will arrange a free placement assessment at your chosen center.','告訴我們孩子的情況，我們將安排在所選中心進行免費程度評估。'],
  trust1:['~30 min per subject','每科約 30 分鐘'], trust2:['Ages 2–15','適合 2–15 歲'], trust3:['Results explained','詳細講解結果'],
  rail1:['Your child','孩子資料'], rail1d:['Name, birthday, grade, school','姓名、出生日期、年級、學校'],
  rail2:['Interests','學習意向'], rail2d:['Subjects & center','科目與中心'],
  rail3:['Contact','聯絡安排'], rail3d:['Phone, app, discussion','電話、應用程式、面談'],
  rail4:['Review','確認提交'], rail4d:['Check & send','核對並送出'],
  step1h:['About your child','孩子的資料'], step2h:['Learning interests','學習意向'],
  step3h:['Contact & discussion','聯絡與面談'], step4h:['Review & submit','核對及提交'],
  fName:['Student\u2019s name','學生姓名'], fNamePh:['e.g. 陳小明 / Chan Siu Ming','例如：陳小明 / Chan Siu Ming'],
  fNameHint:['Chinese or English is fine.','中文或英文均可。'],
  fDob:['Date of birth','出生日期'], age:['Age','年齡'], ageYr:['yr','歲'], ageMo:['mo','個月'],
  fGrade:['Grade (this school year)','年級（本學年）'],
  gK:['Kindergarten','幼稚園'], gP:['Primary','小學'], gS:['Secondary','中學'], gOtherPh:['Type the grade','請輸入年級'],
  fSchool:['School','就讀學校'], fSchoolPh:['Start typing or choose…','輸入或選擇學校…'],
  fSubjects:['Subjects of interest (choose any)','有興趣的科目（可多選）'],
  subMath:['Mathematics','數學'], subMathD:['Numbers, calculation & problem solving','計算與解難能力'],
  subEng:['English','英文'], subEngD:['Reading, grammar & confidence','閱讀、文法與表達'],
  subChi:['Chinese','中文'], subChiD:['Reading & writing foundations','讀寫基礎'],
  fCenter:['Choose your Kumon center','選擇公文式中心'],
  fOc:['Is your child enrolled in another after-school center?','孩子現時是否就讀其他補習中心？'],
  yes:['Yes','是'], no:['No','否'], ocName:['Center name','中心名稱'], ocNamePh:['Name of the center','請輸入中心名稱'],
  fPhone:['Contact number','聯絡電話'], fPhonePh:['6xxx xxxx','6xxx xxxx'],
  phoneHint:['We will call or message to arrange the assessment.','我們將致電或傳訊息安排評估。'],
  fApp:['Which app is this number on?','這個電話號碼使用哪個應用程式？'],
  fAppHint:['Choose both if this number is on both apps.','如兩個都有使用，可同時選擇。'],
  appWhatsD:['Message or call on WhatsApp','可用 WhatsApp 訊息或通話'],
  appWechatD:['Message or call on WeChat','可用微信訊息或通話'],
  fWechatId:['WeChat ID (optional)','微信號（可選）'],
  fWechatIdPh:['e.g. wxid_abc123 or your WeChat ID','例如：wxid_abc123 或您的微信號'],
  wechatHint:['Only needed if this number is not linked to your WeChat account.','只有在此電話號碼未連結微信帳號時才需要填寫。'],
  errApp:['Choose WhatsApp or WeChat.','請選擇 WhatsApp 或微信。'],
  fDisc:['Can you stay for a face-to-face discussion after the assessment?','評估後，家長可否留下面談講解結果？'],
  discYesD:['Talk with the instructor right after','評估後即時與導師面談'], discNoD:['We will call you instead','我們改為致電講解'],
  fCall:['A convenient time for us to call','方便接聽電話的時間'], fCallPh:['e.g. Weekdays after 6pm','例如：平日晚上六時後'],
  call1:['Weekday after 6pm','平日晚上六時後'], call2:['Weekday 12–2pm','平日中午十二至兩時'],
  call3:['Saturday morning','星期六上午'], call4:['Sunday afternoon','星期日下午'],
  fLangs:['Preferred languages (up to two)','溝通語言（最多選兩項）'],
  langMan:['Mandarin','普通話'], langEng:['English','英語'], langCan:['Cantonese','粵語'],
  langMax:['Up to two — deselect one first.','最多選兩項，請先取消一項。'],
  fSrc:['How did you hear about Kumon?','您從哪裡認識 KUMON？'], srcOtherPh:['Please tell us','請告訴我們'],
  reviewEdit:['Edit','修改'],
  consent:['I agree that Kumon may store these details and contact me about this inquiry.','本人同意公文式儲存以上資料，並就此查詢與本人聯絡。'],
  back:['Back','上一步'], next:['Next','下一步'], submit:['Send inquiry','提交登記'], sending:['Sending…','提交中…'],
  privacy:['Your details go only to the center you choose.','資料只會傳送至您選擇的中心。'],
  errName:['Please enter the student\u2019s name.','請輸入學生姓名。'],
  errDob:['Please pick a valid date of birth.','請選擇有效的出生日期。'],
  errGrade:['Please choose a grade.','請選擇年級。'], errSchool:['Please enter the school.','請輸入學校。'],
  errSubjects:['Choose at least one subject.','請至少選擇一個科目。'], errCenter:['Please choose a center.','請選擇中心。'],
  errOc:['Please answer Yes or No.','請選擇「是」或「否」。'], errOcName:['Please enter the center name.','請輸入中心名稱。'],
  errPhone:['Enter a valid contact number (6–15 digits).','請輸入有效電話（6–15 個數字）。'],
  errDisc:['Please choose Yes or No.','請選擇「是」或「否」。'], errCall:['Please tell us a good time to call.','請填寫方便來電的時間。'],
  errLangs:['Choose at least one language.','請至少選擇一種語言。'],
  errSrc:['Please choose one option.','請選擇一項。'], errSrcOther:['Please tell us more.','請補充說明。'],
  errConsent:['Please tick the consent box.','請勾選同意。'],
  sendFailT:['Your answers are safe — not sent yet','您的答案已保存 — 尚未送出'],
  sendFailD:['We could not reach the Kumon database just now. Your inquiry is saved on this device and will be sent automatically as soon as the connection is back. You can also try again, or copy your answers and send them to your center.','我們暫時未能連接公文式資料庫。您的登記已儲存在此裝置，連線恢復後會自動送出。您亦可重試，或複製答案後傳送給中心。'],
  retry:['Try again now','立即重試'], copyAnswers:['Copy my answers','複製我的答案'], copied:['Copied to clipboard.','已複製。'],
  successH:['Thank you! Inquiry received.','謝謝！已收到您的登記。'],
  successD:['Our team will review your submission and contact you within 2–3 school days to arrange the free assessment.','我們的工作人員會核對您的登記，並於 2–3 個上課日內聯絡您安排免費評估。'],
  ref:['Reference','登記編號'],
  next1:['We review & confirm your details','我們核對並確認您的資料'],
  next2:['We call to arrange the free assessment','致電安排免費評估'],
  next3:['Assessment & results discussion','評估及講解結果'],
  again:['Register another child','登記另一位孩子'], printSummary:['Save / print summary','儲存／列印摘要'],
  closeNote:['You can close this page now.','您現在可以關閉此頁面。'],
  draftT:['Welcome back — you have saved answers.','歡迎回來 — 您有未提交的答案。'],
  resume:['Continue','繼續填寫'], fresh:['Start fresh','重新填寫'],
  offline:['You are offline — answers stay saved on this device.','離線中 — 答案已保留在此裝置。'],
  online:['Back online — checking the connection…','已重新連線 — 正在檢查連線…'],
  slowSubmit:['Just a moment — please wait a few seconds before sending again.','請稍候數秒再提交。'],
  waiting:['waiting to send','等候送出'],
  waitingBanner:['inquiry saved on this device. We will send it automatically — please keep this page open or come back later.','個登記已儲存在此裝置，我們會自動送出 — 請保持此頁開啟或稍後再回來。'],
  sendNow:['Send now','立即送出'],
  flushed:['Sent! Your inquiry has been received.','已送出！我們已收到您的登記。'],
  stillBlocked:['Still not connected — your answers remain saved here.','仍未連線 — 答案繼續保留在此裝置。'],
  dobL:['DOB','出生日期'], gradeL:['Grade','年級'], schoolL:['School','學校'], langsL:['Languages','語言'],
  phoneL:['Phone','電話'], appL:['Contact app','聯絡應用程式'], wechatL:['WeChat ID','微信號'],
  discL:['After assessment','評估後'], f2f:['Face-to-face','可面談'], callAt:['Call:','來電：'],
  otherCenter:['Other center','其他補習中心'], none:['—','—'], thSubjects:['Subjects','科目'], thCenter:['Center','中心'], thSource:['Source','途徑']
};
const SCHOOLS = ['聯國 SON','培華 PUI WA','培道幼稚園 POOI TO','婦聯小白兔托兒所 Creche','氹仔坊衆學校 FONG CHONG','澳大附小 ASUM','澳門培正 Pui Ching Macau','培正路環校部 Pui Ching Middle School-Coloane','濠江英才幼稚園 HKP','澳門三育 SAMYUK-英','澳門三育 SAMYUK-中','聖公會中學 MAC','澳門國際學校 TIS','澳門葡文學校 EPM','庇道學校 BRITO','氹仔中葡學校 LUSO-TAIPA','聖保祿學校 Escola São Paulo','澳門粵華-英文 YUET WA','澳門粵華-中文 YUET WA','鮑思高 DON BOSCO','二龍喉公立學校 Escola Oficial','聖羅撒女子-英文 Santa Rosa','聖羅撒女子-中文 Santa Rosa','嘉諾撒聖心 Sacred Heart','澳門浸信中學 MBC','濠江中學 Hou Kong','教業中學 KAO YIP','鏡平學校 Keang Peng','澳門嶺南中學 Ling Nam','化地瑪聖母女子學校 Fatima','東南學校 Tong Nam',"勞工子弟學校 The Workers'",'澳門慈幼中學 IS','聖公會蔡高中學 Sheng Kung Hui'];

/* ---------- centers ---------- */
const CENTER_GROUPS = [
  { id:'taipa', en:'Taipa Centers', zh:'氹仔中心' },
  { id:'macau', en:'Macau Centers', zh:'澳門半島中心' }
];
const CENTERS = [
  { id:'MK', group:'taipa', en:'Kumon Mei Keng', zh:'公文式氹仔美景' },
  { id:'PT', group:'taipa', en:'Kumon Pac Tat',  zh:'公文式氹仔百達' },
  { id:'C',  group:'macau', en:'Kumon Champs',   zh:'公文式卓思' }
];
const centerById = id => CENTERS.find(c => c.id === id) || null;
const centerName = id => (centerById(id) || {}).en || id;
const centerLabel = id => {
  const c = centerById(id);
  if (!c) return id || '';
  return S.lang === 'zh' ? `${c.zh} ${c.en}` : `${c.en} ${c.zh}`;
};

const SUBJ_DEFS = [
  { k:'math', cls:'math', icon:'＋', label:'subMath', desc:'subMathD' },
  { k:'english', cls:'eng', icon:'Aa', label:'subEng', desc:'subEngD' },
  { k:'chinese', cls:'chi', icon:'字', label:'subChi', desc:'subChiD' }
];
/* 💬 contact apps — distinct marks so they never rely on colour alone */
const APP_DEFS = [
  { k:'whatsapp', cls:'wa', label:['WhatsApp','WhatsApp'], desc:'appWhatsD',
    svg:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 2a8 8 0 1 1-4.2 14.8l-.4-.2-2.6.7.7-2.5-.2-.4A8 8 0 0 1 12 4Z"/><path d="M9.1 7.6c-.2-.5-.4-.5-.6-.5h-.5c-.2 0-.5.1-.7.3-.3.3-.9.9-.9 2.1s.9 2.4 1 2.6c.1.2 1.7 2.7 4.2 3.7 2 .8 2.4.7 2.9.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2-.1-.1-.3-.2-.6-.3l-1.4-.7c-.2-.1-.4-.1-.5.1l-.6.8c-.1.2-.3.2-.5.1-.2-.1-1-.4-1.9-1.2-.7-.6-1.2-1.4-1.3-1.6-.1-.2 0-.4.1-.5l.4-.5c.1-.2.1-.3.2-.5 0-.2 0-.3-.1-.4l-.6-1.5Z"/></svg>' },
  { k:'wechat', cls:'wc', label:['WeChat','微信'], desc:'appWechatD',
    svg:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.2 3C5.2 3 2 5.7 2 9c0 1.9 1.1 3.6 2.8 4.7L4 16l2.6-1.3c.8.2 1.7.4 2.6.4h.5a5.6 5.6 0 0 1-.1-1.1c0-3.2 3.1-5.8 7-5.8h.6C16.6 5.2 13.2 3 9.2 3Zm-2.4 3.4a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Zm4.8 0a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z"/><path d="M22 14.1c0-2.7-2.7-4.9-6-4.9s-6 2.2-6 4.9c0 2.7 2.7 4.9 6 4.9.7 0 1.4-.1 2-.3l2.2 1.1-.6-1.9c1.5-.9 2.4-2.3 2.4-3.8Zm-8-1.4a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Zm4 0a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z"/></svg>' }
];
const appLabel = k => { const d = APP_DEFS.find(x => x.k === k); return d ? d.label[li()] : k; };

const LANG_DEFS = [{ k:'mandarin', badge:'普', label:'langMan' }, { k:'english', badge:'Aa', label:'langEng' }, { k:'cantonese', badge:'粵', label:'langCan' }];
const SRC_DEFS = [
  { k:'facebook', icon:'📘', l:['Facebook','Facebook'] }, { k:'instagram', icon:'📸', l:['Instagram','Instagram'] },
  { k:'tv', icon:'📺', l:['TV advertisement','電視廣告'] }, { k:'youtube', icon:'▶️', l:['YouTube','YouTube'] },
  { k:'newspaper', icon:'📰', l:['Newspaper','報紙'] }, { k:'magazine', icon:'📖', l:['Magazine','雜誌'] },
  { k:'friend', icon:'🧑‍🤝‍🧑', l:['Friend referral','朋友介紹'] }, { k:'whatsapp', icon:'💬', l:['WhatsApp','WhatsApp'] },
  { k:'booth', icon:'🏫', l:['School / Booth','學校／攤位'] }, { k:'other', icon:'✨', l:['Other','其他'] }
];
const GRADE_GROUPS = [
  { label:'gK', items:[['K0','K0','K0'],['K1','K1','K1'],['K2','K2','K2'],['K3','K3','K3']] },
  { label:'gP', items:[['1','P1','小一'],['2','P2','小二'],['3','P3','小三'],['4','P4','小四'],['5','P5','小五'],['6','P6','小六']] },
  { label:'gS', items:[['7','F1','初一'],['8','F2','初二'],['9','F3','初三'],['10','F4','高一'],['11','F5','高二'],['12','F6','高三']] },
  { label:null, items:[['__other','Other','其他']] }
];

const $ = id => document.getElementById(id);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2,'0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const digits = s => String(s || '').replace(/\D/g,'');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

const S = { lang:'en', step:1, grade:'', subjects:new Set(), center:'', oc:'', disc:'', langs:new Set(), src:'',
  apps:new Set(), channel:'direct', successShown:false, connOk:null, statsOk:false, lastLocalId:'', probing:false, flushing:false };
const li = () => S.lang === 'zh' ? 1 : 0;
const L = k => (T[k] || ['',''])[li()];
const fmtDate = iso => { const p = String(iso||'').slice(0,10).split('-'); return p.length===3 ? (S.lang==='zh' ? `${p[0]}年${+p[1]}月${+p[2]}日` : `${+p[2]}-${MONTHS[+p[1]-1]||p[1]}-${p[0]}`) : String(iso||''); };
const gradeLabel = v => { for (const g of GRADE_GROUPS) for (const [val,en,zh] of g.items) if (val===v) return S.lang==='zh'?zh:en; return v||''; };
const subjLabel = k => { const d = SUBJ_DEFS.find(x=>x.k===k); return d?L(d.label):k; };
const langLabel = k => { const d = LANG_DEFS.find(x=>x.k===k); return d?L(d.label):k; };
const srcLabel = k => { const d = SRC_DEFS.find(x=>x.k===k); return d?d.l[li()]:k; };

/* ---------- brand logo mount ---------- */
async function initBrandLogo() {
  const img = $('brandLogo'), word = $('brandWord');
  if (!img) return;
  const url = await resolveLogoUrl();
  if (!url) { img.classList.add('hidden'); word?.classList.remove('hidden'); return; }
  img.src = url;
  const reveal = () => {
    img.classList.remove('hidden');
    if (LOGO_HIDE_WORDMARK) word?.classList.add('hidden');
  };
  if (img.complete && img.naturalWidth > 0) reveal();
  else { img.addEventListener('load', reveal, { once:true }); img.addEventListener('error', () => { img.classList.add('hidden'); word?.classList.remove('hidden'); }, { once:true }); }
}

/* ---------- injected UI ---------- */
function injectStyles() {
  if ($('iqfLiveStyle')) return;
  const st = document.createElement('style');
  st.id = 'iqfLiveStyle';
  st.textContent = `
  .iqf-pill{display:inline-flex;align-items:center;gap:.4rem;background:#fff3d6;border:2px solid #e9a820;color:#073b4c;
    font-weight:800;font-size:.74rem;border-radius:99px;padding:.3rem .75rem;cursor:pointer;font-family:inherit}
  .iqf-pill:hover{background:#ffe9b8}
  .iqf-pill .iqf-spin{width:11px;height:11px;border-radius:50%;border:2px solid #e9a820;border-top-color:transparent;animation:iqfSpin .8s linear infinite}
  @keyframes iqfSpin{to{transform:rotate(360deg)}}
  .iqf-wait{display:flex;align-items:center;gap:.7rem;flex-wrap:wrap;background:#fff3d6;border:2px solid #ffd166;
    border-radius:14px;padding:.7rem .9rem;margin-bottom:1rem;font-weight:700;font-size:.84rem;color:#073b4c;animation:iqfIn .25s ease}
  @keyframes iqfIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
  .iqf-wait .iqf-send{margin-left:auto;border:none;background:#0b6e8f;color:#fff;font-weight:800;font-size:.78rem;
    border-radius:99px;padding:.4rem .9rem;cursor:pointer;font-family:inherit}
  .iqf-wait .iqf-send:hover{background:#095a75}
  .iqf-conn{display:inline-flex;align-items:center;gap:.35rem;font-size:.7rem;font-weight:800;color:#8aa3b0;margin-top:.6rem}
  .iqf-dot{width:8px;height:8px;border-radius:50%;background:#8aa3b0}
  .iqf-dot.ok{background:#087f5b}.iqf-dot.bad{background:#d92d55}

  /* 💬 contact app picker */
  .app-grid{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}
  .app-card{position:relative;display:flex;align-items:center;gap:.7rem;font-family:inherit;
    border:2px solid #ece3d2;background:#fff;border-radius:16px;padding:.85rem 2rem .85rem .9rem;
    cursor:pointer;text-align:left;transition:transform .18s,box-shadow .18s,border-color .18s,background .18s}
  .app-card:hover{transform:translateY(-2px);box-shadow:0 1px 3px rgba(7,59,76,.06),0 8px 26px rgba(7,59,76,.08)}
  .app-card:focus-visible{outline:3px solid rgba(17,138,178,.45);outline-offset:2px}
  .app-ic{flex-shrink:0;width:42px;height:42px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;transition:background .18s}
  .app-ic svg{width:24px;height:24px;display:block}
  .app-card.wa .app-ic{background:#dcf7ee;color:#087f5b}
  .app-card.wc .app-ic{background:#e9f7e6;color:#2f9e44}
  .app-tx{display:flex;flex-direction:column;gap:.1rem;min-width:0}
  .app-tt{font-weight:800;font-size:.95rem;color:#073b4c;line-height:1.25}
  .app-ds{font-size:.73rem;color:#8aa3b0;font-weight:600;line-height:1.3}
  .app-card.wa.sel{border-color:#087f5b;background:#dcf7ee}
  .app-card.wc.sel{border-color:#2f9e44;background:#e9f7e6}
  .app-card.sel .app-ic{background:#fff}
  .app-card.sel .app-ds{color:#4a6b7c}
  #wWechatId{margin-bottom:0}
  #wechatWrap{background:#f6fbf7;border:2px dashed #cde9d3;border-radius:14px;padding:.75rem .85rem}
  .field.invalid .app-card{border-color:#fde5ec}
  @media (max-width:720px){.app-grid{grid-template-columns:1fr}}`;
  document.head.appendChild(st);
}
function ensureLiveUi() {
  injectStyles();
  const bar = document.querySelector('.topbar');
  if (bar && !$('iqfPill')) {
    const pill = document.createElement('button');
    pill.type = 'button'; pill.id = 'iqfPill'; pill.className = 'iqf-pill hidden';
    pill.innerHTML = `<span class="iqf-spin"></span><span id="iqfPillN">0</span><span class="iqf-pill-t">${esc(L('waiting'))}</span>`;
    pill.onclick = () => flushOutbox(true);
    const toggle = bar.querySelector('.lang-toggle');
    bar.insertBefore(pill, toggle || null);
  }
  const panel = $('formPanel');
  if (panel && !$('iqfWait')) {
    const w = document.createElement('div');
    w.id = 'iqfWait'; w.className = 'iqf-wait hidden';
    w.innerHTML = `<span>📨 <b id="iqfWaitN">0</b> ${esc(L('waitingBanner'))}</span><button type="button" class="iqf-send" id="iqfSendNow">${esc(L('sendNow'))}</button>`;
    panel.insertBefore(w, panel.firstChild);
    $('iqfSendNow').onclick = () => flushOutbox(true);
  }
  const priv = document.querySelector('.privacy');
  if (priv && !$('iqfConn')) {
    const c = document.createElement('div');
    c.id = 'iqfConn'; c.className = 'iqf-conn';
    c.innerHTML = `<span class="iqf-dot" id="iqfConnDot"></span><span id="iqfConnT"></span>`;
    priv.parentNode.insertBefore(c, priv.nextSibling);
  }
  renderLiveUi();
}
function renderLiveUi() {
  const n = outbox().length;
  const pill = $('iqfPill'), wait = $('iqfWait');
  if (pill) {
    pill.classList.toggle('hidden', n === 0);
    const t = $('iqfPillN'); if (t) t.textContent = n;
    const lab = pill.querySelector('.iqf-pill-t'); if (lab) lab.textContent = L('waiting');
  }
  if (wait) {
    wait.classList.toggle('hidden', n === 0 || S.successShown);
    const s = wait.querySelector('span'); if (s) s.innerHTML = `📨 <b id="iqfWaitN">${n}</b> ${esc(L('waitingBanner'))}`;
    const b = $('iqfSendNow'); if (b) b.textContent = L('sendNow');
  }
  const dot = $('iqfConnDot'), txt = $('iqfConnT');
  if (dot && txt) {
    dot.className = 'iqf-dot' + (S.connOk === true ? ' ok' : S.connOk === false ? ' bad' : '');
    txt.textContent = S.connOk === true ? (S.lang==='zh'?'已連接公文式資料庫':'Connected to the Kumon database')
      : S.connOk === false ? (S.lang==='zh'?'連線中斷 — 答案會暫存在此裝置':'Connection unavailable — answers are kept on this device')
      : (S.lang==='zh'?'正在檢查連線…':'Checking connection…');
  }
}

/* ---------- 💬 contact app field (built beside the phone field) ---------- */
function ensureContactAppField() {
  if ($('wApp')) return;
  const phone = $('wPhone');
  if (!phone) return;
  const wrap = document.createElement('div');
  wrap.className = 'field';
  wrap.id = 'wApp';
  wrap.innerHTML = `
    <label id="appLabel"></label>
    <div id="appGrid" class="app-grid"></div>
    <small class="hint" id="appHint"></small>
    <div id="wechatWrap" class="hidden reveal">
      <div class="field" id="wWechatId">
        <label for="fWechatId" id="wechatLabel"></label>
        <input id="fWechatId" type="text" maxlength="60" autocomplete="off" spellcheck="false">
        <small class="hint" id="wechatHint"></small>
      </div>
    </div>`;
  phone.insertAdjacentElement('afterend', wrap);
  $('fWechatId').addEventListener('input', saveDraftSoon);
}
function buildAppGrid() {
  if (!$('wApp')) return;
  $('appLabel').textContent = L('fApp');
  $('appHint').textContent = L('fAppHint');
  $('wechatLabel').textContent = L('fWechatId');
  $('wechatHint').textContent = L('wechatHint');
  $('fWechatId').placeholder = L('fWechatIdPh');
  $('appGrid').innerHTML = APP_DEFS.map(d => `
    <button type="button" class="app-card ${d.cls}${S.apps.has(d.k) ? ' sel' : ''}" data-app="${d.k}" aria-pressed="${S.apps.has(d.k)}">
      <span class="check-badge"><svg viewBox="0 0 24 24"><path d="M4 12l6 6L20 7"/></svg></span>
      <span class="app-ic">${d.svg}</span>
      <span class="app-tx">
        <span class="app-tt">${esc(d.label[li()])}</span>
        <span class="app-ds">${esc(L(d.desc))}</span>
      </span>
    </button>`).join('');
  $$('#appGrid .app-card').forEach(b => b.onclick = () => {
    const k = b.dataset.app;
    S.apps.has(k) ? S.apps.delete(k) : S.apps.add(k);
    b.classList.toggle('sel', S.apps.has(k));
    b.setAttribute('aria-pressed', S.apps.has(k));
    $('wechatWrap').classList.toggle('hidden', !S.apps.has('wechat'));
    if (S.apps.has('wechat') && !S.apps.has('whatsapp')) {
      setTimeout(() => $('fWechatId')?.focus({ preventScroll:true }), 120);
    }
    clearErr('wApp'); saveDraftSoon();
  });
  $('wechatWrap').classList.toggle('hidden', !S.apps.has('wechat'));
}

/* ---------- toast ---------- */
let toastT = null;
function toast(msg, type='') {
  const el = $('toast'); if (!el) return; clearTimeout(toastT);
  el.className = 'toast' + (type?' '+type:''); el.textContent = msg; el.classList.remove('hidden');
  toastT = setTimeout(() => el.classList.add('hidden'), 3600);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText='position:fixed;left:-9999px'; document.body.appendChild(ta); ta.select(); try{document.execCommand('copy');}catch{} ta.remove(); }
  toast(L('copied'), 'ok');
}

/* ---------- connection probe + outbox ---------- */
const OUTBOX_KEY = 'iqfOutbox';
function outbox() { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; } }
function setOutbox(list) { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list.slice(-20))); } catch {} renderLiveUi(); }
function isDenied(e) { return /permission_denied|permission denied/i.test(String(e?.code || e?.message || '')); }

async function probeConnection() {
  if (S.probing) return S.connOk;
  S.probing = true;
  try {
    const u = await ensureAuth({ force: true });
    const p = ref(db, `publicInquiryStats/health/${u.uid}`);
    await set(p, Date.now());
    await remove(p).catch(() => {});
    S.connOk = true; S.statsOk = true;
  } catch (err) {
    S.connOk = false; S.statsOk = false;
    if (!isDenied(err)) console.warn('[inquiry] connection probe:', err?.code || err?.message);
  } finally { S.probing = false; renderLiveUi(); }
  return S.connOk;
}
async function writeInquiry(payload) {
  await ensureAuth({ force: true });
  const r = push(ref(db, 'publicInquiryQueue'));
  await set(r, payload);
  return r.key;
}
async function flushOutbox(manual = false) {
  if (S.flushing) return;
  const list = outbox();
  if (!list.length) { if (manual) await probeConnection(); return; }
  S.flushing = true;
  try {
    const ok = await probeConnection();
    if (!ok) { if (manual) toast(L('stillBlocked'), 'err'); return; }
    let sentLast = null;
    for (const item of outbox()) {
      try {
        const key = await writeInquiry(item.payload);
        setOutbox(outbox().filter(x => x.localId !== item.localId));
        incStats('submissions');
        if (item.localId === S.lastLocalId) sentLast = { payload: item.payload, key };
      } catch (err) {
        if (isDenied(err)) { S.connOk = false; S.statsOk = false; renderLiveUi(); break; }
        console.warn('[inquiry] flush failed:', err?.code || err?.message); break;
      }
    }
    if (sentLast) { clearDraft(); showSuccess(sentLast.payload, sentLast.key); toast(L('flushed'), 'ok'); }
    else if (manual && !outbox().length) toast(L('flushed'), 'ok');
  } finally { S.flushing = false; renderLiveUi(); }
}

/* ---------- stats ---------- */
function inc(path) {
  if (!S.statsOk) return;
  runTransaction(ref(db, path), n => (n || 0) + 1).catch(err => { if (isDenied(err)) { S.statsOk = false; renderLiveUi(); } });
}
function trackVisit() {
  const raw = (new URLSearchParams(location.search).get('src') || 'direct').toLowerCase();
  S.channel = /^[a-z0-9-]{1,24}$/.test(raw) ? raw : 'direct';
  if (!S.statsOk) return;
  const day = dkey(new Date());
  try { if (sessionStorage.getItem('iqfV:'+day)) return; sessionStorage.setItem('iqfV:'+day,'1'); } catch {}
  inc('publicInquiryStats/totals/visits'); inc(`publicInquiryStats/daily/${day}/visits`); inc(`publicInquiryStats/channels/${S.channel}`);
  if (S.channel === 'qr') {
    try { if (!sessionStorage.getItem('iqfS:'+day)) { sessionStorage.setItem('iqfS:'+day,'1');
      inc('publicInquiryStats/totals/scans'); inc(`publicInquiryStats/daily/${day}/scans`); } } catch {}
  }
}
function trackStart() {
  try { if (sessionStorage.getItem('iqfStart')) return; sessionStorage.setItem('iqfStart','1'); } catch {}
  inc('publicInquiryStats/totals/starts'); inc(`publicInquiryStats/daily/${dkey(new Date())}/starts`);
}
function incStats(kind) { inc(`publicInquiryStats/totals/${kind}`); inc(`publicInquiryStats/daily/${dkey(new Date())}/${kind}`); }

/* ---------- language + grids ---------- */
function applyLang() {
  document.documentElement.lang = S.lang==='zh'?'zh-Hant':'en';
  $('langEn').classList.toggle('active', S.lang==='en');
  $('langZh').classList.toggle('active', S.lang==='zh');
  $$('[data-i18n]').forEach(el => el.textContent = L(el.dataset.i18n));
  $$('[data-i18n-ph]').forEach(el => el.placeholder = L(el.dataset.i18nPh));
  buildGrids(); updateAge(); updateLangCount(); updateNav(); updateMob();
  if (S.step===4) renderReview();
  renderLiveUi();
}
function setLang(l){ S.lang=l; try{localStorage.setItem('iqfLang',l);}catch{} applyLang(); }

function buildGrids() {
  $('gradeGrid').innerHTML = GRADE_GROUPS.map(g => `
    <div class="grade-group">${g.label?`<span class="grade-glabel">${esc(L(g.label))}</span>`:'<span class="grade-glabel"></span>'}
      ${g.items.map(([v,en,zh])=>`<button type="button" class="chip${S.grade===v?' sel':''}" data-grade="${v}">${esc(S.lang==='zh'?zh:en)}</button>`).join('')}
    </div>`).join('');
  $$('#gradeGrid .chip').forEach(b => b.onclick = () => {
    S.grade = b.dataset.grade;
    $$('#gradeGrid .chip').forEach(x=>x.classList.toggle('sel', x.dataset.grade===S.grade));
    $('gradeOtherWrap').classList.toggle('hidden', S.grade!=='__other');
    if (S.grade==='__other') $('gradeOther').focus();
    clearErr('wGrade'); saveDraftSoon();
  });
  $('gradeOtherWrap').classList.toggle('hidden', S.grade!=='__other');
  $('subjGrid').innerHTML = SUBJ_DEFS.map(d => `
    <button type="button" class="subj-card ${d.cls}${S.subjects.has(d.k)?' sel':''}" data-subj="${d.k}" aria-pressed="${S.subjects.has(d.k)}">
      <span class="check-badge"><svg viewBox="0 0 24 24"><path d="M4 12l6 6L20 7"/></svg></span>
      <span class="subj-ic">${d.icon}</span><span class="subj-tt">${esc(L(d.label))}</span><span class="subj-ds">${esc(L(d.desc))}</span>
    </button>`).join('');
  $$('#subjGrid .subj-card').forEach(b => b.onclick = () => {
    const k=b.dataset.subj; S.subjects.has(k)?S.subjects.delete(k):S.subjects.add(k);
    b.classList.toggle('sel', S.subjects.has(k)); b.setAttribute('aria-pressed', S.subjects.has(k));
    clearErr('wSubjects'); saveDraftSoon();
  });
  $('centerGrid').innerHTML = CENTER_GROUPS.map(g => {
    const list = CENTERS.filter(c => c.group === g.id);
    if (!list.length) return '';
    const label = S.lang === 'zh'
      ? `${esc(g.zh)} <span>${esc(g.en)}</span>`
      : `${esc(g.en)} <span>${esc(g.zh)}</span>`;
    return `<div class="center-group">
      <div class="center-glabel">${label}</div>
      <div class="center-cards">${list.map(c => `
        <button type="button" class="center-card${S.center===c.id?' sel':''}" data-center="${c.id}" aria-pressed="${S.center===c.id}">
          <span class="check-badge"><svg viewBox="0 0 24 24"><path d="M4 12l6 6L20 7"/></svg></span>
          <span class="cc-code">${c.id}</span>
          <span class="cc-text">
            <span class="cc-name">${esc(S.lang==='zh'?c.zh:c.en)}</span>
            <span class="cc-alt">${esc(S.lang==='zh'?c.en:c.zh)}</span>
          </span>
        </button>`).join('')}</div>
    </div>`;
  }).join('');
  $$('#centerGrid .center-card').forEach(b => b.onclick = () => {
    S.center=b.dataset.center;
    $$('#centerGrid .center-card').forEach(x=>{x.classList.toggle('sel',x.dataset.center===S.center);x.setAttribute('aria-pressed',x.dataset.center===S.center);});
    clearErr('wCenter'); saveDraftSoon();
  });
  $('ocGrid').innerHTML = ['yes','no'].map(v=>`<button type="button" class="yn-card${S.oc===v?' sel':''}" data-oc="${v}">${esc(L(v))}</button>`).join('');
  $$('#ocGrid .yn-card').forEach(b => b.onclick = () => {
    S.oc=b.dataset.oc;
    $$('#ocGrid .yn-card').forEach(x=>x.classList.toggle('sel',x.dataset.oc===S.oc));
    $('ocNameWrap').classList.toggle('hidden', S.oc!=='yes');
    if (S.oc==='yes') $('ocName').focus();
    clearErr('wOc'); saveDraftSoon();
  });
  $('ocNameWrap').classList.toggle('hidden', S.oc!=='yes');
  buildAppGrid();
  $('discGrid').innerHTML = [{v:'yes',ic:'🤝',t:L('yes'),d:L('discYesD')},{v:'no',ic:'📞',t:L('no'),d:L('discNoD')}].map(d => `
    <button type="button" class="disc-card${S.disc===d.v?' sel':''}" data-disc="${d.v}" aria-pressed="${S.disc===d.v}">
      <span class="check-badge"><svg viewBox="0 0 24 24"><path d="M4 12l6 6L20 7"/></svg></span>
      <span class="dc-ic">${d.ic}</span><span class="subj-tt">${esc(d.t)}</span><span class="subj-ds">${esc(d.d)}</span>
    </button>`).join('');
  $$('#discGrid .disc-card').forEach(b => b.onclick = () => {
    S.disc=b.dataset.disc;
    $$('#discGrid .disc-card').forEach(x=>{x.classList.toggle('sel',x.dataset.disc===S.disc);x.setAttribute('aria-pressed',x.dataset.disc===S.disc);});
    $('callWrap').classList.toggle('hidden', S.disc!=='no');
    if (S.disc==='no') $('fCall').focus();
    clearErr('wDisc'); saveDraftSoon();
  });
  $('callWrap').classList.toggle('hidden', S.disc!=='no');
  $('langGrid').innerHTML = LANG_DEFS.map(d => `
    <button type="button" class="lang-chip${S.langs.has(d.k)?' sel':''}${S.langs.size>=2&&!S.langs.has(d.k)?' dim':''}" data-lang="${d.k}" aria-pressed="${S.langs.has(d.k)}">
      <span class="lang-badge">${d.badge}</span>${esc(L(d.label))}
    </button>`).join('');
  $$('#langGrid .lang-chip').forEach(b => b.onclick = () => {
    const k=b.dataset.lang;
    if (!S.langs.has(k) && S.langs.size>=2) {
      const g=$('langGrid'); g.classList.remove('shake'); void g.offsetWidth; g.classList.add('shake');
      $('langMaxHint').classList.remove('hidden'); setTimeout(()=>$('langMaxHint').classList.add('hidden'),2200); return;
    }
    S.langs.has(k)?S.langs.delete(k):S.langs.add(k);
    $$('#langGrid .lang-chip').forEach(x=>{x.classList.toggle('sel',S.langs.has(x.dataset.lang));x.classList.toggle('dim',S.langs.size>=2&&!S.langs.has(x.dataset.lang));x.setAttribute('aria-pressed',S.langs.has(x.dataset.lang));});
    updateLangCount(); clearErr('wLangs'); saveDraftSoon();
  });
  $('srcGrid').innerHTML = SRC_DEFS.map(d => `
    <button type="button" class="src-chip${S.src===d.k?' sel':''}" data-src="${d.k}" aria-pressed="${S.src===d.k}">
      <span>${d.icon}</span>${esc(d.l[li()])}
    </button>`).join('');
  $$('#srcGrid .src-chip').forEach(b => b.onclick = () => {
    S.src=b.dataset.src;
    $$('#srcGrid .src-chip').forEach(x=>{x.classList.toggle('sel',x.dataset.src===S.src);x.setAttribute('aria-pressed',x.dataset.src===S.src);});
    $('srcOtherWrap').classList.toggle('hidden', S.src!=='other');
    if (S.src==='other') $('srcOther').focus();
    clearErr('wSrc'); saveDraftSoon();
  });
  $('srcOtherWrap').classList.toggle('hidden', S.src!=='other');
  $('callChips').innerHTML = ['call1','call2','call3','call4'].map(k=>`<button type="button" class="call-chip" data-call="${k}">${esc(L(k))}</button>`).join('');
  $$('#callChips .call-chip').forEach(b => b.onclick = () => { $('fCall').value=L(b.dataset.call); clearErr('wCall'); saveDraftSoon(); });
  $('prefixChips').innerHTML = ['+853','+86','+852'].map(p=>`<button type="button" class="prefix-chip" data-prefix="${p}">${p}</button>`).join('');
  $$('#prefixChips .prefix-chip').forEach(b => b.onclick = () => {
    const inp=$('fPhone'); inp.value=b.dataset.prefix+' '+inp.value.replace(/^\+\d+\s*/,'').trim(); inp.focus(); clearErr('wPhone'); saveDraftSoon();
  });
  $('schoolList').innerHTML = SCHOOLS.map(s=>`<option value="${esc(s)}">`).join('');
}
function updateLangCount(){ $('langCount').textContent = `${S.langs.size} / 2`; }
function calcAge(dob) {
  if (!dob) return null;
  const b = new Date(dob+'T00:00:00'); if (isNaN(b)) return null;
  const now = new Date(); if (b>now) return { invalid:true };
  let y=now.getFullYear()-b.getFullYear(), m=now.getMonth()-b.getMonth();
  if (now.getDate()<b.getDate()) m--; if (m<0){y--;m+=12;}
  return { y, m };
}
function updateAge() {
  const chip=$('ageChip'), a=calcAge($('fDob').value);
  if (!a){chip.classList.add('hidden');return;}
  chip.classList.remove('hidden'); chip.classList.toggle('bad',!!a.invalid);
  chip.textContent = a.invalid?'—':`${a.y} ${L('ageYr')} ${a.m} ${L('ageMo')}`;
  chip.classList.remove('pop'); void chip.offsetWidth; chip.classList.add('pop');
}
function setErr(w,k){const el=$(w);if(!el)return;el.classList.add('invalid');let e=el.querySelector(':scope > .err');if(!e){e=document.createElement('small');e.className='err';el.appendChild(e);}e.textContent=L(k);}
function clearErr(w){const el=$(w);if(!el)return;el.classList.remove('invalid');el.querySelector(':scope > .err')?.remove();}
function validateStep(n) {
  let ok=true, first='';
  const bad=(w,k)=>{setErr(w,k);ok=false;if(!first)first=w;};
  if (n===1){['wName','wDob','wGrade','wSchool'].forEach(clearErr);
    if ($('fName').value.trim().length<2) bad('wName','errName');
    const a=calcAge($('fDob').value); if(!a||a.invalid||a.y>25) bad('wDob','errDob');
    if (!S.grade||(S.grade==='__other'&&!$('gradeOther').value.trim())) bad('wGrade','errGrade');
    if (!$('fSchool').value.trim()) bad('wSchool','errSchool');
  } else if (n===2){['wSubjects','wCenter','wOc','wOcName'].forEach(clearErr);
    if (!S.subjects.size) bad('wSubjects','errSubjects');
    if (!S.center) bad('wCenter','errCenter');
    if (!S.oc) bad('wOc','errOc');
    if (S.oc==='yes'&&!$('ocName').value.trim()) bad('wOcName','errOcName');
  } else if (n===3){['wPhone','wApp','wDisc','wCall','wLangs','wSrc','wSrcOther'].forEach(clearErr);
    const d=digits($('fPhone').value); if(d.length<6||d.length>15) bad('wPhone','errPhone');
    if (!S.apps.size) bad('wApp','errApp');
    if (!S.disc) bad('wDisc','errDisc');
    if (S.disc==='no'&&!$('fCall').value.trim()) bad('wCall','errCall');
    if (!S.langs.size) bad('wLangs','errLangs');
    if (!S.src) bad('wSrc','errSrc');
    if (S.src==='other'&&!$('srcOther').value.trim()) bad('wSrcOther','errSrcOther');
  } else { clearErr('wConsent'); if(!$('fConsent').checked) bad('wConsent','errConsent'); }
  if (!ok&&first){const w=$(first);w.scrollIntoView({behavior:reduced?'auto':'smooth',block:'center'});w.querySelector('input,button')?.focus({preventScroll:true});}
  return ok;
}
function goToStep(n, skip=false) {
  if (n>S.step&&!skip) for (let i=S.step;i<n;i++) if(!validateStep(i)) return;
  const dir = n>=S.step?'from-right':'from-left';
  S.step=n;
  $$('.form-step').forEach(f=>{const on=+f.dataset.step===n;f.classList.toggle('active',on);f.classList.remove('from-right','from-left');if(on){void f.offsetWidth;f.classList.add(dir);}});
  $$('#rail .rail-item').forEach(it=>{const s=+it.dataset.step;it.classList.toggle('active',s===n);it.classList.toggle('done',s<n||S.successShown);it.querySelector('.rail-dot').textContent=(s<n||S.successShown)?'✓':s;});
  updateNav(); updateMob();
  if (n===4) renderReview();
  $(`step${n}`).querySelector('h2')?.focus({preventScroll:true});
  $('formPanel').scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});
  saveDraftSoon();
}
function updateNav(){ $('navBack').classList.toggle('hidden',S.step===1); $('navBack').textContent=`← ${L('back')}`; $('navNext').classList.toggle('hidden',S.step===4); $('navNext').textContent=`${L('next')} →`; }
function updateMob(){ $('mobStepLabel').textContent=S.lang==='zh'?`第 ${S.step} 步，共 4 步`:`Step ${S.step} of 4`; $('mobStepName').textContent=L('rail'+S.step); $('mobBarFill').style.width=`${S.step/4*100}%`; }
function collect() {
  const a=calcAge($('fDob').value)||{};
  return {
    name:$('fName').value.trim(), birthday:$('fDob').value, ageYears:a.y??'', ageMonths:a.m??'',
    grade:S.grade==='__other'?$('gradeOther').value.trim():S.grade, school:$('fSchool').value.trim(),
    subjects:[...S.subjects], center:S.center,
    otherCenter:S.oc, otherCenterName:S.oc==='yes'?$('ocName').value.trim():'',
    phone:$('fPhone').value.trim(),
    contactApps:[...S.apps],
    wechatId:S.apps.has('wechat')?($('fWechatId')?.value||'').trim():'',
    discussion:S.disc, callbackTime:S.disc==='no'?$('fCall').value.trim():'',
    languages:[...S.langs], source:S.src, sourceOther:S.src==='other'?$('srcOther').value.trim():'',
    consent:$('fConsent').checked
  };
}
function renderReview() {
  const c=collect();
  const row=(k,v)=>`<dt>${esc(k)}</dt><dd>${esc(v||L('none'))}</dd>`;
  const sec=(t,g,rows)=>`<div class="rev-sec"><div class="rev-head"><span>${esc(t)}</span><button type="button" class="rev-edit" data-goto="${g}">${esc(L('reviewEdit'))}</button></div><dl>${rows}</dl></div>`;
  $('reviewBox').innerHTML =
    sec(L('step1h'),1,row(L('fName'),c.name)+row(L('dobL'),fmtDate(c.birthday))+row(L('age'),c.ageYears!==''?`${c.ageYears} ${L('ageYr')} ${c.ageMonths} ${L('ageMo')}`:'')+row(L('gradeL'),S.grade==='__other'?c.grade:gradeLabel(c.grade))+row(L('schoolL'),c.school))+
    sec(L('step2h'),2,row(L('thSubjects'),c.subjects.map(subjLabel).join(' · '))+row(L('thCenter'),centerLabel(c.center))+row(L('otherCenter'),c.otherCenter==='yes'?`${L('yes')} — ${c.otherCenterName}`:(c.otherCenter?L('no'):'')))+
    sec(L('step3h'),3,row(L('phoneL'),c.phone)+row(L('appL'),c.contactApps.map(appLabel).join(' · '))+(c.wechatId?row(L('wechatL'),c.wechatId):'')+row(L('discL'),c.discussion==='yes'?L('f2f'):(c.discussion==='no'?`${L('callAt')} ${c.callbackTime}`:''))+row(L('langsL'),c.languages.map(langLabel).join(' · '))+row(L('thSource'),c.source==='other'?`${srcLabel('other')} — ${c.sourceOther}`:srcLabel(c.source)));
  $$('#reviewBox .rev-edit').forEach(b=>b.onclick=()=>goToStep(+b.dataset.goto,true));
}
function snapshot(){return{v:4,at:Date.now(),step:S.step,f:{name:$('fName').value,dob:$('fDob').value,grade:S.grade,gradeOther:$('gradeOther').value,school:$('fSchool').value,subjects:[...S.subjects],center:S.center,oc:S.oc,ocName:$('ocName').value,phone:$('fPhone').value,apps:[...S.apps],wechatId:$('fWechatId')?.value||'',disc:S.disc,call:$('fCall').value,langs:[...S.langs],src:S.src,srcOther:$('srcOther').value,consent:$('fConsent').checked}};}
const saveDraftSoon = debounce(()=>{ if(S.successShown)return; try{localStorage.setItem('iqfDraft',JSON.stringify(snapshot()));}catch{} },500);
function clearDraft(){try{localStorage.removeItem('iqfDraft');}catch{}}
function applyDraft(d){
  const f=d.f||{};
  $('fName').value=f.name||'';$('fDob').value=f.dob||'';S.grade=f.grade||'';$('gradeOther').value=f.gradeOther||'';
  $('fSchool').value=f.school||'';S.subjects=new Set(f.subjects||[]);S.center=f.center||'';S.oc=f.oc||'';
  $('ocName').value=f.ocName||'';$('fPhone').value=f.phone||'';
  S.apps=new Set(f.apps||[]);
  if ($('fWechatId')) $('fWechatId').value=f.wechatId||'';
  S.disc=f.disc||'';$('fCall').value=f.call||'';S.langs=new Set(f.langs||[]);S.src=f.src||'';
  $('srcOther').value=f.srcOther||'';$('fConsent').checked=!!f.consent;
  buildGrids();updateAge();updateLangCount();goToStep(Math.min(4,Math.max(1,d.step||1)),true);
}

/* ---------- submit ---------- */
function showBlocked() {
  const box = $('submitErr');
  box.querySelector('.se-t').textContent = L('sendFailT');
  box.querySelector('.se-d').textContent = L('sendFailD');
  $('retryBtn').textContent = L('retry');
  $('copyAnswersBtn').textContent = L('copyAnswers');
  box.classList.remove('hidden');
  box.scrollIntoView({behavior:reduced?'auto':'smooth',block:'center'});
  renderLiveUi();
}
async function submitForm() {
  if ($('honey').value) return;
  for (let i=1;i<=3;i++) if(!validateStep(i)){goToStep(i,true);validateStep(i);return;}
  if (!validateStep(4)) return;
  let last=0; try{last=+localStorage.getItem('iqfLastSubmit')||0;}catch{}
  if (Date.now()-last<15000){toast(L('slowSubmit'),'err');return;}
  const btn=$('submitBtn'); btn.disabled=true; btn.querySelector('span').textContent=L('sending');
  $('submitErr').classList.add('hidden');
  const now=new Date();
  const payload={...collect(),v:4,status:'pending',channel:S.channel,lang:S.lang,createdAt:now.toISOString(),createdDate:dkey(now)};
  const localId = 'L' + now.getTime().toString(36) + Math.random().toString(36).slice(2,6);
  S.lastLocalId = localId;
  setOutbox([...outbox(), { localId, payload }]);
  try { localStorage.setItem('iqfLastSubmit', String(Date.now())); } catch {}
  try {
    if (S.connOk === false) await probeConnection();
    if (S.connOk === false) { showBlocked(); return; }
    const key = await writeInquiry(payload);
    setOutbox(outbox().filter(x => x.localId !== localId));
    incStats('submissions');
    clearDraft();
    showSuccess(payload, key);
  } catch (err) {
    if (isDenied(err)) { S.connOk = false; S.statsOk = false; }
    else console.warn('[inquiry] submit:', err?.code || err?.message);
    showBlocked();
  } finally { btn.disabled=false; btn.querySelector('span').textContent=L('submit'); renderLiveUi(); }
}
function showSuccess(p,id){
  S.successShown=true;
  $('inqForm').classList.add('hidden'); $('draftBanner').classList.add('hidden'); $('successView').classList.remove('hidden');
  $('successRef').textContent=String(id).slice(-6).toUpperCase();
  $('successName').textContent=p.name; $('successCenter').textContent=centerLabel(p.center);
  $('successSubjects').innerHTML=(p.subjects||[]).map(k=>{const d=SUBJ_DEFS.find(x=>x.k===k);return `<span class="subj-mini ${d?d.cls:''}">${esc(subjLabel(k))}</span>`;}).join('');
  $('successLangs').textContent=`${L('langsL')}: ${(p.languages||[]).map(langLabel).join(' · ')}`;
  $$('#rail .rail-item').forEach(it=>{it.classList.add('done');it.classList.remove('active');it.querySelector('.rail-dot').textContent='✓';});
  $('mobBarFill').style.width='100%';
  renderLiveUi();
  $('formPanel').scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});
  confetti();
}
function resetForAnother(){
  S.successShown=false; S.lastLocalId='';
  ['fName','fDob','gradeOther','fSchool','ocName'].forEach(id=>$(id).value='');
  S.grade='';S.subjects=new Set();S.oc='';
  buildGrids();updateAge();
  $('successView').classList.add('hidden');$('inqForm').classList.remove('hidden');
  goToStep(1,true); renderLiveUi();
}
function answersText(){
  const c=collect();
  return [
    `${L('fName')}: ${c.name}`,`${L('dobL')}: ${c.birthday}`,
    `${L('gradeL')}: ${S.grade==='__other'?c.grade:gradeLabel(c.grade)}`,`${L('schoolL')}: ${c.school}`,
    `${L('thSubjects')}: ${c.subjects.map(subjLabel).join(', ')}`,`${L('thCenter')}: ${centerLabel(c.center)}`,
    `${L('phoneL')}: ${c.phone}`,`${L('appL')}: ${c.contactApps.map(appLabel).join(', ')}`,
    c.wechatId?`${L('wechatL')}: ${c.wechatId}`:'',
    `${L('discL')}: ${c.discussion==='yes'?L('f2f'):c.callbackTime}`,
    `${L('langsL')}: ${c.languages.map(langLabel).join(', ')}`,
    `${L('thSource')}: ${c.source==='other'?c.sourceOther:srcLabel(c.source)}`,
    `${L('otherCenter')}: ${c.otherCenter==='yes'?c.otherCenterName:L('no')}`
  ].filter(Boolean).join('\n');
}

/* ---------- confetti ---------- */
let confettiRunning=false;
function confetti(){
  if (reduced||confettiRunning) return; confettiRunning=true;
  const c=$('confettiCanvas'),ctx=c.getContext('2d'),dpr=Math.min(2,devicePixelRatio||1);
  c.width=innerWidth*dpr;c.height=innerHeight*dpr;c.style.width=innerWidth+'px';c.style.height=innerHeight+'px';ctx.setTransform(dpr,0,0,dpr,0,0);
  const cols=['#118ab2','#06d6a0','#ffd166','#ef476f','#8b5cf6','#87ceeb'];
  const ps=Array.from({length:140},(_,i)=>({x:innerWidth/2+(Math.random()-.5)*260,y:innerHeight*.32,vx:(Math.random()-.5)*10,vy:-Math.random()*11-4,s:Math.random()*7+4,r:Math.random()*Math.PI,vr:(Math.random()-.5)*.3,c:cols[i%6],life:0}));
  const start=performance.now();let t0=start;
  (function tick(t){const dt=Math.min(32,t-t0);t0=t;ctx.clearRect(0,0,innerWidth,innerHeight);let alive=false;
    for(const p of ps){p.vy+=.28;p.vx*=.99;p.x+=p.vx;p.y+=p.vy;p.r+=p.vr;p.life+=dt;
      if(p.y<innerHeight+30&&p.life<2600){alive=true;ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.r);ctx.globalAlpha=Math.max(0,1-p.life/2400);ctx.fillStyle=p.c;ctx.fillRect(-p.s/2,-p.s/2,p.s,p.s*.6);ctx.restore();}}
    if(alive&&t-start<2800)requestAnimationFrame(tick);else{ctx.clearRect(0,0,innerWidth,innerHeight);confettiRunning=false;}
  })(start);
}
function setupParallax(){
  if(reduced||!matchMedia('(hover:hover)').matches)return;
  const gs=$$('.glyphs .g');let ticking=false;
  addEventListener('scroll',()=>{if(ticking)return;ticking=true;requestAnimationFrame(()=>{const y=scrollY;gs.forEach(g=>g.style.transform=`translateY(${(-y*+g.dataset.d).toFixed(1)}px)`);ticking=false;});},{passive:true});
}

/* ---------- boot ---------- */
async function boot(){
  try{S.lang=localStorage.getItem('iqfLang')||((navigator.language||'').toLowerCase().startsWith('zh')?'zh':'en');}catch{S.lang='en';}
  ensureContactAppField();
  applyLang();
  initBrandLogo();
  ensureLiveUi();
  $('fDob').max=dkey(new Date()); $('fDob').min='1990-01-01';
  $('langEn').onclick=()=>setLang('en'); $('langZh').onclick=()=>setLang('zh');
  $('inqForm').addEventListener('submit',e=>{e.preventDefault();submitForm();});
  $('navNext').onclick=()=>goToStep(Math.min(4,S.step+1));
  $('navBack').onclick=()=>goToStep(Math.max(1,S.step-1),true);
  $('retryBtn').onclick=async()=>{ $('retryBtn').disabled=true; await flushOutbox(true); if(outbox().length) showBlocked(); $('retryBtn').disabled=false; };
  $('copyAnswersBtn').onclick=()=>copyText(answersText());
  $('againBtn').onclick=resetForAnother;
  $('printSummaryBtn').onclick=()=>window.print();
  [['fName','wName'],['fDob','wDob'],['gradeOther','wGrade'],['fSchool','wSchool'],['ocName','wOcName'],['fPhone','wPhone'],['fCall','wCall'],['srcOther','wSrcOther']].forEach(([id,w])=>$(id).addEventListener('input',()=>{clearErr(w);saveDraftSoon();}));
  $('fDob').addEventListener('input',updateAge);
  $('fConsent').addEventListener('change',()=>{clearErr('wConsent');saveDraftSoon();});
  $('inqForm').addEventListener('input',saveDraftSoon);
  $('inqForm').addEventListener('change',saveDraftSoon);
  $('inqForm').addEventListener('focusin',trackStart,{once:true});
  $('inqForm').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'&&['text','tel','date'].includes(e.target.type)){e.preventDefault();if(S.step<4)goToStep(S.step+1);}});
  let draft=null;try{draft=JSON.parse(localStorage.getItem('iqfDraft')||'null');}catch{}
  if(draft&&draft.f&&(draft.f.name||draft.f.phone)&&Date.now()-draft.at<7*86400000){
    $('draftBanner').classList.remove('hidden');
    $('draftResume').onclick=()=>{$('draftBanner').classList.add('hidden');applyDraft(draft);};
    $('draftFresh').onclick=()=>{$('draftBanner').classList.add('hidden');clearDraft();};
  }
  addEventListener('offline',()=>{S.connOk=false;S.statsOk=false;renderLiveUi();toast(L('offline'),'err');});
  addEventListener('online',async()=>{toast(L('online'));await probeConnection();trackVisit();flushOutbox();});
  document.addEventListener('visibilitychange',async()=>{if(document.visibilityState==='visible'&&authBootstrapped){await probeConnection();flushOutbox();}});
  setupParallax();

  await probeConnection();
  trackVisit();
  await flushOutbox();
  setInterval(()=>{ if(outbox().length || S.connOk===false) flushOutbox(); }, 45000);
}
boot();