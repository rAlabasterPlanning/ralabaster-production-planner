const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {fullApp}=require('./full-app-fixture.cjs');
test('confirmed production order shows complete escaped customer note in its dialog',async t=>{
 const f=await fullApp(t);
 const note='Graag apart verpakken.\nTweede regel <img src=x onerror=alert(1)>';
 vm.runInContext(`state.orders=[{id:'note-order',orderNo:'NOTE',customerName:'Klant',product:'Albast',qty:10,active:true,status:'confirmed',source:'customer_portal',note:${JSON.stringify(note)}}];state.tasks=[];RALAB_PERFORMANCE.invalidate()`,f.ctx);
 await f.w.RALAB_ERP.openOrder('note-order');
 const section=f.w.document.querySelector('#modalRoot [data-order-notes]');
 assert.ok(section);assert.equal(section.textContent,'Klantopmerking / bestelnotitie'+note);assert.equal(section.querySelector('img'),null);assert.equal(section.style.whiteSpace,'pre-wrap');
});

test('legacy accepted order displays original quotation description, customer fallback and missing route action',async t=>{
 const f=await fullApp(t),w=f.w;
 vm.runInContext(`state.customers.push({id:'note-customer',name:'NILA'});state.orders=[{id:'legacy-note',orderNo:'AAN-legacy',customerId:'note-customer',product:'Bakker',qty:2,active:true,status:'confirmed',project:'Ring 60 en 80 cm\\nBronzen afdekplaat',costing:{project:'Ring 60 en 80 cm\\nBronzen afdekplaat',quoteNote:'Volgens klanttekening'}}];state.tasks=[];RALAB_PERFORMANCE.invalidate()`,f.ctx);
 await w.RALAB_ERP.openOrder('legacy-note');const root=w.document.getElementById('modalRoot');assert.match(root.textContent,/NILA/);assert.match(root.querySelector('[data-order-notes]').textContent,/Ring 60 en 80 cm\nBronzen afdekplaat/);assert.match(root.textContent,/Volgens klanttekening/);assert.ok(root.querySelector('[data-order-route-missing] [data-order-to-calc="legacy-note"]'));
 w.RALAB_ERP.renderOrderOverview();assert.match(w.document.getElementById('view-orderoverview').textContent,/Bronzen afdekplaat/);
});

test('internal remarks persist separately, stay on the original order and can be cleared',async t=>{
 const f=await fullApp(t),w=f.w;
 const orders=vm.runInContext(`state.orders=[{id:'one',orderNo:'TEST',qty:26,customerName:'Client',product:'Pendant',active:true,status:'confirmed',note:'PO 103242',deliveredQty:2}];state.tasks=[];RALAB_PERFORMANCE.invalidate();state.orders`,f.ctx);
 const el=sel=>w.document.querySelector('#modalRoot '+sel),field=()=>el('[data-order-internal-note]');
 const open=()=>w.RALAB_ERP.openOrder('one');
 await open();
 assert.equal(field().value,'');
 const text='Apart houden\n</textarea><img src=x>';
 field().value=text;
 el('[data-order-save-close]').click();
 assert.equal(orders[0].internalOrderNote,text);
 await open();
 assert.equal(field().value,text);
 assert.equal(el('img'),null);
 assert.equal(el('[data-order-notes]').textContent,'OrderopmerkingPO 103242');
 field().value='Alleen origineel';
 field().dispatchEvent(new w.Event('change',{bubbles:true}));
 el('[data-copy-order]').click();
 el('[data-copy-deadline]').value='2027-01-20';
 el('[data-copy-confirm]').click();
 assert.equal(orders.length,2);
 assert.equal(orders[1].internalOrderNote,undefined);
 await open();
 assert.equal(field().value,'Alleen origineel');
 field().value='';
 el('[data-order-save-close]').click();
 assert.equal(orders[0].internalOrderNote,undefined);
 assert.equal(orders[0].note,'PO 103242');assert.equal(orders[0].deliveredQty,2);
});
