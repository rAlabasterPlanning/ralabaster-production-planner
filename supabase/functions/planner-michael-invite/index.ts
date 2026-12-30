import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2";
const origin="https://ralabasterplanner.vercel.app", recipient="invoice@ralabaster.com", owner="info@ralabaster.com";
const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Alleen POST."},405);
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!token)return json({error:"Aanmelding vereist."},401);
 const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 try{
  const {data:{user},error:authError}=await admin.auth.getUser(token);
  if(authError||!user||user.email?.toLowerCase()!==owner)return json({error:"Alleen Ralph kan deze uitnodiging versturen."},403);
  const {data:allowed,error:checkError}=await admin.from("portal_admins").select("user_id").eq("user_id",user.id).maybeSingle();
  if(checkError||!allowed)return json({error:"Geen beheerdersrechten."},403);
  const body=await req.json();if(body.email!==recipient||body.confirm!==true)return json({error:"Expliciete bevestiging voor het vaste e-mailadres vereist."},400);
  let account=null;
  for(let page=1;page<=10;page++){const {data,error}=await admin.auth.admin.listUsers({page,perPage:100});if(error)throw error;account=data.users.find(u=>u.email?.toLowerCase()===recipient)||null;if(account||data.users.length<100)break;}
  if(account){
   const {data:member,error}=await admin.from("portal_customer_users").select("user_id").eq("user_id",account.id).maybeSingle();if(error)throw error;if(member)return json({error:"Dit adres is gekoppeld aan een klantaccount. Controleer het eerst."},409);
   const {data:staff,error:staffError}=await admin.from("portal_admins").select("user_id").eq("user_id",account.id).maybeSingle();if(staffError)throw staffError;if(staff)return json({ok:true,email:recipient,already_active:true,invited:false});
   return json({error:"Er bestaat al een account zonder plannerrechten. Controleer dit via Supabase voordat je toegang verleent."},409);
  }
  const manual=body.mode==="manual";
  const temporaryPassword=manual?Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join("")+"!aA9":undefined;
  const {data,error}=manual?await admin.auth.admin.createUser({email:recipient,password:temporaryPassword,email_confirm:true,user_metadata:{contact_name:"Michael"}}):await admin.auth.admin.inviteUserByEmail(recipient,{redirectTo:origin+"/?mode=planner-password",data:{contact_name:"Michael"}});
  if(error||!data.user)throw error||Error("Uitnodiging niet gemaakt.");
  const {error:grantError}=await admin.rpc("finalize_michael_invite",{p_user_id:data.user.id,p_actor_id:user.id});
  if(grantError)return json({error:"Uitnodiging is verstuurd, maar plannerrechten konden niet worden toegekend. Controle via Supabase nodig."},500);
  return json({ok:true,email:recipient,invited:!manual,manual,temporary_password:temporaryPassword,audit_recorded:true});
 }catch(e){return json({error:e instanceof Error?e.message:"Uitnodiging mislukt."},400);}
});