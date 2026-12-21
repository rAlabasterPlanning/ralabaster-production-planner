const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),{JSDOM}=require('jsdom');
function setup(t){
 const w=new JSDOM('<section id="view-calculation"></section><section id="view-workplacequeue"></section>',{runScripts:'outside-only',pretendToBeVisual:true}).window;
 t.after(()=>w.close());
 const o={id:'a',orderNo:'123',qty:52,product:'Shelby',active:true,project:'Project X',customerRef:'001',customerName:'Client',saleUnit:60.31};
 w.state={orders:[o],tasks:[{id:'one',orderId:'a',seq:1,name:'Test',machine:'Test',status:'open',date:'2027-01-01',planSegments:[{minutes:40}]}],customers:[],workplaces:[],productTemplates:[]};
 w.openOrder=()=>{};w.RALAB_CALC={};w.alert=()=>{};w.save=()=>{w.saved=JSON.stringify(w.state)};
 w.setTimeout=f=>f();
 for(const file of ['order-calculation-bridge-v1','workplace-queue'])w.eval(fs.readFileSync(require.resolve('../assets/'+file+'.js'),'utf8'));
 w.RALAB_ORDER_CALC.open('a');
 return w;
}
test('reference-only edit keeps scheduling and project, reopens and appears on the card',t=>{
 const w=setup(t),get=id=>w.document.getElementById(id);
 assert.equal(get('ocReference').value,'001');
 const expected=structuredClone(w.state),value='0007 & "B"';
 Object.assign(expected.orders[0],{customerReference:value,customerRef:value,reference:value});
 get('ocReference').value=' '+value+' ';
 w.document.querySelector('[data-oc-save]').click();
 assert.deepEqual(JSON.parse(w.saved),expected);
 w.state=JSON.parse(w.saved);w.RALAB_ORDER_CALC.open('a');
 assert.equal(get('ocReference').value,value);
 w.RALAB_WORKPLACE_QUEUE.render();
 assert.equal(w.document.querySelector('.queue-reference strong').textContent,value);
 get('ocReference').value='';w.RALAB_ORDER_CALC.save();
 assert.equal(get('ocReference').value,'');
 assert.equal(w.state.orders[0].project,'Project X');
});
test('combined edit saves both project and reference when planning',t=>{
 const w=setup(t);let planned;
 w.RALAB_ORDER_CONTROLS={planAndCheck:id=>planned=id};
 w.document.getElementById('ocReference').value='PO-8';
 w.document.getElementById('ocProject').value='Y';
 w.RALAB_ORDER_CALC.save(false,true);
 const o=JSON.parse(w.saved).orders[0];
 assert.equal(o.project,'Y');assert.equal(o.customerReference,'PO-8');assert.equal(planned,'a');
});
