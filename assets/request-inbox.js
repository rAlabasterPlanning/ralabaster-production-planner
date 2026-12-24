// One inbox; original customer submissions remain unchanged.
(()=>{
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={new:'Nieuw',reviewing:'In behandeling',quoted:'Offerte gemaakt',completed:'Afgerond'};
const root=()=>document.getElementById('view-requests'),db=()=>window.RALAB_ADMIN_AUTH?.client;
const S=()=>{try{return state}catch{return null}};
let items=[],reviews=[],customers=[],selected='',filter='open',page=0,busy=false;
const key=x=>`${x.source}:${x.id}`,review=x=>reviews.find(r=>r.source===x.source&&r.request_id===x.id)||{};
function portalNumber(x,s){
 const name=customers.find(c=>c.customer_id===x.customer_id)?.company_name||s.customers?.find(c=>c.id===x.customer_id)?.name;
 const code=String(name||'').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4);
 if(!code)throw Error('Koppel eerst een klant met een herkenbare bedrijfsnaam.');
 const day=new Intl.DateTimeFormat('nl-NL',{day:'2-digit',month:'2-digit',timeZone:'Europe/Amsterdam'}).format(new Date(x.created_at)).replace(/\D/g,'');
 const base='PA+'+code+'+'+day;
 const used=new Set([...reviews.map(r=>r.quote_no),...(s.quotes||[]).map(q=>q.quoteNo||q.orderNo),...(s.orders||[]).map(o=>o.orderNo)]);
 let n=1,no=base;
 while(used.has(no))no=base+'-'+String(++n).padStart(2,'0');
 return no;
}
function validCustomer(no,customerId){
 if(!/^(PA\+|AAN-)/.test(no))return true;
 const q=S()?.quotes?.find(q=>(q.quoteNo||q.orderNo)===no);
 const request=items.find(x=>key(x)===q?.sourceRequest)||items.find(x=>review(x).quote_no===no);
 const owner=request?.customer_id||q?.customerId;
 if(owner&&owner===customerId)return true;
 alert('Dit aanvraagnummer hoort bij een andere of onbekende klant. Start voor deze klant een nieuwe calculatie.');
 return false;
}
function quote(x){const no=review(x).quote_no;return(S()?.quotes||[]).find(q=>q.sourceRequest===key(x)||String(q.quoteNo||q.orderNo)==='AAN-'+x.id||(no&&String(q.quoteNo||q.orderNo)===String(no)))||null}
function requestActions(x){const q=quote(x);if(!q)return '';const orders=(S()?.orders||[]).filter(o=>!o.deleted&&(o.id===q.orderId||o.sourceQuoteLineId===q.id||o.sourceQuoteNo===(q.quoteNo||q.orderNo)));return '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button class="btn" type="button" data-inbox-quote="'+esc(key(x))+'">Offerte / klantakkoord</button>'+orders.map(o=>'<button class="btn primary" type="button" data-inbox-order="'+esc(o.id)+'">Productieorder '+esc(o.orderNo)+'</button>').join('')+'</div>'}
function linkedOrder(q){if(!q)return null;return q.orderId||(S()?.orders||[]).find(o=>o.sourceQuoteLineId===q?.id||o.sourceQuoteNo===q?.quoteNo)?.id}
function stage(x){if(x.source==='web_order')return x.status==='submitted'&&!(x.internal_order_ids||[]).length?'new':'completed';return linkedOrder(quote(x))?'completed':review(x).status||x.status||'new'}
function fields(x){return {...x,...(review(x).data||{})}}
function updateCount(){const n=items.filter(x=>stage(x)==='new').length;document.querySelector('[data-request-count]').textContent=n?`(${n})`:''}
async function all(query){const data=[];for(let start=0;;start+=500){const r=await query().range(start,start+499);if(r.error)throw r.error;data.push(...(r.data||[]));if((r.data||[]).length<500)return {data}}}
async function load(){
 const c=db();if(!c)throw Error('Log eerst in bij de planner.');
 const results=await Promise.all([all(()=>c.from('portal_product_requests').select('*').order('created_at',{ascending:false}).order('id')),all(()=>c.from('acquisition_requests').select('*').eq('kind','quote').order('created_at',{ascending:false}).order('id')),all(()=>c.from('planner_request_reviews').select('*').order('source').order('request_id')),all(()=>c.from('portal_customers').select('customer_id,company_name,contact_name,email').order('customer_id')),all(()=>c.from('portal_orders').select('*,portal_order_lines(*)').order('created_at',{ascending:false}).order('id'))]);
 for(const r of results)if(r.error)throw r.error;
 reviews=results[2].data||[];customers=results[3].data||[];
 items=[...(results[0].data||[]).map(x=>({...x,source:'portal',kind:x.request_type||'quote',company:customers.find(c=>c.customer_id===x.customer_id)?.company_name||x.customer_id})),...(results[1].data||[]).map(x=>({...x.data,...x,product_name:x.data.product_name||'Maatwerkproduct',description:x.data.description,quantity:x.data.quantity,company:x.data.company,source:'acquisition'}))].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 items.push(...(results[4].data||[]).filter(x=>!x.source_order_id).map(x=>({...x,source:'web_order',kind:'order',company:customers.find(c=>c.customer_id===x.customer_id)?.company_name||x.customer_id,product_name:(x.portal_order_lines||[]).map(l=>l.description).join(' / ')||'Webbestelling',quantity:(x.portal_order_lines||[]).reduce((n,l)=>n+Number(l.quantity||0),0)})));
 items.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));updateCount();
}
function webOrderDetails(x){return `<section class="panel" data-inbox-web-order style="padding:18px;margin-top:16px"><h3>${esc(x.order_no)} · ${esc(x.company)}</h3><p>Bestelling via het klantportaal${x.customer_reference?' · Referentie: '+esc(x.customer_reference):''}</p><p>Gevraagde leverdatum: <b>${esc(x.requested_delivery_date||'Niet opgegeven')}</b></p>${(x.portal_order_lines||[]).map(l=>`<p><b>${Number(l.quantity)} ${esc(l.unit||'stuks')} · ${esc(l.description)}</b> · ${new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(Number(l.line_total)||0)} excl. btw</p>`).join('')}${x.notes?`<div data-customer-order-notes style="white-space:pre-wrap;overflow-wrap:anywhere"><b>Klantopmerking:</b><br>${esc(x.notes)}</div>`:''}<p>Deze bestelling ${stage(x)==='new'?'wacht nog op verwerking naar de productieplanner.':'is al verwerkt of afgesloten.'}</p><button class="btn primary" type="button" data-inbox-process-web="${esc(x.id)}">${stage(x)==='new'?'Akkoord en naar productieorder':'Productieorder openen'}</button></section>`}
function render(){
 const r=root();if(!r)return;
 const visible=items.filter(x=>filter==='all'||(filter==='quote'||filter==='order'?x.kind===filter:!['completed','quoted'].includes(stage(x))));
 page=Math.max(0,Math.min(page,Math.ceil(visible.length/50)-1));const rows=visible.slice(page*50,page*50+50);
 const x=items.find(x=>key(x)===selected),v=x&&fields(x),q=x&&quote(x);
 r.innerHTML=`<div class="toolbar"><div><h2>Nieuwe aanvragen</h2><p class="muted">Bekijk en vul aan → maak een calculatie → offerte of order bevestigen → inplannen.</p></div><div class="spacer"></div><button class="btn" data-inbox-refresh>Vernieuwen</button></div><div class="toolbar">${[['open','Nog behandelen'],['quote','Offerteaanvragen'],['order','Bestelaanvragen'],['all','Alle aanvragen']].map(([k,l])=>`<button class="btn ${filter===k?'primary':''}" data-inbox-filter="${k}">${l}</button>`).join('')}</div><div role="status" data-inbox-message></div><div class="panel" style="overflow:auto;margin-top:12px"><table><thead><tr><th>Ontvangen</th><th>Klant</th><th>Type / product</th><th>Aantal</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(new Date(x.created_at).toLocaleString('nl-NL'))}</td><td>${esc(x.company)}</td><td>${x.kind==='order'?'Bestelaanvraag':'Offerteaanvraag'}<br><b>${esc(fields(x).product_name)}</b>${[x.description,x.notes,...(x.product_lines||[]).map(l=>l.description)].some(v=>v?.includes("Tekening ontbreekt"))?'<br><strong style="color:#994010">Tekening ontbreekt bij aanvraag</strong>':""}${x.customer_reference?`<br>Referentie / PO: ${esc(x.customer_reference)}`:''}${x.product_lines?.length?`<br>${x.product_lines.length} productregels`:''}<br><small>${x.source==='acquisition'?'Acquisitie':'Klantportaal'}${x.source==='web_order'?' · '+esc(x.order_no):''}</small></td><td>${x.product_lines?.length?'Per productregel':esc(fields(x).quantity??'—')}</td><td>${esc(x.source==='web_order'?({submitted:'Nieuw',processing:'Naar planner',confirmed:'Bevestigd',planned:'Ingepland',in_progress:'In productie',completed:'Afgerond',cancelled:'Geannuleerd'}[x.status]||x.status):labels[stage(x)]||stage(x))}</td><td><button class="btn" data-inbox-open="${esc(key(x))}">Bekijken / aanvullen</button>${x.source!=='web_order'?requestActions(x):''}</td></tr>`).join('')||'<tr><td colspan="6">Geen aanvragen in deze selectie.</td></tr>'}</tbody></table></div><div class="toolbar"><button class="btn" data-inbox-page="-1" ${page===0?'disabled':''}>Vorige</button><span>Pagina ${page+1} van ${Math.max(1,Math.ceil(visible.length/50))} &middot; ${visible.length} aanvragen</span><button class="btn" data-inbox-page="1" ${(page+1)*50>=visible.length?'disabled':''}>Volgende</button></div>${x&&x.source!=='web_order'?`<form data-inbox-form class="panel" style="padding:18px;margin-top:16px"><h3>${esc(x.company)} · ${x.kind==='order'?'Bestelaanvraag':'Offerteaanvraag'}</h3><details open><summary>Oorspronkelijke klantomschrijving / aanvraag</summary>${window.RALAB_REQUEST_LINES.details(x)}</details><div class="grid2">${x.source==='acquisition'?`<label class="field">Klant koppelen<select class="input" name="customer_id"><option value="">Kies een bestaande klant</option>${(S()?.customers||[]).map(c=>`<option value="${esc(c.id)}" ${v.customer_id===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`:''}${(x.product_lines?.length?[]:[['product_name','Product','text'],['quantity','Aantal','number'],['dimensions','Afmetingen','text'],['material','Materiaal / afwerking','text'],['requested_delivery_date','Gewenste leverdatum','date']]).map(([k,l,t])=>`<label class="field">${l}<input class="input" name="${k}" type="${t}" ${k==='quantity'?'min="0.001" step="any" required':''} value="${esc(v[k]??'')}"></label>`).join('')}<label class="field">Status<select class="input" name="status">${Object.entries(labels).map(([k,l])=>`<option value="${k}" ${stage(x)===k?'selected':''}>${l}</option>`).join('')}</select></label></div><label class="field">Aanvullingen / interne notities<textarea class="input" name="notes" rows="4">${esc(review(x).notes||'')}</textarea></label><p class="muted">Aanvullingen zijn intern. Bevestig de offerte of order via het documentvenster; de planning staat bij de productieorder.</p><button class="btn primary" type="submit">Aanvullingen opslaan</button> <button class="btn" type="button" data-inbox-calculate>${q?'Calculatie aanvullen':'Calculatie / offerte voorbereiden'}</button> ${q?'<button class="btn" type="button" data-inbox-confirm>Offerte bekijken / order bevestigen</button>':''} ${linkedOrder(q)?'<button class="btn primary" type="button" data-inbox-plan>Order bekijken / inplannen</button>':''} ${x.attachment_path?'<button class="btn" type="button" data-inbox-file>Tekening / bijlage</button>':''} ${x.source==='acquisition'&&x.data.file?'<p>De bijlage staat ook bij Acquisitie → Acties.</p>':''}</form>`:''}`;
 if(x?.source==='web_order'){r.querySelector('[data-inbox-form]')?.remove();r.insertAdjacentHTML('beforeend',webOrderDetails(x));}
 r.querySelector('[data-inbox-form]')?.addEventListener('submit',e=>{e.preventDefault();act(()=>saveReview(x))});
}
async function saveReview(x,extra={}){
 const f=root().querySelector('[data-inbox-form]'),fd=new FormData(f),quantity=x.product_lines?.length?Number(x.product_lines[0].quantity):Number(fd.get('quantity'));
 if(x.product_lines?.length)fd.set('product_name',x.product_name);
 if(!String(fd.get('product_name')||'').trim()||!Number.isFinite(quantity)||quantity<=0)throw Error('Vul een productnaam en positief aantal in.');
 const data=x.product_lines?.length?{}:Object.fromEntries(['product_name','dimensions','material','requested_delivery_date','customer_id'].map(k=>[k,String(fd.get(k)||'').trim()]));if(!x.product_lines?.length)data.quantity=quantity;
 const value={source:x.source,request_id:x.id,status:fd.get('status'),notes:String(fd.get('notes')||''),data,quote_no:review(x).quote_no||null,...extra,updated_at:new Date().toISOString()};
 const {error}=await db().from('planner_request_reviews').upsert(value,{onConflict:'source,request_id'});if(error)throw error;
 reviews=reviews.filter(r=>!(r.source===x.source&&r.request_id===x.id));reviews.push(value);updateCount();return value;
}
async function calculate(x){
 if(window.__RALAB_LAST_SYNC_ERROR)throw Error('De planner kan wijzigingen niet synchroniseren. Controleer eerst de Supabase-melding bovenaan voordat u een offerte of order maakt. Uw aanvraag blijft bewaard.');
 await saveReview(x);let q=quote(x);const s=S(),v=fields(x);if(!s)throw Error('Planner is nog niet geladen.');
 if(!q){
  let customerId=x.customer_id||v.customer_id;
  if(!customerId){const matches=(s.customers||[]).filter(c=>String(c.email||'').toLowerCase()===String(x.data.email||'').toLowerCase());if(matches.length===1)customerId=matches[0].id;else throw Error('Koppel eerst de relatie via Acquisitie, of maak een klant met het e-mailadres uit de aanvraag aan.');}
  const no=x.source==='portal'?portalNumber(x,s):`AAN-${x.id}`,existing=(s.quotes||[]).find(q=>q.quoteNo===no);
  await saveReview(x,{quote_no:no,status:'reviewing'});
  q=existing||{id:`q_request_${x.id}`,quoteNo:no,orderNo:no,sourceRequest:key(x),lineNo:1,customerId,name:v.product_name,qty:v.quantity,customerDescription:x.description||'',project:[x.description,v.dimensions,v.material].filter(Boolean).join('\n'),deadline:v.requested_delivery_date,customerReadyDate:v.requested_delivery_date,estimatedReadyDate:v.requested_delivery_date,ops:[],materialCost:0,materialMode:'unit',marginMode:'factor',marginValue:3,saleUnit:0,total:0,status:'concept',created:new Date().toISOString().slice(0,10)};
  if(!existing){s.quotes=s.quotes||[];
   const sourceLines=x.product_lines?.length?x.product_lines:null;
   if(sourceLines){sourceLines.forEach((line,i)=>s.quotes.push({...q,id:q.id+'_'+(i+1),lineNo:i+1,name:line.product_name,qty:line.quantity,unit:line.unit,customerDescription:line.description||'',customerReference:x.customer_reference||'',project:[line.description,line.dimensions,line.material].filter(Boolean).join('\n')}));q=s.quotes.find(line=>line.quoteNo===no)}
   else s.quotes.push(q);save();}
 }
 window.RALAB_QUOTE_CALC.open(q.quoteNo);
}
async function refresh(){try{await load();render()}catch(e){root().innerHTML=`<div class="notice">Aanvragen konden niet laden: ${esc(e.message)} <button class="btn" data-inbox-refresh>Opnieuw proberen</button></div>`}}
async function act(fn){if(busy)return;busy=true;try{await fn();if(!root().classList.contains('hidden'))render()}catch(e){const m=root().querySelector('[data-inbox-message]');if(m)m.textContent=e.message;else alert(e.message)}finally{busy=false}}
document.addEventListener('click',e=>{
 const nav=e.target.closest('.navbtn[data-view="requests"]');if(nav){e.preventDefault();e.stopImmediatePropagation();window.RALAB_ERP.show('requests');refresh();return}
 if(!e.target.closest('#view-requests'))return;
 const directQuote=e.target.closest('[data-inbox-quote]');if(directQuote){const item=items.find(x=>key(x)===directQuote.dataset.inboxQuote),q=item&&quote(item);if(q)window.RALAB_DOCS.openQuote(q.quoteNo||q.orderNo);return;}
 const directOrder=e.target.closest('[data-inbox-order]');if(directOrder){window.RALAB_ERP.openOrder(directOrder.dataset.inboxOrder);return;}
 const web=e.target.closest('[data-inbox-process-web]');if(web){act(()=>window.RALAB_PORTAL_ADMIN.acceptOrder(web.dataset.inboxProcessWeb,web));return;}
 const x=items.find(x=>key(x)===selected),open=e.target.closest('[data-inbox-open]'),f=e.target.closest('[data-inbox-filter]');
 if(open){selected=open.dataset.inboxOpen;render()}if(f){filter=f.dataset.inboxFilter;page=0;render()}const pg=e.target.closest('[data-inbox-page]');if(pg){page+=Number(pg.dataset.inboxPage);render()}
 if(e.target.closest('[data-inbox-refresh]'))refresh();
 if(x&&e.target.closest('[data-inbox-calculate]'))act(()=>calculate(x));
 if(x&&e.target.closest('[data-inbox-confirm]'))act(async()=>{if(window.__RALAB_LAST_SYNC_ERROR)throw Error('Los eerst de Supabase-synchronisatiefout op voordat u een order bevestigt.');window.RALAB_DOCS.openQuote(quote(x).quoteNo)});
 if(x&&e.target.closest('[data-inbox-plan]'))window.RALAB_ERP.openOrder(linkedOrder(quote(x)));
 if(x&&e.target.closest('[data-inbox-file]'))act(async()=>{const {data,error}=await db().storage.from('portal-files').createSignedUrl(x.attachment_path,60);if(error)throw error;window.open(data.signedUrl,'_blank','noopener')});
},true);
// Read only small counters in the background; never overwrite an open editor.
async function count(){if(!db()||!root().classList.contains('hidden')||document.hidden)return;try{const {data,error}=await db().rpc('planner_new_request_count');if(error)throw error;document.querySelector('[data-request-count]').textContent=Number(data)?`(${Number(data)})`:''}catch{document.querySelector('[data-request-count]').textContent='(!)'}}
setTimeout(count,2500);setInterval(count,60000);
window.RALAB_REQUEST_INBOX={refresh,validCustomer};
})();
