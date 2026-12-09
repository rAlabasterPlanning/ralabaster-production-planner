const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const guard={code:'23514',message:'Active order tasks cannot be hidden by a partial local snapshot.'};
function fixture(parents,firstError=guard){
 const writes=[];let reads=0;
 const client={from(table){return {
  select(){assert.equal(table,'planner_orders_v2');return this},eq(){return this},
  in:async()=>{reads++;return {data:parents}},
  upsert(rows){assert.equal(table,'planner_tasks_v2');writes.push(structuredClone(rows));return {
   select:async()=>writes.length===1?{error:firstError}:{data:rows.map(r=>({data:r.data}))}
  }}
 }}};
 const source=fs.readFileSync(require.resolve('../assets/performance-v1.js'),'utf8').replace('  let tries=0;','  window.testApi={upsertChunks};\n  let tries=0;');
 const c=vm.createContext({window:{},state:{orders:[],tasks:[]},structuredClone,WORKSPACE_ID:'ralabaster',supabaseClient:client,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:f=>f(),console});vm.runInContext(source,c);
 return {api:c.window.testApi,writes,get reads(){return reads}};
}
test('rejected 41-task snapshot reconciles parent visibility and preserves pending production edits',async()=>{
 const rows=Array.from({length:41},(_,i)=>({task_id:'t'+i,order_id:i===0?'backorder':'other',order_active:i!==0,deleted:false,data:{id:'t'+i,doneQty:7,actual:43,seq:6,stageCorrection:{at:'2026-12-09'},note:'iPad edit'}}));
 const before=structuredClone(rows);const f=fixture([{order_id:'backorder',active:true,deleted:false},{order_id:'other',active:true,deleted:false}]);
 const result=await f.api.upsertChunks('planner_tasks_v2',rows,true);
 assert.equal(result.length,41);assert.equal(f.writes.length,2);assert.equal(f.reads,1);assert.equal(f.writes[1][0].order_active,true);
 for(let i=0;i<41;i++)assert.deepEqual(f.writes[1][i].data,before[i].data);
});
test('archived parents stay archived, explicit task deletions remain explicit and missing parents are not guessed',async()=>{
 const f=fixture([{order_id:'active',active:true,deleted:false},{order_id:'archived',active:false,deleted:false}]);
 const rows=[{task_id:'a',order_id:'active',order_active:false,data:{}},{task_id:'b',order_id:'archived',order_active:false,data:{}},{task_id:'c',order_id:'active',deleted:true,order_active:false,data:{deletedAt:'stamp'}},{task_id:'d',order_id:'missing',order_active:false,data:{}}];
 await f.api.upsertChunks('planner_tasks_v2',rows,true);assert.deepEqual(f.writes[1].map(r=>r.order_active),[true,false,false,false]);assert.equal(f.writes[1][2].deleted,true);
});
test('unrelated errors and unchanged visibility are not retried blindly',async()=>{
 const rows=[{task_id:'t',order_id:'o',order_active:false,data:{}}];
 const a=fixture([],{code:'23514',message:'Another safety guard'});await assert.rejects(a.api.upsertChunks('planner_tasks_v2',rows,true),/Another safety guard/);assert.equal(a.writes.length,1);assert.equal(a.reads,0);
 const b=fixture([{order_id:'o',active:false,deleted:false}]);await assert.rejects(b.api.upsertChunks('planner_tasks_v2',rows,true),/partial local snapshot/);assert.equal(b.writes.length,1);
});
