const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {fullApp}=require('./full-app-fixture.cjs');
async function setup(t,open=false){
 const f=await fullApp(t),w=f.w,d=w.document,downloads=[],bookings=[],calls=[];
 const orders=['a','b'].map(id=>({id,orderNo:'O-'+id,customerName:'Client',customerId:'cust',product:'Lamp '+id,orderGroupId:'g',qty:5,completedQty:open?0:5,status:open?'confirmed':'completed',active:open,closed:!open,saleUnit:10}));
 vm.runInContext('state.orders='+JSON.stringify(orders)+';state.tasks=[];RALAB_PERFORMANCE.invalidate()',f.ctx);
 w.URL.createObjectURL=x=>{downloads.push(x);return 'blob:test'};w.HTMLAnchorElement.prototype.click=()=>{};
 const counts={crate:2,rim:3,pallet:1};
 const pack={counts,reference:'GP-DEMO',charges:Object.entries(counts).map(([kind,qty])=>({kind,qty,price:20,amount:20*qty,slip:'GP-DEMO'}))};
 w.RALAB_ADMIN_AUTH={client:{rpc:async(n,p)=>{
  calls.push([n,p]);
  if(n==='planner_customer_terms')return {data:{holds:{}}};
  if(n==='planner_packing_deposits'){
   if(p.p_counts)bookings.push(p);return {data:bookings.length?pack:{}};
  }
  if(n==='planner_invoice_prepare')return {data:{lines:[{id:'a',orderNo:'O-a',customer:'Client',product:'Lamp',qty:5,price:10,amount:50,deposits:pack.charges}],drafts:[]}};
  if(n==='planner_delivery_with_deposits'){
   const delivery={id:p.p_request_id,qty:p.p_qty,packing:{orderNo:'O-a-DL01'}};
   return {data:{order:{...orders[0],deliveries:[delivery],deliveredQty:p.p_qty},delivery,packaging:pack}};
  }
  return {data:{}};
 }}};
 const get=s=>d.querySelector('#modalRoot '+s);
 function fill(){for(const [k,v] of Object.entries(counts)){const i=get('[data-pkg="'+k+'"]');i.value=v;i.dispatchEvent(new w.Event('input',{bubbles:true}))}
 assert.match(get('[data-pack-total]').textContent,/120/)}
 return {f,w,d,calls,bookings,fill,get,downloads,counts};
}
test('group prints three types once and reuses the same reference for the draft',async t=>{
 const {w,f,get,fill,downloads,bookings}=await setup(t);
 w.RALAB_ORDER_CLOSEOUT.groupOpen('a',false);fill();
 get('#groupAction button[type=submit]:not([data-group-outlook])').click();await f.wait(50);
 assert.equal(bookings.length,1,JSON.stringify(f.errors));assert.equal(downloads[0].name,'Pakbon-GP-DEMO.pdf');
 const reader=new w.FileReader(),pdf=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsBinaryString(downloads[0])});
 assert.match(pdf,/2x Retourkrat.*3x Palletrand.*1x Europallet.*120/);
 get('[data-group-email]').value='customer@example.test';get('[data-group-outlook]').click();await f.wait(50);
 assert.equal(bookings.length,1);assert.equal(downloads[1].name,'Pakbon-GP-DEMO.eml');
 await w.RALAB_INVOICE_DRAFTS.open('a');
 assert.match(get('[data-bill-total]').textContent,/5 stuks.*120,00.*170,00/);
 assert.match(get('[data-billing-panel]').textContent,/Statiegeld · Palletrand/);
});
test('single packing form reopens with its stored containers and does not book on view',async t=>{
 const {w,get,fill,bookings,f}=await setup(t);
 await w.RALAB_COMPLETED_ORDER_ACTIONS.open('a');assert.equal(bookings.length,0);fill();
 const pack=await w.RALAB_PACKAGING.single(f.state().orders[0]);
 assert.equal(pack.packingDeposits.length,3);assert.equal(bookings.length,1);
 await w.RALAB_COMPLETED_ORDER_ACTIONS.open('a');await f.wait(30);
 assert.equal(get('[data-pkg=rim]').value,'3');assert.ok(get('[data-pkg=rim]').readOnly);assert.equal(bookings.length,1);
});
test('partial shipping passes quantities together with delivery',async t=>{
 const {w,f,get,fill,calls,counts,downloads:written}=await setup(t,true);
 w.RALAB_DELIVERIES.open('a',true,2);fill();
 assert.equal(await w.RALAB_DELIVERIES.submit(get('[data-delivery-form]')),true,JSON.stringify(f.errors));
 const req=calls.find(([n])=>n==='planner_delivery_with_deposits')[1];
 assert.deepEqual({...req.p_counts},counts);assert.equal(req.p_qty,2);
 assert.match(get('[data-delivery-status]').textContent,/120/);
 get('[data-delivery-pdf]').click();await f.wait(35);
 assert.equal(f.state().orders[0].deliveries[0].qty,2);
 const reader=new w.FileReader(),data=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsBinaryString(written[0])});
 assert.match(data,/3x Palletrand/);
});
