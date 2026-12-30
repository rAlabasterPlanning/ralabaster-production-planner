(()=>{
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const num=x=>Number(x)||0;
 const COMPANY={name:'rAlabaster / Linck BV',address:'Kasteeldreef 18',postal:'5151 RS',city:'Drunen',country:'Nederland',phone:'+31 418 743101',email:'info@ralabaster.com',vat:'NL863451536B01',coc:'84982101'};
 let packingLogo='';
 const packingLogoReady=fetch('assets/ralabaster-logo.b64.txt').then(r=>r.ok?r.text():Promise.reject(new Error('logo'))).then(s=>{packingLogo=atob(s.replace(/\s+/g,''))}).catch(()=>{});
 function S(){try{return state}catch(_){return null}}
 function local(id){return S()?.orders?.find(o=>o.id===id&&!o.deleted)}
 function tasks(id){return (S()?.tasks||[]).filter(t=>t.orderId===id&&!t.deleted).sort((a,b)=>num(a.seq)-num(b.seq))}
 function customer(o){return o.deliveryDate?(o.customerSnapshot||{}):S()?.customers?.find(c=>c.id===o.customerId)||o.customerSnapshot||{}}
 function expectedCosts(o,qty){
  const costing=o.costing||{},ops=costing.ops||[],material=num(o.materialCostUnit)*qty||num(costing.materialCost)*(costing.materialMode==='batch'?1:qty),external=ops.reduce((n,x)=>n+num(x.externalBatch)+num(x.externalUnit)*qty,0);
  return{material,external};
 }
 function reviewHtml(o){
  const id=o.id;
  const ts=tasks(id),pending=ts.filter(t=>!['done','completed'].includes(t.status)).length,orderedQty=num(o.qty),qty=o.deliveries?.length?Math.max(orderedQty,num(o.deliveredQty)):num(o.completedQty)||orderedQty,quantityPending=!!o.quantityPending||orderedQty<1,startMode=o.startWeightMode==='unit'?'unit':'batch',startValue=startMode==='unit'?(num(o.startWeightUnitKg)||(qty?num(o.startWeightKg)/qty:0)):num(o.startWeightKg),expected=expectedCosts(o,qty),saleUnit=num(o.saleUnit)||(qty?num(o.totalSale)/qty:0),startTotal=startMode==='unit'?startValue*qty:startValue,materialPrice=num(o.materialPricePerKg)||(startTotal&&expected.material?expected.material/startTotal:0),externalActual=o.actualExternalCostTotal==null?expected.external:num(o.actualExternalCostTotal);
  return `<p><b>${esc(o.customerName||'')} · ${esc(o.product)}</b></p><div class="notice">Controleer eerst de nacalculatie. Bij afronden worden ${pending} nog openstaande taken gereed gemarkeerd en uit de planning gehaald.</div><div class="grid3"><div class="field"><label>Aantal gereed</label><input class="input" id="closeoutQty" type="number" min="1"  step="1" required value="${quantityPending?'':qty}" placeholder="Vul het gereed aantal in">${quantityPending?'<div class="muted">Het bestelde aantal was nog niet ingevuld. Dit aantal wordt bij afronden ook als orderaantal opgeslagen.</div>':''}</div><div class="field"><label>Beginmateriaal invoeren als</label><select class="input" id="closeoutStartWeightMode"><option value="batch" ${startMode==='batch'?'selected':''}>Totaal voor de batch</option><option value="unit" ${startMode==='unit'?'selected':''}>Per product</option></select><label data-start-weight-label style="display:block;margin-top:7px">${startMode==='unit'?'Beginmateriaal per product (kg)':'Totaal beginmateriaal batch (kg)'}</label><input class="input" id="closeoutStartWeight" data-weight-mode="${startMode}" type="number" min="0" step="0.001" value="${Math.round(startValue*1000)/1000}"><div class="muted" data-start-weight-help></div></div><div class="field"><label>Eindgewicht per product (kg)</label><input class="input" id="closeoutUnitWeight" type="number" min="0" step="0.001" value="${num(o.endUnitWeightKg)}"></div></div><div class="panel" data-internal-finance style="padding:12px;margin:12px 0"><b>Prijzen voor de nacalculatie</b><div class="grid3" style="margin-top:8px"><div class="field"><label>Verkoopprijs per product (€)</label><input class="input" id="closeoutSaleUnit" type="number" min="0" step="0.01" value="${Math.round(saleUnit*100)/100}"></div><div class="field"><label>Materiaalprijs per kg (€)</label><input class="input" id="closeoutMaterialPriceKg" type="number" min="0" step="0.01" value="${Math.round(materialPrice*100)/100}"><div class="muted">Beginmateriaal × prijs/kg</div></div><div class="field"><label>Werkelijke externe / overige kosten totaal (€)</label><input class="input" id="closeoutExternalCost" type="number" min="0" step="0.01" value="${Math.round(externalActual*100)/100}"></div></div><div class="muted">Tijdsverschillen worden automatisch tegen het uurtarief uit de oorspronkelijke calculatie gewaardeerd.</div></div><div style="overflow:auto"><table><thead><tr><th>Processtap</th><th>Begroot (min)</th><th>Werkelijk (min)</th><th>Verbruik</th><th>Interne opmerking</th></tr></thead><tbody>${ts.map(t=>`<tr data-closeout-task="${esc(t.id)}"><td><b>${esc(t.name)}</b><br>${esc(t.machine||'')}</td><td>${num(t.estimate)}</td><td><input class="input" data-closeout-actual type="number" min="0" step="0.01" required value="${num(t.actual)}"></td><td><input class="input" data-closeout-consumption value="${esc(t.consumption||'')}" placeholder="bijv. 12 kg albast"></td><td><input class="input" data-closeout-note value="${esc(t.note||'')}"></td></tr>`).join('')}</tbody></table></div><div class="field"><label>Opmerking op de pakbon (zichtbaar voor klant)</label><textarea id="closeoutDeliveryNote">${esc(o.deliveryNote||'')}</textarea></div><label><input type="checkbox" id="closeoutChecked" required> Ik heb tijden, verbruik, prijzen en aantal gecontroleerd.</label>`;
 }
 function open(id){
  if(window.RALAB_CUSTOMER_MODE?.active()){alert('Zet klantmodus uit om interne tijden en verbruik te controleren.');return false}
  const o=local(id);if(!o)return false;
  showModal(`<div class="modalhead"><h3>Order afronden · ${esc(o.orderNo)}</h3></div><form id="orderCloseoutForm" data-closeout-order="${esc(id)}"><div class="modalbody">${reviewHtml(o)}</div><div class="modalfoot"><button class="btn" type="button" data-closeout-cancel>Annuleren</button><div class="spacer"></div><button class="btn primary" type="submit">Controle opslaan en order afronden</button></div></form>`);
  updateStartWeight(false);
  return true;
 }
 function updateStartWeight(convert=true,root=document){
  const field=name=>root===document?document.getElementById(name):root.querySelector('[data-field="'+name+'"]');
  const select=field('closeoutStartWeightMode'),input=field('closeoutStartWeight'),qty=Math.max(1,num(field('closeoutQty')?.value));if(!select||!input)return;
  const next=select.value==='unit'?'unit':'batch',previous=input.dataset.weightMode||next;let value=num(input.value);
  if(convert&&next!==previous&&value)value=next==='unit'?value/qty:value*qty;
  input.value=value?String(Math.round(value*1000)/1000):'';input.dataset.weightMode=next;
  const label=root.querySelector('[data-start-weight-label]'),help=root.querySelector('[data-start-weight-help]'),total=next==='unit'?value*qty:value;
  if(label)label.textContent=next==='unit'?'Beginmateriaal per product (kg)':'Totaal beginmateriaal batch (kg)';
  if(help)help.textContent=value?(next==='unit'?`${Math.round(value*1000)/1000} kg × ${qty} producten = ${Math.round(total*1000)/1000} kg totaal`:`${Math.round(total*1000)/1000} kg totaal voor deze batch`):'';
 }
 function finish(form,groupId=null){
  const field=name=>groupId?form.querySelector('[data-field="'+name+'"]'):document.getElementById(name);
  if(!form.reportValidity())return false;
  const o=local(groupId||form.dataset.closeoutOrder);if(!o)return false;
  const qty=Number(field('closeoutQty').value);
  const orderedQty=num(o.qty);if(!Number.isInteger(qty)||qty<1)return false;
  if(qty<num(o.deliveredQty)){alert('Het gereed aantal kan niet lager zijn dan het al geleverde aantal.');return false;}
  if(orderedQty>0&&qty>orderedQty&&qty>num(o.deliveredQty)){window.RALAB_DELIVERIES?.open?.(o.id,false,qty-num(o.deliveredQty));return false;}
  if(orderedQty>qty){window.RALAB_DELIVERIES?.open?.(o.id,false,qty);const field=document.querySelector('[data-delivery-qty]');if(field&&qty<=orderedQty-num(o.deliveredQty)){field.value=qty;field.dispatchEvent(new Event('input',{bubbles:true}))}return false}
  if(o.deliveries?.length&&num(o.deliveredQty)<orderedQty){alert('Er staat nog een backorder open. Meld eerst de resterende levering via Deellevering / pakbonnen.');return false}
  const at=new Date().toISOString(),ts=tasks(o.id),updates=[];
  for(const row of form.querySelectorAll('[data-closeout-task]')){
   const t=ts.find(x=>x.id===row.dataset.closeoutTask),actual=Number(row.querySelector('[data-closeout-actual]').value);
   if(!t||!Number.isFinite(actual)||actual<0)return false;
   updates.push({t,actual,consumption:row.querySelector('[data-closeout-consumption]').value,note:row.querySelector('[data-closeout-note]').value});
  }
  const before=structuredClone({o,tasks:ts});
  try{
   for(const u of updates){Object.assign(u.t,{actual:u.actual,consumption:u.consumption,note:u.note,status:'done',doneQty:qty});u.t.completedAt=u.t.completedAt||at.slice(0,10);u.t.completedAtDT=u.t.completedAtDT||at;clearTaskPlanning(u.t)}
   const startMode=field('closeoutStartWeightMode').value==='unit'?'unit':'batch',startEntered=num(field('closeoutStartWeight').value);o.startWeightMode=startMode;o.startWeightUnitKg=startMode==='unit'?startEntered:(qty?startEntered/qty:0);o.startWeightKg=startMode==='unit'?startEntered*qty:startEntered;o.endUnitWeightKg=num(field('closeoutUnitWeight').value);o.completedQty=qty;o.endTotalWeightKg=qty*o.endUnitWeightKg;o.yieldPct=o.startWeightKg?o.endTotalWeightKg/o.startWeightKg*100:null;
   o.saleUnit=num(field('closeoutSaleUnit').value);o.completedRevenue=o.saleUnit*qty;o.materialPricePerKg=num(field('closeoutMaterialPriceKg').value);o.actualMaterialCostTotal=o.startWeightKg&&o.materialPricePerKg?o.startWeightKg*o.materialPricePerKg:expectedCosts(o,qty).material;o.actualExternalCostTotal=num(field('closeoutExternalCost').value);o.financialCloseoutAt=at;
   if(o.quantityPending||orderedQty<1){o.qty=qty;o.quantityPending=false}o.needsCalculation=false;o.deliveryNote=field('closeoutDeliveryNote').value;o.closed=true;o.active=false;o.status='completed';o.completedAt=o.completedAt||at;o.postCalculationCheckedAt=at;
   S().completedOrders=S().completedOrders||[];if(!S().completedOrders.includes(o.id))S().completedOrders.push(o.id);
   if(groupId)return true;
   save();window.RALAB_PERFORMANCE?.invalidate?.();window.RALAB_ERP?.renderOrderOverview?.();window.RALAB_COMPLETED_ORDER_ACTIONS?.open?.(o.id);return true;
  }catch(e){Object.assign(o,before.o);for(const t of ts)Object.assign(t,before.tasks.find(x=>x.id===t.id));console.error(e);alert('Afronden kon niet worden opgeslagen. Controleer de verbinding en probeer opnieuw.');return false}
 }
 function related(o,source=S().orders){
  if(!o?.customerId||(!o.orderGroupId&&!o.sourceQuoteNo))return [];
  return source.filter(x=>!x.deleted&&x.customerId===o.customerId&&
   (o.orderGroupId?x.orderGroupId===o.orderGroupId:!x.orderGroupId&&x.sourceQuoteNo===o.sourceQuoteNo))
   .sort((a,b)=>String(a.orderNo).localeCompare(String(b.orderNo),'nl',{numeric:true}));
 }
 const closed=o=>o.closed||o.status==='completed'||o.active===false;
 const remaining=o=>Math.max(0,num(o.qty)-num(o.deliveredQty));
 function groupControls(o,packingOnly=false){
  if(window.RALAB_CUSTOMER_MODE?.active?.()||related(o).length<2)return '';
  return (!packingOnly&&!closed(o)?`<button class="btn small primary" type="button" data-group-finish="${esc(o.id)}">Hele order gereedmelden</button>`:'')+
   `<button class="btn small" type="button" data-group-slip="${esc(o.id)}">Gezamenlijke pakbon</button>`;
 }
 async function archivedControls(o,slot){
  if(!slot||!o.customerId||(!o.orderGroupId&&!o.sourceQuoteNo)||window.RALAB_CUSTOMER_MODE?.active?.())return;
  let orders=related(o);
  const db=window.RALAB_ADMIN_AUTH?.client||(typeof supabaseClient!=='undefined'?supabaseClient:null);
  if(db?.from){
   const key=o.orderGroupId?'orderGroupId':'sourceQuoteNo';
   try{
    const result=await db.from('planner_orders_v2').select('data').eq('workspace_id','ralabaster').eq('deleted',false)
     .eq('data->>customerId',o.customerId).eq('data->>'+key,o[key]);
    if(result.error)throw result.error;
    orders=related(o,result.data.map(r=>r.data));
   }catch(error){console.error(error);slot.textContent='Gekoppelde orders ophalen mislukt. Open de order opnieuw.';return}
  }
  if(!slot.isConnected||orders.length<2||!orders.some(x=>x.id===o.id))return;
  slot.innerHTML='<button class="btn" type="button">Gezamenlijke pakbon</button>';
  slot.firstElementChild.onclick=()=>groupOpen(o.id,false,undefined,orders);
 }
 function groupOpen(id,finishMode,preselect,archived){
  if(window.RALAB_CUSTOMER_MODE?.active?.())return;
  const orders=archived||related(local(id));if(orders.length<2)return;
  const snapshot=()=>JSON.stringify((archived||related(local(id))).map(o=>[o,tasks(o.id)])),initial=snapshot();
  const client=customer(orders[0]);
  const email=client.packing_slip_email||client.packingSlipEmail||client.email||orders[0].customerSnapshot?.email||'';
  const title=finishMode?'Hele order gereedmelden':'Gezamenlijke pakbon';
  showModal(`<div class="modalhead"><h3>${title} · ${esc(orders[0].customerName)}</h3></div>
   <form id="groupAction"><div class="modalbody">
   <p>${finishMode?'Controleer de nacalculatie per product. Alle open taken van de aangevinkte producten worden afgerond.':'Kies de producten en aantallen voor deze pakbon. Downloaden registreert geen productlevering. Ingevulde emballage wordt wel geboekt. Gebruik voor deelhoeveelheden met emballage de afzonderlijke pakbon. Gebruik Deellevering / pakbonnen om een levering te boeken.'}</p>
   ${window.RALAB_AGREEMENTS?.button(orders[0].customerId,id)||""}<div data-group-lines></div><p class="notice" data-group-total aria-live="polite"></p>
   ${finishMode?'<label><input type="checkbox" required> Ik heb de aantallen, tijden, het verbruik en de prijzen van alle geselecteerde producten gecontroleerd.</label>':''}
   ${finishMode?'':`${window.RALAB_PACKAGING?.fields()||""}<label class="field">E-mailadres voor de pakbon<input type="text" inputmode="email" class="input" data-group-email value="${esc(email)}"></label><div role="status" data-group-message class="muted">Open het .eml-bestand in Outlook om de mail te controleren en te versturen.</div>`}
   </div><div class="modalfoot" style="flex-wrap:wrap"><button type="button" class="btn" data-closeout-cancel>Annuleren</button><div class="spacer"></div>${finishMode?'':'<button type="submit" class="btn primary" data-group-outlook>Outlook-concept met PDF</button>'}<button class="btn primary" type="submit">${finishMode?'Selectie gereedmelden':'Pakbon downloaden (PDF)'}</button></div></form>`);
  const form=document.getElementById('groupAction'),box=form.querySelector('[data-group-lines]');
  if(!finishMode&&window.RALAB_INVOICE_DRAFTS){
   const invoice=document.createElement('button');invoice.type='button';invoice.className='btn';invoice.textContent='Factuur voorbereiden';
   invoice.setAttribute('data-internal-finance','');invoice.dataset.groupInvoice='';
   form.querySelector('.modalfoot .spacer').after(invoice);
   invoice.onclick=()=>{
    const chosen=selected();
    if(chosen.some(r=>r.amount()!==num(r.o.completedQty)||num(r.o.deliveredQty)>0||!closed(r.o))){
     if(!confirm('De pakbonselectie wijkt af van de geregistreerde aantallen. Open de factuurcontrole zonder voorselectie en controleer de geboekte leveringen?'))return;
     window.RALAB_INVOICE_DRAFTS.open(id,[]);return;
    }
    window.RALAB_INVOICE_DRAFTS.open(id,chosen.map(r=>r.o.id));
   };
  }
  const rows=orders.map((o,i)=>{
   const left=remaining(o),qty=finishMode?num(o.qty):left;
   const reason=finishMode&&closed(o)?'Al afgerond':o.quantityPending||!Number.isSafeInteger(num(o.qty))||num(o.qty)<1?'Controleer het orderaantal':
    finishMode&&o.deliveries?.length&&left?'Boek eerst de resterende deellevering':!finishMode&&!left?'Volledig geleverd':'';
   const row=document.createElement('div');row.className='panel';row.style.cssText='padding:12px;margin:8px 0';
   row.innerHTML=`<label style="display:flex;align-items:center;gap:10px"><input type="checkbox" data-pick ${reason?'disabled':(!preselect||preselect.includes(o.id))?'checked':''}>
    <span><b>${esc(o.orderNo)} · ${esc(o.product)}</b><br>Besteld ${num(o.qty)} · Eerder geleverd ${num(o.deliveredQty)} · Nog te leveren ${left}</span></label>
    ${reason?`<div class="muted">${reason}</div>`:''}`;
   box.append(row);
   const pick=row.querySelector('[data-pick]'),fields=document.createElement('fieldset');
   fields.style.cssText='border:0;padding:0;min-width:0;margin-top:8px';row.append(fields);
   if(!reason&&finishMode){
    const detail=document.createElement('details');detail.innerHTML='<summary style="cursor:pointer">Nacalculatie controleren · '+tasks(o.id).filter(t=>!['done','completed'].includes(t.status)).length+' open taken</summary>';
    const body=document.createElement('div');body.innerHTML=reviewHtml(o);
    for(const input of body.querySelectorAll('[id]')){input.dataset.field=input.id;input.removeAttribute('id')}
    const field=name=>body.querySelector('[data-field="'+name+'"]');
    field('closeoutChecked').parentElement.remove();field('closeoutQty').value=Math.max(qty,num(o.deliveredQty));field('closeoutQty').readOnly=true;
    detail.append(body);fields.append(detail);
    body.addEventListener('change',e=>{if(e.target===field('closeoutStartWeightMode'))updateStartWeight(true,body)});
    field('closeoutStartWeight').addEventListener('input',()=>updateStartWeight(false,body));updateStartWeight(false,body);
    body.addEventListener('invalid',()=>detail.open=true,true);
   }else if(!reason)fields.innerHTML=`<label>Deze levering <input class="input" style="width:100px" data-amount type="number" min="1" max="${left}" step="1" required value="${left}"></label>`;
   return {o,pick,fields,amount:()=>finishMode?Math.max(qty,num(o.deliveredQty)):num(fields.querySelector('[data-amount]')?.value)};
  });
  const selected=()=>rows.filter(r=>r.pick.checked&&!r.pick.disabled);
  function refresh(){
   rows.forEach(r=>{r.fields.hidden=r.fields.disabled=!r.pick.checked});
   const list=selected();
   if(!finishMode)window.RALAB_PACKAGING?.sync(form.querySelector('[data-packaging]'),list.map(r=>({id:r.o.id,amount:r.amount()})),true);
   form.querySelector('[data-group-total]').textContent=list.length+' van '+orders.length+' producten · '+list.reduce((s,r)=>s+r.amount(),0)+' stuks';
   form.querySelectorAll('[type=submit],[data-group-invoice]').forEach(b=>b.disabled=!list.length);
  }
  form.addEventListener('input',refresh);refresh();
  let cachedSlip,signature;
  form.onsubmit=async e=>{
   e.preventDefault();const list=selected();
   if(!list.length||!form.isConnected||!form.reportValidity()||window.RALAB_CUSTOMER_MODE?.active?.())return;
   if(window.RALAB_AGREEMENTS?.online()){
    if(form.dataset.checking)return;form.dataset.checking="1";
    const ok=await window.RALAB_AGREEMENTS.allow(list.map(r=>r.o),!finishMode);delete form.dataset.checking;
    if(!ok||!form.isConnected||selected().length!==list.length||selected().some((r,i)=>r!==list[i])||!form.reportValidity())return;
   }
   if(initial!==snapshot()){alert('De order is gewijzigd. Open de selectie opnieuw.');return}
   if(!finishMode){
    const lines=list.map(r=>({order:r.o,amount:r.amount()}));
    const key=JSON.stringify(lines.map(l=>[l.order.id,l.amount]));
    if(signature!==key){cachedSlip=groupSlip(lines);signature=key}
    const slip=cachedSlip,mail=e.submitter?.hasAttribute('data-group-outlook');
    const input=form.querySelector('[data-group-email]'),to=input.value.trim(),status=form.querySelector('[data-group-message]');
    if(mail&&!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)){
     status.textContent='Vul één geldig e-mailadres in.';input.focus();return;
    }
    await packingLogoReady;
    if(!form.isConnected)return;
    try{
     const booking=await window.RALAB_PACKAGING?.issue(form.querySelector('[data-packaging]'),lines.map(l=>({id:l.order.id,amount:l.amount})),true);
     if(booking?.charges){slip.packingDeposits=booking.charges;slip.orderNo=booking.reference}
    }catch(err){status.textContent=err.message;alert(err.message);return}
    if(!mail){download(file(slip));return}
    download(new File([emlBytes(slip,to)],'Pakbon-'+slip.orderNo+'.eml',{type:'message/rfc822'}));
    status.textContent='Concept gedownload voor '+to+'. Open het .eml-bestand in Outlook. Er is nog geen mail verstuurd.';
    return;
   }
   const s=S(),before={orders:s.orders,tasks:s.tasks,completedOrders:s.completedOrders};
   try{
    const ids=list.map(r=>r.o.id);
    s.orders=s.orders.map(x=>ids.includes(x.id)?structuredClone(x):x);
    s.tasks=s.tasks.map(x=>ids.includes(x.orderId)?structuredClone(x):x);
    s.completedOrders=[...(s.completedOrders||[])];
    for(const r of list)if(!finish(r.fields,r.o.id))throw Error('Controleer de gegevens van '+r.o.orderNo);
    save();
   }catch(error){Object.assign(s,before);alert('Gereedmelden mislukt. '+error.message);return}
   window.RALAB_DIRTY?.allowClose?.();window.RALAB_PERFORMANCE?.invalidate?.();window.RALAB_ERP?.renderOrderOverview?.();
   groupOpen(id,false,list.map(r=>r.o.id));
  };
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-group-finish],[data-group-slip]');if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();groupOpen(b.dataset.groupFinish||b.dataset.groupSlip,!!b.dataset.groupFinish);
 },true);


 function pdfText(value){
  return String(value??'').replace(/[\r\n]+/g,' ').replace(/[–—]/g,'-').replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/[^\x20-\xff]/g,'?').replace(/[\\()]/g,'\\$&').replace(/[\x80-\xff]/g,c=>'\\'+c.charCodeAt(0).toString(8).padStart(3,'0'));
 }
 function wrap(value,max=44){const text=String(value??'').replace(/\r/g,'');return text.split('\n').flatMap(line=>{const result=[];while(line.length>max){let i=line.lastIndexOf(' ',max);if(i<Math.min(15,max/2))i=max;result.push(line.slice(0,i));line=line.slice(i).trimStart()}return [...result,line]})}
 function groupFile(lines){return file(groupSlip(lines))}
 function groupSlip(lines){
  const first=lines[0].order,number='GP-'+Date.now().toString(36).toUpperCase();
  const common=key=>lines.every(l=>l.order[key]===first[key])?first[key]:'Zie regels';
  const slip={orderNo:number,originalOrderNo:first.sourceQuoteNo||'Zie regels',customerId:first.customerId,customerName:first.customerName,customerSnapshot:first.customerSnapshot,project:common('project'),customerReference:common('customerReference'),groupLines:lines};
  return slip;
 }
 function groupPages(lines,commands,text,line,fill,dark,green,muted){
  const header=commands.slice(),parts=[];let y;
  function start(){
   commands.splice(0,commands.length,...header);
   fill(45,438,505,27,dark);
   ['ARTIKEL / ORDER','BESTELD','EERDER','DEZE LEVERING','NOG TE LEVEREN'].forEach((v,i)=>text([54,278,335,385,468][i],448,8,v,true,'1 1 1'));
   y=419;
  }
  function next(){parts.push(commands.slice());start()}
  start();
  let total=0,left=0;
  for(const {order:o,amount} of lines){
   const rest=remaining(o)-amount;total+=amount;left+=rest;
   const earlier=(o.deliveries||[]).filter(d=>!d.voidedAt);
   const detail=[o.orderNo,o.customerReference,o.project].filter(Boolean).join(' / ');
   const info=[...wrap(detail,39)];
   if(earlier.length&&earlier.reduce((s,d)=>s+num(d.qty),0)===num(o.deliveredQty)){
    info.push(...wrap(earlier.map((d,i)=>'Deellevering '+(Number(/-DL(\d+)$/i.exec(d.packing?.orderNo)?.[1])||i+1)+': '+num(d.qty)+'x').concat('Deellevering '+(Number(/-DL(\d+)$/i.exec(o.deliveries.at(-1)?.packing?.orderNo)?.[1]||o.deliveries.length)+1)+': '+amount+'x').join('   /   '),85));
   }
   if(o.deliveryNote)info.push(...wrap(o.deliveryNote,85));
   const product=wrap(o.product||'-',34);
   if(y-12*(product.length+info.length)-18<105&&y<419)next();
   [o.qty,num(o.deliveredQty),amount,rest].forEach((v,i)=>text([290,346,410,495][i],y,10,String(v),i===2,i===2?green:dark));
   for(const [i,v] of [...product,...info].entries()){
    if(y<100){next();text(54,y,8,o.orderNo+' (vervolg)',true,green);y-=14}
    text(54,y,i<product.length?9:8,v,i<product.length,i<product.length?dark:muted);y-=12;
   }
   line(45,y+3,550,y+3);y-=14;
  }
  if(y<178)next();
  text(50,y,11,'Deze levering: '+total+' stuks',true,green);
  text(285,y,10,'Nog te leveren op deze regels: '+left+' stuks',true,green);
  text(50,y-30,9,'ONTVANGSTBEVESTIGING',true,green);
  ['Naam ontvanger','Datum','Handtekening'].forEach((v,i)=>{const x=[50,240,375][i];text(x,y-48,8,v,false,muted);line(x,y-78,x+145,y-78)});
  parts.push(commands.slice());
  return parts.map((p,i)=>{
   commands.splice(0,commands.length,...p);
   line(45,77,550,77);text(45,55,8,COMPANY.name+'  |  '+COMPANY.email+'  |  '+COMPANY.phone,false,muted);
   text(510,55,8,(i+1)+' / '+parts.length,false,muted);return commands.join('\n');
  });
 }


 function pdfBytes(o){
  const c=customer(o),commands=[],dark='0.245 0.255 0.286',green='0.080 0.285 0.245',ink='0.130 0.145 0.150',muted='0.390 0.420 0.420',light='0.945 0.950 0.945';
  const text=(x,y,size,value,bold=false,color=ink)=>commands.push(`${color} rg BT /${bold?'F2':'F1'} ${size} Tf ${x} ${y} Td (${pdfText(value)}) Tj ET`);
  const line=(x1,y1,x2,y2,width=.6,color='0.75 0.77 0.76')=>commands.push(`${color} RG ${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const fill=(x,y,w,h,color)=>commands.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
  const label=(x,y,name,value,width=33)=>{text(x,y,8,name.toUpperCase(),true,green);wrap(value||'-',width).slice(0,2).forEach((v,i)=>text(x,y-15-i*13,10,v,false,ink))};
  fill(0,715,595,127,dark);
  if(packingLogo)commands.push('q 190 0 0 70 42 742 cm /Logo Do Q');else text(45,772,25,'rAlabaster',true,'1 1 1');
  ['rAlabaster / Linck BV',COMPANY.address,`${COMPANY.postal} ${COMPANY.city}`,COMPANY.country,COMPANY.phone,COMPANY.email].forEach((v,i)=>text(392,806-i*13,i?8.2:9,v,i===0,'1 1 1'));
  text(45,672,24,'PAKBON',true,dark);text(45,651,9,'BEGELEIDEND DOCUMENT BIJ LEVERING',false,muted);
  text(410,674,8,'PAKBONNUMMER',true,green);text(410,654,13,String(o.orderNo||o.id||'-'),true,dark);
  line(45,633,550,633,1,green);
  text(45,608,9,'LEVERINGSADRES',true,green);
  const customerName=c.name||c.company||o.customerName||'-',address=[c.address||c.street,[c.zip||c.postal||c.postcode,c.city].filter(Boolean).join(' '),c.country,c.contact?`t.a.v. ${c.contact}`:''].filter(Boolean);
  text(45,586,11,customerName,true,dark);address.flatMap(x=>wrap(x,43)).slice(0,4).forEach((v,i)=>text(45,569-i*14,9.5,v,false,ink));
  text(323,608,9,'DOCUMENTGEGEVENS',true,green);
  label(323,586,'Datum',new Date(o.deliveryDate||Date.now()).toLocaleDateString('nl-NL',{timeZone:'Europe/Amsterdam'}));label(438,586,'Ordernummer',o.originalOrderNo||o.orderNo||'-',22);
  label(323,536,'Klantreferentie',o.customerReference||o.customerRef||o.reference||'-');label(438,536,'Project',o.project||'-',22);
  text(45,473,9,'GELEVERDE ARTIKELEN',true,green);
  if(o.packingDeposits?.length)text(45,489,9,window.RALAB_PACKAGING.label(o.packingDeposits),true,green);
  const grouped=o.groupLines?groupPages(o.groupLines,commands,text,line,fill,dark,green,muted):null;
  let history=[];
  if(!grouped){
  fill(45,438,505,27,dark);text(57,448,9,'OMSCHRIJVING',true,'1 1 1');text(401,448,9,'VERPAKKING',true,'1 1 1');text(500,448,9,'AANTAL',true,'1 1 1');
  fill(45,379,505,59,light);
  wrap(o.product||'-',55).slice(0,3).forEach((v,i)=>text(57,416-i*14,10,v,i===0,dark));
  text(401,416,10,String(o.packages||'-'),false,ink);text(500,416,11,String(num(o.completedQty)||num(o.qty)),true,dark);
  line(45,379,550,379,.8,green);
  if(o.deliveryDate){
   const shipped=num(o.completedQty??o.qty),ordered=num(o.orderedQty),remaining=num(o.backorderQty);
   const total=ordered-remaining+num(o.overdeliveredQty??o.overdeliveryQty);
   const previous=Math.max(0,total-shipped);
   const number=p=>Number(/-DL(\d+)$/i.exec(p?.orderNo||'')?.[1]);
   const entries=(S()?.orders||[]).find(order=>order.deliveries?.some(d=>d.id===o.id&&d.packing?.orderNo===o.orderNo))?.deliveries||[];
   const index=entries.findIndex(d=>d.id===o.id);
   const prior=entries.slice(0,Math.max(0,index)).filter(d=>!d.voidedAt||Date.parse(d.voidedAt)>Date.parse(o.deliveryDate));
   // Reprints stop at this delivery. Never guess a breakdown if the ledger differs.
   if(prior.every(d=>d.packing?.originalOrderNo===o.originalOrderNo)&&prior.reduce((sum,d)=>sum+num(d.qty),0)===previous){
    history=prior.map((d,i)=>`Deellevering ${number(d.packing)||i+1}: ${num(d.qty)}x`);
   }else if(previous)history.push(number(o)===2?`Deellevering 1: ${previous}x`:`Eerder geleverd: ${previous} stuks`);
   history.push(`Deellevering ${number(o)||index+1||1}: ${shipped}x`);
   const lines=history.length>4?[history.at(-1),'Volledig overzicht op de volgende pagina']:history;
   lines.forEach((v,i)=>text(57,361-i*15,10,v,v===history.at(-1),dark));
   text(316,361,10,`Besteld: ${ordered} stuks`,false,ink);
   text(316,346,10,`Totaal geleverd: ${previous+shipped} stuks`,false,ink);
   text(316,330,11,`Nog te leveren: ${remaining} stuks`,true,green);
   if(o.overdeliveryQty)text(316,315,9,`Extra bij deze levering - overlevering: ${o.overdeliveryQty} stuks`,false,ink);
   line(45,306,550,306,.6,green);
  }
  const shift=o.deliveryDate?60:0;
  text(45,348-shift,9,'OPMERKING BIJ LEVERING',true,green);fill(45,269-shift,505,63,'0.975 0.976 0.972');
  wrap(o.deliveryNote||'Geen bijzonderheden.',78).slice(0,4).forEach((v,i)=>text(57,311-shift-i*13,9.5,v,false,ink));
  text(45,199,9,'ONTVANGSTBEVESTIGING',true,green);text(45,179,8.5,'Naam ontvanger',false,muted);text(244,179,8.5,'Datum',false,muted);text(373,179,8.5,'Handtekening',false,muted);
  line(45,137,220,137,.7);line(244,137,345,137,.7);line(373,137,550,137,.7);
  line(45,77,550,77,.6);
  text(45,58,7.5,`${COMPANY.name}  |  ${COMPANY.address}, ${COMPANY.postal} ${COMPANY.city}  |  ${COMPANY.email}`,false,muted);
  text(45,45,7.5,`BTW ${COMPANY.vat}  |  KvK ${COMPANY.coc}  |  ${COMPANY.phone}`,false,muted);
  }
  const pages=1+(history.length>4?Math.ceil(history.length/36):0);
  text(515,45,7.5,'1 / '+pages,false,muted);
  const streams=grouped||[commands.join('\n')],objects=[null,'<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  let logoId=0;if(packingLogo){logoId=objects.length;objects.push(`<< /Type /XObject /Subtype /Image /Width 420 /Height 155 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${packingLogo.length} >>\nstream\n${packingLogo}\nendstream`)}
  for(let page=2;page<=pages;page++){
   commands.length=0;
   text(45,779,15,'DEELLEVERINGEN',true,green);
   text(45,751,11,'Pakbon '+o.orderNo,true,dark);
   line(45,735,550,735,1,green);
   history.slice((page-2)*36,(page-1)*36).forEach((v,i)=>text(57,710-i*17,10,v,false,ink));
   text(515,45,7.5,page+' / '+pages,false,muted);
   streams.push(commands.join('\n'));
  }
  const kids=[];
  for(const stream of streams){
   const contentId=objects.length;objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);const pageId=objects.length,resources=`/Font << /F1 3 0 R /F2 4 0 R >>${logoId?` /XObject << /Logo ${logoId} 0 R >>`:''}`;
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ${resources} >> /Contents ${contentId} 0 R >>`);
   kids.push(pageId+' 0 R');
  }
  objects[2]='<< /Type /Pages /Count '+pages+' /Kids ['+kids.join(' ')+'] >>';
  let result='%PDF-1.4\n',offsets=[0];for(let i=1;i<objects.length;i++){offsets.push(result.length);result+=`${i} 0 obj\n${objects[i]}\nendobj\n`}
  const start=result.length;result+=`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new Uint8Array(Array.from(result,c=>c.charCodeAt(0)));
 }
 function file(o){return new File([pdfBytes(o)],`Pakbon-${String(o.orderNo||o.id).replace(/[^\w.-]/g,'_')}.pdf`,{type:'application/pdf'})}
 function base64(bytes){let text='';for(const b of bytes)text+=String.fromCharCode(b);return btoa(text)}
 function utf8(text){return Uint8Array.from(unescape(encodeURIComponent(text)),c=>c.charCodeAt(0))}
 function packingMessage(o){
  if(o.groupLines){
   const lines=o.groupLines.map(({order,amount})=>order.orderNo+' - '+order.product+' - '+amount+' stuks');
   const total=o.groupLines.reduce((sum,l)=>sum+l.amount,0);
   return {subject:'Gezamenlijke pakbon '+o.orderNo+' - '+total+' stuks',
    body:['Beste,','','In de bijlage vindt u de gezamenlijke pakbon voor de volgende artikelen.','',...lines,'','Totaal '+total+' stuks','','Met vriendelijke groet,',window.RALAB_ADMIN_AUTH?.mailSignature?.()||'rAlabaster'].join('\n')};
  }
  const reference=String(o.customerReference||o.customerRef||o.reference||"").trim().replace(/\s+/g," ");const subject=`Pakbon ${o.orderNo} - ${o.product}${reference?` - ${reference}`:""}`,body=`Beste,\n\nHierbij de pakbon voor order ${o.orderNo}.\nProduct: ${o.product}${reference?`\nKlantreferentie: ${reference}`:""}\nAantal: ${num(o.completedQty)||num(o.qty)}\n\nMet vriendelijke groet,\n${window.RALAB_ADMIN_AUTH?.mailSignature?.()||'rAlabaster'}`;return {subject,body}}
 function emlBytes(o,to){
  const attachment=file(o),boundary='ralabaster_'+Date.now()+'_'+Math.random().toString(36).slice(2),{subject,body}=packingMessage(o);
  const fold=x=>x.match(/.{1,76}/g)?.join('\r\n')||'';
  return `X-Unsent: 1\r\nTo: ${to}\r\nSubject: =?UTF-8?B?${base64(utf8(subject))}?=\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${fold(base64(utf8(body)))}\r\n--${boundary}\r\nContent-Type: application/pdf; name="${attachment.name}"\r\nContent-Disposition: attachment; filename="${attachment.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${fold(base64(pdfBytes(o)))}\r\n--${boundary}--\r\n`;
 }
 function download(f){const url=URL.createObjectURL(f),a=document.createElement('a');a.href=url;a.download=f.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 function delivery(id,share=false,loadedOrder=null){
  const o=loadedOrder||local(id);if(!o)return false;
  const input=document.getElementById('completedCustomerEmail'),to=(input?.value||customer(o).email||'').trim();
  if(!to||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)){alert('Vul eerst een geldig e-mailadres van de klant in.');input?.focus();return false}
  const note=document.getElementById('completedDeliveryNote');if(note)o.deliveryNote=note.value;
  const f=file(o),{subject,body}=packingMessage(o);
  if(share==='outlook'){download(new File([emlBytes(o,to)],`Pakbon-${String(o.orderNo||o.id).replace(/[^\w.-]/g,'_')}.eml`,{type:'message/rfc822'}));window.RALAB_COMPLETED_ORDER_ACTIONS?.markDeliveryDraft?.(o.id,to);const status=document.querySelector('[data-packing-draft-status]');if(status)status.textContent='Concept gemaakt en geregistreerd. Open het .eml-bestand in Outlook, verstuur het en klik daarna op “Markeer pakbon als verzonden”.';return true}
  if(share&&navigator.canShare?.({files:[f]})&&navigator.share){navigator.share({files:[f],title:subject,text:`Aan: ${to}\n${body}`}).catch(e=>{if(e.name!=='AbortError'){console.error(e);alert('Delen is niet gelukt. Gebruik E-mail openen + PDF downloaden.')}});return true}
  if(share){alert('PDF delen is hier niet beschikbaar. Gebruik E-mail openen + PDF downloaden.');return false}
  download(f);const a=document.createElement('a');a.href=`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;document.body.append(a);a.click();a.remove();return true;
 }
 function activate(button,e){
  if(!button)return false;e.preventDefault();e.stopImmediatePropagation();
  if(button.hasAttribute('data-closeout-cancel'))closeModal();else if(button.dataset.closeoutOrderButton)open(button.dataset.closeoutOrderButton);else {const id=button.dataset.packingMailPdf||button.dataset.packingSharePdf||button.dataset.packingOutlook;const mode=button.hasAttribute('data-packing-outlook')?'outlook':button.hasAttribute('data-packing-share-pdf');window.RALAB_COMPLETED_ORDER_ACTIONS.bundle(id).then(async b=>{if(window.RALAB_AGREEMENTS?.online()&&!await window.RALAB_AGREEMENTS.allow([b.order],true))return;await packingLogoReady;
   const input=document.getElementById('completedCustomerEmail');
   if(input&&(!input.value.trim()||!input.checkValidity()||!/^\S+@\S+\.\S+$/.test(input.value.trim()))){alert('Vul eerst een geldig e-mailadres in.');input.focus();return}
   if(mode===true&&!navigator.share){alert('Delen is niet beschikbaar. Kies Outlook-concept met PDF.');return}
   delivery(id,mode,window.RALAB_PACKAGING?await window.RALAB_PACKAGING.single(b.order):b.order)
  }).catch(err=>alert(err.message))}
  return true;
 }
 document.addEventListener('touchend',e=>{const button=e.target.closest?.('[data-closeout-order-button]');if(button)activate(button,e)},{capture:true,passive:false});
 document.addEventListener('click',e=>{activate(e.target.closest?.('[data-closeout-order-button],[data-closeout-cancel],[data-packing-mail-pdf],[data-packing-share-pdf],[data-packing-outlook]'),e)},true);
 document.addEventListener('submit',async e=>{if(e.target.id!=='orderCloseoutForm')return;e.preventDefault();const f=e.target;if(window.RALAB_AGREEMENTS?.online()&&!await window.RALAB_AGREEMENTS.allow([local(f.dataset.closeoutOrder)]))return;if(f.isConnected)finish(f)},true);
 document.addEventListener('change',e=>{if(e.target.id==='closeoutStartWeightMode')updateStartWeight(true)},true);
 document.addEventListener('input',e=>{if(e.target.id==='closeoutStartWeight'||e.target.id==='closeoutQty')updateStartWeight(false)},true);
 window.RALAB_ORDER_CLOSEOUT={archivedControls,groupControls,groupOpen,groupFile,open,finish,pdfBytes,file,emlBytes,delivery};
})();

