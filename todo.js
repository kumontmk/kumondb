// todo.js — To Do List (Team & Personal Kanban) · managers only
import { db } from './auth.js';
import {
  ref, get, set, update, push, remove, onValue, runTransaction,
  query, orderByChild, equalTo
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t, currentLanguage, applyI18n } from './todo-i18n.js';

const auth = getAuth();
const MASTER_ADMIN_EMAIL = 'kumonchamps@gmail.com';
const ORDER_STEP = 1024;
const PALETTE = ['#2f6fb2','#3aa7dd','#12a594','#3f9d4e','#f2b100','#e5484d','#d6409f','#7c5cd6','#64748b'];
const PRI = {
  urgent:{ color:'#e5484d', rank:0, icon:'⚑' },
  high:  { color:'#f2b100', rank:1, icon:'⚑' },
  medium:{ color:'#2f6fb2', rank:2, icon:'⚑' },
  low:   { color:'#64748b', rank:3, icon:'⚑' }
};
const EDITABLE = ['title','description','columnId','priority','dueDate','dueTime','labels','assignees',
  'studentKC','studentName','centerId','eventTitle','eventUrl','checklist','attachments'];

/* ---------------- helpers ---------------- */
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = o => JSON.parse(JSON.stringify(o ?? null));
const tt = (k, f) => { try { const s = t(k); return s && s !== k ? s : f; } catch { return f; } };
const getLang = () => { const l = typeof currentLanguage === 'function' ? currentLanguage() : currentLanguage; return l === 'zh-TW' ? 'zh-TW' : 'en'; };
const locale = () => getLang() === 'zh-TW' ? 'zh-TW' : 'en-US';
const num = v => (typeof v === 'number' && isFinite(v)) ? v : null;
const newKey = path => push(ref(db, path)).key;
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const offsetKey = n => { const d = new Date(); d.setDate(d.getDate()+n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const fmtDate = key => {
  if (!key) return '';
  const d = new Date(key + 'T00:00:00');
  if (isNaN(d)) return key;
  const opt = { month:'short', day:'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opt.year = 'numeric';
  return new Intl.DateTimeFormat(locale(), opt).format(d);
};
const fmtDT = ts => { if (!ts) return ''; const d = new Date(ts); return isNaN(d) ? '' : new Intl.DateTimeFormat(locale(), { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }).format(d); };
const timeAgo = ts => {
  const s = Math.floor((Date.now()-ts)/1000);
  if (s < 60) return tt('todo.justNow','just now');
  if (s < 3600) return `${Math.floor(s/60)}m`;
  if (s < 86400) return `${Math.floor(s/3600)}h`;
  return `${Math.floor(s/86400)}d`;
};
const initials = name => {
  const parts = String(name||'').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
};
const hashHue = str => { let h = 0; const s = String(str||'').toLowerCase(); for (let i=0;i<s.length;i++) h = ((h<<5)-h+s.charCodeAt(i))|0; return PALETTE[Math.abs(h)%PALETTE.length]; };
const norm = v => String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
const positionsOf = o => !o ? [] : Array.isArray(o.positions) ? o.positions.filter(Boolean) : o.position ? [o.position] : [];
const isMgmt = ps => ps.map(p=>String(p).trim().toLowerCase()).some(p => p==='manager' || p==='master admin');
const fmtBytes = n => n > 1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1,Math.round(n/1024))+' KB';
const applyI18nSafe = () => { try { if (typeof applyI18n === 'function') applyI18n(); } catch {} };

/* ---------------- state ---------------- */
const S = {
  uid:null, email:'', displayName:'', isAdmin:false, employeeId:null,
  ready:false, boardKey:'team', boardPath:'todoBoards/team', unsubBoard:null,
  data:{ columns:{}, cards:{}, labels:{}, meta:{} },
  directory:[], dirById:{}, centers:{},
  filters:{ q:'', assignee:'', label:'', priority:'', due:'', sort:'manual', dir:1, mine:false, hideDone:false },
  view:'board', selected:new Set(), calCursor:new Date(),
  drawer:null, composerCol:null, composerText:'', addingCol:false, newColColor:PALETTE[0],
  renamingCol:null, savedViews:[], notifs:{}, pendingCard:null, pendingView:null,
  suppressClickUntil:0, undo:null, renderQueued:false, renderDeferred:false, firstSnapshot:false
};
const myIds = () => [S.uid, S.employeeId].filter(Boolean).map(String);

/* ---------------- toast & undo ---------------- */
function toast(msg, type='', action=null, ms=3200){
  const host = $('#toastHost');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${esc(msg)}</span>` +
    (action ? `<button class="toast-action" type="button">${esc(action.label)}</button>` : '') +
    `<button class="toast-x" type="button">✕</button>`;
  const kill = () => { el.remove(); };
  el.querySelector('.toast-x').onclick = kill;
  if (action) el.querySelector('.toast-action').onclick = () => { kill(); action.fn(); };
  host.appendChild(el);
  setTimeout(kill, ms);
  return kill;
}
function offerUndo(msg, restore){
  if (S.undo) { clearTimeout(S.undo.timer); S.undo = null; }
  const entry = { restore };
  const kill = toast(msg, '', { label: tt('todo.undo','Undo'), fn: () => { S.undo = null; entry.restore(); toast(tt('todo.restored','Restored'),'success'); } }, 8000);
  entry.timer = setTimeout(() => { if (S.undo === entry) S.undo = null; }, 8000);
  entry.kill = kill;
  S.undo = entry;
}

/* ---------------- modal ---------------- */
let modalResolve = null;
let modalLastFocus = null;

function settleModal(result){
  const resolve = modalResolve;
  modalResolve = null;
  if (resolve) resolve(result);
}
function closeModal(result=null){
  const root = $('#modalRoot');
  const hadModal = !!root.firstElementChild;
  root.innerHTML = '';
  const back = modalLastFocus;
  modalLastFocus = null;
  settleModal(result);
  if (hadModal && back && back.isConnected && typeof back.focus === 'function') {
    try { back.focus(); } catch {}
  }
}
function openModal(html, onMount){
  const root = $('#modalRoot');
  if (root.firstElementChild) closeModal(null);
  modalLastFocus = document.activeElement;
  root.innerHTML = `<div class="modal"><div class="modal-box" role="dialog" aria-modal="true">${html}</div></div>`;
  const scrim = root.firstElementChild;
  const box = scrim.firstElementChild;
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) closeModal(null); });
  box.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = $$('button, input, textarea, select, a[href]', box)
      .filter(el => !el.disabled && el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  if (onMount) onMount(root);
  return root;
}
function focusModal(sel){
  const el = $(sel, $('#modalRoot'));
  if (el) { try { el.focus(); } catch {} }
}
function confirmModal(title, msg, okText, danger=true){
  return new Promise(resolve => {
    openModal(`<h3>${esc(title)}</h3><p>${esc(msg)}</p>
      <div class="modal-actions">
        <button class="btn secondary" type="button" data-m="cancel">${esc(tt('todo.cancel','Cancel'))}</button>
        <button class="btn ${danger?'danger':'primary'}" type="button" data-m="ok">${esc(okText)}</button>
      </div>`, root => {
      root.querySelector('[data-m="cancel"]').onclick = () => closeModal(false);
      root.querySelector('[data-m="ok"]').onclick = () => closeModal(true);
    });
    modalResolve = resolve;
    focusModal(danger ? '[data-m="cancel"]' : '[data-m="ok"]');
  });
}
function promptModal(title, ph, okText){
  return new Promise(resolve => {
    openModal(`<h3>${esc(title)}</h3>
      <input type="text" id="mPromptInput" maxlength="40" placeholder="${esc(ph)}">
      <div class="modal-actions">
        <button class="btn secondary" type="button" data-m="cancel">${esc(tt('todo.cancel','Cancel'))}</button>
        <button class="btn primary" type="button" data-m="ok">${esc(okText)}</button>
      </div>`, root => {
      const inp = root.querySelector('#mPromptInput');
      const ok = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } closeModal(v); };
      root.querySelector('[data-m="cancel"]').onclick = () => closeModal(null);
      root.querySelector('[data-m="ok"]').onclick = ok;
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    });
    modalResolve = resolve;
    focusModal('#mPromptInput');
  });
}
async function copyText(text){
  try { await navigator.clipboard.writeText(text); toast(tt('todo.copied','Copied'),'success'); }
  catch {
    openModal(`<h3>${esc(tt('todo.copySummary','Copy summary'))}</h3>
      <textarea class="copy-area" readonly>${esc(text)}</textarea>
      <div class="modal-actions"><button class="btn primary" type="button" data-m="ok">${esc(tt('todo.close','Close'))}</button></div>`,
      root => {
        const ta = root.querySelector('textarea'); ta.focus(); ta.select();
        try { document.execCommand('copy'); } catch {}
        root.querySelector('[data-m="ok"]').onclick = () => closeModal(null);
      });
  }
}
/* ---------------- data access ---------------- */
const cardRef = id => ref(db, `${S.boardPath}/cards/${id}`);
const colRef = id => ref(db, `${S.boardPath}/columns/${id}`);
const boardRef = () => ref(db, S.boardPath);
const colsSorted = () => Object.entries(S.data.columns||{}).map(([id,c])=>({id,...c})).sort((a,b)=>(a.order||0)-(b.order||0));
const allCards = () => Object.entries(S.data.cards||{}).map(([id,c])=>({id,...c}));
const cardsIn = colId => allCards().filter(c=>c.columnId===colId).sort((a,b)=>(a.order||0)-(b.order||0));
const maxOrder = list => list.reduce((m,x)=>Math.max(m, x.order||0), 0);
const doneCol = () => colsSorted().find(c=>c.isDone) || null;
const isDoneCard = c => !!c.completedAt || !!S.data.columns?.[c.columnId]?.isDone;
const dirEntry = id => S.dirById[String(id)] || null;
const personName = id => dirEntry(id)?.name || tt('todo.unknown','Unknown');

function pushActivity(card, entry){
  card.activity = [...(card.activity||[]), entry].slice(-60);
}
function activityText(a){
  const by = esc(a.by || '');
  switch (a.kind) {
    case 'created': return `<b>${by}</b> ${esc(tt('todo.actCreated','created this card'))}`;
    case 'moved': return `<b>${by}</b> ${esc(tt('todo.actMoved','moved'))} ${esc(a.a||'')} → ${esc(a.b||'')}`;
    case 'done': return `<b>${by}</b> ${esc(tt('todo.actDone','marked done'))} ✅`;
    case 'edited': return `<b>${by}</b> ${esc(tt('todo.actEdited','edited details'))}`;
    case 'comment': return `<b>${by}</b> ${esc(tt('todo.actComment','commented'))} 💬`;
    case 'due': return `<b>${by}</b> ${esc(tt('todo.actDue','changed due date'))} 📅 ${esc(a.b||'')}`;
    default: return `<b>${by}</b> ${esc(a.kind||'')}`;
  }
}

/* ---------------- notifications ---------------- */
function notifyUids(uids, payload){
  const targets = [...new Set(uids.filter(Boolean).map(String))].filter(u => u !== S.uid);
  targets.forEach(u => {
    push(ref(db, `todoNotifications/${u}`), {
      ...payload, boardKey:S.boardKey, actorName:S.displayName, at:Date.now(), read:false
    }).catch(()=>{});
  });
}
const assigneeUids = ids => (ids||[]).map(id => dirEntry(id)?.uid).filter(Boolean);
function notifyAssigned(card, addedIds){
  if (!addedIds.length) return;
  notifyUids(assigneeUids(addedIds), { kind:'assigned', cardId:card.id, cardTitle:card.title });
}
function notifyDone(card){
  notifyUids([card.createdBy, ...assigneeUids(card.assignees)], { kind:'done', cardId:card.id, cardTitle:card.title });
}
function notifyComment(card){
  notifyUids([card.createdBy, ...assigneeUids(card.assignees)], { kind:'comment', cardId:card.id, cardTitle:card.title });
}
function dueSoonItems(){
  const t0 = todayKey(), t2 = offsetKey(2);
  return allCards().filter(c => !isDoneCard(c) && c.dueDate && c.dueDate >= t0 && c.dueDate <= t2 &&
    (c.assignees||[]).some(a => myIds().includes(String(a))));
}
function renderNotifs(){
  const items = Object.entries(S.notifs||{}).map(([id,n])=>({id,...n})).sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,30);
  const unread = items.filter(n=>!n.read).length;
  const badge = $('#notifBadge');
  badge.style.display = unread ? 'block' : 'none';
  badge.textContent = unread > 99 ? '99+' : String(unread);
  const list = $('#notifList');
  const soon = dueSoonItems();
  let html = '';
  if (soon.length) {
    html += `<div class="notif-section">${esc(tt('todo.dueSoon','Due soon'))}</div>`;
    html += soon.map(c => `<div class="notif-item due" data-local-card="${esc(c.id)}">
      <div class="notif-icon">⏰</div><div class="notif-body">
      <div class="notif-title">${esc(c.title)}</div>
      <div class="notif-meta">📅 ${esc(fmtDate(c.dueDate))}</div></div></div>`).join('');
  }
  if (items.length) {
    html += `<div class="notif-section">${esc(tt('todo.notifTitle','Notifications'))}</div>`;
    html += items.map(n => {
      const icon = n.kind==='done' ? '✅' : n.kind==='comment' ? '💬' : '📌';
      const verb = n.kind==='done' ? tt('todo.notifDone','moved to Done') : n.kind==='comment' ? tt('todo.notifComment','commented on') : tt('todo.notifAssigned','assigned you to');
      return `<div class="notif-item ${n.read?'':'unread'} ${esc(n.kind||'')}" data-notif-id="${esc(n.id)}" data-card="${esc(n.cardId||'')}" data-board="${esc(n.boardKey||'team')}">
        <div class="notif-icon">${icon}</div><div class="notif-body">
        <div class="notif-title">${esc(n.actorName||'')} ${esc(verb)} “${esc(n.cardTitle||'')}”</div>
        <div class="notif-meta">${esc(n.boardKey==='personal'?tt('todo.personal','Personal'):tt('todo.team','Team'))} · ${esc(timeAgo(n.at||0))}</div></div></div>`;
    }).join('');
  }
  list.innerHTML = html || `<div class="notif-empty">${esc(tt('todo.notifEmpty','No notifications'))}</div>`;
}
function openCardFromNotif(boardKey, cardId){
  if (!cardId) return;
  if (boardKey !== S.boardKey) { S.pendingCard = { id:cardId }; switchBoard(boardKey); }
  else if (S.data.cards?.[cardId]) openDrawer(cardId);
  else toast(tt('todo.cardGone','Card no longer exists'),'error');
}

/* ---------------- filters & sorting ---------------- */
function labelName(id){ return S.data.labels?.[id]?.name || ''; }
function matchesFilters(c){
  const f = S.filters;
  if (f.hideDone && isDoneCard(c)) return false;
  if (f.mine && !(c.assignees||[]).some(a=>myIds().includes(String(a))) && !myIds().includes(String(c.createdBy))) return false;
  if (f.assignee && !(c.assignees||[]).map(String).includes(f.assignee)) return false;
  if (f.label && !(c.labels||[]).includes(f.label)) return false;
  if (f.priority && (c.priority||'medium') !== f.priority) return false;
  if (f.due) {
    const t0 = todayKey();
    if (f.due==='none' && c.dueDate) return false;
    if (f.due==='none' && !c.dueDate) return true;
    if (!c.dueDate) return false;
    if (f.due==='overdue' && !(c.dueDate < t0 && !isDoneCard(c))) return false;
    if (f.due==='today' && c.dueDate !== t0) return false;
    if (f.due==='week' && !(c.dueDate >= t0 && c.dueDate <= offsetKey(7))) return false;
  }
  if (f.q) {
    const hay = [c.title, c.description, c.studentName, c.studentKC, c.eventTitle, ...(c.labels||[]).map(labelName)].join(' ').toLowerCase();
    if (!hay.includes(f.q.toLowerCase())) return false;
  }
  return true;
}
function sortCards(list){
  const { sort, dir } = S.filters;
  const cmp = {
    manual: (a,b)=>(a.order||0)-(b.order||0),
    due: (a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'),
    created: (a,b)=>(b.createdAt||0)-(a.createdAt||0),
    updated: (a,b)=>(b.updatedAt||0)-(a.updatedAt||0),
    priority: (a,b)=>(PRI[a.priority||'medium'].rank)-(PRI[b.priority||'medium'].rank),
    title: (a,b)=>String(a.title||'').localeCompare(String(b.title||''), locale())
  }[sort] || ((a,b)=>(a.order||0)-(b.order||0));
  return [...list].sort((a,b)=>cmp(a,b)*dir);
}
const filteredCards = () => sortCards(allCards().filter(matchesFilters));

/* ---------------- shared HTML bits ---------------- */
function avatarHTML(id, extra=''){
  const p = dirEntry(id);
  const name = p?.name || '?';
  return `<span class="avatar ${p?.kind==='manager'?'mgr':''} ${extra}" style="background:${hashHue(name)}" title="${esc(name)}">${esc(initials(name))}</span>`;
}
function avatarsHTML(ids, max=3){
  const list = (ids||[]).slice(0, max);
  const more = (ids||[]).length - list.length;
  return list.map(id=>avatarHTML(id)).join('') + (more>0 ? `<span class="avatar more">+${more}</span>` : '');
}
function dueBadgeHTML(c){
  if (!c.dueDate) return '';
  const done = isDoneCard(c);
  const t0 = todayKey();
  const cls = done ? 'due-done' : c.dueDate < t0 ? 'due-over' : c.dueDate === t0 ? 'due-today' : '';
  const icon = done ? '✅' : '📅';
  return `<span class="k-badge ${cls}">${icon} ${esc(fmtDate(c.dueDate))}${c.dueTime?' '+esc(c.dueTime):''}</span>`;
}
function priBadgeHTML(c){
  const p = PRI[c.priority||'medium'];
  return `<span class="k-badge pri" style="background:${p.color}">${p.icon} ${esc(tt('todo.pri_'+(c.priority||'medium'), c.priority||'medium'))}</span>`;
}
function checkStats(c){
  const list = c.checklist||[];
  return { total:list.length, done:list.filter(i=>i.done).length };
}

/* ---------------- board view ---------------- */
function cardHTML(c){
  const labels = (c.labels||[]).map(id=>S.data.labels?.[id]).filter(Boolean);
  const cs = checkStats(c);
  const done = isDoneCard(c);
  return `<article class="k-card ${done?'is-done':''}" data-card="${esc(c.id)}" tabindex="0" aria-label="${esc(c.title)}">
    ${labels.length?`<div class="strips">${labels.slice(0,5).map(l=>`<span class="strip" style="background:${esc(l.color)}" title="${esc(l.name)}"></span>`).join('')}</div>`:''}
    <div class="k-title">${esc(c.title)}</div>
    <div class="k-badges">
      ${priBadgeHTML(c)}${dueBadgeHTML(c)}
      ${c.studentKC||c.studentName?`<span class="k-badge stu">🎓 ${esc(c.studentName||c.studentKC)}</span>`:''}
      ${c.centerId&&S.centers[c.centerId]?`<span class="k-badge ctr">🏢 ${esc(S.centers[c.centerId].name||c.centerId)}</span>`:''}
      ${c.eventTitle?`<span class="k-badge evt">🔗 ${esc(c.eventTitle)}</span>`:''}
      ${(c.comments||[]).length?`<span class="k-badge">💬 ${c.comments.length}</span>`:''}
      ${(c.attachments||[]).length?`<span class="k-badge">📎 ${c.attachments.length}</span>`:''}
    </div>
    <div class="k-foot">
      ${cs.total?`<div class="k-check"><span class="k-check-num">✓ ${cs.done}/${cs.total}</span><div class="k-check-bar"><div class="k-check-fill" style="width:${Math.round(cs.done/cs.total*100)}%"></div></div></div>`:'<div class="k-check"></div>'}
      <div class="k-avatars">${avatarsHTML(c.assignees)}</div>
    </div>
  </article>`;
}
function composerHTML(colId){
  if (S.composerCol === colId) {
    return `<div class="composer">
      <textarea id="composerInput" rows="2" placeholder="${esc(tt('todo.cardTitlePh','Card title…'))}">${esc(S.composerText)}</textarea>
      <div class="composer-actions">
        <button class="btn small primary" type="button" data-action="composer-add" data-col="${esc(colId)}">${esc(tt('todo.add','Add'))}</button>
        <button class="btn small ghost" type="button" data-action="composer-cancel">✕</button>
      </div></div>`;
  }
  return `<button class="add-card" type="button" data-action="add-card" data-col="${esc(colId)}">＋ ${esc(tt('todo.addCard','Add card'))}</button>`;
}
function colHTML(c, i){
  const all = cardsIn(c.id);
  const visible = sortCards(all.filter(matchesFilters));
  const over = c.wip && all.length > c.wip;
  const title = S.renamingCol === c.id
    ? `<input class="col-rename" data-col="${esc(c.id)}" value="${esc(c.title)}" maxlength="40">`
    : `<h3 class="col-title" title="${esc(c.title)}">${esc(c.title)}</h3>`;
  return `<section class="k-col" data-col="${esc(c.id)}" style="--cc:${esc(c.color||'#2f6fb2')};--i:${i}">
    <header class="k-col-head">
      <button class="col-grip" type="button" data-col="${esc(c.id)}" title="${esc(tt('todo.dragColumn','Drag to reorder'))}">⠿</button>
      <span class="col-dot"></span>${title}
      ${over?`<span class="col-wip">⚠ ${all.length}/${c.wip}</span>`:''}
      <span class="col-count">${visible.length}</span>
      <button class="col-menu-btn" type="button" data-action="col-menu" data-col="${esc(c.id)}">⋯</button>
    </header>
    <div class="k-cards" data-col="${esc(c.id)}">${visible.map(cardHTML).join('') || `<div class="hint k-empty" style="text-align:center;padding:.6rem 0">${esc(tt('todo.noCards','No cards'))}</div>`}</div>
    <div class="k-composer">${composerHTML(c.id)}</div>
  </section>`;
}
function addColTileHTML(){
  if (S.addingCol) {
    return `<div class="add-col-tile"><div class="add-col-form">
      <input type="text" id="newColTitle" maxlength="40" placeholder="${esc(tt('todo.colNamePh','Column name…'))}">
      <div class="swatch-row">${PALETTE.map(p=>`<button class="swatch ${S.newColColor===p?'selected':''}" type="button" data-action="new-col-color" data-color="${p}" style="background:${p}"></button>`).join('')}</div>
      <div class="composer-actions">
        <button class="btn small primary" type="button" data-action="add-col-submit">${esc(tt('todo.addColumn','Add column'))}</button>
        <button class="btn small ghost" type="button" data-action="add-col-cancel">✕</button>
      </div></div></div>`;
  }
  return `<div class="add-col-tile"><button class="add-col-btn" type="button" data-action="add-col">＋ ${esc(tt('todo.addColumn','Add column'))}</button></div>`;
}
function emptyHeroHTML(){
  return `<div class="empty-hero">
    <div class="empty-emoji">🗂️</div>
    <h2>${esc(tt('todo.emptyTitle','This board is empty'))}</h2>
    <p>${esc(tt('todo.emptyBody','Create your first column, or load a sample board to see how everything works.'))}</p>
    <div class="empty-actions">
      <button class="btn primary" type="button" data-action="add-col">＋ ${esc(tt('todo.addColumn','Add column'))}</button>
      ${S.boardKey==='team'?`<button class="btn ghost" type="button" data-action="sample">✨ ${esc(tt('todo.loadSample','Load sample board'))}</button>`:''}
    </div></div>`;
}
function renderBoard(){
  const wrap = $('#boardCols');
  const cols = colsSorted();
  const scroll = wrap.scrollLeft;
  const tops = {}; $$('.k-cards', wrap).forEach(el => tops[el.dataset.col] = el.scrollTop);
  wrap.innerHTML = cols.length ? cols.map(colHTML).join('') + addColTileHTML() : emptyHeroHTML();
  wrap.scrollLeft = scroll;
  $$('.k-cards', wrap).forEach(el => { if (tops[el.dataset.col]) el.scrollTop = tops[el.dataset.col]; });
  const hint = $('#dragHint');
  if (hint) {
    hint.textContent = cols.length ? tt('todo.dragHint','Drag cards to reorder · long-press on touch · ⌘/Ctrl + arrow keys') : '';
    hint.style.display = cols.length ? '' : 'none';
  }
  if (S.composerCol) { const ta = $('#composerInput'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }
  if (S.renamingCol) { const inp = $('.col-rename'); if (inp) { inp.focus(); inp.select(); } }
  if (S.addingCol) { const inp = $('#newColTitle'); if (inp) inp.focus(); }
}

/* ---------------- table view ---------------- */
function renderTable(){
  const wrap = $('#tableWrap');
  const rows = filteredCards();
  const sel = S.selected;
  const f = S.filters;
  const arrow = k => f.sort===k ? (f.dir===1?' ▲':' ▼') : '';
  const cols = colsSorted();
  const labels = Object.entries(S.data.labels||{});
  const bulk = sel.size ? `<div class="bulk-bar">
      <strong>${sel.size} ${esc(tt('todo.selected','selected'))}</strong>
      <select id="bulkMove"><option value="">${esc(tt('todo.moveTo','Move to…'))}</option>${cols.map(c=>`<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('')}</select>
      <button class="btn small secondary" type="button" data-action="bulk-done">✅ ${esc(tt('todo.markDone','Mark done'))}</button>
      <select id="bulkLabel"><option value="">＋ ${esc(tt('todo.addLabel','Add label…'))}</option>${labels.map(([id,l])=>`<option value="${esc(id)}">${esc(l.name)}</option>`).join('')}</select>
      <button class="btn small danger" type="button" data-action="bulk-delete">🗑 ${esc(tt('todo.delete','Delete'))}</button>
      <button class="btn small ghost" type="button" data-action="bulk-clear">✕</button>
    </div>` : '';
  const body = rows.map(c => {
    const col = S.data.columns?.[c.columnId];
    const cs = checkStats(c);
    return `<tr class="t-row ${sel.has(c.id)?'row-selected':''}" data-card="${esc(c.id)}">
      <td><input class="row-check" type="checkbox" data-action="row-check" data-id="${esc(c.id)}" ${sel.has(c.id)?'checked':''}></td>
      <td><div class="t-title">${esc(c.title)}</div><div class="t-sub">${esc((c.description||'').slice(0,70))}</div></td>
      <td><span class="col-chip" style="--cc:${esc(col?.color||'#2f6fb2')}">${esc(col?.title||'—')}</span></td>
      <td>${priBadgeHTML(c)}</td>
      <td>${dueBadgeHTML(c)||'<span class="t-sub">—</span>'}</td>
      <td><div class="k-avatars" style="justify-content:flex-start">${avatarsHTML(c.assignees,4)||'<span class="t-sub">—</span>'}</div></td>
      <td>${(c.labels||[]).map(id=>{const l=S.data.labels?.[id];return l?`<span class="label-dot" style="background:${esc(l.color)}" title="${esc(l.name)}"></span>`:'';}).join('')||'—'}</td>
      <td>${cs.total?`<span class="k-check-num">✓ ${cs.done}/${cs.total}</span>`:'—'}</td>
      <td><span class="t-sub">${esc(timeAgo(c.updatedAt||c.createdAt||0))}</span></td>
    </tr>`;
  }).join('');
  wrap.innerHTML = `${bulk}
    <div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th style="width:34px"><input class="row-check" type="checkbox" id="selectAllRows" ${rows.length&&rows.every(c=>sel.has(c.id))?'checked':''}></th>
        <th data-sort="title">${esc(tt('todo.card','Card'))}${arrow('title')}</th>
        <th>${esc(tt('todo.column','Column'))}</th>
        <th data-sort="priority">${esc(tt('todo.priority','Priority'))}${arrow('priority')}</th>
        <th data-sort="due">${esc(tt('todo.dueDate','Due'))}${arrow('due')}</th>
        <th>${esc(tt('todo.assignees','Assignees'))}</th>
        <th>${esc(tt('todo.labels','Labels'))}</th>
        <th>✓</th>
        <th data-sort="updated">${esc(tt('todo.updated','Updated'))}${arrow('updated')}</th>
      </tr></thead>
      <tbody>${body || `<tr><td colspan="9" class="table-empty">${esc(tt('todo.noResults','No cards match your filters.'))}</td></tr>`}</tbody>
    </table></div>`;
  const all = $('#selectAllRows');
  if (all) {
    const some = rows.some(c=>sel.has(c.id));
    all.indeterminate = some && !rows.every(c=>sel.has(c.id));
  }
}

/* ---------------- calendar view ---------------- */
function renderCalendar(){
  const wrap = $('#calWrap');
  const cur = S.calCursor;
  const y = cur.getFullYear(), m = cur.getMonth();
  const first = new Date(y, m, 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const monthName = new Intl.DateTimeFormat(locale(), { month:'long', year:'numeric' }).format(first);
  const dows = Array.from({length:7}, (_,i)=> new Intl.DateTimeFormat(locale(), { weekday:'short' }).format(new Date(2024,0,7+i)));
  const byDate = {};
  filteredCards().forEach(c => { if (c.dueDate) (byDate[c.dueDate] ||= []).push(c); });
  const t0 = todayKey();
  let cells = '';
  for (let i=0;i<42;i++) {
    const d = new Date(start); d.setDate(start.getDate()+i);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const list = (byDate[key]||[]).sort((a,b)=>PRI[a.priority||'medium'].rank-PRI[b.priority||'medium'].rank);
    const chips = list.slice(0,4).map(c => {
      const col = S.data.columns?.[c.columnId];
      return `<button class="cal-chip ${isDoneCard(c)?'is-done':''}" type="button" data-card="${esc(c.id)}" style="--cc:${esc(col?.color||'#2f6fb2')}" title="${esc(c.title)}">${esc(c.title)}</button>`;
    }).join('');
    cells += `<div class="cal-day ${d.getMonth()!==m?'dim':''} ${key===t0?'today':''}" data-date="${key}">
      <span class="cal-num">${d.getDate()}</span>${chips}
      ${list.length>4?`<button class="cal-more" type="button" data-action="cal-more" data-date="${key}">+${list.length-4} ${esc(tt('todo.more','more'))}</button>`:''}
    </div>`;
  }
  wrap.innerHTML = `<div class="cal-head">
      <button class="btn small ghost" type="button" data-action="cal-prev">‹</button>
      <h3>${esc(monthName)}</h3>
      <button class="btn small ghost" type="button" data-action="cal-next">›</button>
      <button class="btn small secondary" type="button" data-action="cal-today">${esc(tt('todo.today','Today'))}</button>
      <span class="hint" style="margin:0">${esc(tt('todo.calHint','Drag a card onto a day to change its due date.'))}</span>
    </div>
    <div class="cal-grid">${dows.map(d=>`<div class="cal-dow">${esc(d)}</div>`).join('')}${cells}</div>`;
}

/* ---------------- reports view ---------------- */
function barChartSVG(items, { width=520, rowH=34, max=null }={}){
  const m = max || Math.max(1, ...items.map(i=>i.value));
  const labelW = 130, valW = 46, barW = width - labelW - valW - 12;
  const h = items.length * rowH + 6;
  const rows = items.map((it,i)=>{
    const y = i*rowH + 6, w = Math.max(3, Math.round(it.value/m*barW));
    return `<text x="${labelW-8}" y="${y+15}" text-anchor="end" font-size="12" font-weight="700" fill="#1f2937">${esc(it.label.slice(0,16))}</text>
      <rect x="${labelW}" y="${y+3}" width="${barW}" height="18" rx="9" fill="#e6edf6"/>
      <rect x="${labelW}" y="${y+3}" width="${w}" height="18" rx="9" fill="${it.color}"/>
      <text x="${labelW+barW+8}" y="${y+17}" font-size="12" font-weight="900" fill="#16233b">${it.value}</text>`;
  }).join('');
  return `<svg class="chart-svg" viewBox="0 0 ${width} ${h}" role="img">${rows}</svg>`;
}
function donutSVG(items){
  const total = items.reduce((s,i)=>s+i.value,0) || 1;
  const R = 54, C = 2*Math.PI*R;
  let off = 0;
  const segs = items.filter(i=>i.value>0).map(it=>{
    const frac = it.value/total, len = frac*C;
    const s = `<circle cx="80" cy="80" r="${R}" fill="none" stroke="${it.color}" stroke-width="26" stroke-dasharray="${len} ${C-len}" stroke-dashoffset="${-off}" transform="rotate(-90 80 80)"/>`;
    off += len; return s;
  }).join('');
  return `<svg class="chart-svg" viewBox="0 0 160 160" style="max-width:210px;margin:0 auto" role="img">
    <circle cx="80" cy="80" r="${R}" fill="none" stroke="#e6edf6" stroke-width="26"/>${segs}
    <text x="80" y="76" text-anchor="middle" font-size="24" font-weight="900" fill="#16233b">${total}</text>
    <text x="80" y="96" text-anchor="middle" font-size="10" font-weight="700" fill="#5b6b80">${esc(tt('todo.cards','cards'))}</text></svg>`;
}
function sparkSVG(values, labels){
  const w=520, h=150, pad=26, bw=(w-pad*2)/values.length;
  const m = Math.max(1, ...values);
  const bars = values.map((v,i)=>{
    const bh = Math.max(2, Math.round(v/m*(h-52)));
    const x = pad+i*bw+3, y = h-30-bh;
    return `<rect x="${x}" y="${y}" width="${bw-6}" height="${bh}" rx="5" fill="url(#sparkGrad)"/>
      ${v?`<text x="${x+(bw-6)/2}" y="${y-5}" text-anchor="middle" font-size="10" font-weight="900" fill="#0b7a6b">${v}</text>`:''}
      <text x="${x+(bw-6)/2}" y="${h-12}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#5b6b80">${esc(labels[i])}</text>`;
  }).join('');
  return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img">
    <defs><linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12a594"/><stop offset="1" stop-color="#7cc4e8"/></linearGradient></defs>${bars}</svg>`;
}
function renderReports(){
  const wrap = $('#reportsWrap');
  const cards = allCards();
  const t0 = todayKey(), weekAgo = Date.now()-7*86400000;
  const done = cards.filter(isDoneCard);
  const open = cards.length - done.length;
  const overdue = cards.filter(c=>c.dueDate && c.dueDate < t0 && !isDoneCard(c)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const dueToday = cards.filter(c=>c.dueDate===t0 && !isDoneCard(c)).length;
  const doneWeek = done.filter(c=>(c.completedAt||c.updatedAt||0) >= weekAgo).length;
  const rate = cards.length ? Math.round(done.length/cards.length*100) : 0;
  const cycles = done.filter(c=>c.completedAt&&c.createdAt).map(c=>(c.completedAt-c.createdAt)/86400000);
  const avg = cycles.length ? (cycles.reduce((a,b)=>a+b,0)/cycles.length).toFixed(1) : '—';
  const stat = (icon,val,label,color) => `<div class="stat-card" style="--sc:${color}"><div class="stat-icon">${icon}</div><div><div class="stat-value">${val}</div><div class="stat-label">${esc(label)}</div></div></div>`;
  const cols = colsSorted();
  const byCol = cols.map(c=>({ label:c.title, value:cards.filter(x=>x.columnId===c.id).length, color:c.color||'#2f6fb2' }));
  const byPri = Object.keys(PRI).map(k=>({ label:tt('todo.pri_'+k,k), value:cards.filter(c=>(c.priority||'medium')===k).length, color:PRI[k].color }));
  const days = Array.from({length:14},(_,i)=>offsetKey(i-13));
  const sparkVals = days.map(k=>done.filter(c=>{ const ts=c.completedAt||c.updatedAt; if(!ts) return false; const d=new Date(ts); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`===k; }).length);
  const sparkLabels = days.map(k=>fmtDate(k).replace(/\s/g,''));
  const byAssigneeMap = {};
  cards.forEach(c=>(c.assignees||[]).forEach(a=>{ byAssigneeMap[a]=(byAssigneeMap[a]||0)+1; }));
  const byAssignee = Object.entries(byAssigneeMap).sort((a,b)=>b[1]-a[1]).slice(0,8)
    .map(([id,v],i)=>({ label:personName(id), value:v, color:PALETTE[i%PALETTE.length] }));
  const byLabel = Object.entries(S.data.labels||{}).map(([id,l])=>({ label:l.name, value:cards.filter(c=>(c.labels||[]).includes(id)).length, color:l.color }));
  const acts = cards.flatMap(c=>(c.activity||[]).map(a=>({...a, cardId:c.id, cardTitle:c.title}))).sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,12);
  const icons = { created:'✨', moved:'➡️', done:'✅', edited:'✏️', comment:'💬', due:'📅' };
  wrap.innerHTML = `
    <p class="report-note">${esc(tt('todo.reportNote','Reports cover the whole current board, ignoring filters.'))}</p>
    <div class="stat-grid">
      ${stat('🗂',cards.length,tt('todo.stTotal','Total cards'),'#2f6fb2')}
      ${stat('📂',open,tt('todo.stOpen','Open'),'#3aa7dd')}
      ${stat('✅',done.length,tt('todo.stDone','Done'),'#12a594')}
      ${stat('🏁',doneWeek,tt('todo.stDoneWeek','Done this week'),'#3f9d4e')}
      ${stat('⏰',overdue.length,tt('todo.stOverdue','Overdue'),'#e5484d')}
      ${stat('📅',dueToday,tt('todo.stDueToday','Due today'),'#f2b100')}
      ${stat('📈',rate+'%',tt('todo.stRate','Completion rate'),'#7c5cd6')}
      ${stat('⏱',avg==='—'?'—':avg+'d',tt('todo.stCycle','Avg. cycle time'),'#d6409f')}
    </div>
    <div class="report-actions">
      <button class="btn small primary" type="button" data-export="csv">📊 ${esc(tt('todo.exportCSV','Export CSV'))}</button>
      <button class="btn small ghost" type="button" data-export="json">🧾 ${esc(tt('todo.exportJSON','Export JSON'))}</button>
      <button class="btn small ghost" type="button" data-export="copy">📋 ${esc(tt('todo.copySummary','Copy summary'))}</button>
      <button class="btn small ghost" type="button" data-export="print">🖨 ${esc(tt('todo.print','Print report'))}</button>
    </div>
    <div class="charts-grid">
      <div class="chart-card"><h3>🗂 ${esc(tt('todo.chByCol','Cards by column'))}</h3>${barChartSVG(byCol)}</div>
      <div class="chart-card"><h3>⚑ ${esc(tt('todo.chByPri','Priority mix'))}</h3>${donutSVG(byPri)}
        <div class="legend">${byPri.map(p=>`<span class="legend-chip"><span class="legend-dot" style="background:${p.color}"></span>${esc(p.label)} · ${p.value}</span>`).join('')}</div></div>
      <div class="chart-card wide"><h3>🏁 ${esc(tt('todo.chDone14','Completions — last 14 days'))}</h3>${sparkSVG(sparkVals,sparkLabels)}</div>
      <div class="chart-card"><h3>👥 ${esc(tt('todo.chByAssignee','Workload by assignee'))}</h3>${byAssignee.length?barChartSVG(byAssignee):`<p class="hint">${esc(tt('todo.noData','No data yet'))}</p>`}</div>
      <div class="chart-card"><h3>🏷 ${esc(tt('todo.chByLabel','Cards by label'))}</h3>${byLabel.length?barChartSVG(byLabel):`<p class="hint">${esc(tt('todo.noData','No data yet'))}</p>`}</div>
      <div class="chart-card"><h3>⏰ ${esc(tt('todo.overdueList','Overdue cards'))}</h3>
        ${overdue.length?`<div class="modal-list">${overdue.map(c=>`<button type="button" data-card="${esc(c.id)}">📅 ${esc(fmtDate(c.dueDate))} — ${esc(c.title)}</button>`).join('')}</div>`:`<p class="hint">${esc(tt('todo.noOverdue','Nothing overdue. Great job! 🎉'))}</p>`}</div>
      <div class="chart-card"><h3>🕒 ${esc(tt('todo.recentActivity','Recent activity'))}</h3>
        <div class="activity-feed">${acts.map(a=>`<div class="af-row"><span class="af-icon">${icons[a.kind]||'•'}</span><span>${activityText(a)} · <i>${esc(a.cardTitle)}</i></span><span class="af-time">${esc(timeAgo(a.at||0))}</span></div>`).join('')||`<p class="hint">${esc(tt('todo.noData','No data yet'))}</p>`}</div></div>
    </div>`;
}

/* ---------------- exports ---------------- */
function download(name, content, type){
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
function exportCSV(){
  const head = ['ID','Title','Column','Priority','Due date','Due time','Assignees','Labels','Checklist done','Checklist total','Student KC','Student name','Center','Event','Created by','Created at','Updated at','Completed at','Description'];
  const q = v => `"${String(v??'').replace(/"/g,'""')}"`;
  const lines = allCards().map(c=>[
    c.id, c.title, S.data.columns?.[c.columnId]?.title||'', c.priority||'medium', c.dueDate||'', c.dueTime||'',
    (c.assignees||[]).map(personName).join('; '), (c.labels||[]).map(labelName).join('; '),
    checkStats(c).done, checkStats(c).total, c.studentKC||'', c.studentName||'',
    S.centers[c.centerId]?.name||'', c.eventTitle||'', c.createdByName||'',
    c.createdAt?new Date(c.createdAt).toISOString():'', c.updatedAt?new Date(c.updatedAt).toISOString():'',
    c.completedAt?new Date(c.completedAt).toISOString():'', c.description||''
  ].map(q).join(','));
  download(`todo-${S.boardKey}-${todayKey()}.csv`, '\ufeff'+head.map(q).join(',')+'\n'+lines.join('\n'), 'text/csv;charset=utf-8');
  toast(tt('todo.exported','Exported'),'success');
}
function exportJSON(){
  download(`todo-${S.boardKey}-${todayKey()}.json`, JSON.stringify(S.data,null,2), 'application/json');
  toast(tt('todo.exported','Exported'),'success');
}
function summaryText(){
  const cards = allCards(); const done = cards.filter(isDoneCard).length;
  const t0 = todayKey();
  const overdue = cards.filter(c=>c.dueDate&&c.dueDate<t0&&!isDoneCard(c));
  const lines = [
    `${tt('todo.title','To Do List')} — ${S.boardKey==='team'?tt('todo.teamBoard','Team Board'):tt('todo.personalBoard','Personal Board')}`,
    `${tt('todo.stTotal','Total')}: ${cards.length} · ${tt('todo.stDone','Done')}: ${done} · ${tt('todo.stOpen','Open')}: ${cards.length-done} · ${tt('todo.stOverdue','Overdue')}: ${overdue.length}`,
    '', ...colsSorted().map(col=>{
      const list = cardsIn(col.id);
      return `▸ ${col.title} (${list.length})\n` + list.map(c=>`   • ${c.title}${c.dueDate?' ['+c.dueDate+']':''}${isDoneCard(c)?' ✅':''}`).join('\n');
    })
  ];
  return lines.join('\n');
}
function handleExport(kind){
  $('#exportMenu').classList.add('hidden');
  if (kind==='csv') exportCSV();
  else if (kind==='json') exportJSON();
  else if (kind==='copy') copyText(summaryText());
  else if (kind==='print') { if (S.view!=='reports') setView('reports'); setTimeout(()=>window.print(), 120); }
}

/* ---------------- toolbar / deck ---------------- */
function renderToolbarOptions(){
  const f = S.filters;
  const setOpts = (sel, opts, val) => {
    sel.innerHTML = opts.map(([v,l])=>`<option value="${esc(v)}">${esc(l)}</option>`).join('');
    sel.value = opts.some(([v])=>v===val) ? val : '';
  };
  setOpts($('#fAssignee'), [['',tt('todo.allAssignees','All assignees')], ...S.directory.map(p=>[String(p.id), p.name])], f.assignee);
  setOpts($('#fLabel'), [['',tt('todo.allLabels','All labels')], ...Object.entries(S.data.labels||{}).map(([id,l])=>[id,l.name])], f.label);
  setOpts($('#fPriority'), [['',tt('todo.allPriorities','All priorities')], ...Object.keys(PRI).map(k=>[k, tt('todo.pri_'+k,k)])], f.priority);
  setOpts($('#fDue'), [['',tt('todo.dueAll','Any due date')],['overdue',tt('todo.dueOverdue','Overdue')],['today',tt('todo.dueToday','Due today')],['week',tt('todo.dueWeek','Next 7 days')],['none',tt('todo.dueNone','No due date')]], f.due);
  setOpts($('#fSort'), [['manual',tt('todo.sortManual','Sort: Manual')],['due',tt('todo.sortDue','Sort: Due date')],['priority',tt('todo.sortPri','Sort: Priority')],['created',tt('todo.sortCreated','Sort: Newest')],['updated',tt('todo.sortUpdated','Sort: Updated')],['title',tt('todo.sortTitle','Sort: Title')]], f.sort);
  $('#fSearch').placeholder = tt('todo.searchPh','Search cards…  ( / )');
  $('#fMine').checked = f.mine; $('#fHideDone').checked = f.hideDone;
}
function renderSavedViews(){
  const row = $('#savedViewsRow');
  row.innerHTML = S.savedViews.map(v=>{
    const active = v.boardKey===S.boardKey && v.view===S.view && JSON.stringify(v.filters)===JSON.stringify(S.filters);
    return `<span class="sv-chip ${active?'active':''}" data-view-id="${esc(v.id)}">★ ${esc(v.name)} <button class="sv-x" type="button" data-view-x="${esc(v.id)}">✕</button></span>`;
  }).join('');
}
function renderDeck(){
  $('#teamTab').classList.toggle('active', S.boardKey==='team');
  $('#personalTab').classList.toggle('active', S.boardKey==='personal');
  $('#boardTitle').textContent = S.boardKey==='team' ? tt('todo.teamBoard','Team Board') : tt('todo.personalBoard','Personal Board');
  const members = S.boardKey==='team' ? S.directory.filter(p=>p.kind==='manager').slice(0,6) : S.directory.filter(p=>myIds().includes(String(p.id))).slice(0,1);
  $('#memberStack').innerHTML = members.map(p=>avatarHTML(p.id)).join('');
  $('#memberStack').title = members.map(p=>p.name).join(', ');
  $$('.view-tab').forEach(b=>b.classList.toggle('active', b.dataset.view===S.view));
  renderToolbarOptions(); renderSavedViews();
  requestAnimationFrame(measureDeck);
}
function measureDeck(){
  const hdr = $('header'), deck = $('#controlDeck');
  if (hdr) document.documentElement.style.setProperty('--hdr-h', hdr.offsetHeight+'px');
  if (deck) document.documentElement.style.setProperty('--deck-h', deck.offsetHeight+'px');
}

/* ---------------- render orchestration ---------------- */
function renderView(){
  if (!S.ready) return;
  if (isDragging()) { S.renderQueued = true; return; }
  if (document.activeElement && (document.activeElement.id==='composerInput' || document.activeElement.classList?.contains('col-rename'))) {
    S.renderDeferred = true; return;
  }
  $('#viewBoard').classList.toggle('active', S.view==='board');
  $('#viewTable').classList.toggle('active', S.view==='table');
  $('#viewCalendar').classList.toggle('active', S.view==='calendar');
  $('#viewReports').classList.toggle('active', S.view==='reports');
  if (S.view==='board') renderBoard();
  else if (S.view==='table') renderTable();
  else if (S.view==='calendar') renderCalendar();
  else renderReports();
  applyI18nSafe();
}
function renderAll(){ renderDeck(); renderView(); renderNotifs(); }
function setView(v){ S.view = v; S.selected.clear(); renderDeck(); renderView(); }

/* ---------------- board subscription & seeding ---------------- */
function switchBoard(key){
  cleanupDrag();
  S.boardKey = key;
  S.boardPath = key==='team' ? 'todoBoards/team' : `todoBoards/personal/${S.uid}`;
  try { localStorage.setItem('kumonTodoBoard', key); } catch {}
  if (S.unsubBoard) { S.unsubBoard(); S.unsubBoard = null; }
  S.selected.clear(); S.composerCol = null; S.composerText = ''; S.addingCol = false; S.renamingCol = null;
  S.firstSnapshot = false;
  S.unsubBoard = onValue(boardRef(), snap => {
    const val = snap.val();
    if (!val || !val.columns || !Object.keys(val.columns).length) {
      if (!val?.meta?.seeded) { seedBoard(); return; }
    }
    S.data = { columns:val?.columns||{}, cards:val?.cards||{}, labels:val?.labels||{}, meta:val?.meta||{} };
    if (S.pendingView) { const v = S.pendingView; S.pendingView = null; S.filters = {...v.filters}; S.view = v.view; }
    if (S.drawer && !S.data.cards[S.drawer.id]) { closeDrawer(); toast(tt('todo.cardGone','Card no longer exists'),'error'); }
    if (S.drawer) { renderComments(); renderActivity(); updateDrawerMeta(); }
    renderAll();
    if (!S.firstSnapshot) { S.firstSnapshot = true; reveal(); }
    if (S.pendingCard) { const id = S.pendingCard.id; S.pendingCard = null; if (S.data.cards[id]) openDrawer(id); }
  }, err => {
    console.error('Board load error:', err);
    toast(tt('todo.loadError','Could not load the board. Check your connection.'),'error');
    reveal();
  });
  renderDeck();
}
function seedPayload(team){
  const now = Date.now();
  const me = { by:S.displayName, at:now };
  const labels = team ? {
    'lab-ops':{name:tt('todo.labOps','Operations'),color:'#2f6fb2'},
    'lab-stu':{name:tt('todo.labStudents','Students'),color:'#12a594'},
    'lab-evt':{name:tt('todo.labEvents','Events'),color:'#d6409f'},
    'lab-fac':{name:tt('todo.labFacilities','Facilities'),color:'#f2b100'},
    'lab-adm':{name:tt('todo.labAdmin','Admin'),color:'#7c5cd6'},
    'lab-urg':{name:tt('todo.labUrgent','Urgent'),color:'#e5484d'}
  } : {};
  const columns = team ? {
    'col-research':{title:tt('todo.colResearch','To Research'),color:'#7c5cd6',order:1024,wip:null,isDone:false,createdAt:now,createdBy:S.uid},
    'col-todo':{title:tt('todo.colTodo','To Do'),color:'#2f6fb2',order:2048,wip:null,isDone:false,createdAt:now,createdBy:S.uid},
    'col-doing':{title:tt('todo.colDoing','Doing'),color:'#f2b100',order:3072,wip:5,isDone:false,createdAt:now,createdBy:S.uid},
    'col-done':{title:tt('todo.colDone','Done'),color:'#12a594',order:4096,wip:null,isDone:true,createdAt:now,createdBy:S.uid}
  } : {
    'p-todo':{title:tt('todo.colTodo','To Do'),color:'#2f6fb2',order:1024,wip:null,isDone:false,createdAt:now,createdBy:S.uid},
    'p-doing':{title:tt('todo.colDoing','Doing'),color:'#f2b100',order:2048,wip:null,isDone:false,createdAt:now,createdBy:S.uid},
    'p-done':{title:tt('todo.colDone','Done'),color:'#12a594',order:3072,wip:null,isDone:true,createdAt:now,createdBy:S.uid}
  };
  const dir = S.directory;
  const pick = i => dir.length ? String(dir[i % dir.length].id) : null;
  const mk = (id,col,order,title,desc,extra={}) => ({
    id, title, description:desc, columnId:col, order,
    labels:extra.labels||[], assignees:(extra.people||[]).filter(Boolean),
    priority:extra.priority||'medium', dueDate:extra.due||'', dueTime:'',
    checklist:(extra.check||[]).map((text,i)=>({id:'ck'+i,text,done:!!extra.checkDone})),
    comments:(extra.comments||[]).map((c,i)=>({id:'cm'+i,authorId:'seed',authorName:c.name,text:c.text,at:now-(i+1)*3600000})),
    attachments:[], studentKC:extra.kc||'', studentName:extra.student||'', centerId:'', eventTitle:extra.event||'', eventUrl:'',
    createdBy:S.uid, createdByName:S.displayName, createdAt:now-86400000, updatedAt:now,
    completedAt:extra.doneAt||null, activity:[{kind:'created',...me}]
  });
  const cards = {};
  if (team) {
    const seeds = [
      mk('seed-1','col-todo',1024, tt('todo.s1t','Order worksheet stock 6A–2A'), tt('todo.s1d','Count current inventory and place the monthly order before stock runs out.'), {labels:['lab-ops','lab-urg'],priority:'high',due:offsetKey(2),people:[pick(1)],check:[tt('todo.s1c1','Count inventory'),tt('todo.s1c2','Submit order form'),tt('todo.s1c3','Confirm delivery date')]}),
      mk('seed-2','col-doing',1024, tt('todo.s2t','Follow up booth game prospects'), tt('todo.s2d','Call families from the weekend booth event and book DT slots.'), {labels:['lab-stu'],priority:'urgent',due:offsetKey(-1),people:[pick(0),pick(2)],check:[tt('todo.s2c1','Export call list'),tt('todo.s2c2','Call 12 families'),tt('todo.s2c3','Book DTs')],comments:[{name:dir[1]?.name||'Manager',text:tt('todo.s2m','Left voicemail for 3 families, will retry tomorrow.')}]}),
      mk('seed-3','col-research',1024, tt('todo.s3t','Prepare ASHR stage rundown'), tt('todo.s3d','Finalise honoree list, slide order and presenter cues.'), {labels:['lab-evt'],priority:'medium',due:offsetKey(6),people:[pick(0)],check:[tt('todo.s3c1','Confirm honorees'),tt('todo.s3c2','Rehearse cues')],event:'ASHR'}),
      mk('seed-4','col-todo',2048, tt('todo.s4t','Fix Room B projector'), tt('todo.s4d','HDMI port loose — contact AV vendor and schedule repair.'), {labels:['lab-fac'],priority:'low',people:[pick(3)]}),
      mk('seed-5','col-todo',3072, tt('todo.s5t','Update holiday calendar'), tt('todo.s5d','Add closure dates and notify parents via the bulletin board.'), {labels:['lab-adm'],priority:'medium',due:offsetKey(4),people:[pick(1)],check:[tt('todo.s5c1','Draft dates'),tt('todo.s5c2','Manager sign-off'),tt('todo.s5c3','Publish bulletin')]}),
      mk('seed-6','col-doing',2048, tt('todo.s6t','Print P3 math placement tests'), tt('todo.s6d','40 copies for Saturday diagnostic testing session.'), {labels:['lab-stu','lab-ops'],priority:'high',due:offsetKey(0),people:[pick(2)],check:[tt('todo.s6c1','Print 40 copies'),tt('todo.s6c2','Sort by level')],comments:[{name:dir[0]?.name||'Manager',text:tt('todo.s6m','Printer toner replaced this morning.')}]}),
      mk('seed-7','col-research',2048, tt('todo.s7t','Review shift swap request'), tt('todo.s7d','Saturday swap — check coverage and approve in the schedule page.'), {labels:['lab-adm'],priority:'medium',due:offsetKey(1),people:[pick(0)]}),
      mk('seed-8','col-done',1024, tt('todo.s8t','Welcome new enquiries pack'), tt('todo.s8d','Refresh folder inserts: fee schedule, timetable, trial coupon.'), {labels:['lab-stu'],priority:'low',due:offsetKey(-3),people:[pick(1)],check:[tt('todo.s8c1','Print inserts'),tt('todo.s8c2','File at front desk')],checkDone:true,doneAt:now-86400000,comments:[{name:dir[2]?.name||'Staff',text:tt('todo.s8m','New inserts printed and filed at front desk.')}]}),
    ];
    seeds.forEach(c => { cards[c.id] = c; delete c.id; });
  } else {
    const c = mk('p-seed-1','p-todo',1024, tt('todo.p1t','Plan my week'), tt('todo.p1d','Review the team board and block time for follow-ups.'), {priority:'medium',due:offsetKey(0),people:[S.uid],check:[tt('todo.p1c1','Check team board'),tt('todo.p1c2','Block DT coverage'),tt('todo.p1c3','Clear inbox')]});
    cards[c.id] = c; delete c.id;
  }
  return { columns, cards, labels, meta:{ seeded:true, seededAt:now, seededBy:S.uid } };
}
function seedBoard(){
  const team = S.boardKey==='team';
  runTransaction(boardRef(), cur => (cur && (cur.columns || cur.meta?.seeded)) ? undefined : seedPayload(team), { applyLocally:false })
    .catch(err => { console.error('Seed failed:', err); reveal(); });
}

/* ---------------- card & column mutations ---------------- */
function createCard(colId, title){
  title = title.trim(); if (!title) return;
  const id = newKey(`${S.boardPath}/cards`);
  const now = Date.now();
  const card = {
    title, description:'', columnId:colId, order:maxOrder(cardsIn(colId))+ORDER_STEP,
    labels:[], assignees:[], priority:'medium', dueDate:'', dueTime:'',
    checklist:[], comments:[], attachments:[], studentKC:'', studentName:'', centerId:'', eventTitle:'', eventUrl:'',
    createdBy:S.uid, createdByName:S.displayName, createdAt:now, updatedAt:now, completedAt:null,
    activity:[{kind:'created',by:S.displayName,at:now}]
  };
  S.data.cards[id] = card; S.composerText = '';
  renderBoard();
  const el = $(`.k-card[data-card="${id}"]`); if (el) el.classList.add('card-new');
  set(cardRef(id), card).catch(err => { console.error(err); delete S.data.cards[id]; renderBoard(); toast(tt('todo.saveError','Save failed. Check your connection.'),'error'); });
}
function createColumn(){
  const inp = $('#newColTitle'); const title = (inp?.value||'').trim();
  if (!title) { inp?.focus(); return; }
  const id = newKey(`${S.boardPath}/columns`);
  const col = { title, color:S.newColColor, order:maxOrder(colsSorted())+ORDER_STEP, wip:null, isDone:false, createdAt:Date.now(), createdBy:S.uid };
  S.data.columns[id] = col; S.addingCol = false;
  renderBoard();
  $(`.k-col[data-col="${id}"]`)?.scrollIntoView({ block:'nearest', behavior:'smooth' });
  set(colRef(id), col).catch(err => { console.error(err); delete S.data.columns[id]; renderBoard(); toast(tt('todo.saveError','Save failed.'),'error'); });
}
function renameColumn(id, title){
  title = title.trim(); S.renamingCol = null;
  if (!title || S.data.columns[id]?.title === title) { renderBoard(); return; }
  S.data.columns[id].title = title; renderBoard();
  update(colRef(id), { title }).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function moveColumnBy(id, dir){
  const cols = colsSorted(); const i = cols.findIndex(c=>c.id===id); const j = i+dir;
  if (i<0 || j<0 || j>=cols.length) return;
  const a = cols[i], b = cols[j];
  const ao = a.order, bo = b.order;
  S.data.columns[a.id].order = bo; S.data.columns[b.id].order = ao;
  renderBoard();
  update(boardRef(), { [`columns/${a.id}/order`]:bo, [`columns/${b.id}/order`]:ao }).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
async function deleteColumn(id){
  const col = S.data.columns[id]; if (!col) return;
  const cards = cardsIn(id);
  const ok = await confirmModal(tt('todo.deleteColumn','Delete column'),
    tt('todo.deleteColumnMsg','Delete this column and its cards? You can undo for a few seconds.') + ` (${cards.length})`,
    tt('todo.delete','Delete'));
  if (!ok) return;
  const capturedCards = {}; cards.forEach(c => capturedCards[c.id] = clone(S.data.cards[c.id]));
  const capturedCol = clone(col);
  const updates = { [`columns/${id}`]:null };
  cards.forEach(c => { updates[`cards/${c.id}`] = null; delete S.data.cards[c.id]; if (S.drawer?.id===c.id) closeDrawer(); });
  delete S.data.columns[id];
  renderAll();
  update(boardRef(), updates)
    .then(()=>offerUndo(tt('todo.deletedColumn','Column deleted'), () => {
      const restore = { [`columns/${id}`]:capturedCol };
      Object.entries(capturedCards).forEach(([cid,c])=>restore[`cards/${cid}`]=c);
      Object.assign(S.data.columns, {[id]:capturedCol}); Object.assign(S.data.cards, capturedCards);
      renderAll();
      update(boardRef(), restore).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
    }))
    .catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
async function deleteCard(id){
  const card = S.data.cards[id]; if (!card) return;
  const ok = await confirmModal(tt('todo.deleteCard','Delete card'), tt('todo.deleteCardMsg','Delete this card? You can undo for a few seconds.'), tt('todo.delete','Delete'));
  if (!ok) return;
  const captured = clone(card);
  delete S.data.cards[id];
  if (S.drawer?.id===id) closeDrawer();
  renderAll();
  remove(cardRef(id))
    .then(()=>offerUndo(tt('todo.deletedCard','Card deleted'), () => {
      S.data.cards[id] = captured; renderAll();
      set(cardRef(id), captured).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
    }))
    .catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function duplicateCard(id){
  const src = S.data.cards[id]; if (!src) return;
  const nid = newKey(`${S.boardPath}/cards`);
  const now = Date.now();
  const copy = { ...clone(src), title:src.title+' ⧉', order:(src.order||0)+512, createdBy:S.uid, createdByName:S.displayName, createdAt:now, updatedAt:now, completedAt:null, comments:[], activity:[{kind:'created',by:S.displayName,at:now}] };
  S.data.cards[nid] = copy; renderAll();
  set(cardRef(nid), copy).then(()=>toast(tt('todo.duplicated','Card duplicated'),'success')).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}

/* ============================================================
   DRAG ENGINE — pointer capture + rAF, mouse / touch / pen
   Reorders cards, reorders columns, re-dates calendar chips.
============================================================ */
const D = {
  pending:false, active:false, type:null, id:null, el:null, cap:null, board:null,
  pointerId:null, touch:false, x:0, y:0, x0:0, y0:0, dx:0, dy:0,
  ghost:null, ph:null, raf:0, lp:0, target:null, origin:null, hoverList:null, cleaning:false
};
function isDragging(){ return D.active; }
const touchBlock = e => { if (D.active && e.cancelable) e.preventDefault(); };
const ctxBlock = e => { if (D.active || D.pending) e.preventDefault(); };

function siblingIds(el, selector, key){
  const prev = el.previousElementSibling;
  const next = el.nextElementSibling;
  return {
    beforeId: prev && prev.matches(selector) ? prev.dataset[key] : null,
    afterId: next && next.matches(selector) ? next.dataset[key] : null
  };
}
function dragOrigin(type, el){
  if (type === 'card') return { colId: el.closest('.k-col')?.dataset.col || null, ...siblingIds(el, '.k-card', 'card') };
  if (type === 'col') return siblingIds(el, '.k-col', 'col');
  return null;
}
function onDragPointerDown(e){
  if (D.pending || D.active) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest('input, textarea, select, a, .k-composer, .composer')) return;
  const grip = e.target.closest('.col-grip');
  const chip = e.target.closest('.cal-chip');
  const cardEl = e.target.closest('.k-card');
  let type = null, el = null, id = null;
  if (grip) { type = 'col'; el = grip.closest('.k-col'); id = grip.dataset.col; }
  else if (chip) { type = 'due'; el = chip; id = chip.dataset.card; }
  else if (cardEl && !e.target.closest('button')) { type = 'card'; el = cardEl; id = cardEl.dataset.card; }
  if (!el || !id) return;

  D.pending = true; D.active = false;
  D.type = type; D.el = el; D.id = id;
  D.pointerId = e.pointerId; D.touch = e.pointerType !== 'mouse';
  D.x = D.x0 = e.clientX; D.y = D.y0 = e.clientY;
  D.board = $('#boardCols');
  D.cap = type === 'due' ? $('#calWrap') : $('#boardCols');
  D.target = null; D.hoverList = null;
  D.origin = dragOrigin(type, el);

  window.addEventListener('pointermove', onDragMove, { passive:true });
  window.addEventListener('pointerup', onDragUp);
  window.addEventListener('pointercancel', onDragCancel);
  window.addEventListener('contextmenu', ctxBlock, true);
  if (D.touch) {
    window.addEventListener('touchmove', touchBlock, { passive:false });
    D.lp = setTimeout(() => { if (D.pending && !D.active) activateDrag(); }, 200);
  }
}
function activateDrag(){
  if (!D.el || D.active) return;
  clearTimeout(D.lp);
  D.pending = false; D.active = true;
  document.body.classList.add('dragging');

  const r = D.el.getBoundingClientRect();
  D.dx = D.x - r.left; D.dy = D.y - r.top;

  let g;
  if (D.type === 'col') {
    g = D.el.querySelector('.k-col-head').cloneNode(true);
    g.classList.add('col-ghost');
    g.style.width = r.width + 'px';
  } else {
    g = D.el.cloneNode(true);
    g.style.width = r.width + 'px';
    g.style.height = r.height + 'px';
  }
  g.classList.add('drag-ghost');
  g.removeAttribute('data-card'); g.removeAttribute('data-col'); g.removeAttribute('tabindex');
  g.style.left = '0'; g.style.top = '0'; g.style.margin = '0';
  document.body.appendChild(g);
  D.ghost = g;

  const ph = document.createElement('div');
  ph.className = D.type === 'col' ? 'col-ph' : 'drag-ph';
  ph.style.height = r.height + 'px';
  if (D.type === 'col') { ph.style.flex = `0 0 ${r.width}px`; ph.style.maxWidth = r.width + 'px'; }
  D.el.parentNode.insertBefore(ph, D.el);
  D.ph = ph;
  D.el.classList.add('drag-src');

  if (D.board) D.board.style.scrollBehavior = 'auto';
  $$('.k-cards').forEach(l => { l.style.scrollBehavior = 'auto'; });
  try { D.cap?.setPointerCapture(D.pointerId); } catch {}
  if (D.touch && navigator.vibrate) { try { navigator.vibrate(12); } catch {} }

  positionGhost();
  cancelAnimationFrame(D.raf);
  D.raf = requestAnimationFrame(dragLoop);
}
function positionGhost(){
  if (!D.ghost) return;
  const x = D.x - D.dx, y = D.y - D.dy;
  D.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${D.type==='col'?1.5:2.5}deg)`;
}
function dragLoop(){
  if (!D.active) return;
  positionGhost();
  dragAutoScroll();
  dragHitTest();
  D.raf = requestAnimationFrame(dragLoop);
}
function dragAutoScroll(){
const vh = window.innerHeight;
if (D.y < 110) window.scrollBy(0, -14);
else if (D.y > vh - 80) window.scrollBy(0, 14);
if (D.type !== 'due' && D.board) {
const r = D.board.getBoundingClientRect();
if (D.x < r.left + 72) D.board.scrollLeft -= 16;
else if (D.x > r.right - 72) D.board.scrollLeft += 16;
}
const list = D.hoverList;
if (list && list.scrollHeight > list.clientHeight + 2) {
const r = list.getBoundingClientRect();
if (D.y < r.top + 56) list.scrollTop -= 12;
else if (D.y > r.bottom - 56) list.scrollTop += 12;
}
}
function stackAt(x, y){
  try { return document.elementsFromPoint(x, y) || []; } catch { return []; }
}
function setDropTarget(el){
  if (D.dropEl === el) return;
  if (D.dropEl) D.dropEl.classList.remove('drop-target');
  D.dropEl = el || null;
  if (D.dropEl) D.dropEl.classList.add('drop-target');
}
function dragHitTest(){
const stack = stackAt(D.x, D.y);
if (D.type === 'card') {
let colEl = null;
for (const n of stack) { const c = n.closest?.('.k-col'); if (c) { colEl = c; break; } }
if (!colEl && D.board) {
const br = D.board.getBoundingClientRect();
if (D.y > br.top - 90 && D.y < br.bottom + 90) {
colEl = $$('.k-col', D.board).find(c => {
const r = c.getBoundingClientRect();
return D.x >= r.left - 8 && D.x <= r.right + 8 && D.y >= r.top - 8 && D.y <= r.bottom + 8;
}) || null;
}
}
if (!colEl) { setDropTarget(null); D.hoverList = null; D.target = null; return; }
setDropTarget(colEl);
const list = colEl.querySelector('.k-cards');
if (!list) return;
D.hoverList = list;
const cards = $$('.k-card', list).filter(c => c !== D.el);
let before = null, after = null;
for (const c of cards) {
const r = c.getBoundingClientRect();
if (D.y < r.top + r.height / 2) { after = c; break; }
before = c;
}
if (D.ph.parentNode !== list || D.ph.nextElementSibling !== after) {
if (after) list.insertBefore(D.ph, after); else list.appendChild(D.ph);
}
D.target = { colId: colEl.dataset.col, beforeId: before?.dataset.card || null, afterId: after?.dataset.card || null };
return;
}
if (D.type === 'col') {
if (!D.board) return;
const cols = $$('.k-col', D.board).filter(c => c !== D.el);
let after = null, lastInRow = null;
for (const c of cols) {
const r = c.getBoundingClientRect();
if (D.y < r.top - 10) { after = c; break; }
if (D.y <= r.bottom + 10) {
if (D.x < r.left + r.width / 2) { after = c; break; }
lastInRow = c;
}
}
if (!after && lastInRow) {
let nxt = lastInRow.nextElementSibling;
while (nxt && !nxt.matches('.k-col')) nxt = nxt.nextElementSibling;
after = nxt;
}
const tile = $('.add-col-tile', D.board);
if (after) { if (D.ph.nextElementSibling !== after) D.board.insertBefore(D.ph, after); }
else if (tile) { if (D.ph.nextElementSibling !== tile) D.board.insertBefore(D.ph, tile); }
else if (D.ph !== D.board.lastElementChild) D.board.appendChild(D.ph);
let prev = D.ph.previousElementSibling;
while (prev && !(prev.matches('.k-col') && prev !== D.el)) prev = prev.previousElementSibling;
let next = D.ph.nextElementSibling;
while (next && !(next.matches('.k-col') && next !== D.el)) next = next.nextElementSibling;
D.target = { beforeId: prev?.dataset.col || null, afterId: next?.dataset.col || null };
setDropTarget(null);
return;
}
if (D.type === 'due') {
let day = null;
for (const n of stack) { const d = n.closest?.('.cal-day'); if (d) { day = d; break; } }
if (!day) {
day = $$('.cal-day').find(d => {
const r = d.getBoundingClientRect();
return D.x >= r.left && D.x <= r.right && D.y >= r.top && D.y <= r.bottom;
}) || null;
}
setDropTarget(day);
D.target = day ? { date: day.dataset.date } : null;
}
}
function onDragMove(e){
  if (e.pointerId !== D.pointerId || (!D.pending && !D.active)) return;
  D.x = e.clientX; D.y = e.clientY;
  if (D.active) return;
  const ax = Math.abs(D.x - D.x0), ay = Math.abs(D.y - D.y0);
  const dist = Math.hypot(ax, ay);
  if (D.touch) {
    if (D.type === 'col') { if (dist > 6) activateDrag(); return; }
    if (ax > 10 && ax > ay * 1.3) { activateDrag(); return; }
    if (dist > 10) cleanupDrag();
    return;
  }
  if (dist > 5) activateDrag();
}
function onDragUp(e){
  if (e.pointerId !== D.pointerId) return;
  if (!D.active) { cleanupDrag(); return; }
  const snapshot = { type: D.type, id: D.id, origin: D.origin, target: D.target };
  S.suppressClickUntil = Date.now() + 350;
  cleanupDrag();
  if (snapshot.target) {
    if (snapshot.type === 'card') commitCardMove(snapshot);
    else if (snapshot.type === 'col') commitColMove(snapshot);
    else commitDueMove(snapshot);
  } else {
    renderView();
  }
  if (S.renderQueued) { S.renderQueued = false; renderView(); }
}
function onDragCancel(e){
  if (e && D.pointerId != null && e.pointerId !== D.pointerId) return;
  const wasActive = D.active;
  cleanupDrag();
  if (wasActive) renderView();
}
function cleanupDrag(){
  clearTimeout(D.lp);
  cancelAnimationFrame(D.raf);
  D.cleaning = true;
  try { if (D.cap && D.pointerId != null) D.cap.releasePointerCapture(D.pointerId); } catch {}
  D.ghost?.remove();
  D.ph?.remove();
  if (D.el) { D.el.classList.remove('drag-src'); D.el.style.display = ''; }
  setDropTarget(null);
  if (D.board) D.board.style.scrollBehavior = '';
  $$('.k-cards').forEach(l => { l.style.scrollBehavior = ''; });
  document.body.classList.remove('dragging');
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragUp);
  window.removeEventListener('pointercancel', onDragCancel);
  window.removeEventListener('contextmenu', ctxBlock, true);
  window.removeEventListener('touchmove', touchBlock);
  D.pending = false; D.active = false; D.type = null; D.id = null; D.el = null;
  D.ghost = null; D.ph = null; D.target = null; D.origin = null; D.hoverList = null;
  D.pointerId = null; D.cap = null; D.raf = 0; D.lp = 0;
  D.cleaning = false;
}
function orderBetween(prev, next){
  if (prev != null && next != null) {
    if (next - prev < 1e-4) return null;
    return prev + (next - prev) / 2;
  }
  if (prev != null) return prev + ORDER_STEP;
  if (next != null) return next - ORDER_STEP;
  return ORDER_STEP;
}
function ensureManualOrder(){
  if (S.filters.sort === 'manual' && S.filters.dir === 1) return;
  S.filters.sort = 'manual'; S.filters.dir = 1;
  renderToolbarOptions(); renderSavedViews();
  toast(tt('todo.manualOn','Switched to manual order'));
}
function commitCardMove(d){
  const card = S.data.cards[d.id];
  const { colId, beforeId, afterId } = d.target || {};
  if (!card || !colId || !S.data.columns[colId]) { renderView(); return; }
  ensureManualOrder();
  const o = d.origin;
  if (o && o.colId === colId && o.beforeId === beforeId && o.afterId === afterId) { renderAll(); return; }

  const fromCol = S.data.columns[card.columnId];
  const toCol = S.data.columns[colId];
  const enteredDone = !!toCol?.isDone && !fromCol?.isDone;
  const leftDone = !!fromCol?.isDone && !toCol?.isDone;
  const now = Date.now();
  const patch = { columnId: colId, updatedAt: now, updatedBy: S.uid, updatedByName: S.displayName };
  if (enteredDone) patch.completedAt = now;
  if (leftDone) patch.completedAt = null;
  Object.assign(card, patch);
  pushActivity(card, { kind: enteredDone ? 'done' : 'moved', by: S.displayName, at: now, a: fromCol?.title || '', b: toCol?.title || '' });

  const prevOrder = beforeId ? num(S.data.cards[beforeId]?.order) : null;
  const nextOrder = afterId ? num(S.data.cards[afterId]?.order) : null;
  const order = orderBetween(prevOrder, nextOrder);

  const done = () => { if (enteredDone) notifyDone({ ...card, id: d.id }); };
  const fail = err => { console.error(err); toast(tt('todo.saveError','Save failed. Check your connection.'),'error'); };

  if (order == null) {
    const ids = cardsIn(colId).filter(c => c.id !== d.id).map(c => c.id);
    let idx = afterId ? ids.indexOf(afterId) : ids.length;
    if (idx < 0) idx = ids.length;
    ids.splice(idx, 0, d.id);
    const updates = {};
    ids.forEach((cid, i) => {
      const ord = (i + 1) * ORDER_STEP;
      if (S.data.cards[cid]) S.data.cards[cid].order = ord;
      updates[`cards/${cid}/order`] = ord;
    });
    Object.entries(patch).forEach(([k, v]) => { updates[`cards/${d.id}/${k}`] = v; });
    updates[`cards/${d.id}/activity`] = card.activity;
    renderAll();
    update(boardRef(), updates).then(done).catch(fail);
    return;
  }
  card.order = order;
  renderAll();
  update(cardRef(d.id), { ...patch, order, activity: card.activity }).then(done).catch(fail);
}
function commitColMove(d){
  const col = S.data.columns[d.id];
  const { beforeId, afterId } = d.target || {};
  if (!col) { renderView(); return; }
  const o = d.origin;
  if (o && o.beforeId === beforeId && o.afterId === afterId) { renderAll(); return; }
  const prev = beforeId ? num(S.data.columns[beforeId]?.order) : null;
  const next = afterId ? num(S.data.columns[afterId]?.order) : null;
  const order = orderBetween(prev, next);
  const fail = () => toast(tt('todo.saveError','Save failed.'),'error');
  if (order == null) {
    const ids = colsSorted().filter(c => c.id !== d.id).map(c => c.id);
    let idx = afterId ? ids.indexOf(afterId) : ids.length;
    if (idx < 0) idx = ids.length;
    ids.splice(idx, 0, d.id);
    const updates = {};
    ids.forEach((cid, i) => {
      const ord = (i + 1) * ORDER_STEP;
      S.data.columns[cid].order = ord;
      updates[`columns/${cid}/order`] = ord;
    });
    renderAll();
    update(boardRef(), updates).catch(fail);
    return;
  }
  col.order = order;
  renderAll();
  update(colRef(d.id), { order }).catch(fail);
}
function commitDueMove(d){
  const card = S.data.cards[d.id];
  const date = d.target?.date;
  if (!card || !date) { renderView(); return; }
  if (card.dueDate === date) { renderView(); return; }
  const now = Date.now();
  card.dueDate = date; card.updatedAt = now;
  pushActivity(card, { kind:'due', by:S.displayName, at:now, b:date });
  renderAll();
  update(cardRef(d.id), { dueDate:date, updatedAt:now, activity:card.activity })
    .then(()=>toast(`${tt('todo.dueUpdated','Due date updated')} · ${fmtDate(date)}`,'success'))
    .catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function moveCardByKeyboard(id, dx, dy){
  const card = S.data.cards[id]; if (!card) return;
  const cols = colsSorted();
  let colId = card.columnId;
  if (dx) {
    const i = cols.findIndex(c => c.id === colId);
    const j = Math.min(cols.length - 1, Math.max(0, i + dx));
    if (j === i) return;
    colId = cols[j].id;
  }
  const full = cardsIn(colId);
  const list = full.filter(c => c.id !== id);
  let idx;
  if (dx) idx = list.length;
  else {
    const cur = full.findIndex(c => c.id === id);
    idx = Math.min(list.length, Math.max(0, (cur < 0 ? list.length : cur) + dy));
  }
  const beforeId = idx > 0 ? list[idx - 1].id : null;
  const afterId = idx < list.length ? list[idx].id : null;
  commitCardMove({ id, origin:null, target:{ colId, beforeId, afterId } });
  requestAnimationFrame(()=>{ $(`.k-card[data-card="${id}"]`)?.focus(); });
}

/* ---------------- column menu ---------------- */
let colMenuEl = null;
function closeColMenu(){ colMenuEl?.remove(); colMenuEl = null; }
function openColMenu(colId, anchor){
  closeColMenu();
  const col = S.data.columns[colId]; if (!col) return;
  colMenuEl = document.createElement('div');
  colMenuEl.className = 'col-menu';
  colMenuEl.innerHTML = `
    <button class="cm-item" type="button" data-cm="rename">✏️ ${esc(tt('todo.rename','Rename'))}</button>
    <div class="cm-label">${esc(tt('todo.color','Color'))}</div>
    <div class="swatch-row" style="padding:0 .6rem">${PALETTE.map(p=>`<button class="swatch ${col.color===p?'selected':''}" type="button" data-cm="color" data-color="${p}" style="background:${p}"></button>`).join('')}</div>
    <div class="cm-label">${esc(tt('todo.wip','WIP limit'))}</div>
    <div class="cm-wip"><input type="number" min="0" max="99" value="${col.wip||''}" data-cm="wip"><span class="hint" style="margin:0">${esc(tt('todo.wipHint','0 = off'))}</span></div>
    <button class="cm-item" type="button" data-cm="left">← ${esc(tt('todo.moveLeft','Move left'))}</button>
    <button class="cm-item" type="button" data-cm="right">→ ${esc(tt('todo.moveRight','Move right'))}</button>
    <button class="cm-item danger" type="button" data-cm="delete">🗑 ${esc(tt('todo.deleteColumn','Delete column'))}</button>`;
  document.body.appendChild(colMenuEl);
  const r = anchor.getBoundingClientRect();
  const mw = 230, mh = colMenuEl.offsetHeight || 300;
  colMenuEl.style.left = Math.min(window.innerWidth-mw-8, Math.max(8, r.right-mw))+'px';
  colMenuEl.style.top = (r.bottom+mh+8 > window.innerHeight ? Math.max(8, r.top-mh-6) : r.bottom+6)+'px';
  colMenuEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-cm]'); if (!btn) return;
    const act = btn.dataset.cm;
    if (act==='rename') { S.renamingCol = colId; closeColMenu(); renderBoard(); }
    else if (act==='color') { S.data.columns[colId].color = btn.dataset.color; closeColMenu(); renderBoard(); update(colRef(colId), { color:btn.dataset.color }).catch(()=>{}); }
    else if (act==='left') { closeColMenu(); moveColumnBy(colId,-1); }
    else if (act==='right') { closeColMenu(); moveColumnBy(colId,1); }
    else if (act==='delete') { closeColMenu(); deleteColumn(colId); }
  });
  colMenuEl.querySelector('[data-cm="wip"]').addEventListener('change', e => {
    const v = parseInt(e.target.value,10);
    const wip = v>0 ? v : null;
    S.data.columns[colId].wip = wip; renderBoard();
    update(colRef(colId), { wip }).catch(()=>{});
  });
}

/* ---------------- drawer ---------------- */
function pickEditable(obj){ const o = {}; EDITABLE.forEach(k => o[k] = obj?.[k] ?? (k==='labels'||k==='assignees'||k==='checklist'||k==='attachments' ? [] : '')); return o; }
function openDrawer(id){
  const card = S.data.cards[id]; if (!card) return;
  S.drawer = { id, draft:clone(card), base:JSON.stringify(pickEditable(card)), dirty:false };
  fillDrawer();
  $('#drawerScrim').classList.remove('hidden');
  $('#drawer').classList.remove('hidden');
  document.body.classList.add('drawer-open');
  try { history.replaceState(null,'',`#card/${id}`); } catch {}
  $('#drawerClose').focus();
}
function closeDrawer(){
  if (!S.drawer) return;
  S.drawer = null;
  $('#drawerScrim').classList.add('hidden');
  $('#drawer').classList.add('hidden');
  document.body.classList.remove('drawer-open');
  try { history.replaceState(null,'',location.pathname+location.search); } catch {}
}
function cancelDrawer(){
  const wasDirty = S.drawer?.dirty;
  closeDrawer();
  if (wasDirty) toast(tt('todo.discarded','Changes discarded'));
}
function markDirty(){
  if (!S.drawer) return;
  S.drawer.dirty = JSON.stringify(pickEditable(S.drawer.draft)) !== S.drawer.base;
  $('#dDirtyChip').classList.toggle('hidden', !S.drawer.dirty);
  $('#dSave').disabled = !S.drawer.dirty;
}
function updateDrawerMeta(){
  if (!S.drawer) return;
  const live = S.data.cards[S.drawer.id];
  $('#dUpdated').textContent = live?.updatedAt ? `${tt('todo.updated','Updated')} ${timeAgo(live.updatedAt)}${live.updatedByName?' · '+live.updatedByName:''}` : '';
}
function fillDrawer(){
  const d = S.drawer.draft;
  $('#dTitle').value = d.title||'';
  $('#dDesc').value = d.description||'';
  $('#dColumn').innerHTML = colsSorted().map(c=>`<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
  $('#dColumn').value = d.columnId||'';
  $('#dPriority').innerHTML = Object.keys(PRI).map(k=>`<option value="${k}">${tt('todo.pri_'+k,k)}</option>`).join('');
  $('#dPriority').value = d.priority||'medium';
  $('#dDue').value = d.dueDate||''; $('#dDueTime').value = d.dueTime||'';
  $('#dStudentKC').value = d.studentKC||''; $('#dStudentName').value = d.studentName||'';
  $('#dCenter').innerHTML = `<option value="">${esc(tt('todo.noCenter','No center'))}</option>` +
    Object.entries(S.centers).map(([id,c])=>`<option value="${esc(id)}">${esc(c.name||id)}</option>`).join('');
  $('#dCenter').value = d.centerId||'';
  $('#dEventTitle').value = d.eventTitle||''; $('#dEventUrl').value = d.eventUrl||'';
  $('#dAssigneeSearch').value = '';
  $('#dCommentInput').value = '';
  renderLabelChips(); renderAssigneeList(); renderChecklist(); renderAttachments(); renderComments(); renderActivity();
  updateDrawerMeta(); markDirty();
}
function renderLabelChips(){
  if (!S.drawer) return;
  const on = S.drawer.draft.labels||[];
  $('#dLabelChips').innerHTML = Object.entries(S.data.labels||{}).map(([id,l]) =>
    `<button class="label-chip ${on.includes(id)?'on':''}" type="button" data-label="${esc(id)}" style="--lc:${esc(l.color)}">${esc(l.name)}</button>`).join('')
    || `<span class="hint">${esc(tt('todo.noLabels','No labels yet — create one below.'))}</span>`;
}
function renderAssigneeList(){
  if (!S.drawer) return;
  const q = norm($('#dAssigneeSearch').value);
  const on = (S.drawer.draft.assignees||[]).map(String);
  const list = S.directory.filter(p => !q || norm(p.name).includes(q) || norm(p.email).includes(q));
  $('#dAssigneeList').innerHTML = list.map(p =>
    `<button class="person-chip ${on.includes(String(p.id))?'on':''}" type="button" data-assignee="${esc(p.id)}">
      ${avatarHTML(p.id)} ${esc(p.name)} <span class="person-kind">${esc(p.kind==='manager'?tt('todo.kindManager','Manager'):tt('todo.kindStaff','Staff'))}</span>
    </button>`).join('') || `<span class="hint">${esc(tt('todo.noPeople','No people found'))}</span>`;
}
function renderChecklist(){
  if (!S.drawer) return;
  const list = S.drawer.draft.checklist||[];
  const done = list.filter(i=>i.done).length;
  $('#dCheckProgress').textContent = list.length ? `${done}/${list.length} · ${Math.round(done/list.length*100)}%` : '';
  $('#dCheckList').innerHTML = list.map(i =>
    `<div class="check-item ${i.done?'done':''}">
      <input type="checkbox" data-check="${esc(i.id)}" ${i.done?'checked':''}>
      <span>${esc(i.text)}</span>
      <button class="check-x" type="button" data-check-x="${esc(i.id)}">✕</button>
    </div>`).join('');
}
function renderAttachments(){
  if (!S.drawer) return;
  const list = S.drawer.draft.attachments||[];
  $('#dAttachList').innerHTML = list.map(a => {
    const isImg = String(a.type||'').startsWith('image/');
    const thumb = isImg ? `<img class="attach-thumb" src="${a.dataUrl}" alt="">` : `<span class="attach-thumb">📄</span>`;
    return `<div class="attach-item">${thumb}
      <span class="attach-name" title="${esc(a.name)}">${esc(a.name)}</span>
      <span class="attach-size">${esc(fmtBytes(a.size||0))}</span>
      <a class="attach-dl" href="${a.dataUrl}" download="${esc(a.name)}" title="${esc(tt('todo.download','Download'))}">⬇</a>
      <button class="check-x" type="button" data-attach-x="${esc(a.id)}">✕</button>
    </div>`;
  }).join('');
}
function renderComments(){
  if (!S.drawer) return;
  const live = S.data.cards[S.drawer.id];
  const list = live?.comments||[];
  $('#dComments').innerHTML = list.map(c =>
    `<div class="comment">${avatarHTML(c.authorId)}
      <div class="comment-bubble"><div class="comment-meta">${esc(c.authorName||'')} <time>${esc(fmtDT(c.at))}</time></div>
      <div class="comment-text">${esc(c.text)}</div></div></div>`).join('')
    || `<span class="hint">${esc(tt('todo.noComments','No comments yet.'))}</span>`;
}
function renderActivity(){
  if (!S.drawer) return;
  const live = S.data.cards[S.drawer.id];
  const list = [...(live?.activity||[])].reverse().slice(0,8);
  $('#dActivity').innerHTML = list.map(a =>
    `<div class="activity-row"><span>${activityText(a)}</span><time>${esc(timeAgo(a.at||0))}</time></div>`).join('')
    || `<span class="hint">${esc(tt('todo.noData','No data yet'))}</span>`;
}
function saveDrawer(){
  if (!S.drawer) return;
  const { id, draft } = S.drawer;
  if (!draft.title.trim()) { $('#dTitle').focus(); toast(tt('todo.titleRequired','Please enter a card title'),'error'); return; }
  if (!S.drawer.dirty) { closeDrawer(); return; }
  const live = S.data.cards[id] || draft;
  const now = Date.now();
  const fromCol = S.data.columns[live.columnId];
  const toCol = S.data.columns[draft.columnId];
  const enteredDone = !!toCol?.isDone && !fromCol?.isDone;
  const merged = { ...live, ...pickEditable(draft), title:draft.title.trim(), updatedAt:now, updatedBy:S.uid, updatedByName:S.displayName };
  if (enteredDone) merged.completedAt = now;
  if (fromCol?.isDone && !toCol?.isDone) merged.completedAt = null;
  if (live.columnId !== draft.columnId) {
    merged.order = maxOrder(cardsIn(draft.columnId)) + ORDER_STEP;
    pushActivity(merged, { kind:enteredDone?'done':'moved', by:S.displayName, at:now, a:fromCol?.title||'', b:toCol?.title||'' });
  }
  pushActivity(merged, { kind:'edited', by:S.displayName, at:now });
  const added = (draft.assignees||[]).map(String).filter(a => !(live.assignees||[]).map(String).includes(a));
  S.data.cards[id] = merged;
  closeDrawer(); renderAll();
  set(cardRef(id), merged).then(()=>{
    toast(tt('todo.saved','Saved'),'success');
    notifyAssigned({...merged, id}, added);
    if (enteredDone) notifyDone({...merged, id});
  }).catch(err => { console.error(err); toast(tt('todo.saveError','Save failed. Check your connection.'),'error'); });
}
function postComment(){
  if (!S.drawer) return;
  const inp = $('#dCommentInput');
  const text = inp.value.trim(); if (!text) return;
  const id = S.drawer.id;
  const live = S.data.cards[id]; if (!live) return;
  const now = Date.now();
  const comments = [...(live.comments||[]), { id:newKey(`${S.boardPath}/cards/${id}/comments`), authorId:S.uid, authorName:S.displayName, text, at:now }];
  live.comments = comments; live.updatedAt = now;
  pushActivity(live, { kind:'comment', by:S.displayName, at:now });
  inp.value = ''; renderComments(); renderActivity(); renderView();
  update(cardRef(id), { comments, updatedAt:now, activity:live.activity })
    .then(()=>notifyComment({...live, id}))
    .catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function readFile(file){ return new Promise((res,rej)=>{ const r = new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(file); }); }
function compressImage(file){
  return new Promise((resolve,reject)=>{
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1400;
      let { width:w, height:h } = img;
      if (w > max || h > max) { const s = max/Math.max(w,h); w = Math.round(w*s); h = Math.round(h*s); }
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img,0,0,w,h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', .82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('img')); };
    img.src = url;
  });
}
async function addFiles(files){
  if (!S.drawer) return;
  const draft = S.drawer.draft;
  draft.attachments = draft.attachments||[];
  for (const file of files) {
    try {
      const total = draft.attachments.reduce((s,a)=>s+(a.size||0),0);
      if (total + file.size > 4*1048576) { toast(tt('todo.attachTotal','Card attachment limit reached (4 MB).'),'error'); break; }
      let dataUrl, size = file.size, type = file.type||'application/octet-stream';
      if (type.startsWith('image/') && type !== 'image/gif') {
        dataUrl = await compressImage(file);
        size = Math.round(dataUrl.length*0.75); type = 'image/jpeg';
      } else {
        if (file.size > 1.5*1048576) { toast(`${file.name}: ${tt('todo.fileTooBig','File too large (max 1.5 MB).')}`,'error'); continue; }
        dataUrl = await readFile(file);
      }
      draft.attachments.push({ id:newKey(`${S.boardPath}/cards/${S.drawer.id}/attachments`), name:file.name, size, type, dataUrl, addedBy:S.displayName, addedAt:Date.now() });
    } catch { toast(`${file.name}: ${tt('todo.attachFail','Could not read file.')}`,'error'); }
  }
  renderAttachments(); markDirty();
}

/* ---------------- bulk actions ---------------- */
function bulkMove(colId){
  if (!colId || !S.selected.size) return;
  const toCol = S.data.columns[colId]; if (!toCol) return;
  let order = maxOrder(cardsIn(colId));
  const updates = {}; const now = Date.now();
  S.selected.forEach(id => {
    const c = S.data.cards[id]; if (!c) return;
    order += ORDER_STEP;
    const fromCol = S.data.columns[c.columnId];
    const enteredDone = !!toCol.isDone && !fromCol?.isDone;
    c.columnId = colId; c.order = order; c.updatedAt = now;
    if (enteredDone) c.completedAt = now;
    if (fromCol?.isDone && !toCol.isDone) c.completedAt = null;
    pushActivity(c, { kind:enteredDone?'done':'moved', by:S.displayName, at:now, a:fromCol?.title||'', b:toCol.title });
    updates[`cards/${id}/columnId`] = colId; updates[`cards/${id}/order`] = order;
    updates[`cards/${id}/updatedAt`] = now; updates[`cards/${id}/completedAt`] = c.completedAt ?? null;
    updates[`cards/${id}/activity`] = c.activity;
  });
  S.selected.clear(); renderAll();
  update(boardRef(), updates).then(()=>toast(tt('todo.moved','Cards moved'),'success')).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function bulkMarkDone(){
  const dc = doneCol();
  if (dc) { bulkMove(dc.id); return; }
  const updates = {}; const now = Date.now();
  S.selected.forEach(id => { const c = S.data.cards[id]; if (!c) return; c.completedAt = now; c.updatedAt = now; updates[`cards/${id}/completedAt`] = now; updates[`cards/${id}/updatedAt`] = now; });
  S.selected.clear(); renderAll();
  update(boardRef(), updates).then(()=>toast(tt('todo.markDone','Mark done'),'success')).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
function bulkLabel(labelId){
  if (!labelId || !S.selected.size) return;
  const updates = {};
  S.selected.forEach(id => {
    const c = S.data.cards[id]; if (!c) return;
    c.labels = [...new Set([...(c.labels||[]), labelId])];
    updates[`cards/${id}/labels`] = c.labels;
  });
  S.selected.clear(); renderAll();
  update(boardRef(), updates).then(()=>toast(tt('todo.labelAdded','Label added'),'success')).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}
async function bulkDelete(){
  if (!S.selected.size) return;
  const ok = await confirmModal(tt('todo.delete','Delete'), tt('todo.deleteCardsMsg','Delete selected cards? You can undo for a few seconds.'), tt('todo.delete','Delete'));
  if (!ok) return;
  const captured = {}; const updates = {};
  S.selected.forEach(id => { if (S.data.cards[id]) { captured[id] = clone(S.data.cards[id]); updates[`cards/${id}`] = null; delete S.data.cards[id]; } });
  S.selected.clear(); renderAll();
  update(boardRef(), updates)
    .then(()=>offerUndo(tt('todo.deletedCards','Cards deleted'), () => {
      const restore = {};
      Object.entries(captured).forEach(([id,c])=>{ restore[`cards/${id}`] = c; S.data.cards[id] = c; });
      renderAll();
      update(boardRef(), restore).catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
    }))
    .catch(()=>toast(tt('todo.saveError','Save failed.'),'error'));
}

/* ---------------- saved views ---------------- */
function loadSavedViews(){
  try { S.savedViews = JSON.parse(localStorage.getItem(`kumonTodoViews:${S.uid}`)||'[]'); } catch { S.savedViews = []; }
}
function persistSavedViews(){ try { localStorage.setItem(`kumonTodoViews:${S.uid}`, JSON.stringify(S.savedViews)); } catch {} }
async function saveCurrentView(){
  const name = await promptModal(tt('todo.saveView','Save view'), tt('todo.viewNamePh','View name…'), tt('todo.save','Save'));
  if (!name) return;
  S.savedViews.push({ id:newKey('todoViews'), name, boardKey:S.boardKey, view:S.view, filters:clone(S.filters) });
  persistSavedViews(); renderSavedViews();
  toast(tt('todo.viewSaved','View saved'),'success');
}
function applySavedView(id){
  const v = S.savedViews.find(x=>x.id===id); if (!v) return;
  if (v.boardKey !== S.boardKey) { S.pendingView = v; switchBoard(v.boardKey); }
  else { S.filters = clone(v.filters); S.view = v.view; renderAll(); }
}

/* ---------------- identity & boot ---------------- */
function reveal(){ $('#page-loader').classList.add('hidden'); }
setTimeout(()=>{ if (!S.firstSnapshot) reveal(); }, 10000);

async function loadDirectory(){
  const cacheKey = `kumonTodoDir:${S.uid}`;
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) { const p = JSON.parse(raw); if (Date.now()-p.ts < 600000) { S.directory = p.dir; S.centers = p.centers; indexDir(); return; } }
  } catch {}
  const [users, employees, centers, profiles] = await Promise.all([
    get(ref(db,'users')).then(s=>s.val()||{}).catch(()=>({})),
    get(ref(db,'employees')).then(s=>s.val()||{}).catch(()=>({})),
    get(ref(db,'centers')).then(s=>s.val()||{}).catch(()=>({})),
    get(ref(db,'teacherProfiles')).then(s=>s.val()||{}).catch(()=>({}))
  ]);
  const byEmail = {}; const dir = [];
  Object.entries(users).forEach(([uid,u]) => {
    if (!u || u.isDisabled === true) return;
    const nick = String(profiles?.[uid]?.nickname || '').trim();
    const name = nick || String(u.displayName || '').trim() || u.name || u.englishName || u.email || uid;
    const kind = isMgmt(positionsOf(u)) || norm(u.email)===MASTER_ADMIN_EMAIL ? 'manager' : 'employee';
    const entry = { id:uid, uid, name, email:u.email||'', kind };
    dir.push(entry); if (u.email) byEmail[norm(u.email)] = entry;
  });
  Object.entries(employees).forEach(([eid,e]) => {
    if (!e || e.isDisabled === true) return;
    const email = norm(e.email);
    const nick = String(profiles?.[eid]?.nickname || '').trim();
    const name = nick || String(e.displayName || '').trim() || e.englishName || e.name || e.email || eid;
    if (email && byEmail[email]) { byEmail[email].altId = eid; if (nick || !byEmail[email].name) byEmail[email].name = name; return; }
    const kind = isMgmt(positionsOf(e)) ? 'manager' : 'employee';
    const entry = { id:eid, uid:null, name, email:e.email||'', kind };
    dir.push(entry); if (email) byEmail[email] = entry;
  });
  dir.sort((a,b)=> (a.kind===b.kind ? a.name.localeCompare(b.name) : a.kind==='manager' ? -1 : 1));
  S.directory = dir;
  S.centers = Object.fromEntries(Object.entries(centers).filter(([,c])=>c?.isDisabled!==true));
  indexDir();
  try { sessionStorage.setItem(cacheKey, JSON.stringify({ ts:Date.now(), dir:S.directory, centers:S.centers })); } catch {}
}
function indexDir(){
  S.dirById = {};
  S.directory.forEach(p => { S.dirById[String(p.id)] = p; if (p.altId) S.dirById[String(p.altId)] = p; if (p.uid) S.dirById[String(p.uid)] = p; });
}
async function resolveManager(user){
  const email = norm(user.email);
  if (email === MASTER_ADMIN_EMAIL) return { isManager:true, isAdmin:true, employeeId:user.uid };
  const u = await get(ref(db,`users/${user.uid}`)).then(s=>s.val()).catch(()=>null);
  if (!u) { location.href = 'index.html'; return null; }
  if (u.isDisabled !== true && isMgmt(positionsOf(u))) return { isManager:true, isAdmin:false, employeeId:user.uid, name:String(u.displayName||'').trim()||u.name||u.englishName };
  let emp = null;
  try {
    const snap = await get(query(ref(db,'employees'), orderByChild('email'), equalTo(user.email)));
    if (snap.exists()) { const [id,rec] = Object.entries(snap.val())[0]; emp = { id, ...rec }; }
  } catch {}
  if (!emp) {
    const all = await get(ref(db,'employees')).then(s=>s.val()||{}).catch(()=>({}));
    const found = Object.entries(all).find(([,e])=>norm(e?.email)===email);
    if (found) emp = { id:found[0], ...found[1] };
  }
  const employeeId = emp?.id || user.uid;
  const isManager = !!emp && emp.isDisabled !== true && isMgmt(positionsOf(emp));
  return { isManager, isAdmin:false, employeeId, name:String(emp?.displayName||u.displayName||'').trim()||u.name||u.englishName };
}

async function boot(user){
  S.uid = user.uid; S.email = user.email||'';
  const ident = await resolveManager(user);
  if (!ident) return;
  S.isAdmin = ident.isAdmin; S.employeeId = ident.employeeId;
  S.displayName = ident.name || (()=>{ try { return JSON.parse(sessionStorage.getItem('kumonUser')||'{}').name || ''; } catch { return ''; } })() || user.email;
  const userEmailEl = $('#userEmail');
  if (userEmailEl) { userEmailEl.textContent = S.displayName; userEmailEl.title = user.email||''; }
  if (!ident.isManager) {
    $('#controlDeck').classList.add('hidden');
    $$('.view').forEach(v=>v.classList.add('hidden'));
    $('#denied').classList.remove('hidden');
    reveal();
    setTimeout(()=>{ location.href = 'centers.html'; }, 4000);
    return;
  }
  S.ready = true;
  document.body.classList.toggle('compact', localStorage.getItem('kumonTodoDensity')==='compact');
  loadSavedViews();
  await loadDirectory();
  bindUI();
  const hashBoard = location.hash.match(/^#board\/(team|personal)/)?.[1];
  const hashCard = location.hash.match(/^#card\/(.+)$/)?.[1];
  if (hashCard) S.pendingCard = { id:hashCard };
  const startBoard = hashBoard || localStorage.getItem('kumonTodoBoard') || 'team';
  switchBoard(startBoard === 'personal' ? 'personal' : 'team');
  onValue(ref(db,`todoNotifications/${S.uid}`), snap => { S.notifs = snap.val()||{}; renderNotifs(); }, ()=>{});
  i18nReady.catch(()=>{}).then(()=>{ document.title = tt('todo.documentTitle','To Do List - Kumon DB'); renderAll(); });
  measureDeck();
}

/* ---------------- UI bindings ---------------- */
function bindUI(){
  $('#teamTab').addEventListener('click', ()=>{ if (S.boardKey!=='team') switchBoard('team'); });
  $('#personalTab').addEventListener('click', ()=>{ if (S.boardKey!=='personal') switchBoard('personal'); });
  $$('.view-tab').forEach(b => b.addEventListener('click', ()=>setView(b.dataset.view)));

  const hint = document.createElement('p');
  hint.id = 'dragHint'; hint.className = 'drag-hint';
  $('#viewBoard').insertBefore(hint, $('#boardCols'));

  const f = S.filters;
  $('#fSearch').addEventListener('input', e => { f.q = e.target.value; renderView(); renderSavedViews(); });
  [['fAssignee','assignee'],['fLabel','label'],['fPriority','priority'],['fDue','due'],['fSort','sort']].forEach(([id,key])=>{
    $('#'+id).addEventListener('change', e => { f[key] = e.target.value; renderView(); renderSavedViews(); });
  });
  $('#fMine').addEventListener('change', e => { f.mine = e.target.checked; renderView(); renderSavedViews(); });
  $('#fHideDone').addEventListener('change', e => { f.hideDone = e.target.checked; renderView(); renderSavedViews(); });
  $('#densityBtn').addEventListener('click', ()=>{
    const compact = document.body.classList.toggle('compact');
    localStorage.setItem('kumonTodoDensity', compact?'compact':'comfortable');
    measureDeck();
  });
  $('#resetFilters').addEventListener('click', ()=>{
    S.filters = { q:'', assignee:'', label:'', priority:'', due:'', sort:'manual', dir:1, mine:false, hideDone:false };
    $('#fSearch').value = ''; renderAll();
  });
  $('#saveViewBtn').addEventListener('click', saveCurrentView);
  $('#savedViewsRow').addEventListener('click', e => {
    const x = e.target.closest('[data-view-x]');
    if (x) { S.savedViews = S.savedViews.filter(v=>v.id!==x.dataset.viewX); persistSavedViews(); renderSavedViews(); return; }
    const chip = e.target.closest('[data-view-id]');
    if (chip) applySavedView(chip.dataset.viewId);
  });
  $('#exportBtn').addEventListener('click', e => { e.stopPropagation(); $('#exportMenu').classList.toggle('hidden'); });
  $('#exportMenu').addEventListener('click', e => { const b = e.target.closest('[data-export]'); if (b) handleExport(b.dataset.export); });

  $('#notifBtn').addEventListener('click', e => { e.stopPropagation(); $('#notifDropdown').classList.toggle('hidden'); });
  $('#notifMarkAll').addEventListener('click', e => {
    e.stopPropagation();
    const updates = {}; Object.keys(S.notifs||{}).forEach(id => { updates[`${id}/read`] = true; S.notifs[id].read = true; });
    renderNotifs();
    if (Object.keys(updates).length) update(ref(db,`todoNotifications/${S.uid}`), updates).catch(()=>{});
  });
  $('#notifClear').addEventListener('click', e => {
    e.stopPropagation(); S.notifs = {}; renderNotifs();
    remove(ref(db,`todoNotifications/${S.uid}`)).catch(()=>{});
  });
  $('#notifList').addEventListener('click', e => {
    const local = e.target.closest('[data-local-card]');
    if (local) { $('#notifDropdown').classList.add('hidden'); openDrawer(local.dataset.localCard); return; }
    const item = e.target.closest('[data-notif-id]');
    if (!item) return;
    const id = item.dataset.notifId;
    if (S.notifs[id] && !S.notifs[id].read) { S.notifs[id].read = true; renderNotifs(); update(ref(db,`todoNotifications/${S.uid}/${id}`), { read:true }).catch(()=>{}); }
    $('#notifDropdown').classList.add('hidden');
    openCardFromNotif(item.dataset.board, item.dataset.card);
  });

  const board = $('#boardCols');
  board.addEventListener('pointerdown', onDragPointerDown);
  board.addEventListener('dragstart', e => e.preventDefault());
  board.addEventListener('click', e => {
    if (Date.now() < S.suppressClickUntil) return;
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a==='add-card') { S.composerCol = act.dataset.col; S.composerText = ''; renderBoard(); return; }
      if (a==='composer-add') { createCard(act.dataset.col, S.composerText); return; }
      if (a==='composer-cancel') { S.composerCol = null; S.composerText = ''; renderBoard(); return; }
      if (a==='col-menu') { openColMenu(act.dataset.col, act); return; }
      if (a==='add-col') { S.addingCol = true; renderBoard(); return; }
      if (a==='add-col-submit') { createColumn(); return; }
      if (a==='add-col-cancel') { S.addingCol = false; renderBoard(); return; }
      if (a==='new-col-color') { S.newColColor = act.dataset.color; renderBoard(); return; }
      if (a==='sample') { seedBoard(); return; }
    }
    const card = e.target.closest('.k-card');
    if (card) openDrawer(card.dataset.card);
  });
  board.addEventListener('input', e => {
    if (e.target.id==='composerInput') S.composerText = e.target.value;
  });
  board.addEventListener('keydown', e => {
    if (e.target.id==='composerInput') {
      if (e.key==='Enter' && !e.shiftKey) { e.preventDefault(); createCard(S.composerCol, S.composerText); }
      if (e.key==='Escape') { S.composerCol = null; S.composerText = ''; renderBoard(); }
      return;
    }
    if (e.target.classList?.contains('col-rename')) {
      if (e.key==='Enter') renameColumn(e.target.dataset.col, e.target.value);
      if (e.key==='Escape') { S.renamingCol = null; renderBoard(); }
      return;
    }
    if (e.target.id==='newColTitle' && e.key==='Enter') { createColumn(); return; }
    const card = e.target.closest?.('.k-card');
    if (card && (e.key==='Enter' || e.key===' ')) { e.preventDefault(); openDrawer(card.dataset.card); }
  });
  board.addEventListener('focusout', e => {
    if (e.target.classList?.contains('col-rename')) {
      setTimeout(()=>{ if (S.renamingCol === e.target.dataset.col) renameColumn(e.target.dataset.col, e.target.value); }, 120);
    }
    if (S.renderDeferred) { S.renderDeferred = false; setTimeout(renderView, 150); }
  });

  const tw = $('#tableWrap');
  tw.addEventListener('click', e => {
    const th = e.target.closest('th[data-sort]');
    if (th) {
      const k = th.dataset.sort;
      if (S.filters.sort===k) S.filters.dir *= -1; else { S.filters.sort = k; S.filters.dir = 1; }
      renderToolbarOptions(); renderTable(); renderSavedViews(); return;
    }
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a==='row-check') {
        e.stopPropagation();
        const id = act.dataset.id;
        if (act.checked) S.selected.add(id); else S.selected.delete(id);
        renderTable(); return;
      }
      if (a==='bulk-done') { bulkMarkDone(); return; }
      if (a==='bulk-delete') { bulkDelete(); return; }
      if (a==='bulk-clear') { S.selected.clear(); renderTable(); return; }
    }
    if (e.target.id==='selectAllRows') {
      const rows = filteredCards();
      if (e.target.checked) rows.forEach(c=>S.selected.add(c.id)); else rows.forEach(c=>S.selected.delete(c.id));
      renderTable(); return;
    }
    const row = e.target.closest('.t-row');
    if (row) openDrawer(row.dataset.card);
  });
  tw.addEventListener('change', e => {
    if (e.target.id==='bulkMove') bulkMove(e.target.value);
    if (e.target.id==='bulkLabel') bulkLabel(e.target.value);
  });

  const cw = $('#calWrap');
  cw.addEventListener('pointerdown', onDragPointerDown);
  cw.addEventListener('dragstart', e => e.preventDefault());
  cw.addEventListener('click', e => {
    if (Date.now() < S.suppressClickUntil) return;
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a==='cal-prev') { S.calCursor = new Date(S.calCursor.getFullYear(), S.calCursor.getMonth()-1, 1); renderCalendar(); return; }
      if (a==='cal-next') { S.calCursor = new Date(S.calCursor.getFullYear(), S.calCursor.getMonth()+1, 1); renderCalendar(); return; }
      if (a==='cal-today') { S.calCursor = new Date(); renderCalendar(); return; }
      if (a==='cal-more') {
        const date = act.dataset.date;
        const list = filteredCards().filter(c=>c.dueDate===date);
        openModal(`<h3>📅 ${esc(fmtDate(date))}</h3>
          <div class="modal-list">${list.map(c=>`<button type="button" data-day-card="${esc(c.id)}">${esc(c.title)}</button>`).join('')}</div>
          <div class="modal-actions"><button class="btn secondary" type="button" data-m="cancel">${esc(tt('todo.close','Close'))}</button></div>`,
          root => {
            root.querySelector('[data-m="cancel"]').onclick = ()=>closeModal(null);
            root.querySelectorAll('[data-day-card]').forEach(b => b.onclick = ()=>{ const id = b.dataset.dayCard; closeModal(null); openDrawer(id); });
          });
        return;
      }
    }
    const chip = e.target.closest('.cal-chip');
    if (chip) openDrawer(chip.dataset.card);
  });

  $('#reportsWrap').addEventListener('click', e => {
    const ex = e.target.closest('[data-export]');
    if (ex) { handleExport(ex.dataset.export); return; }
    const c = e.target.closest('[data-card]');
    if (c) openDrawer(c.dataset.card);
  });

  $('#drawerClose').addEventListener('click', cancelDrawer);
  $('#drawerScrim').addEventListener('click', cancelDrawer);
  $('#dCancel').addEventListener('click', cancelDrawer);
  $('#dSave').addEventListener('click', saveDrawer);
  $('#dDelete').addEventListener('click', ()=>{ if (S.drawer) deleteCard(S.drawer.id); });
  $('#dDuplicate').addEventListener('click', ()=>{ if (S.drawer) duplicateCard(S.drawer.id); });
  $('#dCommentPost').addEventListener('click', postComment);
  $('#dCommentInput').addEventListener('keydown', e => { if (e.key==='Enter' && (e.ctrlKey||e.metaKey)) postComment(); });
  const dInputMap = { dTitle:'title', dDesc:'description', dStudentKC:'studentKC', dStudentName:'studentName', dEventTitle:'eventTitle', dEventUrl:'eventUrl' };
  Object.entries(dInputMap).forEach(([id,key]) => {
    $('#'+id).addEventListener('input', e => { if (S.drawer) { S.drawer.draft[key] = e.target.value; markDirty(); } });
  });
  [['dColumn','columnId'],['dPriority','priority'],['dDue','dueDate'],['dDueTime','dueTime'],['dCenter','centerId']].forEach(([id,key])=>{
    $('#'+id).addEventListener('change', e => { if (S.drawer) { S.drawer.draft[key] = e.target.value; markDirty(); } });
  });
  $('#dAssigneeSearch').addEventListener('input', renderAssigneeList);
  $('#dAddLabel').addEventListener('click', ()=>{
    if (!S.drawer) return;
    const name = $('#dNewLabel').value.trim(); if (!name) { $('#dNewLabel').focus(); return; }
    const color = $('#dNewLabelColor').value;
    const id = newKey(`${S.boardPath}/labels`);
    S.data.labels[id] = { name, color };
    S.drawer.draft.labels = [...(S.drawer.draft.labels||[]), id];
    $('#dNewLabel').value = '';
    set(ref(db,`${S.boardPath}/labels/${id}`), { name, color }).catch(()=>{});
    renderLabelChips(); renderToolbarOptions(); markDirty();
  });
  $('#dCheckAdd').addEventListener('click', ()=>{
    if (!S.drawer) return;
    const inp = $('#dCheckInput'); const text = inp.value.trim(); if (!text) return;
    S.drawer.draft.checklist = [...(S.drawer.draft.checklist||[]), { id:newKey(`${S.boardPath}/cards/${S.drawer.id}/checklist`), text, done:false }];
    inp.value = ''; renderChecklist(); markDirty(); inp.focus();
  });
  $('#dCheckInput').addEventListener('keydown', e => { if (e.key==='Enter') $('#dCheckAdd').click(); });
  $('#dFiles').addEventListener('change', async e => { await addFiles(Array.from(e.target.files||[])); e.target.value = ''; });
  $('#drawer').addEventListener('click', e => {
    if (!S.drawer) return;
    const lc = e.target.closest('[data-label]');
    if (lc) {
      const id = lc.dataset.label; const list = S.drawer.draft.labels||[];
      S.drawer.draft.labels = list.includes(id) ? list.filter(x=>x!==id) : [...list, id];
      renderLabelChips(); markDirty(); return;
    }
    const pc = e.target.closest('[data-assignee]');
    if (pc) {
      const id = String(pc.dataset.assignee); const list = (S.drawer.draft.assignees||[]).map(String);
      S.drawer.draft.assignees = list.includes(id) ? list.filter(x=>x!==id) : [...list, id];
      renderAssigneeList(); markDirty(); return;
    }
    const cx = e.target.closest('[data-check-x]');
    if (cx) { S.drawer.draft.checklist = (S.drawer.draft.checklist||[]).filter(i=>i.id!==cx.dataset.checkX); renderChecklist(); markDirty(); return; }
    const ax = e.target.closest('[data-attach-x]');
    if (ax) { S.drawer.draft.attachments = (S.drawer.draft.attachments||[]).filter(a=>a.id!==ax.dataset.attachX); renderAttachments(); markDirty(); return; }
  });
  $('#drawer').addEventListener('change', e => {
    const ck = e.target.closest('[data-check]');
    if (ck && S.drawer) {
      const item = (S.drawer.draft.checklist||[]).find(i=>i.id===ck.dataset.check);
      if (item) { item.done = ck.checked; renderChecklist(); markDirty(); }
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.export-wrap')) $('#exportMenu').classList.add('hidden');
    if (!e.target.closest('#notifDropdown') && !e.target.closest('#notifBtn')) $('#notifDropdown').classList.add('hidden');
    if (colMenuEl && !e.target.closest('.col-menu') && !e.target.closest('[data-action="col-menu"]')) closeColMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key==='Escape' && (D.active || D.pending)) { e.preventDefault(); onDragCancel(); renderView(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName||'');
    if (e.key==='Escape') {
      if ($('#modalRoot').firstElementChild) { closeModal(null); return; }
      if (colMenuEl) { closeColMenu(); return; }
      if (!$('#exportMenu').classList.contains('hidden')) { $('#exportMenu').classList.add('hidden'); return; }
      if (!$('#notifDropdown').classList.contains('hidden')) { $('#notifDropdown').classList.add('hidden'); return; }
      if (S.drawer) { cancelDrawer(); return; }
      if (S.composerCol) { S.composerCol = null; S.composerText = ''; renderBoard(); return; }
    }
    if (typing) return;
    const focusedCard = document.activeElement?.closest?.('.k-card');
    if (focusedCard && (e.ctrlKey || e.metaKey) && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const id = focusedCard.dataset.card;
      if (e.key==='ArrowUp') moveCardByKeyboard(id, 0, -1);
      if (e.key==='ArrowDown') moveCardByKeyboard(id, 0, 1);
      if (e.key==='ArrowLeft') moveCardByKeyboard(id, -1, 0);
      if (e.key==='ArrowRight') moveCardByKeyboard(id, 1, 0);
      return;
    }
    if (e.key==='/') { e.preventDefault(); $('#fSearch').focus(); }
    if (e.key.toLowerCase()==='n' && S.view==='board') {
      const first = colsSorted()[0];
      if (first) { S.composerCol = first.id; S.composerText = ''; renderBoard(); }
    }
  });
  window.addEventListener('resize', measureDeck);
  if ('ResizeObserver' in window) {
    new ResizeObserver(measureDeck).observe($('#controlDeck'));
    new ResizeObserver(measureDeck).observe($('header'));
  }
  window.addEventListener('blur', ()=>{ if (D.active || D.pending) { cleanupDrag(); renderView(); } });
}

/* ---------------- start ---------------- */
let startedFor = null;
onAuthStateChanged(auth, user => {
  if (!user) { location.href = 'index.html'; return; }
  if (startedFor === user.uid) return;
  startedFor = user.uid;
  boot(user).catch(err => { console.error('Boot error:', err); reveal(); toast(tt('todo.loadError','Could not load the board.'),'error'); });
});

/* ============================================================
   MOBILE COMMAND BAR — slim sticky deck, collapsible filters
   ============================================================ */
(function installMobileDeck(){
const deck = $('#controlDeck');
const row1 = deck?.querySelector('.deck-row-1');
const toolbar = deck?.querySelector('.toolbar');
const actions = deck?.querySelector('.deck-actions');
const saved = $('#savedViewsRow');
const search = $('#fSearch');
if (!deck || !row1 || !toolbar || !search) return;
const mq = window.matchMedia('(max-width:768px)');
S.filtersOpen = false;

const bar = document.createElement('div');
bar.className = 'm-bar';
bar.id = 'mBar';
bar.innerHTML = `<button class="m-filters" id="mFiltersBtn" type="button" aria-expanded="false" aria-controls="controlDeck"><span class="m-filters-ic" aria-hidden="true">⚙️</span><span class="m-filters-label">Filters</span><span class="m-filters-badge hidden" id="mFiltersBadge">0</span><span class="m-chev" aria-hidden="true">▾</span></button>`;
row1.after(bar);
const btn = $('#mFiltersBtn', bar);
const badge = $('#mFiltersBadge', bar);
const label = $('.m-filters-label', bar);

const activeCount = () => {
const f = S.filters;
return ['assignee','label','priority','due'].filter(k => f[k]).length + (f.mine?1:0) + (f.hideDone?1:0);
};
function refresh(){
const n = activeCount();
badge.textContent = n > 9 ? '9+' : String(n);
badge.classList.toggle('hidden', n === 0);
btn.classList.toggle('has-active', n > 0);
const zh = getLang() === 'zh-TW';
label.textContent = S.filtersOpen ? (zh?'完成':'Done') : (zh?'篩選':'Filters');
btn.classList.toggle('open', S.filtersOpen);
btn.setAttribute('aria-expanded', String(S.filtersOpen));
}
function setOpen(open){
S.filtersOpen = !!open;
deck.classList.toggle('filters-open', S.filtersOpen);
refresh();
requestAnimationFrame(measureDeck);
}
btn.addEventListener('click', () => setOpen(!S.filtersOpen));

function layout(){
if (mq.matches) {
if (search.parentElement !== bar) bar.prepend(search);
if (actions && actions.parentElement !== deck) deck.insertBefore(actions, saved || null);
} else {
if (search.parentElement !== toolbar) toolbar.prepend(search);
if (actions && actions.parentElement !== row1) row1.appendChild(actions);
setOpen(false);
}
refresh();
requestAnimationFrame(measureDeck);
}
if (mq.addEventListener) mq.addEventListener('change', layout);
else mq.addListener?.(layout);
layout();

const later = () => setTimeout(refresh, 0);
['fAssignee','fLabel','fPriority','fDue','fSort','fMine','fHideDone'].forEach(id => $('#'+id)?.addEventListener('change', later));
search.addEventListener('input', later);
$('#resetFilters')?.addEventListener('click', later);
saved?.addEventListener('click', e => { if (e.target.closest('[data-view-id]')) setOpen(false); later(); });
$$('.view-tab').forEach(b => b.addEventListener('click', () => setOpen(false)));
$('#teamTab')?.addEventListener('click', () => setOpen(false));
$('#personalTab')?.addEventListener('click', () => setOpen(false));
document.addEventListener('keydown', e => {
if (e.key === 'Escape' && S.filtersOpen && !S.drawer && !$('#modalRoot').firstElementChild) setOpen(false);
});
i18nReady.catch(()=>{}).then(refresh);
refresh();
})();