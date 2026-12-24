// Customer-visible terms only. An upload or reference still needs staff approval.
(()=>{
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let terms,active,db,preview;
 const available=()=>!!terms;
 async function load(client,customer,readOnly){
  terms=null;active=false;db=client;preview=readOnly;
  if(!customer?.customer_id)return;
  try{
   const r=await client.rpc('planner_customer_terms',{p_customer:customer.customer_id,p_action:'portal'});
   if(r.error)throw r.error;
   terms=r.data?.terms;active=!!terms&&r.data.today>=terms.start;
  }catch{console.warn('Klantafspraken konden niet worden opgehaald.')}
 }
 function banner(){
  if(!available())return '';
  const t=terms;
  return `<section class="notice" style="line-height:1.55;margin-bottom:16px"><strong>Afspraken vanaf ${esc(t.start.split('-').reverse().join('-'))}</strong>
  <div>${t.complete?'De order moet compleet zijn. ':''}${t.confirm?'U ontvangt eerst een orderbevestiging. ':''}${t.deposit?'Voor de productiestart vragen wij '+Number(t.deposit)+'% aanbetaling. ':''}${t.portal?'Gebruik het portaal voor orderberichten en wijzigingen.':''}</div>
  <div>${t.inspection?'Controleer de kwaliteit binnen '+Number(t.inspection)+' dagen na ontvangst. ':''}${t.payment?'Betaal de factuur binnen '+Number(t.payment)+' dagen. ':''}${t.creditBlock?'Bij vervallen facturen leveren wij niet uit.':''}</div>
  ${t.returns?'<div>Statiegeld per retourkrat € 20.</div>':''}
  <details><summary>Meer over uw afspraken</summary>${t.months?'Afname van het afgesproken jaarvolume binnen '+Number(t.months)+' maanden. ':''}${esc(t.notes)}</details></section>`;
 }
 function fields(product){
  if(!available())return '';
  return `<div class="field full" data-specs style="padding:12px;background:#f4f8f6;border-radius:8px;margin:10px 0">
   ${product?`<strong>${esc(product.name)}</strong><button class="btn" type="button" data-attach-product>Tekening bekijken of toevoegen</button>`:''}
   ${terms.drawing?'<label>Tekeningnummer en revisie (indien bekend)<input maxlength="120" data-drawing-ref placeholder="Bijv. T-104, revisie B"></label><div role="status" data-drawing-info style="padding:8px 0"></div>':''}
   <label>Uitvoering, afwerking of wijzigingen<textarea rows="2" maxlength="600" data-changes></textarea></label>
   ${terms.batch?'<label>Bestelvorm<select data-contract><option>Per batch</option><option>Raamcontract aanvragen</option><option>Afroep raamcontract</option></select></label><label hidden data-volume-box>Jaarvolume of contractreferentie<input data-volume maxlength="100"></label>':''}
   ${terms.returns?'<label>Verpakking<select data-packing><option>Retourkrat</option><option>Speciale krat of kist nodig</option></select></label>':''}</div>`;
 }
 function update(box,file,doc){
  const msg=box.querySelector('[data-drawing-info]');if(!msg)return;
  const ref=box.querySelector('[data-drawing-ref]').value.trim();
  const status=file?'Bijlage toegevoegd. Wij controleren of dit de juiste tekening is.':doc==='pending'?'Bijlage in het productdossier wacht op beoordeling.':doc?'Actuele tekening in het productdossier. Wij controleren de versie.':
   ref?'Tekeningreferentie opgegeven. Wij controleren of de tekening beschikbaar is.':
    'Tekening ontbreekt. U kunt de aanvraag wel versturen. '+(active?'De productie wacht op een goedgekeurde tekening.':'Vanaf de ingangsdatum start de productie pas na goedkeuring van de tekening.');
  msg.textContent=status;msg.style.color=file||doc?'#175f51':'#894409';
  box.dataset.drawing=file?'Bijlage ter controle':doc?'Productdossier ter controle':ref?'Referentie ter controle':'Tekening ontbreekt';
 }
 function bind(root,product){
  const box=root.querySelector('[data-specs]');if(!box)return;
  const input=root.querySelector('[name=attachment]');let doc=false;
  const refresh=()=>update(box,input?.files?.[0],doc);
  input?.addEventListener('change',()=>{delete input.dataset.uploadedPath;refresh()});
  box.querySelector('[data-drawing-ref]')?.addEventListener('input',refresh);
  const contract=box.querySelector('[data-contract]');
  if(contract)contract.onchange=()=>box.querySelector('[data-volume-box]').hidden=contract.selectedIndex===0;
  refresh();
  if(product){
   const check=async()=>{
    try{
     const r=await db.from('portal_product_documents').select('id,is_current,approved_at').eq('product_id',product.id);
     if(r.error)throw r.error;
     doc=r.data?.some(d=>d.is_current)?true:r.data?.some(d=>!d.approved_at)?'pending':false;refresh();
    }catch{const msg=box.querySelector('[data-drawing-info]');if(msg)msg.textContent='Tekeningstatus onbekend. Wij controleren het productdossier vóór productie.';box.dataset.drawing='Tekeningstatus onbekend'}
   };
   check();
   box.querySelector('[data-attach-product]').onclick=()=>window.RALAB_PRODUCT_DOCS.open(db,product,{readOnly:!!preview,onChange:check});
  }
 }
 function note(root){
  const box=root.querySelector('[data-specs]');if(!box)return '';
  const read=k=>box.querySelector('[data-'+k+']')?.value?.trim();
  return [box.dataset.drawing,read('drawing-ref'),read('changes'),read('contract'),box.querySelector('[data-volume-box]')?.hidden?'':read('volume'),read('packing')].filter(Boolean).join(' · ');
 }
 function append(root,text){return [text,note(root)].filter(Boolean).join('\n')}
 window.RALAB_PORTAL_TERMS={load,banner,fields,bind,note,append};
})();
