// Run with @electric-sql/pglite 0.3.15 in an isolated test directory.
// Usage: node tests/invoice-drafts-db.cjs supabase/migrations/20261224065500_planner_invoice_drafts.sql
const {PGlite}=require('@electric-sql/pglite'),fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
const db=new PGlite();
await db.exec(`create role authenticated;create role anon;create schema auth;
create function auth.uid() returns uuid language sql as $$select '11111111-1111-1111-1111-111111111111'::uuid$$;
create function public.portal_is_admin() returns boolean language sql as $$select current_setting('test.admin',true)='on'$$;
create table public.planner_orders_v2(order_id text,order_no text,workspace_id text,deleted boolean,data jsonb);`);
await db.exec(fs.readFileSync(process.argv[2],'utf8'));
async function add(id,extra={}){
 const data={id,orderNo:id,qty:4,completedQty:4,product:'Product '+id,customerName:'Test',customerId:'c',orderGroupId:'g',status:'completed',saleUnit:5.25,...extra};
 await db.query("insert into public.planner_orders_v2 values ($1,$1,'ralabaster',false,$2)",[id,data]);
}
await add('a');await add('b',{qty:6,completedQty:6});await add('c',{customerId:'other'});await add('d',{invoiceSent:true});
const delivery=(n,q)=>({id:n,qty:q,unitPrice:10.1,packing:{originalOrderNo:'e',orderNo:'e-'+n}});
await add('e',{status:'confirmed',deliveredQty:3,deliveries:[delivery('1',2),{...delivery('2',1),voidedAt:'y'},delivery('3',1)]});
await add('f',{status:'confirmed',completedQty:0});await add('h',{deliveredQty:1,deliveries:[delivery('4',1)]});
const rpc=async(action='preview',lines=[],id=null)=>(await db.query("select public.planner_invoice_prepare('a',$1,$2::jsonb,$3) as result",[action,JSON.stringify(lines),id])).rows[0].result;
await db.exec('set role anon');await assert.rejects(rpc(),/permission denied/);
await db.exec('set role authenticated');await assert.rejects(rpc(),/plannerbeheerders/);
await db.exec("set test.admin='on'");
await assert.rejects(db.query('select * from planner_billing.draft_lines'),/permission denied/);
const {lines}=await rpc();assert.deepEqual(lines.map(x=>x.id),['a','b','d','e','e','f','h']);
assert.deepEqual(lines.filter(x=>!x.reason).map(x=>x.amount),[21,31.5,20.2,10.1]);
await assert.rejects(rpc('reserve',[lines[0],{...lines[1],price:0}]),/gewijzigd/);
assert.equal((await rpc()).drafts.length,0);
const {id}=await rpc('reserve',[lines[0],lines[3]]);
await assert.rejects(rpc('reserve',[lines[0]]),/gewijzigd/);
const res=await rpc();assert.equal(res.drafts[0].lines.length,2);assert.equal(res.lines[4].reason,null);
await rpc('reserve',[lines[4]]);await rpc('cancel',[],id);assert.equal((await rpc()).drafts.length,1);
await rpc('reserve',[lines[0]]);
await assert.rejects(rpc('reserve',[lines[2]]),/gewijzigd/);
await assert.rejects(rpc('reserve',[lines[5]]),/gewijzigd/);
await assert.rejects(rpc('reserve',[lines[6]]),/gewijzigd/);
console.log('PASS access, reservations, cancellation, customer isolation, voids, partial shipments, price tampering, duplicate prevention, rollback');
await db.close();
})().catch(e=>{console.error(e.message,e.where,e.position,e.stack?.slice(0,350));process.exitCode=1});
