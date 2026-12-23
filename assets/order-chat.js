(()=>{
'use strict';
const portal=document.getElementById('portalApp'),team=!portal,nav=document.querySelector('[data-chat-inbox]');
if(!nav||(!team&&window.RALAB_PORTAL_PREVIEW))return;
const db=()=>team?window.RALAB_ADMIN_AUTH?.client:window.RALAB_REQUEST_CLIENT;
const ready=()=>db()&&(team?!document.documentElement.classList.contains('ralab-auth-pending'):!portal.hidden);
const lang=()=>team?'nl':window.RALAB_PORTAL_I18N?.get()||'nl';
const tr=(nl,en,de)=>({nl,en,de}[lang()]||nl);
const inboxLabel=()=>tr('Berichten','Messages','Nachrichten');
const newLabel=()=>tr('Nieuw bericht bij order','New message for order','Neue Nachricht zur Bestellung');
const escape=v=>String(v).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const date=v=>new Date(v).toLocaleString(lang(),{dateStyle:'short',timeStyle:'short'});
const count=n=>'<span class="oc-count">'+(n?Number(n):'')+'</span>';
let rows=[],current=null,version=0,sending=false,loading=false,polling=false,signature='',retry=null;
let replyTo=null,selectionMade=false,limit=150;
const mapping=new Map(),drafts=new Map();
const dialog=document.createElement('dialog');
dialog.className='oc-dialog';dialog.dataset.chatUi='';dialog.setAttribute('aria-labelledby','oc-title');
dialog.innerHTML='<header><button type="button" data-back>←</button><h2 id="oc-title"></h2><button type="button" data-close>✕</button></header><div class="oc-stream" role="log" aria-live="polite"></div><div class="oc-feedback" role="status"></div><form><div class="oc-context" hidden><div></div><button type="button" aria-label="Los bericht schrijven">✕</button></div><textarea required maxlength="3000" rows="2"></textarea><small></small><button type="submit"></button></form>';
const $=sel=>dialog.querySelector(sel),stream=$('.oc-stream'),form=$('form'),input=$('textarea'),feedback=$('.oc-feedback');
const toast=document.createElement('button');toast.className='oc-toast';toast.hidden=true;toast.dataset.chatUi='';toast.setAttribute('aria-live','polite');
document.body.append(dialog,toast);
function company(id){
 return team&&typeof state!=='undefined'?(state.customers||[]).find(c=>c.id===id)?.name||'':'';
}
function unread(id){return rows.find(r=>r.order_id===(mapping.get(id)||id))?.unread||0}
function button(id){
 return '<button type="button" class="btn oc-launch" data-chat-ui data-chat-order="'+escape(id)+'">'+(team?'Berichten met klant':inboxLabel())+' '+count(unread(id))+'</button>';
}
window.RALAB_CHAT={button};
function paint(){
 if(!ready())return;
 nav.hidden=false;nav.dataset.chatUi='';
 const total=rows.reduce((n,r)=>n+Number(r.unread),0);
 nav.innerHTML=inboxLabel()+' '+count(total);
 for(const b of document.querySelectorAll('[data-chat-order] .oc-count'))b.textContent=unread(b.parentElement.dataset.chatOrder)||'';
 const first=rows.find(r=>Number(r.unread)>0);
 toast.hidden=!first||dialog.open;
 if(first){toast.textContent=newLabel()+' '+first.order_no;toast.onclick=()=>open(first.order_id,true)}
}
function selectQuestion(message){
 replyTo=message;selectionMade=true;
 $('.oc-context').hidden=!message;
 $('.oc-context div').textContent=message?'Antwoord op ‘'+message.body+'’':'';
 $('small').textContent=message?'De vraag en uw antwoord gaan ook per e-mail naar de vraagsteller.':'Los bericht voor alle actieve portaalgebruikers van deze klant, ook per e-mail.';
}
$('.oc-context button').onclick=()=>{selectQuestion(null);input.focus()};
function remember(){
 if(current){if(input.value)drafts.set(current.id,{body:input.value,replyTo});else drafts.delete(current.id)}
 current=null;replyTo=null;selectionMade=false;limit=150;version++;signature='';loading=false;input.value='';stream.replaceChildren();feedback.textContent='';
}
function frame(title,back){
 $('h2').textContent=title;$('[data-back]').hidden=!back;
 $('[data-back]').ariaLabel=inboxLabel();$('[data-close]').ariaLabel=tr('Sluiten','Close','Schließen');
 form.hidden=true;toast.hidden=true;
 if(!dialog.open)dialog.showModal();
}
function list(){
 if(sending)return;
 remember();frame(inboxLabel(),false);
 if(!rows.length)stream.textContent=tr('Nog geen berichten. Open een order om een gesprek te starten.','No messages yet. Open an order to start a conversation.','Noch keine Nachrichten. Öffnen Sie eine Bestellung für eine neue Unterhaltung.');
 for(const r of rows){
  const b=document.createElement('button');b.className='oc-row';
  b.innerHTML='Order '+escape(r.order_no)+' '+count(r.unread)+'<small>'+escape([company(r.customer_id),date(r.last_at)].filter(Boolean).join(' · '))+'</small>';
  b.onclick=()=>open(r.order_id,true);stream.append(b);
 }
}
async function resolveOrder(id,direct){
 const columns='id,customer_id,order_no,customer_reference,internal_order_ids,source_order_id';
 const query=()=>db().from('portal_orders').select(columns).eq('hidden_from_customer',false);
 if(direct||!team)return (await result(query().eq('id',id).maybeSingle()));
 const order=typeof state==='undefined'?null:state.orders.find(o=>o.id===id);
 if(!order?.customerId)return null;
 const matches=await result(query().eq('customer_id',order.customerId).contains('internal_order_ids',[id]));
 const linked=matches.filter(o=>o.source_order_id===id||o.id===order.portalOrderId);
 const selected=linked.length?linked:matches;
 return selected.length===1?selected[0]:null;
}
async function result(request){
 const response=await request;
 if(response.error)throw response.error;
 return response.data;
}
async function open(id,direct=false){
 if(sending||!ready())return;
 remember();frame(inboxLabel(),true);
 const token=version;
 stream.textContent=tr('Ophalen…','Loading…','Laden…');
 try{
  const o=await resolveOrder(id,direct);
  if(token!==version)return;
  if(!o){stream.textContent=tr('Deze order heeft geen eenduidige, zichtbare koppeling met het klantportaal.','This order is unavailable.','Diese Bestellung ist nicht verfügbar.');return}
  current=o;mapping.set(id,o.id);
  $('h2').textContent=['Order '+o.order_no,company(o.customer_id),o.customer_reference].filter(Boolean).join(' · ');
  input.placeholder=tr('Schrijf een bericht…','Write a message…','Nachricht schreiben…');
  input.setAttribute('aria-label',input.placeholder);
  const draft=drafts.get(o.id);input.value=draft?.body||'';
  $('small').textContent=team?'Zichtbaar voor de klant in het portaal.':tr('Zichtbaar voor uw bedrijf en rAlabaster.','Visible to your company and rAlabaster.','Sichtbar für Ihr Unternehmen und rAlabaster.');
  if(team){selectQuestion(draft?.replyTo||null);selectionMade=!!draft}
 $('[type=submit]').textContent=tr('Versturen','Send','Senden');
  await thread();
 }catch{if(token===version)stream.textContent=tr('Gesprek niet beschikbaar. Probeer opnieuw.','Unable to open conversation. Please retry.','Gespräch nicht verfügbar. Bitte erneut versuchen.')}
}
async function thread(){
 if(!current||!ready()||loading||document.hidden)return;
 const token=version,o=current;loading=true;
 try{
  const messages=await result(db().from('order_messages').select('id,body,from_team,created_at,reply_to').eq('order_id',o.id).eq('customer_id',o.customer_id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(limit));
  if(version!==token)return;
  const next=JSON.stringify(messages.map(m=>m.id));
  if(next!==signature){
   const follow=!signature||stream.scrollHeight-stream.scrollTop-stream.clientHeight<60;
   const offset=stream.scrollTop;signature=next;stream.replaceChildren();
   if(!messages.length)stream.textContent=tr('Nog geen berichten over deze order.','No messages for this order yet.','Noch keine Nachrichten zu dieser Bestellung.');
   if(messages.length===limit&&limit<1000){
    const older=document.createElement('button');older.textContent=tr('Eerdere berichten','Earlier messages','Ältere Nachrichten');
    older.onclick=()=>{limit=Math.min(1000,limit+150);thread()};stream.append(older);
   }
   if(team&&!selectionMade&&!input.value&&messages.length)selectQuestion(messages[0].from_team?null:messages[0]);
   const byId=new Map(messages.map(m=>[m.id,m]));
   for(const m of messages.reverse()){
    const item=document.createElement('article');item.className='oc-bubble'+(m.from_team===team?' mine':'');
    const label=document.createElement('small'),body=document.createElement('div');
    label.textContent=(m.from_team?'rAlabaster':tr('Klant','Customer','Kunde'))+' · '+date(m.created_at);
    item.append(label);
    if(m.reply_to&&byId.has(m.reply_to)){
     const quote=document.createElement('blockquote');quote.textContent=byId.get(m.reply_to).body;item.append(quote);
    }
    body.textContent=m.body;item.append(body);
    if(team&&!m.from_team){
     const reply=document.createElement('button');reply.textContent='Beantwoorden';
     reply.onclick=()=>{if(!sending){selectQuestion(m);input.focus()}};item.append(reply);
    }
    stream.append(item);
   }
   form.hidden=false;stream.scrollTop=follow?stream.scrollHeight:offset;
  }
  if(!retry)feedback.textContent='';
  const incoming=messages.filter(m=>m.from_team!==team);
  if(incoming.length&&stream.scrollTop+stream.clientHeight>=stream.scrollHeight-60&&(!current.seen||current.seen!==next)){
   await result(db().from('order_message_reads').upsert(incoming.map(m=>({message_id:m.id})),{onConflict:'reader,message_id',ignoreDuplicates:true}));
   if(version===token){current.seen=next;poll()}
  }
 }catch{if(token===version&&!retry)feedback.textContent=tr('Verbinding onderbroken. We proberen opnieuw.','Connection lost. Retrying.','Verbindung unterbrochen. Neuer Versuch folgt.')}
 finally{if(token===version)loading=false}
}
form.onsubmit=async e=>{
 e.preventDefault();
 const body=input.value.trim(),o=current;
 if(!body||!o||sending||!ready())return;
 const token=version;
 const id=retry?.order===o.id&&retry.body===body&&retry.reply===replyTo?.id?retry.id:crypto.randomUUID();
 sending=true;input.disabled=$('[type=submit]').disabled=true;
 try{
  const response=await db().from('order_messages').insert({id,order_id:o.id,customer_id:o.customer_id,body,...(replyTo?{reply_to:replyTo.id}:{})});
  if(response.error){
   if(response.error.code!=='23505')throw response.error;
   const previous=await result(db().from('order_messages').select('body').eq('order_id',o.id).eq('id',id).single());
   if(previous.body!==body)throw response.error;
  }
  if(token!==version)return;
  retry=null;input.value='';drafts.delete(o.id);if(team){selectQuestion(null);selectionMade=false}signature='';feedback.textContent='';
  await thread();poll();
 }catch{
  if(token===version){retry={id,body,order:o.id,reply:replyTo?.id};feedback.textContent=tr('Verzending niet bevestigd. Probeer opnieuw.','Delivery unconfirmed. Please retry.','Versand nicht bestätigt. Bitte erneut versuchen.')}
 }finally{sending=false;input.disabled=$('[type=submit]').disabled=false}
};
async function poll(){
 if(!ready()||document.hidden||polling)return;
 if(nav.hidden)paint();
 polling=true;
 try{
  const data=await result(db().rpc('order_chat_inbox'));
  if(!ready())return;
  const changed=JSON.stringify(data)!==JSON.stringify(rows);
  rows=data;paint();
  if(changed&&dialog.open&&!current&&$('[data-back]').hidden)list();
 }catch{if(dialog.open&&!current)feedback.textContent=tr('Berichten ophalen mislukt.','Unable to load messages.','Nachrichten nicht verfügbar.')}
 finally{polling=false}
}
nav.onclick=()=>{list();poll()};
$('[data-back]').onclick=list;
$('[data-close]').onclick=()=>{if(!sending)dialog.close()};
dialog.oncancel=e=>{if(sending)e.preventDefault()};
dialog.onclose=()=>{remember();paint();poll()};
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-chat-order]');if(b){e.preventDefault();open(b.dataset.chatOrder)}},true);
function refresh(){poll();if(current&&ready())thread()}
document.addEventListener('visibilitychange',refresh);
setInterval(()=>{if(current)thread()},6000);
setInterval(refresh,30000);
db()?.auth?.onAuthStateChange(event=>{
 if(event==='SIGNED_OUT'){remember();drafts.clear();rows=[];mapping.clear();retry=null;dialog.close();nav.hidden=toast.hidden=true}
 if(event==='SIGNED_IN'||event==='INITIAL_SESSION')setTimeout(refresh,1000);
});
setTimeout(refresh,1800);
})();
