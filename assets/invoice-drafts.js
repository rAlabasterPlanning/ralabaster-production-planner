// Internal review only. SnelStart export remains disabled until onboarding is complete.
(()=>{
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const euro=new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'});
 const price=new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR',maximumFractionDigits:6});
 const blocked=()=>window.RALAB_CUSTOMER_MODE?.active?.()||document.documentElement.dataset.customerMode==='on';
 const button=id=>!id||blocked()?'':`<button type="button" class="btn small" data-internal-finance data-prepare-invoice="${esc(id)}">Factuur voorbereiden</button>`;
 const total=lines=>euro.format(lines.reduce((sum,l)=>sum+Math.round(l.amount*100),0)/100);
 const summary=lines=>{
  const fees=lines.flatMap(l=>l.deposits||[]);
  const products=lines.length+' regels · '+lines.reduce((s,l)=>s+l.qty,0)+' stuks · '+total(lines)+' excl. btw';
  return fees.length?products+' + '+total(fees)+' statiegeld · Samen '+total([...lines,...fees])+' vóór btw':products;
 };
 async function request(id,action='preview',lines=[],cancel=null){
  if(blocked())throw Error('Zet eerst de klantmodus uit.');
  const db=window.RALAB_ADMIN_AUTH?.client||(typeof supabaseClient!=='undefined'?supabaseClient:null);
  if(!db?.rpc)throw Error('Log online in als plannerbeheerder.');
  const {data,error}=await db.rpc('planner_invoice_prepare',{p_order_id:id,p_action:action,p_lines:lines,p_cancel:cancel});
  if(error||!data)throw Error(error?.message||'Geen bevestiging ontvangen. Haal de gegevens opnieuw op.');
  return data;
 }
 function table(lines,editable=false,selection=null){
  return `<div style="overflow:auto"><table style="width:100%;min-width:540px"><thead><tr>
   <th>Artikel en order</th><th>Herkomst</th><th>Aantal</th><th>Per stuk</th><th>Bedrag</th></tr></thead><tbody>
   ${lines.map((l,i)=>{
    const selected=!l.reason&&(!selection||selection.includes(l.id));
    const ref=[l.reference,l.project].filter(Boolean).join(' · ');
    return `<tr><td style="max-width:260px;overflow-wrap:anywhere"><label style="display:flex;align-items:flex-start;gap:8px">
     ${editable?`<input type="checkbox" data-bill-line="${i}" ${l.reason?'disabled':selected?'checked':''}>`:''}
     <span><b>${esc(l.product)}</b><br>${esc(l.orderNo)}${ref?`<br><small>${esc(ref)}</small>`:''}</span></label>
     ${l.reason?`<small style="color:#87511a">${esc(l.reason)}</small>`:''}</td>
     <td>${esc(l.slip||(l.shipment?'Deellevering':'Gereedgemeld'))}</td><td>${esc(l.qty)}</td>
     <td style="white-space:nowrap">${l.price==null?'—':price.format(l.price)}</td><td style="white-space:nowrap"><b>${l.amount==null?'—':euro.format(l.amount)}</b></td></tr>
     ${(l.deposits||[]).map(f=>`<tr style="background:#edf6f3"><td>Statiegeld · ${esc(window.RALAB_PACKAGING.types[f.kind])}</td><td>${esc(f.slip)}</td><td>${f.qty}</td><td>${euro.format(f.price)}</td><td><b>${euro.format(f.amount)}</b></td></tr>`).join('')}`;
   }).join('')}</tbody></table></div>`;
 }
 async function open(id,selection=null,feedback=''){
  if(blocked())return;
  showModal(`<div class="modalhead"><h3>Factuur voorbereiden</h3></div><div class="modalbody" data-internal-finance data-billing-panel>
   <p role="status">Actuele orders, leveringen en concepten ophalen…</p></div>
   <div class="modalfoot" style="flex-wrap:wrap"><button type="button" class="btn" data-bill-close>Sluiten</button>
   <button type="button" class="btn" data-bill-refresh>Opnieuw ophalen</button>
   <div class="spacer"></div><button type="button" class="btn primary" data-bill-save disabled>Concept bewaren</button></div>`);
  const root=document.querySelector('[data-billing-panel]').parentElement;
  const panel=root.querySelector('[data-billing-panel]'),save=root.querySelector('[data-bill-save]');
  root.querySelector('[data-bill-close]').onclick=()=>closeModal();
  root.querySelector('[data-bill-refresh]').onclick=()=>open(id,selection);
  let result;
  try{result=await request(id)}catch(e){panel.textContent=e.message;return}
  if(!root.isConnected||blocked())return;
  const {lines,drafts}=result;
  if(!lines?.length){panel.textContent='Geen regels gevonden. Wacht tot de order is opgeslagen en haal de gegevens opnieuw op.';return}
  const anchor=lines.find(l=>l.id===id)||lines[0];
  panel.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><h3>${esc(anchor.customer)} · ${esc(anchor.orderNo)}</h3>
   <span class="badge">SnelStart nog niet gekoppeld</span></div>
   <div role="status" data-bill-status style="color:#145c50;font-weight:bold">${esc(feedback)}</div>
   <p class="muted">Dit concept blijft in de planner. Controleer ook of deze regels al in SnelStart zijn gefactureerd.</p>
   ${drafts.map((d,i)=>`<details class="panel" style="padding:12px;margin:10px 0" ${feedback&&i===0?'open':''}>
    <summary style="cursor:pointer"><b>Concept ${esc(d.id.slice(0,8).toUpperCase())}</b> · ${esc(new Date(d.created).toLocaleDateString('nl-NL'))} · ${summary(d.lines)}</summary>
    ${table(d.lines)}<button type="button" class="btn small" data-bill-cancel="${i}">Concept annuleren en regels vrijgeven</button></details>`).join('')}
   <h3>Factuurregels</h3>
   <p class="muted">Bij deelleveringen kies je per geregistreerde pakbon. Zonder leveringen geldt het gereedgemelde aantal. Controleer dat dit aantal ook geleverd is. Statiegeld volgt de bijbehorende productregel automatisch.</p>
   ${table(lines,true,selection)}
   <div class="notice" style="margin:12px 0" data-bill-total aria-live="polite"></div>
   <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-bill-check>Ik heb de klant, levering, prijzen en eerdere facturen gecontroleerd.</label>`;
  const inputs=[...panel.querySelectorAll('[data-bill-line]')],check=panel.querySelector('[data-bill-check]');
  const selected=()=>inputs.filter(x=>x.checked&&!x.disabled).map(x=>lines[Number(x.dataset.billLine)]);
  function refresh(){
   const list=selected();
   panel.querySelector('[data-bill-total]').textContent=list.length?summary(list):'Geen nieuwe regels geselecteerd';
   check.disabled=!list.length;save.disabled=!list.length||!check.checked;
  }
  inputs.forEach(x=>x.onchange=()=>{check.checked=false;refresh()});check.onchange=refresh;refresh();
  let pending=false;
  async function change(action,list,cancel){
   if(pending||blocked())return;
   pending=true;
   root.querySelectorAll('button,input').forEach(x=>x.disabled=true);
   const msg=panel.querySelector('[data-bill-status]');msg.textContent='Wijziging opslaan…';
   try{
    const reply=await request(id,action,list,cancel);
    if(!(reply.id||reply.cancelled))throw Error('Onbekende status. Haal de gegevens opnieuw op.');
    if(root.isConnected)await open(id,selection,reply.id?'Concept bewaard in de planner. Er is niets verstuurd.':'Concept geannuleerd. De reservering is opgeheven.');
   }catch(e){
    msg.textContent=e.message;msg.style.color='#97331b';
    root.querySelectorAll('[data-bill-close],[data-bill-refresh]').forEach(x=>x.disabled=false);
    msg.scrollIntoView?.({block:'nearest'});
   }
  }
  save.onclick=()=>{if(check.checked&&selected().length)change('reserve',selected(),null)};
  panel.querySelectorAll('[data-bill-cancel]').forEach(b=>b.onclick=()=>{
   const d=drafts[Number(b.dataset.billCancel)];
   if(confirm('Het hele plannerconcept annuleren en alle regels vrijgeven? '+summary(d.lines)))change('cancel',[],d.id);
  });
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-prepare-invoice]');if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();open(b.dataset.prepareInvoice);
 },true);
 window.RALAB_INVOICE_DRAFTS={open,button};
})();
