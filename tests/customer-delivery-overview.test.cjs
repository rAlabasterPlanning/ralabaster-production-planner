const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('customer overview and print show actual delivered, open quantity and outstanding value',()=>{
 const root={innerHTML:''}; let printed='';
 const orders=[
  {orderNo:'Kraal',qty:220,deliveredQty:123,totalSale:9900},
  {orderNo:'Trente',qty:325,deliveredQty:50,totalSale:14625},
  {orderNo:'Overdelivery',qty:10,deliveredQty:12,totalSale:100},
  {orderNo:'New',qty:40,totalSale:200},
  {orderNo:'Legacy',qty:10,active:false,status:'completed',totalSale:200},
  {orderNo:'Corrected',qty:15,deliveries:[{qty:99,voidedAt:'2026-12-30'},{qty:4}],totalSale:150}
 ].map((o,i)=>({id:String(i),active:true,customerId:'z',product:'Stone',...o}));
 const c=vm.createContext({window:{open:()=>({document:{write:html=>printed=html,close(){}}})},state:{orders,tasks:[],customers:[{id:'z',name:'Ztahl'}]},document:{getElementById:()=>root,addEventListener(){},createElement:()=>({}),head:{appendChild(){}}},setTimeout:()=>1,requestAnimationFrame(){}});
 vm.runInContext(fs.readFileSync(require.resolve('../assets/erp.js'),'utf8'),c);
 c.window.RALAB_ERP.openCustomer('z'); c.window.RALAB_ERP.printCustomerOrders('z');
 const rows=html=>Array.from(html.matchAll(/<tr>(.*?)<\/tr>/gs),m=>Array.from(m[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs),n=>n[1].replace(/<[^>]+>/g,'')));
 const a=rows(root.innerHTML),b=rows(printed);
 assert.deepEqual(a,b);
 for(const [name,delivered,remaining,value] of [['Kraal','123','97',4365],['Trente','50','275',12375],['Overdelivery','12','0',0],['New','0','40',200],['Corrected','4','11',110],['Legacy','—','—',null]]){
  const row=a.find(x=>x[0]===name);
  assert.equal(row.length,9);assert.equal(row[3],delivered);assert.equal(row[4],remaining);
  assert.equal(row[8],value===null?'—':new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(value));
 }
 for(const html of [root.innerHTML,printed])for(const header of ['Besteld','Geleverd','Openstaand','Openstaande waarde'])assert.ok(html.includes('>'+header+'</th>'));
});
