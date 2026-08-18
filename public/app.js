const SYNC_STORAGE = 'spendlimit-sync-v3';
let syncCode = localStorage.getItem(SYNC_STORAGE) || '';
let state = { budget: 500, closingDay: 18, months: {} };
let busy = false;

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const els = {
  cycleLabel: $('#monthLabel'), cycleMeta: $('#cycleMeta'), remaining: $('#remainingAmount'), spent: $('#spentAmount'), budget: $('#budgetAmount'), progress: $('#progressFill'),
  amount: $('#amountInput'), note: $('#noteInput'), subtract: $('#subtractBtn'), list: $('#transactionList'), empty: $('#emptyState'),
  settingsBtn: $('#settingsBtn'), dialog: $('#settingsDialog'), budgetInput: $('#budgetInput'), closingDayInput: $('#closingDayInput'), syncInput: $('#syncInput'), settingsForm: $('#settingsForm'),
  clearBtn: $('#clearBtn'), template: $('#transactionTemplate'), toast: $('#importToast'), toastText: $('#importToastText'), syncStatus: $('#syncStatus'),
  pairDialog: $('#pairDialog'), pairForm: $('#pairForm'), pairInput: $('#pairInput'), todayDate: $('#todayDate'), daysLeft: $('#daysLeft'),
  currentTab: $('#currentTab'), historyTab: $('#historyTab'), cycleHistoryList: $('#cycleHistoryList'), historyEmpty: $('#historyEmpty'), cycleTemplate: $('#cycleTemplate')
};

function money(n) { return new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(Number(n)||0); }
function cleanAmount(v) { const n=Number.parseFloat(String(v??'').replace(/,/g,'').replace(/[^0-9.\-]/g,'')); return Number.isFinite(n)?Math.round(Math.abs(n)*100)/100:NaN; }
function clampClosingDay(v) { const n=Math.trunc(Number(v)); return Number.isFinite(n)?Math.min(28,Math.max(1,n)):18; }
function dateAt(y,m,d,end=false) { return new Date(y,m,d,end?23:0,end?59:0,end?59:0,end?999:0); }
function startOfDay(d) { return new Date(d.getFullYear(),d.getMonth(),d.getDate(),0,0,0,0); }
function shortDate(d,withYear=false) { return new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',...(withYear?{year:'numeric'}:{})}).format(d); }
function longToday(d=new Date()) { return new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric'}).format(d); }

function cycleBoundsForDate(date=new Date()) {
  const day=clampClosingDay(state.closingDay);
  let end=dateAt(date.getFullYear(),date.getMonth(),day,true);
  if(date.getDate()>day) end=dateAt(date.getFullYear(),date.getMonth()+1,day,true);
  const prevClose=dateAt(end.getFullYear(),end.getMonth()-1,day,true);
  const start=new Date(prevClose.getFullYear(),prevClose.getMonth(),prevClose.getDate()+1,0,0,0,0);
  return {start,end,day};
}
function currentCycleBounds() { return cycleBoundsForDate(new Date()); }
function cycleKey(bounds) { return `${bounds.start.getFullYear()}-${String(bounds.start.getMonth()+1).padStart(2,'0')}-${String(bounds.start.getDate()).padStart(2,'0')}_${bounds.end.getFullYear()}-${String(bounds.end.getMonth()+1).padStart(2,'0')}-${String(bounds.end.getDate()).padStart(2,'0')}`; }
function cycleName(bounds=currentCycleBounds()) { const crossYear=bounds.start.getFullYear()!==bounds.end.getFullYear(); return `${shortDate(bounds.start,crossYear)} – ${shortDate(bounds.end,true)}`; }
function allTransactions() { return Object.values(state.months||{}).flatMap(v=>Array.isArray(v)?v:[]).filter(tx=>Number.isFinite(Number(tx.createdAt))); }
function transactionsForBounds(bounds) { const a=bounds.start.getTime(), b=bounds.end.getTime(); return allTransactions().filter(tx=>Number(tx.createdAt)>=a&&Number(tx.createdAt)<=b); }
function currentTransactions() { return transactionsForBounds(currentCycleBounds()); }
function daysUntilClosing(now=new Date()) { const {end}=cycleBoundsForDate(now); return Math.max(0,Math.round((startOfDay(end)-startOfDay(now))/86400000)); }
function spentFor(txs) { return txs.reduce((sum,tx)=>sum+Number(tx.amount||0),0); }

function buildHistoryCycles() {
  const current=currentCycleBounds(); const groups=new Map();
  for(const tx of allTransactions()) {
    const bounds=cycleBoundsForDate(new Date(Number(tx.createdAt)));
    if(bounds.end.getTime()>=current.start.getTime()) continue;
    const key=cycleKey(bounds);
    if(!groups.has(key)) groups.set(key,{...bounds,txs:[]});
    groups.get(key).txs.push(tx);
  }
  return [...groups.values()].sort((a,b)=>b.end-b.end);
}

function setStatus(text) { els.syncStatus.textContent=text; }
function showToast(message,ok=true) {
  els.toastText.textContent=message; els.toast.hidden=false; els.toast.classList.toggle('error',!ok);
  requestAnimationFrame(()=>els.toast.classList.add('show')); clearTimeout(showToast.timer);
  showToast.timer=setTimeout(()=>{els.toast.classList.remove('show');setTimeout(()=>els.toast.hidden=true,220)},4000);
}

async function api(action,payload={}) {
  if(!syncCode) throw new Error('No sync code');
  const options=action==='get'?{cache:'no-store'}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sync:syncCode,action,...payload})};
  const url=action==='get'?`/api/spendlimit?sync=${encodeURIComponent(syncCode)}&t=${Date.now()}`:'/api/spendlimit';
  const res=await fetch(url,options); const data=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error||`Sync failed (${res.status})`); return data;
}
async function refreshCloud() {
  if(!syncCode){setStatus('Cloud sync not connected');return;}
  setStatus('Cloud sync connecting…');
  try{const data=await api('get');state=data.state;render();setStatus('☁︎ Synced');}
  catch(e){setStatus('Cloud sync unavailable');showToast(e.message,false);}
}
async function mutate(action,payload={}) {
  if(busy)return; busy=true; els.subtract.disabled=true;
  try{const data=await api(action,payload);state=data.state;render();setStatus('☁︎ Synced');return data;}
  catch(e){setStatus('Cloud sync unavailable');showToast(e.message,false);throw e;}
  finally{busy=false;els.subtract.disabled=false;}
}

