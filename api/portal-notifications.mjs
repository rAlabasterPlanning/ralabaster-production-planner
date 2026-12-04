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
export function message(source,row,customer={}){
 const kind=source==='portal_order'||row.request_type==='order'?'bestelaanvraag':'offerteaanvraag';
 const lines=Array.isArray(row.product_lines)&&row.product_lines.length?row.product_lines:[row];
 const created=row.created_at?new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',dateStyle:'long',timeStyle:'short'}).format(new Date(row.created_at)):'';
 return {subject:`Nieuwe ${kind} · ${String(customer.company_name||'Klant').replace(/[\r\n]/g,' ').slice(0,150)}`,text:[
 `Er is een nieuwe ${kind} ontvangen via het klantportaal.`,
 `Bedrijf: ${customer.company_name||'Onbekend'}\nContact: ${customer.contact_name||'Niet opgegeven'}\nE-mail: ${customer.email||'Niet opgegeven'}`,
 `Aanvraag: ${row.order_no||row.id}${created?'\nOntvangen: '+created+' (Europe/Amsterdam)':''}`,
 `Referentie / PO: ${row.customer_reference||'Niet opgegeven'}\nGewenste leverdatum: ${row.requested_delivery_date||'Niet opgegeven'}`,
 ...lines.map((l,i)=>[`${i+1}. ${l.product_name||l.description||'Product'}`,l.product_name&&l.description?`Omschrijving: ${l.description}`:'',`Aantal: ${l.quantity??'Niet opgegeven'} ${l.unit||'stuks'}`,l.dimensions?'Afmetingen: '+l.dimensions:'',l.material?'Materiaal / afwerking: '+l.material:'',l.unit_price!=null?'Prijs per stuk: € '+Number(l.unit_price).toFixed(2):'',l.attachment_path?'Bijlage: '+l.attachment_path.split('/').pop()+' (beschikbaar in de planner)':''].filter(Boolean).join('\n')),
 row.notes?'Bestelopmerking: '+row.notes:'',row.customer_message?'Klantopmerking: '+row.customer_message:'',
 'Bekijk en behandel de aanvraag in de planner → Nieuwe aanvragen / Bestellingen.\nhttps://ralabasterplanner.vercel.app/',
 'Dit is een interne ontvangstmelding. Prijs, maakbaarheid en leverdatum moeten nog worden bevestigd.'
 ].filter(Boolean).join('\n\n')};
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
   const m=message(job.source,job.row,job.customer);
   await update(job.id,'sending');sending=true;
   const form=new FormData();
   for(const [k,v] of Object.entries({account_id:account,from:JSON.stringify({display_name:displayName,identifier:address}),to:JSON.stringify([{identifier:address}]),subject:m.subject,body:m.text,custom_headers:JSON.stringify([{name:'Reply-To',value:`${displayName} <${address}>`}])}))form.set(k,v);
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
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!['GET','POST'].includes(req.method))return res.status(405).json({ok:false});
 if(!authorized(req,process.env.PORTAL_NOTIFICATION_TOKEN))return res.status(401).json({ok:false});
 let c;try{c=settings()}catch(e){return res.status(503).json({ok:false,code:e.message})}
 try{return res.json({ok:true,...await run(c)})}catch{console.error('Portal notification worker failed; inspect connection and queue.');return res.status(500).json({ok:false,code:'PORTAL_NOTIFICATION_WORKER_FAILED'})}
}
