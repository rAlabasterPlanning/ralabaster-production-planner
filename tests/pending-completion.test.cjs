const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(initial={orders:[],tasks:[],quotes:[]}){
 const values=new Map(),source=fs.readFileSync(require.resolve('../assets/performance-v1.js'),'utf8').replace('  let tries=0;','  window.testApi={recoverPendingCompletions,archivePending,seedHashes,compactLocalState,loadNormalizedCloud,saveNormalizedCloud,setReady:()=>{normalizedReady=true}};\n  let tries=0;');
 const c=vm.createContext({window:{},state:structuredClone(initial),structuredClone,localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},KEY:'cache',WORKSPACE_ID:'ralabaster',setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},requestAnimationFrame:f=>f(),console,cloudUser:{id:'admin'},cloudStatus:'online',cloudLoading:false,renderOnlineBadge:()=>{},isExternalTask:()=>false,isDryTask:()=>false});
 vm.runInContext(source,c);return c;
}
test('completed quick order survives reload before sync, then persists order and task completion',async()=>{
 const original={id:'o_quick_test',orderNo:'SNEL-123',active:true,status:'confirmed',qty:5},task={id:'t1',orderId:original.id,status:'open',actual:0};
 const first=fixture({orders:[original],tasks:[task],quotes:[]});first.window.testApi.seedHashes();
 Object.assign(first.state.orders[0],{active:false,closed:true,status:'completed',completedAt:'2026-10-20T17:00:00Z',completedQty:5,orderCompletionUpdatedAt:'2026-10-20T17:00:00Z'});
 Object.assign(first.state.tasks[0],{status:'done',doneQty:5,actual:90,planSegments:[],taskProgressUpdatedAt:'2026-10-20T17:00:00Z'});
 const cached=JSON.parse(first.window.testApi.compactLocalState());assert.equal(cached.orders[0].status,'completed');assert.equal(cached.tasks[0].actual,90);
 const reloaded=fixture(cached);reloaded.localStorage.setItem('ralabaster_planner_pending_v1','pending');
 let serverOrder=structuredClone(original),serverTask=structuredClone(task),metadata={quotes:[]};const writes=[];
 reloaded.supabaseClient={from(table){let archived=false,deleted=false,payload;const q={select:()=>q,eq:(k,v)=>{if(k==='active'&&v===false)archived=true;if(k==='deleted')deleted=v;return q},order:()=>q,range:()=>Promise.resolve({data:table==='planner_orders_v2'?(deleted?[]:archived?(serverOrder.active?[]:[{order_id:serverOrder.id}]):(serverOrder.active?[{data:serverOrder}]:[])):serverOrder.active?[{data:serverTask}]:[],error:null}),maybeSingle:()=>Promise.resolve({data:{data:metadata,updated_at:'stamp'},error:null}),upsert:value=>{payload=value;writes.push(table);if(table==='planner_orders_v2')serverOrder=structuredClone(value[0].data);if(table==='planner_tasks_v2')serverTask=structuredClone(value[0].data);if(table==='planner_shared_state')metadata=value.data;return q},then:(resolve,reject)=>Promise.resolve({data:(Array.isArray(payload)?payload:[]).map(x=>({data:x.data})),error:null}).then(resolve,reject)};return q}};
 assert.equal(await reloaded.window.testApi.loadNormalizedCloud(),true);assert.equal(reloaded.state.orders[0].status,'completed');assert.equal(reloaded.state.tasks[0].doneQty,5);
 await reloaded.window.testApi.saveNormalizedCloud();assert.equal(serverOrder.active,false);assert.equal(serverOrder.closed,true);assert.equal(serverTask.status,'done');assert.equal(serverTask.actual,90);assert.ok(writes.includes('planner_orders_v2'));assert.ok(writes.includes('planner_tasks_v2'));assert.equal(reloaded.localStorage.getItem('ralabaster_planner_pending_v1'),undefined);
 const savedCache=JSON.parse(reloaded.window.testApi.compactLocalState());assert.equal(savedCache.orders.length,0);assert.equal(savedCache.tasks.length,0);
 await reloaded.window.testApi.loadNormalizedCloud();assert.equal(reloaded.state.orders.length,0);assert.equal(reloaded.state.tasks.length,0);
});
test('cache size fallback preserves pending completion and quantities',()=>{
 const c=fixture({orders:[{id:'active',active:true,note:'x'.repeat(3900000)},{id:'closed',active:true}],tasks:[{id:'t',orderId:'closed',status:'open'}]});c.window.testApi.seedHashes();Object.assign(c.state.orders[1],{active:false,status:'completed',completedQty:12});Object.assign(c.state.tasks[0],{status:'done',doneQty:12});
 const cache=JSON.parse(c.window.testApi.compactLocalState());assert.deepEqual(cache.orders.map(o=>o.id),['closed']);assert.equal(cache.tasks[0].doneQty,12);
});
test('duplicate reconciliation cannot reopen or remove a completed order',()=>{
 const source=fs.readFileSync(require.resolve('../assets/quick-order-calculation-v1.js'),'utf8');
 for(const completedSide of ['quick','created']){
  const quick={id:'quick',orderNo:'SNEL-42',needsCalculation:true,active:true},created={id:'created',orderNo:'SNEL-42',needsCalculation:false,active:true,status:'confirmed'};
  Object.assign(completedSide==='quick'?quick:created,{active:false,closed:true,status:'completed',completedAt:'2026-10-20'});
  const state={orders:[quick,created],tasks:[]},before=structuredClone(state);let saves=0;
  const c=vm.createContext({state,window:{RALAB_CALC:{}},document:{addEventListener:()=>{},querySelector:()=>null,body:{}},setTimeout:()=>1,MutationObserver:class{observe(){}},save:()=>saves++,console});c.window.addEventListener=()=>{};
  vm.runInContext(source,c);assert.equal(c.window.RALAB_QUICK_CALC.reconcile(),false);assert.deepEqual(state,before);assert.equal(saves,0);
 }
});
test('mobile refresh watches normalized order and task timestamps',()=>{
 const source=fs.readFileSync(require.resolve('../assets/performance-v1.js'),'utf8');
 assert.match(source,/planner_orders_v2'\)\.select\('updated_at'\).*order\('updated_at'.*limit\(1\)/s);
 assert.match(source,/planner_tasks_v2'\)\.select\('updated_at'\).*order\('updated_at'.*limit\(1\)/s);
 assert.match(source,/nextOperational===cloudOperationalStamp/);
 assert.match(source,/select\('order_id,updated_at'\).*eq\('active',false\)/s);
});

test('ordinary order edits do not rebuild unchanged central metadata',async()=>{
 const c=fixture({orders:[{id:'o',qty:5,active:true,status:'confirmed',projectCartNumber:'18'}],tasks:[],quotes:[],customers:[{id:'customer',name:'NILA'}],normalizedVersion:2});c.window.testApi.seedHashes();c.window.testApi.setReady();c.state.orders[0].projectCartNumber='24';
 const metadata={customers:[{id:'customer',name:'NILA'}],quotes:[],orders:[],tasks:[],normalizedVersion:2};let metadataWrites=0,orderWrites=0;
 c.supabaseClient={from(table){let payload;const q={select(){return q},eq(){return q},upsert(value){payload=value;if(table==='planner_shared_state')metadataWrites++;if(table==='planner_orders_v2')orderWrites++;return q},maybeSingle:async()=>({data:{data:metadata,updated_at:'stamp'}}),then(resolve,reject){return Promise.resolve({data:(payload||[]).map(x=>({data:x.data}))}).then(resolve,reject)}};return q}};
 await c.window.testApi.saveNormalizedCloud();assert.equal(orderWrites,1);assert.equal(metadataWrites,0);assert.equal(c.window.__RALAB_LAST_SYNC_ERROR,undefined);assert.equal(c.state.orders[0].projectCartNumber,'24');
});

test('recover a pending closure with an unchanged revision only if no newer work or backorder exists',()=>{
 const api=fixture().window.testApi,rev='2026-11-01T10:00:00Z',stamp='2026-12-01T10:00:00Z';
 const order={id:'a',active:true,qty:3,orderCompletionUpdatedAt:rev},task={id:'b',orderId:'a',status:'open',taskProgressUpdatedAt:rev};
 for(const [changes,progress,ok] of [[{},rev,true],[{deliveredQty:1},rev,false],[{reopenedAt:stamp},rev,false],[{},'2026-12-02T00:00:00Z',false]]){
   const local={orders:[{...order,closed:true,active:false,status:'completed',completedAt:stamp,completedQty:3}],tasks:[{...task,status:'done',doneQty:3}]};
   api.recoverPendingCompletions(local,{orders:[{...order,...changes}],tasks:[{...task,taskProgressUpdatedAt:progress}]});
   assert.equal(local.orders[0].orderCompletionUpdatedAt,ok?stamp:rev);
   assert.equal(local.tasks[0].taskProgressUpdatedAt,ok?stamp:rev);
 }
});
test('failed archive keeps the original recovery data',async()=>{
 const c=fixture(),key='ralabaster_sync_recovery_v1';
 c.localStorage.setItem(key,'[1]');
 c.window.indexedDB={open(){const req={result:{close(){},transaction(){const tx={objectStore:()=>({add(){queueMicrotask(()=>tx.onabort())}})};return tx}}};queueMicrotask(()=>req.onsuccess());return req}};
 await assert.rejects(c.window.testApi.archivePending(c.state),/herstelkopie/);
 assert.equal(c.localStorage.getItem(key),'[1]');
});
