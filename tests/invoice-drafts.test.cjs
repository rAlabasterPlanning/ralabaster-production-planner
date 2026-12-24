const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {fullApp}=require('./full-app-fixture.cjs');
async function setup(t){
 const f=await fullApp(t),w=f.w,d=w.document;
 const lines=[6,4,4,4].map((qty,i)=>({id:'i'+i,orderNo:'20261224-1-0'+(i+1),product:'Kraal <img src=x>',customer:'Ztahl',qty,price:10.1,amount:qty*10.1,reason:null}));
 const orders=lines.map(l=>({...l,customerName:l.customer,customerId:'z',orderGroupId:'g',active:false,completedQty:l.qty,status:'completed',closed:true}));
 vm.runInContext('state.orders='+JSON.stringify(orders)+';RALAB_PERFORMANCE.invalidate()',f.ctx);
 const calls=[];let drafts=[];
 w.RALAB_ADMIN_AUTH={client:{rpc:async(name,p)=>{
  assert.equal(name,'planner_invoice_prepare');calls.push(p);
  if(p.p_action==='reserve'){drafts=[{id:'123456789',created:new Date().toISOString(),lines:p.p_lines}];return {data:{id:drafts[0].id}}}
  if(p.p_action==='cancel'){drafts=[];return {data:{cancelled:p.p_cancel}}}
  return {data:{lines:lines.map(l=>({...l,reason:drafts.some(d=>d.lines.some(x=>x.id===l.id))?'Gereserveerd':l.reason})),drafts}};
 }}};
 return {f,w,d,calls,lines,get:q=>d.querySelector('#modalRoot '+q)};
}
test('completed group reviews invoicing without sending, preserves selection and releases a whole draft',async t=>{
 const {w,d,f,get,calls}=await setup(t);
 w.RALAB_ORDER_CLOSEOUT.groupOpen('i0',false);
 get('[data-pick]').click();get('[data-group-invoice]').click();await f.wait(30);
 assert.match(get('[data-bill-total]').textContent,/12 stuks.*121,20/);
 assert.equal(get('[data-billing-panel] img'),null);
 const save=get('[data-bill-save]');assert.ok(save.disabled);
 get('[data-bill-check]').click();save.click();save.click();await f.wait(40);
 assert.equal(calls.filter(p=>p.p_action==='reserve').length,1);assert.equal(calls[1].p_lines.length,3);
 assert.equal(d.querySelectorAll('[data-bill-line]:disabled').length,3);
 get('[data-bill-cancel]').click();await f.wait(35);
 assert.equal(d.querySelectorAll('[data-bill-line]:disabled').length,0);
 assert.ok(f.state().orders.every(o=>!o.invoiceSent));
});
test('completed action opens central review, requires recheck and blocks repeat after a failed save',async t=>{
 const {w,f,get,lines}=await setup(t);
 lines[1].reason='Factuur al verstuurd';
 await w.RALAB_COMPLETED_ORDER_ACTIONS.open('i0');get('[data-prepare-invoice]').click();await f.wait(25);
 assert.match(get('[data-billing-panel]').textContent,/Factuur al verstuurd/);
 get('[data-bill-check]').click();get('[data-bill-line]').click();assert.ok(get('[data-bill-save]').disabled);
 w.RALAB_ADMIN_AUTH.client.rpc=async()=>({error:{message:'Selectie gewijzigd'}});
 get('[data-bill-check]').click();get('[data-bill-save]').click();await f.wait(25);
 assert.match(get('[data-bill-status]').textContent,/Selectie gewijzigd/);assert.ok(get('[data-bill-save]').disabled);
 assert.ok(!get('[data-bill-refresh]').disabled);
});