function renderCurrent() {
  state.closingDay=clampClosingDay(state.closingDay);
  const txs=currentTransactions(); const spent=spentFor(txs); const remaining=Number(state.budget||0)-spent;
  const pct=state.budget>0?Math.min(100,Math.max(0,(spent/state.budget)*100)):0; const bounds=currentCycleBounds();
  els.cycleLabel.textContent=cycleName(bounds);
  els.cycleMeta.textContent=`Statement closes ${shortDate(bounds.end,true)} • fresh ${money(state.budget)} budget starts ${shortDate(new Date(bounds.end.getFullYear(),bounds.end.getMonth(),bounds.end.getDate()+1),true)}`;
  const left=daysUntilClosing(); els.todayDate.textContent=longToday(); els.daysLeft.textContent=left===0?'Closes today':`${left} day${left===1?'':'s'} left`;
  els.remaining.textContent=money(remaining); els.remaining.style.color=remaining<0?'var(--danger)':'';
  els.spent.textContent=money(spent); els.budget.textContent=money(state.budget); els.progress.style.width=`${pct}%`; els.progress.style.background=pct>=100?'var(--danger)':'';
  els.list.innerHTML=''; [...txs].sort((a,b)=>b.createdAt-a.createdAt).forEach(tx=>{
    const node=els.template.content.firstElementChild.cloneNode(true);
    node.querySelector('.tx-note').textContent=tx.note||'Purchase';
    node.querySelector('.tx-date').textContent=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(tx.createdAt));
    node.querySelector('.tx-amount').textContent=`−${money(tx.amount)}`;
    node.querySelector('.delete-btn').onclick=()=>deleteTransaction(tx.id); els.list.appendChild(node);
  });
  els.empty.hidden=txs.length>0;
}

function renderHistory() {
  const cycles=buildHistoryCycles(); els.cycleHistoryList.innerHTML=''; els.historyEmpty.hidden=cycles.length>0;
  cycles.forEach((cycle,index)=>{
    const node=els.cycleTemplate.content.firstElementChild.cloneNode(true); const spent=spentFor(cycle.txs); const remaining=Number(state.budget||0)-spent;
    node.querySelector('.cycle-card-title').textContent=cycleName(cycle);
    node.querySelector('.cycle-card-close').textContent=`Closed ${shortDate(cycle.end,true)}`;
    node.querySelector('.cycle-status-pill').textContent=spent>state.budget?'Over budget':'Closed';
    node.querySelector('.cycle-card-spent').innerHTML=`${money(spent)}<small>Total spent</small>`;
    node.querySelector('.cycle-budget').textContent=money(state.budget);
    const left=node.querySelector('.cycle-left'); left.textContent=remaining>=0?money(remaining):`${money(Math.abs(remaining))} over`; if(remaining<0)left.style.color='var(--danger)';
    node.querySelector('.cycle-count').textContent=String(cycle.txs.length);
    const compare=node.querySelector('.cycle-compare'); const older=cycles[index+1];
    if(older){
      const olderSpent=spentFor(older.txs); const diff=spent-olderSpent;
      if(Math.abs(diff)<0.005){compare.textContent='Same spending as the previous cycle.';}
      else if(diff<0){compare.textContent=`You spent ${money(Math.abs(diff))} less than the cycle before.`;compare.classList.add('good');}
      else{compare.textContent=`You spent ${money(diff)} more than the cycle before.`;compare.classList.add('bad');}
    } else compare.textContent='Oldest saved billing cycle.';
    els.cycleHistoryList.appendChild(node);
  });
}
function render(){renderCurrent();renderHistory();}

