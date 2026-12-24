// The booking is committed by the database, keyed to the selected packing note.
(()=>{
 'use strict';
 const types={crate:'Retourkrat',rim:'Palletrand',pallet:'Europallet'};
 const amount=counts=>Object.values(counts).reduce((s,n)=>s+n,0)*20;
 const db=()=>window.RALAB_ADMIN_AUTH?.client||(typeof supabaseClient!=='undefined'?supabaseClient:null);
 const fields=()=>`<section data-packaging style="border:1px solid #c8dcd4;background:#f5faf8;border-radius:8px;padding:12px;margin:12px 0">
   <strong>Emballage · € 20 statiegeld per stuk</strong>
   <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:10px;margin:8px 0">
   ${Object.entries(types).map(([k,label])=>`<label class="field">${label}<input class="input" style="width:100%" type="number" min="0" max="10000" step="1" value="0" data-pkg="${k}"></label>`).join('')}</div>
   <b data-pack-total role="status">Statiegeld € 0</b>
   <div class="muted">Bij het maken van de pakbon boeken we de uitgifte bij de klant en het statiegeld op het factuurconcept. Laat alle aantallen op 0 zonder emballage.</div>
  </section>`;
 function read(root){
  const values={};
  for(const key of Object.keys(types)){
   const input=root?.querySelector('[data-pkg="'+key+'"]');
   if(input&&!input.reportValidity())throw Error('Controleer de aantallen emballage.');
   values[key]=Number(input?.value||0);
  }
  return amount(values)?values:null;
 }
 document.addEventListener('input',e=>{
  if(!e.target.matches?.('[data-pkg]'))return;
  const root=e.target.closest('[data-packaging]');
  root.querySelector('[data-pack-total]').textContent='Statiegeld € '+20*[...root.querySelectorAll('input')].reduce((s,x)=>s+Math.max(0,Number(x.value)),0);
 });
 function label(charges){
  if(!charges?.length)return '';
  return charges.map(x=>x.qty+'x '+types[x.kind]).join('  /  ')+'  -  Statiegeld EUR '+charges.reduce((s,x)=>s+x.amount,0);
 }
 function show(root,result){
  if(!root?.isConnected||!result?.counts)return;
  for(const el of root.querySelectorAll('[data-pkg]')){el.value=result.counts[el.dataset.pkg];el.readOnly=true}
  root.querySelector('[data-pack-total]').textContent='Geboekt op '+result.reference+' · Statiegeld € '+amount(result.counts);
 }
 async function request(lines,group,counts,shipment=''){
  const c=db();if(!c?.rpc){if(counts)throw Error('Log online in om emballage te boeken.');return {}}
  const {data,error}=await c.rpc('planner_packing_deposits',{p_lines:lines,p_group:group,p_shipment:shipment,p_counts:counts});
  if(error||!data||(counts&&!data.charges))throw Error(error?.message||'Emballage niet bevestigd. Open de pakbon opnieuw.');
  return data;
 }
 function sync(root,lines,group){
  if(!root||!db()?.rpc)return;
  const key=JSON.stringify(lines);
  if(root.dataset.packKey===key)return;
  if(root.dataset.packKey){
   for(const el of root.querySelectorAll('[data-pkg]')){el.value=0;el.readOnly=false}
   root.querySelector('[data-pack-total]').textContent='Selectie gewijzigd · Statiegeld € 0';
  }
  root.dataset.packKey=key;
  if(!lines.length||lines.some(x=>!(x.amount>0)))return;
  root.pending=request(lines,group,null).then(r=>{if(root.dataset.packKey===key)show(root,r);return r}).catch(e=>{
   if(root.dataset.packKey===key)root.querySelector('[data-pack-total]').textContent='Emballage kon niet worden opgehaald. Probeer opnieuw.';
   return {failed:true};
  });
 }
 async function issue(root,lines,group){
  if(!root)return {};
  sync(root,lines,group);
  const key=root.dataset.packKey;
  const prior=await root.pending;
  if(!root.isConnected||key!==root.dataset.packKey)throw Error('Open de pakbon opnieuw.');
  if(prior?.counts)return prior;
  if(prior?.failed){
   const existing=await request(lines,group,null);
   if(existing.counts){root.pending=Promise.resolve(existing);show(root,existing);return existing}
  }
  const counts=read(root);
  if(!counts)return {};
  if(root.booking)throw Error('De vorige boeking wordt nog verwerkt.');
  root.querySelectorAll('input').forEach(el=>el.readOnly=true);
  root.booking=request(lines,group,counts);
  let result;
  try{result=await root.booking}catch(e){
   if(root.dataset.packKey===key){root.pending=Promise.resolve({failed:true});root.querySelectorAll('input').forEach(el=>el.readOnly=false)}
   throw e;
  }finally{delete root.booking}
  if(root.dataset.packKey!==key||!root.isConnected)throw Error('Emballage geboekt op '+result.reference+'. Open de oorspronkelijke selectie opnieuw.');
  root.pending=Promise.resolve(result);show(root,result);
  return result;
 }
 const singleLine=o=>[{id:o.id,amount:Number(o.completedQty||o.qty)}];
 async function single(o){
  const root=document.querySelector('[data-single-pack] [data-packaging]');
  const r=await issue(root,singleLine(o),false);
  return r.charges?{...o,packingDeposits:r.charges}:o;
 }
 window.RALAB_PACKAGING={fields,types,label,read,sync,issue,request,single,singleLine};
})();
