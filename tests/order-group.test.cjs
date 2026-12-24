const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {fullApp}=require('./full-app-fixture.cjs');
async function setup(t){
 const f=await fullApp(t);
 vm.runInContext(`[6,4,4,4,3,7].forEach((qty,i)=>{
 state.orders.push({id:'group'+i,customerName:'Ztahl',customerId:i===5?'other':'zt',orderGroupId:i===4?'other':'g',orderNo:'20261224-1-0'+(i+1),qty,product:'Kraal '+i,active:true,saleUnit:20,deadline:'2027-01-01'});
 state.tasks.push({orderId:'group'+i,id:'gt'+i,name:'Test',estimate:10,status:'open',actual:5})})`,f.ctx);
 f.w.RALAB_PERFORMANCE.invalidate();f.w.RALAB_ERP.show('orderoverview');await f.wait(60);
 return f;
}
test('four linked lines close together after review and open a single slip',async t=>{
 const f=await setup(t),d=f.w.document;
 d.querySelector('[data-group-finish="group3"]').click();
 assert.match(d.querySelector('[data-group-total]').textContent,/4 van 4 producten · 18 stuks/);
 const submit=d.querySelector('#groupAction [type=submit]');
 submit.click();assert.equal(f.state().orders.find(x=>x.id==='group0').active,true);
 d.querySelector('#groupAction input[required][type=checkbox]').click();
 d.querySelector('[data-closeout-actual]').value=12;submit.click();
 assert.equal(f.state().orders.filter(x=>x.id.startsWith('group')&&x.closed).length,4,JSON.stringify(f.errors).slice(-400));
 assert.equal(f.state().tasks.find(x=>x.id==='gt0').actual,12);
 assert.match(d.querySelector('#groupAction').textContent,/Pakbon downloaden/);
 assert.equal(d.querySelectorAll('[data-amount]').length,4);
});
test('partial shipment history, selection and PDF do not change orders',async t=>{
 const f=await setup(t),w=f.w,d=w.document;
 vm.runInContext("Object.assign(state.orders.find(x=>x.id==='group0'),{deliveredQty:2,deliveries:[{qty:2}]})",f.ctx);
 d.querySelector('[data-group-slip="group0"]').click();
 d.querySelector('[data-pick]').click();
 assert.match(d.querySelector('[data-group-total]').textContent,/12 stuks/);
 const lines=f.state().orders.filter(x=>/^group[0-3]$/.test(x.id)).map(order=>({order,amount:4}));
 const file=w.RALAB_ORDER_CLOSEOUT.groupFile(lines),reader=new w.FileReader();
 const pdf=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsBinaryString(file)});
 assert.match(pdf,/Deellevering 1: 2x/);assert.match(pdf,/Deze levering: 16 stuks/);
 assert.match(pdf,/20261224-1-04/);assert.doesNotMatch(pdf,/20261224-1-05/);
 assert.equal(f.state().orders.find(x=>x.id==='group0').deliveredQty,2);
});
test('copy resets delivery history and recalculates only per-unit time',async t=>{
 const f=await fullApp(t),w=f.w,d=w.document;
 vm.runInContext(`state.orders=[{id:'src',orderNo:'52700264-01',orderGroupId:'old',sourceQuoteNo:'old',product:'Kraal',customerName:'Kreon',qty:100,saleUnit:28.5,active:true,status:'confirmed',deliveredQty:81,completedQty:81,backorderQty:19,billableQty:81,billableRevenue:2308.5,deliveries:[{qty:81}],costing:{qty:100,ops:[{name:'Mori',mode:'unit'},{name:'Instellen',mode:'batch'}]}}];state.tasks=[{id:'m',name:'Mori',orderId:'src',seq:1,estimate:500},{id:'b',name:'Instellen',orderId:'src',seq:2,estimate:30}];RALAB_PERFORMANCE.invalidate()`,f.ctx);
 await w.RALAB_ERP.openOrder('src');
 d.querySelector('[data-copy-order]').click();
 d.querySelector('[data-copy-qty]').value=134;
 d.querySelector('[data-copy-deadline]').value='2027-01-20';
 d.querySelector('[data-copy-confirm]').click();
 const [src,o]=f.state().orders;
 assert.equal(src.deliveries[0].qty,81);assert.equal(src.qty,100);
 assert.deepEqual([o.qty,o.costing.qty,o.completedQty,o.deliveredQty,o.backorderQty,o.billableQty,o.billableRevenue,o.totalSale,o.deliveries.length],[134,134,0,0,134,0,0,3819,0]);
 assert.notEqual(o.orderGroupId,src.orderGroupId);assert.ok(!o.sourceQuoteNo);
 assert.deepEqual(Array.from(f.state().tasks.filter(x=>x.orderId===o.id),x=>x.estimate),[670,30]);
});
test('archived group opens from one completed record and downloads a single Outlook draft with selected items',async t=>{
 const f=await setup(t),w=f.w,d=w.document;
 const orders=f.state().orders.filter(o=>/^group[0-3]$/.test(o.id)).map(o=>({...o,closed:true,status:'completed',active:false}));
 vm.runInContext('state.orders=['+JSON.stringify(orders[0])+'];RALAB_PERFORMANCE.invalidate()',f.ctx);
 w.RALAB_ADMIN_AUTH={client:{from(){return {select(){return this},eq(){return this},data:orders.map(data=>({data}))}}}};
 const downloads=[];w.URL.createObjectURL=file=>{downloads.push(file);return 'blob:test'};w.HTMLAnchorElement.prototype.click=()=>{};
 await w.RALAB_COMPLETED_ORDER_ACTIONS.open('group0');await f.wait(40);
 d.querySelector('[data-archived-group] button').click();
 assert.match(d.querySelector('[data-group-total]').textContent,/18 stuks/);
 const button=d.querySelector('[data-group-outlook]'),input=d.querySelector('[data-group-email]');
 input.value='invalid';button.click();assert.equal(downloads.length,0);
 input.value='shipping@example.test';d.querySelector('[data-pick]').click();button.click();await f.wait(25);
 assert.equal(downloads.length,1);assert.equal(downloads[0].type,'message/rfc822');
 const reader=new w.FileReader(),mail=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsText(downloads[0])});
 assert.match(mail,/X-Unsent: 1\r\nTo: shipping@example.test/);
 assert.equal(mail.match(/Content-Disposition: attachment/g).length,1);
 const parts=mail.split('Content-Transfer-Encoding: base64\r\n\r\n').slice(1).map(s=>Buffer.from(s.split('\r\n--')[0],'base64').toString('latin1'));
 for(const part of parts){assert.match(part,/12 stuks/);assert.match(part,/20261224-1-04/);assert.doesNotMatch(part,/20261224-1-01/)}
 assert.equal(f.state().orders.length,1);
});