function switchTab(name){
  const isHistory=name==='history'; els.currentTab.hidden=isHistory; els.historyTab.hidden=!isHistory;
  $$('.tab-btn').forEach(btn=>{const active=btn.dataset.tab===name;btn.classList.toggle('active',active);btn.setAttribute('aria-selected',String(active));});
}

async function importFromUrl() {
  const p=new URLSearchParams(location.search); if(!p.has('amount'))return;
  const incomingSync=(p.get('sync')||'').trim(); if(/^[A-Za-z0-9_-]{16,80}$/.test(incomingSync)){syncCode=incomingSync;localStorage.setItem(SYNC_STORAGE,syncCode);}
  const amount=cleanAmount(p.get('amount')); const merchant=(p.get('merchant')||p.get('name')||'Apple Pay').trim().slice(0,80); const importId=(p.get('id')||'').trim().slice(0,120);
  history.replaceState({},document.title,location.pathname);
  if(!Number.isFinite(amount)||amount<=0){showToast('Could not read Wallet amount',false);return;} if(!syncCode){showToast('Missing sync code',false);return;}
  try{const data=await mutate('add',{amount,note:merchant,source:'wallet-shortcut',importId});showToast(data.duplicate?'Already added':`${money(amount)} at ${merchant} saved to cloud`);}catch{}
}
async function addTransaction(){const amount=cleanAmount(els.amount.value);if(!Number.isFinite(amount)||amount<=0){els.amount.focus();return;}const note=els.note.value.trim()||'Purchase';try{await mutate('add',{amount,note,source:'manual'});els.amount.value='';els.note.value='';if(navigator.vibrate)navigator.vibrate(25);}catch{}}
async function deleteTransaction(id){try{await mutate('delete',{id});}catch{}}

els.subtract.onclick=addTransaction; els.amount.onkeydown=e=>{if(e.key==='Enter')addTransaction()}; els.note.onkeydown=e=>{if(e.key==='Enter')addTransaction()};
$$('[data-quick]').forEach(btn=>btn.onclick=()=>{const cur=Number.parseFloat(els.amount.value)||0;els.amount.value=(cur+Number(btn.dataset.quick)).toFixed(2);els.amount.focus();});
$$('.tab-btn').forEach(btn=>btn.onclick=()=>switchTab(btn.dataset.tab));
els.clearBtn.onclick=async()=>{const txs=currentTransactions();if(!txs.length)return;if(confirm('Delete all transactions for this statement cycle?')){const {start,end}=currentCycleBounds();try{await mutate('clearCycle',{start:start.getTime(),end:end.getTime()});}catch{}}};
els.settingsBtn.onclick=()=>{els.budgetInput.value=Number(state.budget||500).toFixed(2);els.closingDayInput.value=String(clampClosingDay(state.closingDay));els.syncInput.value=syncCode;els.dialog.showModal();};
els.settingsForm.onsubmit=async e=>{e.preventDefault();const newSync=els.syncInput.value.trim();const budget=Number.parseFloat(els.budgetInput.value.replace(/[^0-9.]/g,''));const closingDay=clampClosingDay(els.closingDayInput.value);
  if(!/^[A-Za-z0-9_-]{16,80}$/.test(newSync)){showToast('Sync code must be at least 16 letters/numbers',false);return;}
  const changed=newSync!==syncCode;syncCode=newSync;localStorage.setItem(SYNC_STORAGE,syncCode);els.dialog.close(); if(changed)await refreshCloud();
  try{if(Number.isFinite(budget)&&budget>=0&&budget!==Number(state.budget))await mutate('setBudget',{budget});if(closingDay!==clampClosingDay(state.closingDay))await mutate('setClosingDay',{closingDay});}catch{}
};
els.pairForm.onsubmit=async e=>{e.preventDefault();const code=els.pairInput.value.trim();if(!/^[A-Za-z0-9_-]{16,80}$/.test(code)){showToast('Sync code must be at least 16 letters/numbers',false);return;}syncCode=code;localStorage.setItem(SYNC_STORAGE,syncCode);els.pairDialog.close();await refreshCloud();};

if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
render();
(async()=>{if(!syncCode){els.pairDialog.showModal();setStatus('Cloud sync not connected');}else await refreshCloud();await importFromUrl();})();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&syncCode&&!new URLSearchParams(location.search).has('amount'))refreshCloud();});
