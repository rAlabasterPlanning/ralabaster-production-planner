(()=>{
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=n=>new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(n);
 const mode=()=>window.RALAB_CUSTOMER_MODE?.active?.()||document.documentElement.dataset.customerMode==='on';
 const db=()=>window.RALAB_ADMIN_AUTH?.client||(typeof supabaseClient!=='undefined'?supabaseClient:null);
 const customers=()=>state.customers||[];
 const button=(cid,oid='')=>!cid||mode()?'':`<button type="button" class="btn small" data-internal-finance data-agree-customer="${esc(cid)}" data-agree-order="${esc(oid)}">${oid?'Ordercontrole':'Klantafspraken'} &amp; emballage</button>`;
 const now=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Amsterdam'});
 async function call(cid,oid,action='get',values={}){
  if(mode()||!db()?.rpc)throw Error('Log online in als plannerbeheerder.');
  const r=await db().rpc('planner_customer_terms',{p_customer:cid||null,p_order:oid||null,p_action:action,p_values:values});
  if(r.error||!r.data)throw Error(r.error?.message||'Geen bevestiging ontvangen. Heropen het scherm.');
  return r.data;
 }
 const flags={complete:'Complete order vereist',drawing:'Goedgekeurde tekening vereist',confirm:'Orderbevestiging vereist',creditBlock:'Blokkeer levering bij vervallen facturen',returns:'Retourkratten',batch:'Batch en raamcontract',portal:'Communicatie via het portaal'};
 const numbers={deposit:'Aanbetaling (%)',inspection:'Controletermijn (dagen)',payment:'Betaaltermijn (dagen)',months:'Afname raamcontract (maanden)'};
 const tick=(k,label,v)=>`<label style="display:flex;align-items:center;gap:8px;margin:9px 0"><input type="checkbox" name="${k}" ${v?'checked':''}>${esc(label)}</label>`;
 const field=(k,label,v='',attr='')=>`<label class="field">${esc(label)}<input class="input" name="${k}" value="${esc(v??'')}" ${attr}></label>`;
 const submit=label=>`<button class="btn primary" style="margin-top:10px" type="submit">${label}</button>`;
 function orderForm(d){
  const t=d.orderTerms,k=d.checks||{};
  if(!t)return '<p class="notice">Voor deze order gelden geen automatische blokkades uit klantafspraken.</p>';
  const labels={complete:'Order compleet, inclusief specificaties',confirm:'Orderbevestiging verstuurd',paid:t.deposit+'% aanbetaling ontvangen',drawing:'Tekening gecontroleerd en goedgekeurd'};
  return `<form class="panel" style="padding:14px" data-action="checks">
   <h3>Vrijgave voor productie</h3><div class="notice"><b>Productie</b> · ${esc(d.production||'Vrijgegeven')}<br><b>Levering</b> · ${esc(d.shipping||'Vrijgegeven')}</div>
   ${Object.entries(labels).filter(([key])=>key==='paid'?t.deposit>0:t[key]).map(([key,l])=>tick(key,l,k[key])).join('')}
   ${t.drawing?field('drawingRef','Goedgekeurde tekening, nummer of versie',k.drawingRef,'maxlength="140"'):''}
   ${field('missing','Nog aan te leveren (intern)',k.missing,'maxlength="500"')}
   <p class="muted">Geef ontbrekende gegevens via Berichten met klant door. Deze controle verstuurt geen bericht.</p>
   <div class="grid3">${field('contract','Raamcontract / batch',k.contract)}${field('volume','Jaarvolume',k.volume,'type="number" min="0"')}${field('packaging','Speciale kist / afroep',k.packaging)}</div>
   <div class="grid3">${field('received','Ontvangen door klant',k.received,'type="date"')}${field('checked','Kwaliteit gecontroleerd',k.checked,'type="date"')}${field('invoice','Factuurdatum',k.invoice,'type="date"')}</div>
   <p data-deadlines class="muted"></p>${submit('Ordercontrole opslaan')}</form>`;
 }
 function settings(d){
  const t=d.terms||{start:now()};
  return `<details class="panel" style="padding:14px;margin:12px 0"><summary style="cursor:pointer"><b>Klantafspraken</b> · ${t.notes!=null?'vanaf '+esc(t.start)+' · '+Number(t.deposit)+'% aanbetaling':'Nog niet ingesteld'}</summary>
   <form data-action="terms"><p>Wijzigingen gelden voor nieuwe orders vanaf de ingangsdatum. De afspraken zijn direct zichtbaar bij aanvragen in het portaal.</p>
   ${field('start','Ingangsdatum',t.start,'type="date" required')}
   <div class="grid3">${Object.entries(numbers).map(([k,l])=>field(k,l,t[k]||0,'type="number" required min="0" max="'+(k==='deposit'?100:365)+'"')).join('')}</div>
   ${Object.entries(flags).map(([k,l])=>tick(k,l,t[k])).join('')}
   <label class="field">Aanvullende afspraken voor de klant<textarea name="notes" rows="4" maxlength="2000">${esc(t.notes)}</textarea></label>
   ${submit('Klantafspraken opslaan')}</form></details>`;
 }
 function credit(d){
  if(!d.terms?.creditBlock&&!d.orderTerms?.creditBlock)return '';
  return `<form class="panel" data-action="credit" style="padding:14px;margin:12px 0"><h3>Betaalcontrole voor levering</h3>
   <p>Controleer handmatig in SnelStart. Vrijgave geldt voor deze klant tot het einde van vandaag.</p>
   <b>${esc(({clear:'Geen vervallen facturen',overdue:'Vervallen facturen',unknown:'Niet gecontroleerd'})[d.credit]||'Niet gecontroleerd')}</b> ${d.checkedAt?new Date(d.checkedAt).toLocaleString('nl-NL'):''}
   <select class="input" name="credit" required><option value="">Kies na controle…</option><option value="overdue">Vervallen facturen, levering blokkeren</option><option value="clear">Geen vervallen facturen</option></select>
   ${submit('Betaalcontrole vastleggen')}</form>`;
 }
 function crates(d){
  const c=d.crates,types=window.RALAB_PACKAGING.types;
  return `<section class="panel" style="padding:14px;margin-top:12px"><h3>Emballage · € 20 statiegeld per stuk</h3>
   <table style="width:100%"><thead><tr><th>Type</th><th>Uit</th><th>Retour</th><th>Open</th><th>Statiegeld</th></tr></thead><tbody>
   ${Object.entries(types).map(([key,title])=>{const x=d.types?.[key]||{};return `<tr><td>${title}</td><td>${x.issued||0}</td><td>${x.returned||0}</td><td><b>${x.balance||0}</b></td><td>${money(x.amount||0)}</td></tr>`}).join('')}</tbody></table>
   <div class="notice"><b>Totaal openstaand statiegeld · ${money(c.amount)}</b></div>
   <form data-action="crate"><label class="field">Type emballage<select class="input" name="kind"><option value="crate">Retourkrat</option><option value="rim">Palletrand</option><option value="pallet">Europallet</option></select></label><div class="grid3"><label class="field">Beweging<select class="input" name="direction"><option value="1">Uitgaand</option><option value="-1">Retour ontvangen</option></select></label>
   ${field('qty','Aantal stuks','','type="number" min="1" max="10000" required')}
   ${field('reference','Unieke pakbon- of retourbonreferentie','','maxlength="120" required')}</div>
   <p data-deposit></p>${submit('Emballage boeken')}</form>
   <p class="muted">Uitgifte via een pakbon wordt automatisch geboekt. Gebruik dit formulier voor retouren en losse correcties. Handmatige boekingen wijzigen geen factuurconcept.</p>
   ${d.history.length?`<details><summary>Laatste ${d.history.length} bewegingen</summary><table><thead><tr><th>Datum</th><th>Bon</th><th>Beweging</th><th>Statiegeld</th></tr></thead><tbody>${d.history.map(r=>`<tr><td>${new Date(r.recorded_at).toLocaleDateString('nl-NL')}</td><td>${esc(r.reference)}<br>${esc(types[r.kind||"crate"])}</td><td>${r.movement>0?'Uitgaand':'Retour'} × ${Math.abs(r.movement)}</td><td>${money(r.movement*r.unit_eur)}</td></tr>`).join('')}</tbody></table></details>`:''}</section>`;
 }
 async function open(cid,oid){
  if(mode())return;
  const opts=customers().filter(c=>!c.deleted).sort((a,b)=>String(a.name).localeCompare(b.name));
  const order=oid&&state.orders?.find(o=>o.id===oid);
  showModal(`<div class="modalhead"><h3>Klantafspraken &amp; emballage ${order?esc(order.orderNo):''}</h3></div><div class="modalbody" data-agreement-panel data-internal-finance>
   ${oid?`<b>${esc(order?.customerName||opts.find(c=>c.id===cid)?.name)} · ${esc(order?.product)}</b>`:`<label class="field">Klant<select class="input" data-agreement-picker><option value="">Kies een klant…</option>${opts.map(c=>`<option value="${esc(c.id)}" ${c.id===cid?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`}
   <p role="status"></p><div data-agreement-content></div></div><div class="modalfoot"><button type="button" class="btn" data-agreement-close>Sluiten</button></div>`);
  const root=document.querySelector('[data-agreement-panel]'),panel=root.querySelector('[data-agreement-content]'),status=root.querySelector('[role=status]'),picker=root.querySelector('select');
  root.parentElement.querySelector('[data-agreement-close]').onclick=()=>closeModal();
  if(picker)picker.onchange=()=>open(picker.value);
  if(!cid&&!oid)return;
  status.textContent='Gegevens ophalen…';
  let d;
  try{d=await call(cid,oid)}catch(e){status.textContent=e.message;return}
  if(!root.isConnected)return;
  function paint(msg){
   status.textContent=msg;const total=Number(order?.totalSale??order?.qty*order?.saleUnit);
   const advance=Math.round(total*Number(d.orderTerms?.deposit))/100;
   panel.innerHTML=(advance>0?`<p>Orderwaarde ${money(total)} excl. btw · Aanbetaling ${money(advance)} · Restant na aanbetaling ${money(total-advance)}. Controleer de werkelijke betaling in SnelStart.</p>`:'')+(oid?orderForm(d):'')+credit(d)+settings(d)+crates(d);
   const types=window.RALAB_PACKAGING.types,movement=panel.querySelector('[data-action=crate]'),check=panel.querySelector('[data-action=checks]');
   const amount=()=>Number(movement.elements.direction.value)*Number(movement.elements.qty.value);
   movement.oninput=()=>movement.querySelector('[data-deposit]').textContent='Statiegeld '+money(amount()*20)+' · Nieuw saldo '+((d.types?.[movement.elements.kind.value]?.balance||0)+amount())+' stuks · '+types[movement.elements.kind.value];
   if(check){
    const due=(v,n)=>{if(!v)return '—';const date=new Date(v+'T12:00:00');date.setDate(date.getDate()+Number(n));return date.toLocaleDateString('nl-NL')};
    check.oninput=()=>{check.querySelector('[data-deadlines]').textContent='Kwaliteitscontrole uiterlijk '+due(check.elements.received.value,d.orderTerms.inspection)+' · Betalen uiterlijk '+due(check.elements.invoice.value,d.orderTerms.payment)};
    check.oninput();
   }
   for(const form of panel.querySelectorAll('form'))form.onsubmit=async e=>{
    e.preventDefault();if(panel.dataset.busy)return;
    const op=form.dataset.action,fields=Object.fromEntries(new FormData(form)),v={revision:d.revision};
    if(op==='terms'){
     for(const k in flags)fields[k]=!!fields[k];for(const k in numbers)fields[k]=Number(fields[k]);v.terms=fields;
    }else if(op==='checks'){
     if(fields.drawing&&!fields.drawingRef?.trim())return alert('Vul de goedgekeurde tekening of versie in.');
     for(const k of ['complete','drawing','confirm','paid'])fields[k]=!!fields[k];
     v.checks=fields;
    }else if(op==='credit')v.credit=fields.credit;
    else{
     if(!fields.reference.trim())return alert('Geef een bonreferentie op.');
     Object.assign(v,{id:crypto.randomUUID(),kind:fields.kind,qty:amount(),reference:fields.reference.trim()});
     if(!confirm((v.qty>0?'Uitgaand':'Retour')+' '+types[v.kind]+' × '+Math.abs(v.qty)+' · '+money(20*v.qty)+' · '+v.reference+' registreren?'))return;
    }
    panel.dataset.busy='1';if(picker)picker.disabled=true;panel.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{
     d=await call(cid,oid,op,v);
     if(root.isConnected){paint(op==='crate'?'Geboekt. Openstaand statiegeld '+money(d.crates.amount):'Opgeslagen.');root.scrollTop=0}
    }catch(err){status.textContent=err.message;root.scrollTop=0}
    finally{delete panel.dataset.busy;if(picker)picker.disabled=false;panel.querySelectorAll('button').forEach(b=>b.disabled=false)}
   };
  }
  paint('');
 }
 async function allow(orders,shipping=false){
  if(!db()?.rpc)return true;
  try{
   const result=await call(null,null,'gate',{ids:orders.map(o=>o.id),shipping});
   for(const o of orders){
    const missing=result.holds?.[o.id];
    if(missing){alert(o.orderNo+' · Geblokkeerd. Controleer '+missing+' via Ordercontrole & emballage.');return false}
   }
   return true;
  }catch(e){alert(e.message);return false}
 }
 window.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-agree-customer]');if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();
  const menu=document.getElementById('navMoreMenu');if(menu)menu.hidden=true;document.querySelector('.nav-more-trigger')?.setAttribute('aria-expanded','false');
  open(b.dataset.agreeCustomer,b.dataset.agreeOrder);
 },true);
 window.RALAB_AGREEMENTS={button,open,allow,online:()=>!!db()?.rpc};
})();
