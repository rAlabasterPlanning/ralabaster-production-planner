import {timingSafeEqual} from 'node:crypto';
import {SUPABASE_URL,SUPABASE_KEY} from './_planner-core.mjs';
export const config={maxDuration:300};
const address='info@ralabaster.com',displayName='rAlabaster Factory NL | Ralph Italiaander';
export function settings(env=process.env){
 const c={dsn:env.PORTAL_MAIL_DSN,key:env.PORTAL_MAIL_KEY,token:env.PORTAL_NOTIFICATION_TOKEN};
 if(!c.dsn||!c.key||!c.token||c.token.length<40)throw Error('PORTAL_NOTIFICATIONS_NOT_CONFIGURED');
 const u=new URL(c.dsn);
 if(u.protocol!=='https:'||!/^api\d+\.unipile\.com$/.test(u.hostname)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('INVALID_UNIPILE_DSN');
 c.dsn=u.origin;
 if(env.VERCEL_ENV&&env.VERCEL_ENV!=='production')throw Error('PORTAL_NOTIFICATIONS_PRODUCTION_ONLY');
 return c;
}
function authorized(req,secret){const a=Buffer.from(req.headers.authorization||''),b=Buffer.from(`Bearer ${secret||''}`);return !!secret&&a.length===b.length&&timingSafeEqual(a,b)}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const multiline=v=>esc(v).replace(/\r?\n/g,'<br>');
const euro=v=>new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(Number(v));
const label=(name,value)=>`<p style="margin:0 0 12px;font-size:16px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word"><span style="color:#61706b;font-size:13px">${esc(name)}</span><br><strong style="font-weight:600">${multiline(value||'Niet opgegeven')}</strong></p>`;
export function message(source,row,customer={},attachments={files:[],issues:[]}){
 const kind=source==='portal_order'||row.request_type==='order'?'bestelaanvraag':'offerteaanvraag';
 const lines=Array.isArray(row.product_lines)&&row.product_lines.length?row.product_lines:[row];
 const created=row.created_at?new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',dateStyle:'long',timeStyle:'short'}).format(new Date(row.created_at)):'';
 const subject=`Nieuwe ${kind} · ${String(customer.company_name||'Klant').replace(/[\r\n]/g,' ').slice(0,150)}`;
 const text=[
 `Er is een nieuwe ${kind} ontvangen via het klantportaal.`,
 `Bedrijf: ${customer.company_name||'Onbekend'}\nContact: ${customer.contact_name||'Niet opgegeven'}\nE-mail: ${customer.email||'Niet opgegeven'}`,
 `Aanvraag: ${row.order_no||row.id}${created?'\nOntvangen: '+created+' (Europe/Amsterdam)':''}`,
 `Referentie / PO: ${row.customer_reference||'Niet opgegeven'}\nGewenste leverdatum: ${row.requested_delivery_date||'Niet opgegeven'}`,
 ...lines.map((l,i)=>[`${i+1}. ${l.product_name||l.description||'Product'}`,l.product_name&&l.description?`Omschrijving: ${l.description}`:'',`Aantal: ${l.quantity??'Niet opgegeven'} ${l.unit||'stuks'}`,l.dimensions?'Afmetingen: '+l.dimensions:'',l.material?'Materiaal / afwerking: '+l.material:'',l.unit_price!=null?'Prijs per stuk: € '+Number(l.unit_price).toFixed(2):'',l.attachment_path?'Bijlage: '+l.attachment_path.split('/').pop()+' (beschikbaar in de planner)':''].filter(Boolean).join('\n')),
 row.notes?'Bestelopmerking: '+row.notes:'',row.customer_message?'Klantopmerking: '+row.customer_message:'',
 'Bekijk en behandel de aanvraag in de planner → Nieuwe aanvragen / Bestellingen.\nhttps://ralabasterplanner.vercel.app/',
 'Dit is een interne ontvangstmelding. Prijs, maakbaarheid en leverdatum moeten nog worden bevestigd.'
 ].filter(Boolean).join('\n\n');
 const block=(title,body)=>`<tr><td style="padding:0 20px 20px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #dfe6e2;border-radius:8px;background:#ffffff"><tr><td style="padding:20px"><h2 style="margin:0 0 16px;font-size:19px;color:#183c32">${esc(title)}</h2>${body}</td></tr></table></td></tr>`;
 const html=`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head><body style="margin:0;padding:0;background:#f2f5f3;color:#202b27;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 8px"><!--[if mso]><table role="presentation" width="600"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#f2f5f3;table-layout:fixed"><tr><td style="padding:24px 20px;background:#173c31;color:#ffffff;border-radius:8px"><p style="margin:0 0 10px;font-size:13px;letter-spacing:1px">rAlabaster Factory NL</p><h1 style="margin:0 0 12px;font-size:25px;line-height:1.25">Nieuwe ${esc(kind)}</h1><p style="margin:0;font-size:17px;line-height:1.5">${esc(customer.company_name||'Klant')}<br><span style="font-size:14px">${esc(row.order_no||row.id)}</span></p></td></tr><tr><td height="20"></td></tr>${block('Klantgegevens',label('Bedrijf',customer.company_name)+label('Contactpersoon',customer.contact_name)+label('E-mailadres',customer.email))}${block('Aanvraaggegevens',label('Referentie / PO',row.customer_reference)+label('Gewenste leverdatum',row.requested_delivery_date)+label('Ontvangen',created?created+' · Nederlandse tijd':''))}${lines.map((l,i)=>block('Product '+(i+1)+' · '+(l.product_name||l.description||'Product'),label('Aantal',String(l.quantity??'Niet opgegeven')+' '+(l.unit||'stuks'))+(l.product_name&&l.description?label('Omschrijving',l.description):'')+(l.dimensions?label('Afmetingen',l.dimensions):'')+(l.material?label('Materiaal / afwerking',l.material):'')+(l.unit_price!=null?label('Prijs per stuk',euro(l.unit_price)):'')+(l.line_total!=null?label('Regeltotaal',euro(l.line_total)):''))).join('')}${row.notes||row.customer_message?block('Opmerkingen van de klant',`<p style="margin:0;font-size:16px;line-height:1.65;overflow-wrap:anywhere">${multiline([row.notes,row.customer_message].filter(Boolean).join('\n\n'))}</p>`):''}${block('Bijlagen',attachments.files.length?`<p style="font-size:16px;line-height:1.5;margin:0 0 12px">${attachments.files.length} bestand(en) meegestuurd met deze e-mail:</p><ul style="padding-left:20px;margin:0;font-size:16px;line-height:1.7;overflow-wrap:anywhere">${attachments.files.map(f=>'<li>'+esc(f.name)+'</li>').join('')}</ul>`:'<p style="margin:0;font-size:16px;line-height:1.5">Geen bijlagen meegestuurd.</p>')}${attachments.issues.length?block('Let op: niet meegestuurde bijlagen',`<p style="font-size:16px;line-height:1.6;margin:0">${attachments.issues.map(multiline).join('<br>')}<br>Open de aanvraag in de planner om de bestanden te bekijken.</p>`):''}<tr><td style="padding:0 20px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#176657" style="border-radius:6px"><a href="https://ralabasterplanner.vercel.app/" style="display:block;padding:16px 12px;color:#ffffff;font-size:17px;font-weight:bold;text-decoration:none">Open de planner</a></td></tr></table><p style="margin:16px 0 0;font-size:13px;color:#61706b;line-height:1.6">Interne ontvangstmelding · Prijs, maakbaarheid en leverdatum moeten nog worden bevestigd.</p></td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
 return {subject,text,html};
}
export async function prepareAttachments(c,job,fetcher=fetch){
 const result={files:[],issues:[]};let used=0;const limit=25*1024*1024;
 try{
  const signed=await fetcher(`${SUPABASE_URL}/functions/v1/portal-notification-files`,{method:'POST',headers:{authorization:`Bearer ${c.token}`,'content-type':'application/json'},body:JSON.stringify({p_id:job.id}),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!signed.ok)throw Error('Bestanden tijdelijk niet beschikbaar');
  const items=await signed.json();if(!Array.isArray(items))throw Error('Ongeldige bestandenlijst');
  for(const item of items){
   const name=String(item.name||'bijlage').split(/[\\/]/).pop().replace(/[\r\n\x00]/g,'').slice(0,200);
   try{
    const url=new URL(item.url);if(url.origin!==SUPABASE_URL||!/^\/storage\/v1\/object\/sign\/(portal-files|product-documents)\//.test(url.pathname))throw Error('Ongeldig bestandsadres');
    const r=await fetcher(url.href,{redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok||!r.body)throw Error('Bestand kon niet worden opgehaald');
    const reader=r.body.getReader(),chunks=[];let size=0;
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(used+size>limit){await reader.cancel();throw Error('Bestand past niet binnen de e-maillimiet van 25 MB')}chunks.push(value)}
    used+=size;result.files.push({name,blob:new Blob(chunks,{type:r.headers.get('content-type')||'application/octet-stream'})});
   }catch(e){result.issues.push(name+': '+e.message)}
  }
 }catch{result.issues.push('Bijlagen konden niet worden opgehaald. De aanvraag is wel ontvangen.')}
 return result;
}
export async function verifyAccount(c,fetcher=fetch){
 const r=await fetcher(`${c.dsn}/api/v1/accounts`,{headers:{'X-API-KEY':c.key},redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error(`Unipile account check ${r.status}`);
 const data=await r.json(),matches=(data.items||[]).filter(a=>a.type==='MAIL'&&String(a.name).toLowerCase()===address);
 if(matches.length!==1||!matches[0].sources?.length||matches[0].sources.some(s=>s.status!=='OK'))throw Error('UNIPILE_MAILBOX_NOT_CONNECTED');
 return matches[0].id;
}
export async function run(c,fetcher=fetch){
 async function rpc(name,body={}){const r=await fetcher(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:SUPABASE_KEY,'content-type':'application/json'},body:JSON.stringify({p_token:c.token,...body}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error(`Notification database ${r.status}`);return r.json()}
 const update=(id,status,extra={})=>rpc('portal_notification_result',{p_id:id,p_status:status,p_provider_id:null,p_error:null,...extra});
 const account=await verifyAccount(c,fetcher);
 let accepted=0,processed=0;
 for(let i=0;i<5;i++){
  const job=await rpc('claim_portal_notification');if(!job)break;processed++;
  let sending=false;
  try{
   if(!job.row||!['portal','portal_order'].includes(job.source))throw Error('Invalid notification request');
   const attachments=await prepareAttachments(c,job,fetcher);
   const m=message(job.source,job.row,job.customer,attachments);
   await update(job.id,'sending');sending=true;
   const form=new FormData();
   for(const [k,v] of Object.entries({account_id:account,from:JSON.stringify({display_name:displayName,identifier:address}),to:JSON.stringify([{identifier:address}]),subject:m.subject,body:m.html,tracking_options:JSON.stringify({opens:false,links:false}),custom_headers:JSON.stringify([{name:'Reply-To',value:`${displayName} <${address}>`}])}))form.set(k,v);
   for(const file of attachments.files)form.append('attachments',file.blob,file.name);
   const sent=await fetcher(`${c.dsn}/api/v1/emails`,{method:'POST',headers:{'X-API-KEY':c.key},body:form,redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!sent.ok)throw Error(`Unipile send ${sent.status}`);
   const data=await sent.json(),ref=data.provider_id;
   if(!ref)throw Error('Unipile provider reference missing');
   await update(job.id,'accepted',{p_provider_id:ref});accepted++;
  }catch(e){
   await update(job.id,sending?'needs_review':'pending',{p_error:String(e.message).slice(0,200)});
  }
 }
 return {processed,accepted};
}
export function chatMail(job){
 const labels={
  nl:['Nieuw bericht bij order','Uw vraag of opmerking','Antwoord van rAlabaster','Bericht van rAlabaster','Reageer via uw klantportaal'],
  en:['New message for order','Your question or comment','Reply from rAlabaster','Message from rAlabaster','Reply in your customer portal'],
  de:['Neue Nachricht zur Bestellung','Ihre Frage oder Anmerkung','Antwort von rAlabaster','Nachricht von rAlabaster','Im Kundenportal antworten']
 };
 const [subject,question,answer,message,link]=labels[job.language]||labels.nl;
 const title=subject+' '+String(job.number).replace(/[\r\n]/g,' ');
 const section=(heading,body)=>'<h3>'+heading+'</h3><p style="overflow-wrap:anywhere">'+multiline(body)+'</p>';
 const html='<div style="font:15px/1.6 Arial;color:#19352e;max-width:580px"><h2>'+esc(title)+'</h2>'+
  section(job.question?answer:message,job.answer)+
  (job.question?'<hr>'+section(question,job.question):'')+
  '<p><a href="https://ralabasterplanner.vercel.app/portal">'+link+'</a></p></div>';
 return {subject:title,html};
}
export async function runChat(c,fetcher=fetch){
 async function rpc(fields={}){
  const res=await fetcher(SUPABASE_URL+'/rest/v1/rpc/order_chat_mail',{method:'POST',headers:{apikey:SUPABASE_KEY,'content-type':'application/json'},body:JSON.stringify({p_token:c.token,...fields}),signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error('Chat mail queue unavailable');
  return res.json();
 }
 const account=await verifyAccount(c,fetcher);
 let processed=0,accepted=0;
 for(let i=0;i<5;i++){
  const job=await rpc();if(!job)break;
  processed++;
  let status='review';
  try{
   if(!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(job.recipient)||!job.answer)throw Error('Incomplete chat job');
   const m=chatMail(job),form=new FormData();
   for(const [key,value] of Object.entries({account_id:account,from:JSON.stringify({display_name:displayName,identifier:address}),to:JSON.stringify([{identifier:job.recipient}]),subject:m.subject,body:m.html,tracking_options:JSON.stringify({opens:false,links:false})}))form.set(key,value);
   const sent=await fetcher(c.dsn+'/api/v1/emails',{method:'POST',headers:{'X-API-KEY':c.key},body:form,redirect:'error',signal:AbortSignal.timeout(20000)});
   if(sent.ok&&(await sent.json()).provider_id){status='accepted';accepted++}
  }catch{ /* Ambiguous deliveries require review, never blindly resend. */ }
  await rpc({p_job:job.id,p_result:status});
 }
 return {processed,accepted};
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!['GET','POST'].includes(req.method))return res.status(405).json({ok:false});
 if(!authorized(req,process.env.PORTAL_NOTIFICATION_TOKEN))return res.status(401).json({ok:false});
 let c;try{c=settings()}catch(e){return res.status(503).json({ok:false,code:e.message})}
 try{return res.json({ok:true,...await (req.query?.chat==="1"?runChat(c):run(c))})}catch{console.error('Portal notification worker failed; inspect connection and queue.');return res.status(500).json({ok:false,code:'PORTAL_NOTIFICATION_WORKER_FAILED'})}
}
