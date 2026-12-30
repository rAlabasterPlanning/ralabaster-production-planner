// rAlabaster hoofdplanner login-gate
(()=>{
const CFG=window.RALAB_CONFIG?.online||{};
const STATE_KEY='ralabaster_planner_v1';
const AUTH_EMAIL_KEY='ralabaster_admin_email';
const inviteMode=new URLSearchParams(location.search).get('mode')==='planner-password'||['invite','recovery'].includes(new URLSearchParams(location.hash.slice(1)).get('type'));

function style(){
 const s=document.createElement('style');
 s.id='ralab-auth-style';
 s.textContent=`
  html.ralab-auth-pending body>header,html.ralab-auth-pending body>main,html.ralab-auth-pending body>#printArea,html.ralab-auth-pending body>#modalRoot{visibility:hidden!important}
  #ralabAuthGate{position:fixed;inset:0;z-index:999999;background:#f5f3ee;display:flex;align-items:center;justify-content:center;padding:24px;font-family:Arial,sans-serif}
  #ralabAuthGate .auth-card{width:min(430px,100%);background:#fff;border:1px solid #ddd7cc;border-radius:16px;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,.12)}
  #ralabAuthGate h1{margin:0 0 6px;font-size:24px}#ralabAuthGate p{margin:0 0 20px;color:#666;line-height:1.45}
  #ralabAuthGate label{display:block;font-weight:700;margin:12px 0 6px}#ralabAuthGate input{box-sizing:border-box;width:100%;padding:12px;border:1px solid #ccc;border-radius:9px;font-size:16px}
  #ralabAuthGate button{width:100%;margin-top:18px;padding:12px;border:0;border-radius:9px;background:#1f332f;color:white;font-weight:800;font-size:15px;cursor:pointer}
  #ralabAuthGate button:disabled{opacity:.55;cursor:wait}#ralabAuthError{min-height:20px;margin-top:12px;color:#a52222;font-weight:700;font-size:13px}
  #ralabAdminLogout{margin-left:8px;white-space:nowrap}
 `;
 document.head.appendChild(s);
}

function gateHtml(){
 const saved=localStorage.getItem(AUTH_EMAIL_KEY)||'';
 const gate=document.createElement('div');gate.id='ralabAuthGate';
 gate.innerHTML=`<div class="auth-card"><h1>rAlabaster Planner</h1><p>Log in om de hoofdplanner, klanten, calculaties en commerciële gegevens te openen.</p><form id="ralabAuthForm"><label>E-mail</label><input id="ralabAuthEmail" type="email" autocomplete="username" required value="${saved.replace(/[&<>"']/g,'')}"/><label>Wachtwoord</label><input id="ralabAuthPassword" type="password" autocomplete="current-password" required/><button id="ralabAuthSubmit" type="submit">Inloggen</button><div id="ralabAuthError"></div></form></div>`;
 document.body.appendChild(gate);
 return gate;
}

function showMichaelPassword(client){
 document.getElementById('ralabAuthGate')?.remove();
 const gate=document.createElement('div');gate.id='ralabAuthGate';gate.innerHTML='<div class="auth-card"><h1>Welkom Michael</h1><p>Kies je eigen wachtwoord voor de rAlabaster Planner. Gebruik minimaal 12 tekens.</p><form id="michaelPasswordForm"><label for="michaelPassword">Nieuw wachtwoord</label><input id="michaelPassword" type="password" minlength="12" autocomplete="new-password" required><label for="michaelPasswordConfirm">Herhaal wachtwoord</label><input id="michaelPasswordConfirm" type="password" minlength="12" autocomplete="new-password" required><button type="submit">Wachtwoord instellen</button><div id="ralabAuthError" role="status"></div></form></div>';document.body.appendChild(gate);
 gate.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();const p=gate.querySelector('#michaelPassword').value,c=gate.querySelector('#michaelPasswordConfirm').value,err=gate.querySelector('#ralabAuthError'),btn=gate.querySelector('button');if(p!==c){err.textContent='Wachtwoorden komen niet overeen.';return;}btn.disabled=true;err.textContent='';try{const {error}=await client.auth.updateUser({password:p});if(error)throw error;location.replace('/bedrijfsontwikkeling');}catch(e){err.textContent=e.message||'Wachtwoord kon niet worden ingesteld.';btn.disabled=false;}});
}
function reveal(user){
 window.RALAB_ADMIN_AUTH.mailSenderName=({'invoice@ralabaster.com':'Michael','info@ralabaster.com':'Ralph'})[String(user?.email||'').trim().toLowerCase()]||'';
 // Michael lands on his week projects; the explicit planner link bypasses the landing redirect.
 if(String(user?.email||'').toLowerCase()==='invoice@ralabaster.com' && ['/', '/index', '/index.html'].includes(location.pathname) && new URLSearchParams(location.search).get('planner')!=='1'){location.replace('/bedrijfsontwikkeling');return;}
 document.documentElement.classList.remove('ralab-auth-pending');
 document.getElementById('ralabAuthGate')?.remove();
 addLogout();
}

