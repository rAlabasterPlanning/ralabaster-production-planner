// Private attachment signing bridge. The worker's scoped token is checked in Postgres.
const base=Deno.env.get('SUPABASE_URL')!;
const publicKey=Deno.env.get('SUPABASE_ANON_KEY')||Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')||'{}'))[0] as string;
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}'))[0] as string;
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return new Response('Method not allowed',{status:405});
 try{
  const {p_id}=await req.json();
  const p_token=(req.headers.get('authorization')||'').replace(/^Bearer /,'');
  if(!/^[a-f0-9]{64}$/.test(p_token)||!/^[-a-f0-9]{36}$/.test(p_id||''))return new Response('Unauthorized',{status:401});
  const auth=await fetch(base+'/rest/v1/rpc/portal_notification_attachments',{method:'POST',headers:{apikey:publicKey,'content-type':'application/json'},body:JSON.stringify({p_token,p_id}),signal:AbortSignal.timeout(15000)});
  if(!auth.ok)return new Response('Unauthorized',{status:403});
  const files=await auth.json(),result=[];
  for(const f of files){
   if(!['portal-files','product-documents'].includes(f.bucket)||typeof f.path!=='string'||f.path.split('/').some((x:string)=>x==='..'||x==='.'))throw Error('Invalid attachment path');
   const signed=await fetch(base+'/storage/v1/object/sign/'+f.bucket+'/'+f.path.split('/').map(encodeURIComponent).join('/'),{method:'POST',headers:{apikey:secret,authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify({expiresIn:300}),signal:AbortSignal.timeout(15000)});
   if(!signed.ok)throw Error('Attachment not available');
   const data=await signed.json();
   result.push({name:f.name,url:base+'/storage/v1'+data.signedURL});
  }
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Attachment preparation failed'},{status:502,headers:{'Cache-Control':'no-store'}});}
});
