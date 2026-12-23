const {test}=require('node:test'),assert=require('node:assert/strict');
const c={dsn:'https://api51.unipile.com:18164',key:'test-key',token:'a'.repeat(64)};
function fixture(options={}){
 const events=[],sends=[];let claimed=false;
 const fetcher=async(url,o={})=>{
  if(url.endsWith('/accounts'))return Response.json({items:[{id:'mail',type:'MAIL',name:'info@ralabaster.com',sources:[{status:options.disconnected?'ERROR':'OK'}]}]});
  if(url.endsWith('/emails')){events.push('send');sends.push(Object.fromEntries(o.body));if(options.timeout)throw Error('timeout');return Response.json(options.missingRef?{}:{provider_id:'provider-message'});}
  if(url.endsWith('/portal-notification-files'))return Response.json(options.attachment?[{name:'drawing.pdf',url:'https://gspqapzowtktdobltkcl.supabase.co/storage/v1/object/sign/portal-files/customer/drawing.pdf?token=test'}]:[]);
  if(String(url).includes('/storage/v1/object/sign/'))return new Response('PDF bytes',{headers:{'content-type':'application/pdf'}});
  if(url.endsWith('/claim_portal_notification')){events.push('claim');if(claimed)return Response.json(null);claimed=true;return Response.json({id:'job',source:options.checkout?'portal_order':'portal',row:{id:'request',request_type:'quote',product_name:'Lamp',description:'Met brons',quantity:25},customer:{company_name:'Klant'}});}
  if(url.endsWith('/portal_notification_result')){const b=JSON.parse(o.body);events.push(b.p_status);if(options.writeError&&b.p_status==='accepted')throw Error('database timeout');return Response.json(true);}
  throw Error('Unexpected request');
 };return {events,sends,fetcher};
}
test('one internal notification, durable sending state before mail and reference persisted',async()=>{
 const {run}=await import('../api/portal-notifications.mjs'),f=fixture();assert.deepEqual(await run(c,f.fetcher),{processed:1,accepted:1});
 assert.deepEqual(f.events,['claim','sending','send','accepted','claim']);assert.equal(f.sends.length,1);
 assert.deepEqual(JSON.parse(f.sends[0].to),[{identifier:'info@ralabaster.com'}]);assert.match(f.sends[0].custom_headers,/Reply-To/);assert.match(f.sends[0].from,/rAlabaster Factory NL/);assert.deepEqual(JSON.parse(f.sends[0].tracking_options),{opens:false,links:false});assert.match(f.sends[0].body,/<h1/);
});
test('HTML uses one fluid column, readable labels and escaped multiline customer text',async()=>{
 const {message}=await import('../api/portal-notifications.mjs');const m=message('portal',{id:'r',product_name:'Lamp <script>',quantity:3,notes:'Regel 1\nRegel 2 <img src=x>'},{company_name:'Klant & Co'},{files:[{name:'tekening.pdf'}],issues:[]});
 for(const str of ['max-width:600px','width="100%"','name="viewport"','font-size:16px','Klantgegevens','Aanvraaggegevens','Opmerkingen van de klant','tekening.pdf','Regel 1<br>Regel 2 &lt;img'])assert.ok(m.html.includes(str),str);
 assert.ok(!m.html.includes('<script>'));assert.ok(!m.html.includes('<img src=x>'));
});
test('private file preparation deduplicates via server list, downloads actual bytes and rejects foreign URLs',async()=>{
 const {prepareAttachments}=await import('../api/portal-notifications.mjs');const url='https://gspqapzowtktdobltkcl.supabase.co/storage/v1/object/sign/portal-files/customer/file.pdf?token=test';let downloads=0;
 const fetcher=async(u)=>{if(String(u).includes('/functions/'))return Response.json([{name:'drawing.pdf',url},{name:'unsafe.pdf',url:'https://attacker.example/file'}]);downloads++;return new Response('PDF bytes',{headers:{'content-type':'application/pdf'}})};
 const r=await prepareAttachments(c,{id:'j'},fetcher);assert.equal(r.files.length,1);assert.equal(await r.files[0].blob.text(),'PDF bytes');assert.equal(r.files[0].name,'drawing.pdf');assert.equal(downloads,1);assert.match(r.issues[0],/unsafe.pdf/);
});
test('worker sends real multipart attachment bytes, not just filenames or links',async()=>{
 const {run}=await import('../api/portal-notifications.mjs'),f=fixture({attachment:true});await run(c,f.fetcher);
 assert.equal(f.sends[0].attachments.name,'drawing.pdf');assert.equal(await f.sends[0].attachments.text(),'PDF bytes');assert.match(f.sends[0].body,/drawing.pdf/);
});
test('uncertain send or failed acceptance persistence is never automatically retried',async()=>{
 const {run}=await import('../api/portal-notifications.mjs');for(const opts of [{timeout:true},{writeError:true},{missingRef:true}]){const f=fixture(opts);await run(c,f.fetcher);assert.equal(f.sends.length,1);assert.ok(f.events.includes('needs_review'));}
});
test('disconnected mailbox cannot claim a job',async()=>{const {run}=await import('../api/portal-notifications.mjs'),f=fixture({disconnected:true});await assert.rejects(run(c,f.fetcher),/NOT_CONNECTED/);assert.deepEqual(f.events,[])});
test('grouped requests include every line, comments, PO, date and private attachment notice',async()=>{
 const {message}=await import('../api/portal-notifications.mjs'),m=message('portal',{id:'r',request_type:'order',customer_reference:'PO123',requested_delivery_date:'2027-01-31',customer_message:'Bel vooraf',product_lines:[{product_name:'Eerste',description:'Bronzen ring',quantity:2,unit:'sets',dimensions:'40 cm',material:'Albast',attachment_path:'private/model.skp'},{product_name:'Tweede',description:'Los leveren',quantity:10}]},{company_name:'Klant\nGeen header',contact_name:'Jan',email:'jan@example.test'});
 assert.match(m.subject,/bestelaanvraag/);assert.doesNotMatch(m.subject,/[\r\n]/);for(const t of ['Eerste','Tweede','Bronzen ring','PO123','2027-01-31','Bel vooraf','model.skp','40 cm','Albast'])assert.ok(m.text.includes(t),t);assert.ok(!m.text.includes('private/'));
});
test('checkout notification retains ordered line descriptions and order note',async()=>{
 const {message}=await import('../api/portal-notifications.mjs'),m=message('portal_order',{order_no:'WEB-1',notes:'Niet op vrijdag',product_lines:[{description:'Kraal groot',quantity:200,unit_price:59}]});assert.match(m.text,/Kraal groot/);assert.match(m.text,/Niet op vrijdag/);assert.match(m.text,/59.00/);
});
test('configuration is production only, DSN allowlisted and handler cannot accept arbitrary messages',async()=>{
 const {settings,default:handler}=await import('../api/portal-notifications.mjs');assert.throws(()=>settings({}),/NOT_CONFIGURED/);
 const env={PORTAL_MAIL_DSN:c.dsn,PORTAL_MAIL_KEY:c.key,PORTAL_NOTIFICATION_TOKEN:c.token,VERCEL_ENV:'preview'};assert.throws(()=>settings(env),/PRODUCTION_ONLY/);assert.throws(()=>settings({...env,VERCEL_ENV:'production',PORTAL_MAIL_DSN:'https://attacker.example'}),/INVALID_UNIPILE/);
 let status;const res={setHeader(){},status(s){status=s;return this},json(x){return x}};await handler({method:'POST',headers:{},body:{to:'attacker@example.test'}},res);assert.equal(status,401);
});
test('chat mail uses the verified recipient, question and answer and no other thread text',async()=>{
 const {runChat,chatMail}=await import('../api/portal-notifications.mjs');
 const job={id:'j',recipient:'user@example.org',language:'nl',number:'X-1',question:'Mijn <vraag>\nregel 2',answer:'Antwoord & details'};
 let count=0,sent=false,ack=false;
 const mock=async(url,o)=>{
  if(url.endsWith('/accounts'))return Response.json({items:[{id:'acct',type:'MAIL',name:'info@ralabaster.com',sources:[{status:'OK'}]}]});
  if(url.endsWith('/order_chat_mail')){
   const body=JSON.parse(o.body);
   if(body.p_job){assert.equal(body.p_result,'accepted');ack=true;return Response.json({ok:true})}
   return Response.json(count++?null:job);
  }
  assert.ok(url.endsWith('/emails'));assert.deepEqual(JSON.parse(o.body.get('to')),[{identifier:job.recipient}]);
  assert.equal(o.body.get('subject'),'Nieuw bericht bij order X-1');
  assert.match(o.body.get('body'),/Mijn &lt;vraag&gt;<br>regel 2/);assert.match(o.body.get('body'),/Antwoord &amp; details/);
  sent=true;return Response.json({provider_id:'mock'});
 };
 assert.deepEqual(await runChat(c,mock),{processed:1,accepted:1});
 assert.ok(sent&&ack);assert.doesNotMatch(chatMail({...job,question:null}).html,/Uw vraag/);
});