async function requirePlannerAdmin(client,user){
 const {data,error}=await client.from('portal_admins').select('user_id').eq('user_id',user.id).maybeSingle();
 if(error)throw error;
 if(data?.user_id)return true;
 const {data:member}=await client.from('portal_customer_users').select('user_id').eq('user_id',user.id).eq('active',true).maybeSingle();
 if(member?.user_id){
  await client.auth.signOut();
  const e=new Error('U was ingelogd als klant. Log hieronder in met uw planneraccount.');e.code='CUSTOMER_SESSION';throw e;
 }
 throw new Error('Dit account heeft geen toegang tot de hoofdplanner.');
}

function addLogout(){
 if(document.getElementById('ralabAdminLogout'))return;
 const header=document.querySelector('header');if(!header)return;
 const b=document.createElement('button');b.id='ralabAdminLogout';b.className='btn small';b.textContent='Uitloggen';
 b.addEventListener('click',async()=>{
  if(!confirm('Uitloggen uit de hoofdplanner?'))return;
  try{await window.RALAB_ADMIN_AUTH?.client?.auth.signOut()}catch(e){console.error(e)}
  localStorage.removeItem(STATE_KEY);
  location.reload();
 });
 header.appendChild(b);
}

async function boot(){
 document.documentElement.classList.add('ralab-auth-pending');style();
 if(!CFG.supabaseUrl||!CFG.supabasePublishableKey||!window.supabase){
  const g=gateHtml();g.querySelector('#ralabAuthError').textContent='Login kan niet worden gestart: Supabase-configuratie ontbreekt.';return;
 }
 const client=window.supabase.createClient(CFG.supabaseUrl,CFG.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'ralabaster-planner-auth-v1'}});
 window.RALAB_ADMIN_AUTH={client,mailSenderName:'',mailSignature(fallback='rAlabaster'){return this.mailSenderName?this.mailSenderName+'\n'+'rAlabaster':fallback;}};
 let bootMessage='';
 try{
  const {data,error}=await client.auth.getSession();
  if(error)throw error;
  if(data?.session?.user){if(await requirePlannerAdmin(client,data.session.user)){if(inviteMode&&String(data.session.user.email||'').toLowerCase()==='invoice@ralabaster.com'){showMichaelPassword(client);return;}reveal(data.session.user);return}return}
 }catch(e){console.error(e);bootMessage=e?.code==='CUSTOMER_SESSION'?e.message:''}
 const gate=gateHtml(),form=gate.querySelector('#ralabAuthForm'),err=gate.querySelector('#ralabAuthError'),btn=gate.querySelector('#ralabAuthSubmit');
 if(bootMessage)err.textContent=bootMessage;
 form.addEventListener('submit',async e=>{
  e.preventDefault();err.textContent='';btn.disabled=true;btn.textContent='Bezig met inloggen…';
  const email=gate.querySelector('#ralabAuthEmail').value.trim(),password=gate.querySelector('#ralabAuthPassword').value;
  try{
   const {data,error}=await client.auth.signInWithPassword({email,password});
   if(error)throw error;
   if(!data?.session)throw new Error('Geen geldige sessie ontvangen.');
   if(!await requirePlannerAdmin(client,data.session.user))return;
   localStorage.setItem(AUTH_EMAIL_KEY,email);
   location.reload();
  }catch(e){err.textContent=e?.code==='CUSTOMER_SESSION'?e.message:'Inloggen mislukt. Controleer e-mailadres en wachtwoord.';btn.disabled=false;btn.textContent='Inloggen'}
 });
}
boot();
})();
