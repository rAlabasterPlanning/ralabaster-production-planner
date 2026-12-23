const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('jsdom');
const code=fs.readFileSync(require.resolve('../assets/order-chat.js'),'utf8');
const wait=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,team,preview=false){
 const dom=new JSDOM((team?'':'<div id="portalApp"></div>')+'<button data-chat-inbox hidden></button>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://test.invalid/'});
 const w=dom.window;t.after(()=>w.close());
 const el=s=>w.document.querySelector(s),messages=[],sent=[],read=new Set(),ticks=[];
 const order={id:'portal-id',customer_id:'customer',order_no:'O-100',source_order_id:'staff-id'};
 const controls={offline:false,visible:true};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.setInterval=(fn,ms)=>ticks.push([fn,ms]);w.setTimeout=()=>{};
 const db={
  async rpc(){return {data:messages.length?[{...order,order_id:order.id,last_at:messages.at(-1).created_at,unread:messages.filter(m=>m.from_team!==team&&!read.has(m.id)).length}]:[]}},
  from(table){
   return {select(){return this},eq(){return this},order(){return this},
    contains:async()=>({data:controls.visible?[order]:[]}),maybeSingle:async()=>({data:controls.visible?order:null}),
    limit:async()=>({data:[...messages].reverse()}),
    async upsert(rows){rows.forEach(x=>read.add(x.message_id));return{}},
    async insert(row){sent.push(row);if(controls.offline)return {error:{code:'timeout'}};messages.push({...row,from_team:team,created_at:new Date().toISOString()});return{}}
   }
  }
 };
 w.state={orders:[{id:'staff-id',customerId:'customer',internalOrderNote:'privé'}]};
 w.RALAB_ADMIN_AUTH={client:db};w.RALAB_REQUEST_CLIENT=db;w.RALAB_PORTAL_PREVIEW=preview;
 w.eval(code);
 if(w.RALAB_CHAT)w.document.body.insertAdjacentHTML('beforeend',w.RALAB_CHAT.button(team?'staff-id':order.id));
 return {w,el,controls,read,messages,sent,tick:async()=>{ticks.find(x=>x[1]===30000)[0]();await wait()}};
}
for(const team of [true,false])test((team?'team':'customer')+' reads, replies and retries without losing the draft',async t=>{
 const f=fixture(t,team),{el}=f;
 f.messages.push({id:'msg',body:'<img src=x>\nhi',created_at:new Date().toISOString(),from_team:!team});
 await f.tick();assert.match(el('.oc-toast').textContent,/O-100/);
 el('[data-chat-order]').click();await wait();
 assert.ok(f.read.has('msg'));assert.equal(el('.oc-bubble img'),null);assert.match(el('.oc-bubble div').textContent,/<img/);
 assert.equal(el('.oc-toast').hidden,true);
 f.controls.offline=true;
 el('textarea').value='Test';el('[type=submit]').click();await wait();
 assert.equal(el('textarea').value,'Test');assert.ok(el('.oc-feedback').textContent);
 f.controls.offline=false;el('[type=submit]').click();await wait();
 assert.equal(f.sent[0].id,f.sent[1].id);assert.deepEqual(Object.keys(f.sent[1]).sort(),['body','customer_id','id','order_id',...(team?['reply_to']:[])]);
 if(team)assert.equal(f.sent[1].reply_to,'msg');assert.equal(f.sent[1].order_id,'portal-id');assert.equal(el('textarea').value,'');assert.equal(el('.mine div').textContent,'Test');
});
test('preview has no chat and an invisible order cannot be composed',async t=>{
 assert.equal(fixture(t,false,true).w.RALAB_CHAT,undefined);
 const f=fixture(t,true);f.controls.visible=false;f.el('[data-chat-order]').click();await wait();
 assert.equal(f.el('form').hidden,true);assert.equal(f.sent.length,0);
});
