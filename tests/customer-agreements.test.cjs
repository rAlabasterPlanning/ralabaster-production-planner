const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {fullApp}=require('./full-app-fixture.cjs');
const {JSDOM}=require(process.env.PLANNER_JSDOM_PATH||'jsdom');
const read=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
const terms={start:'2027-01-01',drawing:true,complete:true,confirm:true,deposit:50,inspection:7,payment:7,creditBlock:true,months:24,returns:true,batch:true,portal:true,notes:'<img src=x>'};
async function portal(t,setting=terms){
 const dom=new JSDOM(read('portal.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),{url:'https://planner.test/portal',runScripts:'dangerously'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document,ctx=dom.getInternalVMContext(),calls=[];
 const c={rpc:async(n,p)=>{if(n==='planner_customer_terms')return {data:{terms:setting,today:'2027-01-01'}};calls.push([n,p]);return {error:Error('test stop')}},from(){return {select(){return this},eq(){return this},limit(){return this},data:[]}}};
 w.alert=()=>{};w.scrollTo=()=>{};w.RALAB_CONFIG={online:{}};w.supabase={createClient:()=>c};
 for(const file of ['portal-terms','customer-request-lines'])vm.runInContext(read('assets/'+file+'.js'),ctx);
 vm.runInContext(read('assets/customer-portal.js').replace('boot();',`session={user:{id:'u'}};customer={customer_id:'c'};products=[{id:'one',name:'First',unit_price:5}];cart.set('one',2);window.demo={renderGroupedRequest,sendGroupedRequest,renderRequest,openCart,placeOrder};`),ctx);
 await w.RALAB_PORTAL_TERMS.load(c,{customer_id:'c'});return {w,d,calls};
}
test('incomplete requests remain possible per line, with a warning and a traceable drawing reference',async t=>{
 const {w,d,calls}=await portal(t);w.demo.renderGroupedRequest();
 d.querySelector('[data-add-request-line]').click();
 const form=d.querySelector('#productRequestForm'),rows=form.querySelectorAll('fieldset');
 assert.equal(rows.length,2);assert.equal(form.querySelector('img'),null);
 for(const row of rows){row.querySelector('[name=product_name]').value='Lamp';row.querySelector('[name=description]').value='Handmade';row.querySelector('[name=quantity]').value=2}
 const ref=rows[1].querySelector('[data-drawing-ref]');ref.value='T22';ref.dispatchEvent(new w.Event('input'));
 assert.match(rows[0].textContent,/Tekening ontbreekt/);assert.match(rows[1].textContent,/Tekeningreferentie/);
 await w.demo.sendGroupedRequest(form);const lines=calls[0][1].p_lines;
 assert.match(lines[0].description,/Tekening ontbreekt/);assert.match(lines[1].description,/T22/);
 w.demo.renderRequest('quote');assert.match(d.querySelector('#productRequestForm').textContent,/Tekening ontbreekt/);
});
test('catalog order carries the per-product warning to planner notes',async t=>{
 const {w,d,calls}=await portal(t);w.demo.openCart();await Promise.resolve();
 assert.match(d.querySelector('[data-spec-product]').textContent,/Tekening ontbreekt/);
 await w.demo.placeOrder(d.querySelector('[data-place-order]'));
 assert.match(calls[0][1].p_notes,/First · Tekening ontbreekt/);
});
test('customers without agreements retain the regular request',async t=>{
 const {w,d}=await portal(t,null);w.demo.renderGroupedRequest();assert.equal(d.querySelector('[data-specs]'),null);
});
test('planner opens agreement controls and sends a signed return count only after confirmation',async t=>{
 const f=await fullApp(t),w=f.w,d=w.document,calls=[];
 w.RALAB_ADMIN_AUTH={client:{rpc:async(n,p)=>{if(n!=="planner_customer_terms")return {data:null};calls.push(p);return {data:{terms,orderTerms:terms,production:'aanbetaling',shipping:'aanbetaling',crates:{out:3,back:1,balance:2,amount:40},history:[],revision:1}}}}};
 vm.runInContext("state.customers=[{id:'c',name:'NILA'}];state.orders=[{id:'oid',orderNo:'O',customerId:'c',customerName:'NILA',product:'Lamp',qty:1,active:true}];state.tasks=[];RALAB_PERFORMANCE.invalidate()",f.ctx);
 await w.RALAB_ERP.openOrder('oid');d.querySelector('#modalRoot [data-agree-order="oid"]').click();await f.wait(35);
 const form=d.querySelector('[data-action=crate]');assert.ok(form);assert.ok(d.querySelector('[data-action=checks]'));
 form.elements.direction.value=-1;form.elements.qty.value=2;form.elements.reference.value='R1';
 form.requestSubmit();await f.wait(35);
 assert.equal(calls.at(-1).p_values.qty,-2);assert.equal(calls.at(-1).p_action,'crate');assert.equal(calls.at(-1).p_order,'oid');
});
