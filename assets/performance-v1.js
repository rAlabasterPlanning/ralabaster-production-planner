// rAlabaster scalable performance/data layer.
// UI reads indexed/lightweight data. Cloud sync is background-only and never blocks navigation.
(()=>{
  const VERSION='20261020-mobile-authoritative-refresh-v4';
  const PENDING_KEY='ralabaster_planner_pending_v1';
  const PAGE_SIZE=1000;
  const BACKLOG_ORDER_LIMIT=120;
  const DIFF_CHUNK=500;
  let installed=false,indexesValid=false,normalizedReady=false,normalizedInitBusy=false;
  let taskIndex=new Map(),orderIndex=new Map(),dateEmpIndex=new Map(),uniqueMachines=[];
  let analysisCache=new Map(),lastOrderHashes=new Map(),lastTaskHashes=new Map(),lastOrderSnapshots=new Map(),lastTaskSnapshots=new Map();
  let pendingViewFrame=0,cloudStamp='',cloudOperationalStamp='',exactMode=false,localPersistTimer=0;
  let syncInFlight=false,syncQueued=false,cloudDirty=false;
  let cloudQuotes=[];
  let cloudMetadata={};
  const OPERATIONAL_KEYS=new Set(['orders','tasks','quotes','quoteWriteBaseline','metadataWriteBaseline','pendingRecordDeletions','normalizedVersion']);

  // JSONB reorders object keys. Compare content, not serialization order.
  const hash=x=>JSON.stringify(x,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
  const metadataOnly=x=>Object.fromEntries(Object.entries(x||{}).filter(([key])=>!OPERATIONAL_KEYS.has(key)));
  const contentHash=x=>hash(Object.fromEntries(Object.entries(x||{}).filter(([key])=>!['quoteWriteBaseline','metadataWriteBaseline','normalizedVersion'].includes(key))));
  const yieldUI=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));

  function buildIndexes(){
    taskIndex=new Map();orderIndex=new Map();dateEmpIndex=new Map();const machines=new Set();
    const orders=Array.isArray(state?.orders)?state.orders:[],tasks=Array.isArray(state?.tasks)?state.tasks:[];
    for(const o of orders)orderIndex.set(o.id,o);
    for(const t of tasks){
      if(!taskIndex.has(t.orderId))taskIndex.set(t.orderId,[]);
      taskIndex.get(t.orderId).push(t);if(t.machine)machines.add(t.machine);
      if(t.status==='done'||isExternalTask(t)||isDryTask(t))continue;
      const segs=Array.isArray(t.planSegments)&&t.planSegments.length?t.planSegments:(t.date&&t.employee?[{date:t.date,employee:t.employee,start:t.start||'',minutes:Number(t.estimate)||0}]:[]);
      for(const seg of segs){const k=(seg.date||'')+'|'+(seg.employee||'');if(!dateEmpIndex.has(k))dateEmpIndex.set(k,[]);dateEmpIndex.get(k).push({task:t,seg})}
    }
    for(const arr of taskIndex.values())arr.sort((a,b)=>(Number(a.seq)||0)-(Number(b.seq)||0));
    for(const arr of dateEmpIndex.values())arr.sort((a,b)=>(a.seg.start||'99:99').localeCompare(b.seg.start||'99:99')||(Number(a.task.seq)||0)-(Number(b.task.seq)||0));
    uniqueMachines=[...machines].sort();indexesValid=true;
  }
  function ensureIndexes(){if(!indexesValid)buildIndexes()}
  function invalidate(){indexesValid=false;analysisCache.clear()}
  function getOrder(id){ensureIndexes();return orderIndex.get(id)||null}
  function getOrderTasks(id){ensureIndexes();return taskIndex.get(id)||[]}
  function activeOrders(){return (state.orders||[]).filter(o=>!o.deleted&&o.active!==false&&o.status!=='completed'&&!o.isGeneralWork&&!o.isManualTasks)}

  function lightweightAnalysis(o){
    const ts=getOrderTasks(o?.id),today=isoDate(new Date());let rem=0,unp=0,last='';
    for(const t of ts){
      if(t.status==='done'||isExternalTask(t)||isDryTask(t))continue;
      rem+=Number(t.estimate)||0;if(!hasPlanning(t))unp+=Number(t.estimate)||0;
      for(const s of taskSegments(t)){if((s.date||'')>last)last=s.date||''}
      if(!t.planSegments?.length&&(t.date||'')>last)last=t.date||'';
    }
    let status='ok',label='Haalbaar';
    if(!o?.deadline){status='risk';label='Geen deadline'}
    else if(last&&last>o.deadline){status='bad';label='Niet haalbaar'}
    else if(workdaysBetween(today,o.deadline)<=3){status='risk';label='Deze week plannen'}
    return {status,label,remaining:rem,unplanned:unp,finish:last,finishOT:last,slackDays:o?.deadline&&last?workdaysBetween(last,o.deadline):null,_light:true};
  }

  function compactLocalState(){
    // Keep unsaved completions until their background cloud write is acknowledged.
    // Removing them immediately lets a reload restore the old active server copy.
    const pendingOrderIds=new Set((state.orders||[]).filter(o=>lastOrderHashes.get(o.id)!==hash(o)).map(o=>o.id));
    const pendingTaskIds=new Set((state.tasks||[]).filter(t=>lastTaskHashes.get(t.id)!==hash(t)).map(t=>t.id));
    const ids=new Set((state.orders||[]).filter(o=>pendingOrderIds.has(o.id)||(!o.deleted&&o.active!==false&&o.status!=='completed')).map(o=>o.id));
    const compact={...state,orders:(state.orders||[]).filter(o=>ids.has(o.id)),tasks:(state.tasks||[]).filter(t=>ids.has(t.orderId)||pendingTaskIds.has(t.id)||t.orderId==='__workshop_general__'),normalizedVersion:2};
    // Recovery history is stored separately and must not crowd out pending edits.
    delete compact.syncRecoveryRecords;
    try{let txt=JSON.stringify(compact);if(txt.length>3800000){compact.orders=compact.orders.filter(o=>pendingOrderIds.has(o.id));compact.tasks=compact.tasks.filter(t=>pendingOrderIds.has(t.orderId)||pendingTaskIds.has(t.id));txt=JSON.stringify(compact)}return txt}catch(_){return null}
  }
  function scheduleLocalPersist(){
    clearTimeout(localPersistTimer);
    localPersistTimer=setTimeout(()=>{const txt=compactLocalState();if(txt)try{localStorage.setItem(KEY,txt)}catch(_){}},50);
  }
  async function fetchPaged(makeQuery){const out=[];let from=0;while(true){const {data,error}=await makeQuery(from,from+PAGE_SIZE-1);if(error)throw error;const rows=data||[];out.push(...rows);if(rows.length<PAGE_SIZE)break;from+=PAGE_SIZE;if(from>200000)break;await yieldUI()}return out}
  function seedHashes(source=state){lastOrderHashes=new Map((source.orders||[]).map(o=>[o.id,hash(o)]));lastTaskHashes=new Map((source.tasks||[]).map(t=>[t.id,hash(t)]));lastOrderSnapshots=new Map((source.orders||[]).map(o=>[o.id,structuredClone(o)]));lastTaskSnapshots=new Map((source.tasks||[]).map(t=>[t.id,structuredClone(t)]))}

  let retryAfter=0,failures=0;
  // Commit a full device snapshot before reconciling with the server.
  // IndexedDB has a separate quota from the synchronous edit cache.
  async function archivePending(local){
    if(!window.indexedDB)return false;
    const legacy=localStorage.getItem('ralabaster_sync_recovery_v1');
    const db=await new Promise((resolve,reject)=>{
      const req=window.indexedDB.open('ralabaster_recovery',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('snapshots',{autoIncrement:true});
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
    try{
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('snapshots','readwrite');
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error||new Error('Lokale herstelkopie mislukt'));
        tx.objectStore('snapshots').add({at:new Date().toISOString(),workspace:WORKSPACE_ID,local,legacy});
      });
      if(legacy&&localStorage.getItem('ralabaster_sync_recovery_v1')===legacy)localStorage.removeItem('ralabaster_sync_recovery_v1');
      return true;
    }finally{db.close()}
  }
  const archivedDevices=new WeakSet();
  function recoverPendingCompletions(local,remote){
    const orders=new Map(remote.orders.map(o=>[o.id,o])),tasks=new Map(remote.tasks.map(t=>[t.id,t]));
    for(const order of local.orders){
      const server=orders.get(order.id),stamp=order.completedAt;
      if(!server||server.active===false||order.active!==false||order.status!=='completed'||!order.closed||
         !Number.isFinite(Date.parse(stamp))||order.orderCompletionUpdatedAt!==server.orderCompletionUpdatedAt||
         !(Date.parse(stamp)>Math.max(Date.parse(server.orderCompletionUpdatedAt)||0,Date.parse(server.reopenedAt)||0))||
         order.qty!==server.qty||!(Number(order.completedQty)>=Number(server.qty))||server.pendingBackorderCloseout||
         (server.deliveredQty>0&&server.deliveredQty<server.qty))continue;
      const rows=local.tasks.filter(t=>t.orderId===order.id);
      if(!rows.length||rows.some(t=>t.status!=='done'||String(tasks.get(t.id)?.taskProgressUpdatedAt||'')>stamp)||
         remote.tasks.some(t=>t.orderId===order.id&&!rows.some(r=>r.id===t.id)))continue;
      order.orderCompletionUpdatedAt=stamp;
      for(const row of rows)if(tasks.has(row.id)&&row.taskProgressUpdatedAt===tasks.get(row.id).taskProgressUpdatedAt){
        const original=tasks.get(row.id);
        Object.assign(row,original,{status:'done',doneQty:row.doneQty,completedAt:row.completedAt||original.completedAt,taskProgressUpdatedAt:stamp});
      }
    }
  }
  async function loadNormalizedCloud(silent=false){
    if(!supabaseClient||!cloudUser||normalizedInitBusy)return false;normalizedInitBusy=true;
    try{
      const metaReq=supabaseClient.from('planner_shared_state').select('data,updated_at').eq('workspace_id',WORKSPACE_ID).maybeSingle();
      const orderReq=fetchPaged((a,b)=>supabaseClient.from('planner_orders_v2').select('data,updated_at').eq('workspace_id',WORKSPACE_ID).eq('deleted',false).eq('active',true).order('deadline',{ascending:true,nullsFirst:false}).range(a,b));
      const taskReq=fetchPaged((a,b)=>supabaseClient.from('planner_tasks_v2').select('data,updated_at').eq('workspace_id',WORKSPACE_ID).eq('deleted',false).eq('order_active',true).range(a,b));
      const archiveReq=fetchPaged((a,b)=>supabaseClient.from('planner_orders_v2').select('order_id,updated_at').eq('workspace_id',WORKSPACE_ID).eq('active',false).eq('deleted',false).range(a,b));
      const deletedReq=fetchPaged((a,b)=>supabaseClient.from('planner_orders_v2').select('order_id,data,deleted,updated_at').eq('workspace_id',WORKSPACE_ID).eq('deleted',true).range(a,b));
      const [metaRes,orderRows,taskRows,archivedRows,deletedRows]=await Promise.all([metaReq,orderReq,taskReq,archiveReq,deletedReq]);
      const archivedIds=new Set(archivedRows.map(r=>r.order_id).filter(Boolean));if(metaRes.error)throw metaRes.error;
      const meta=metaRes.data?.data||{};
      const incomingQuotes=Array.isArray(meta.quotes)?meta.quotes:[];
      const remoteState={...state,...meta,orders:orderRows.map(r=>r.data),tasks:taskRows.map(r=>r.data)};
      const pending=localStorage.getItem(PENDING_KEY);
      if(pending||cloudDirty){
        // A compact/local cache is never an authoritative list of deletions.
        const deletedTasks=await fetchPaged((a,b)=>supabaseClient.from('planner_tasks_v2').select('task_id,deleted').eq('workspace_id',WORKSPACE_ID).eq('deleted',true).range(a,b));
        const removed=new Set(deletedTasks.filter(t=>t.deleted).map(t=>t.task_id));
        const local=structuredClone(state);
        if(await archivePending(local)){
          if(hash(local)!==hash(state))throw new Error('Lokale wijzigingen tijdens herstel, opnieuw proberen');
          archivedDevices.add(local);
        }
        local.orders=local.orders.filter(o=>!archivedIds.has(o.id));
        local.tasks=local.tasks.filter(t=>!archivedIds.has(t.orderId)&&!removed.has(t.id));
        preserveDeletedOrderConflicts(local,deletedRows);
        // Keep complete pending device versions before reconciling an old cache.
        const remoteOrders=new Map(remoteState.orders.map(o=>[o.id,o])),remoteTasks=new Map(remoteState.tasks.map(t=>[t.id,t]));
        const recovery=[];for(const [kind,rows,remote,baseline] of [['orders',local.orders,remoteOrders,lastOrderSnapshots],['tasks',local.tasks,remoteTasks,lastTaskSnapshots]])for(const row of rows){const server=remote.get(row.id);if(!baseline.has(row.id)&&server&&hash(server)!==hash(row))recovery.push({id:'pending-device:'+kind+':'+row.id+':'+Date.now(),at:new Date().toISOString(),reason:'pending_device_version_before_merge',kind,recordId:row.id,localRecord:structuredClone(row),serverRecord:structuredClone(server)});}
        persistSyncRecovery(local,recovery);
        if(!normalizedReady&&pending)recoverPendingCompletions(local,remoteState);
        const mergedOrders=mergeOperationalRows(remoteState.orders,local.orders,lastOrderSnapshots,[[DEADLINE_FIELDS,'deadlineUpdatedAt'],[ORDER_COMPLETION_FIELDS,'orderCompletionUpdatedAt'],[['projectCartNumber'],'projectCartUpdatedAt']]);
        const mergedTasks=mergeOperationalRows(remoteState.tasks,local.tasks,lastTaskSnapshots,[[TASK_PROGRESS_FIELDS,'taskProgressUpdatedAt']]);
        const mergedQuotes=normalizedReady?mergeQuoteChanges(incomingQuotes,local.quotes||[],cloudQuotes):mergeStartupQuotes(incomingQuotes,local);
        seedHashes(remoteState);
        state={...remoteState,...mergeMetadata(meta,local,cloudMetadata,!normalizedReady),orders:mergedOrders,tasks:mergedTasks,pendingRecordDeletions:local.pendingRecordDeletions,quotes:mergedQuotes};
        cloudDirty=true;
      }else{
        state=remoteState;seedHashes();
      }
      cloudQuotes=structuredClone(incomingQuotes);
      cloudMetadata=structuredClone(metadataOnly(meta));
      if(!Array.isArray(state.deletedTasks))state.deletedTasks=[];if(!Array.isArray(state.history))state.history=[];
      cloudStamp=metaRes.data?.updated_at||cloudStamp;retryAfter=failures=0;cloudOperationalStamp=[...orderRows,...taskRows,...archivedRows,...deletedRows].reduce((latest,row)=>String(row?.updated_at||'')>latest?String(row.updated_at):latest,'');normalizedReady=true;invalidate();scheduleLocalPersist();
      cloudStatus='online';renderOnlineBadge();
      if(pending||cloudDirty)setTimeout(saveNormalizedCloud,0);
      // Notify lightweight metadata views without running a full planner render.
      window.dispatchEvent?.(new CustomEvent('ralabaster:state-loaded'));
      return true;
    }catch(e){retryAfter=Date.now()+Math.min(60000,2000*2**failures++);window.__RALAB_LAST_SYNC_ERROR=String(e?.message||e);console.warn('Genormaliseerde plannerdata laden mislukt; lokale planner blijft actief.',e);cloudStatus='error';renderOnlineBadge();return false}
    finally{normalizedInitBusy=false}
  }

  // Only explicit, confirmed actions can create a deletion record.
  function markDeleted(kind,id){
    const rows=kind==='orders'?state.orders:state.tasks,record=rows?.find(x=>x.id===id);
    if(!record)return;
    const queue=state.pendingRecordDeletions ||= {orders:[],tasks:[]};
    queue[kind]=[...(queue[kind]||[]).filter(x=>x.id!==id),{...structuredClone(record),deleted:true,deletedAt:new Date().toISOString()}];
    if(kind==='orders')for(const t of state.tasks||[])if(t.orderId===id)markDeleted('tasks',t.id);
  }
  function cancelDeletion(kind,id){
    if(state.pendingRecordDeletions?.[kind])state.pendingRecordDeletions[kind]=state.pendingRecordDeletions[kind].filter(x=>x.id!==id);
  }
  function preserveMissing(source,baseline,kind){
    const ids=new Set((source[kind]||[]).map(x=>x.id));
    const deleted=new Set((source.pendingRecordDeletions?.[kind]||[]).map(x=>x.id));
    for(const [id,record] of baseline)if(!ids.has(id)&&!deleted.has(id))source[kind].push(structuredClone(record));
  }
  function mergeRows(remote,local){
    return [...new Map([...(remote||[]),...(local||[])].map(x=>[x.id,x])).values()];
  }
  function preserveDeletedOrderConflicts(local,deletedRows){
    const tombstones=new Map((deletedRows||[]).filter(r=>r.deleted===true).map(r=>[r.order_id,r.data]));
    const affected=new Set([...(local.orders||[]).filter(o=>tombstones.has(o.id)).map(o=>o.id),...(local.tasks||[]).filter(t=>tombstones.has(t.orderId)).map(t=>t.orderId)]);
    if(!affected.size)return;
    const stamp=new Date().toISOString(),records=[...affected].map((id,i)=>({
      id:`deleted-order-conflict:${id}:${stamp}:${i}`,at:stamp,reason:'server_order_already_deleted',orderId:id,
      localOrder:structuredClone((local.orders||[]).find(o=>o.id===id)||null),
      localTasks:structuredClone((local.tasks||[]).filter(t=>t.orderId===id)),
      serverOrder:structuredClone(tombstones.get(id))
    }));
    // Persist the complete local versions BEFORE removing their stale active
    // copies. If storage is full, abort loading rather than lose pending work.
    persistSyncRecovery(local,records);
    local.orders=(local.orders||[]).filter(o=>!affected.has(o.id));
    local.tasks=(local.tasks||[]).filter(t=>!affected.has(t.orderId));
  }
  function persistSyncRecovery(local,records){
    if(!records.length||archivedDevices.has(local))return;
    const key='ralabaster_sync_recovery_v1',prior=JSON.parse(localStorage.getItem(key)||'[]');
    localStorage.setItem(key,JSON.stringify([...prior,...records]));
    local.syncRecoveryRecords=[...(local.syncRecoveryRecords||[]),...records];
  }
  function mergeStartupQuotes(remote,local){
    const result=new Map(remote.map(q=>[q.id,q])),records=[],stamp=new Date().toISOString();
    const revision=q=>Math.max(0,...['updatedAt','quoteDraftAt'].map(k=>Date.parse(q[k]||'')||0));
    for(const q of local.quotes||[]){
      const server=result.get(q.id);
      if(!server){result.set(q.id,q);continue}
      if(hash(server)===hash(q))continue;
      // Without a read baseline, a different cached quote is not evidence of a
      // fresh edit. Retain both versions instead of overwriting newer prices.
      records.push({id:`quote-cache-conflict:${q.id}:${stamp}`,at:stamp,reason:'startup_quote_conflict',localQuote:structuredClone(q),serverQuote:structuredClone(server)});
      if(revision(q)>revision(server))result.set(q.id,q);
    }
    persistSyncRecovery(local,records);
    return [...result.values()];
  }
  function mergeOperationalRows(remote,local,baseline,groups){
    const byId=new Map(remote.map(r=>[r.id,r]));
    for(const row of local){const server=byId.get(row.id);if(!server){byId.set(row.id,row);continue}const before=baseline.get(row.id),merged={...server};
      // Only actual edits since the read baseline may override current cloud fields.
      // An existing row from an old cache is not a fresh edit to price, product or notes.
      if(before)for(const k of new Set([...Object.keys(before),...Object.keys(row)])){const localChanged=hash(row[k]??null)!==hash(before[k]??null),serverChanged=hash(server[k]??null)!==hash(before[k]??null);if(localChanged&&!serverChanged){if(Object.prototype.hasOwnProperty.call(row,k))merged[k]=structuredClone(row[k]);else delete merged[k]}}
      for(const [fields,revision] of groups){const serverChanged=!before||fields.some(k=>hash(server[k]??null)!==hash(before[k]??null));const localChanged=!before||fields.some(k=>hash(row[k]??null)!==hash(before[k]??null));
        const winner=serverChanged?(!localChanged||String(row[revision]||'')<=String(server[revision]||'')?server:row):localChanged?row:server;
        for(const k of [...fields,revision]){if(Object.prototype.hasOwnProperty.call(winner,k))merged[k]=structuredClone(winner[k]);else delete merged[k]}
      }byId.set(row.id,merged);
    }return [...byId.values()];
  }
  function identifiedRows(list){return Array.isArray(list)&&list.every(x=>x&&typeof x==='object'&&x.id)}
  function mergeMetadata(remote,local,baseline={},initial=false){
    const result=Object.fromEntries(Object.entries(remote).filter(([key])=>!OPERATIONAL_KEYS.has(key)));
    for(const [key,value] of Object.entries(local)){
      if(OPERATIONAL_KEYS.has(key))continue;
      if(initial&&Object.hasOwn(remote,key)&&!Array.isArray(value))continue;
      const server=remote[key],before=baseline[key];
      if(Array.isArray(server)&&Array.isArray(value)){
        if(identifiedRows(server)&&identifiedRows(value)&&identifiedRows(before||[]))result[key]=initial?mergeRows(server,value):mergeQuoteChanges(server,value,before||[]);
        else if(initial)result[key]=[...new Map([...server,...value].map(x=>[hash(x),x])).values()];
        else if(hash(value)!==hash(before))result[key]=value;
      }else if(initial||hash(value)!==hash(before))result[key]=value;
    }
    return result;
  }
  function mergeQuoteChanges(remote,local,baseline){
    const result=new Map(remote.map(q=>[q.id,q])),before=new Map(baseline.map(q=>[q.id,q])),current=new Map(local.map(q=>[q.id,q]));
    // Only apply local changes since the last cloud read. An unchanged stale
    // list must not remove quotations created or edited in another browser.
    for(const q of local)if(!before.has(q.id)||hash(q)!==hash(before.get(q.id)))result.set(q.id,q);
    for(const id of before.keys())if(!current.has(id))result.delete(id);
    return [...result.values()];
  }
  const DEADLINE_FIELDS=['communicatedDeadline','deadline','maximumReadyDate','internalTargetDate','planningCheckedAt','weekPlanningUpdatedAt'];
  const ORDER_COMPLETION_FIELDS=['status','active','closed','completedAt','completedQty','postCalculationCheckedAt','startWeightKg','endUnitWeightKg','endTotalWeightKg','yieldPct','deliveryNote'];
  const TASK_PROGRESS_FIELDS=['stageCorrection','status','actual','doneQty','consumption','note','completedAt','completedAtDT','date','start','employee','planSegments','planningWeek','planningWeekEarly','lockedPlanning','planningOrigin'];
  function stampRecordChanges(records,baseline,fields,revision,now){
    for(const record of records||[]){const before=baseline.get(record.id);if(!before){if(fields.some(k=>record[k]!==undefined))record[revision]=record[revision]||now;continue}if(fields.some(k=>hash(record[k]??null)!==hash(before[k]??null))&&String(record[revision]||'')===String(before[revision]||''))record[revision]=now}
  }
  function stampDeadlineChanges(source,baseline,now=new Date().toISOString()){
    for(const o of source.orders||[]){
      const before=baseline.get(o.id);
      if(!before){if(DEADLINE_FIELDS.some(k=>o[k]))o.deadlineUpdatedAt=o.deadlineUpdatedAt||now;continue}
      if(DEADLINE_FIELDS.some(k=>hash(o[k]??null)!==hash(before[k]??null))){o.deadlineWriteBase=String(before.deadlineUpdatedAt||'');if(String(o.deadlineUpdatedAt||'')===String(before.deadlineUpdatedAt||''))o.deadlineUpdatedAt=now;}
    }
    stampRecordChanges(source.orders,baseline,ORDER_COMPLETION_FIELDS,'orderCompletionUpdatedAt',now);
  }
  function stampTaskProgressChanges(source,baseline,now=new Date().toISOString()){
    stampRecordChanges(source.tasks,baseline,TASK_PROGRESS_FIELDS,'taskProgressUpdatedAt',now);
  }
  function acceptSavedDeadlines(savedRows,snapshot){
    const snapById=new Map((snapshot.orders||[]).map((o,i)=>[o.id,i])),liveById=new Map((state.orders||[]).map(o=>[o.id,o]));
    for(const row of savedRows||[]){const server=row?.data;if(!server?.id)continue;const i=snapById.get(server.id),attempted=i!==undefined?snapshot.orders[i]:null;if(i!==undefined)snapshot.orders[i]=structuredClone(server);const live=liveById.get(server.id);if(!live)continue;const base=lastOrderSnapshots.get(server.id);if(base&&server.pendingBackorderCloseout)for(const k of new Set([...Object.keys(base),...Object.keys(server)])){if(hash(live[k]??null)===hash(base[k]??null)){if(Object.hasOwn(server,k))live[k]=structuredClone(server[k]);else delete live[k]}}if(server.pendingBackorderCloseout&&String(live.orderCompletionUpdatedAt||'')<=String(server.pendingBackorderCloseout.at||''))for(const k of ['pendingBackorderCloseout','active','status','closed','completedAt','qty','completedQty','orderCompletionUpdatedAt','projectCartNumber','projectCartUpdatedAt','deliveries','deliveredQty','backorderQty','deliveryUpdatedAt']){if(Object.hasOwn(server,k))live[k]=structuredClone(server[k]);else delete live[k]}for(const [fields,revision] of [[DEADLINE_FIELDS,'deadlineUpdatedAt'],[ORDER_COMPLETION_FIELDS,'orderCompletionUpdatedAt']])if(String(live[revision]||'')<=String(server[revision]||'')||(attempted&&[...fields,revision].every(k=>hash(live[k]??null)===hash(attempted[k]??null))))for(const k of [...fields,revision]){if(Object.prototype.hasOwnProperty.call(server,k))live[k]=structuredClone(server[k]);else delete live[k]}}
  }
  function acceptSavedTaskProgress(savedRows,snapshot){
    const snapById=new Map((snapshot.tasks||[]).map((t,i)=>[t.id,i])),liveById=new Map((state.tasks||[]).map(t=>[t.id,t]));
    for(const row of savedRows||[]){const server=row?.data;if(!server?.id)continue;const i=snapById.get(server.id);if(i!==undefined)snapshot.tasks[i]=structuredClone(server);const live=liveById.get(server.id);if(live&&String(live.taskProgressUpdatedAt||'')<=String(server.taskProgressUpdatedAt||''))for(const k of [...TASK_PROGRESS_FIELDS,'taskProgressUpdatedAt']){if(Object.prototype.hasOwnProperty.call(server,k))live[k]=structuredClone(server[k]);else delete live[k]}}
  }
  function validDate(x){if(!/^\d{4}-\d{2}-\d{2}$/.test(x||''))return null;const d=new Date(x+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x?x:null}
  function safeSeq(x){const n=Number(x);return Number.isInteger(n)&&n>=-2147483648&&n<=2147483647?n:null}
  function orderRow(o,now){const del=!!o.deleted;return {workspace_id:WORKSPACE_ID,order_id:String(o.id||''),order_no:o.orderNo||'',active:!del&&o.active!==false&&o.status!=='completed',status:o.status||'',deadline:validDate(o.deadline),completed_at:validDate(o.completedAt),data:o,deleted:del,updated_at:now}}
  function taskRow(t,active,now){const del=!!t.deleted;return {workspace_id:WORKSPACE_ID,task_id:String(t.id||''),order_id:String(t.orderId||''),seq:safeSeq(t.seq),status:t.status||'',task_date:validDate(t.date),employee:t.employee||null,machine:t.machine||null,task_type:t.type||(isExternalTask(t)?'external':isDryTask(t)?'wait':'internal'),order_active:!!active&&!del,data:t,deleted:del,updated_at:now}}
  function uniqueRows(table,rows){
    const idColumn=table==='planner_tasks_v2'?'task_id':'order_id',byKey=new Map();
    for(const row of rows||[]){
      const id=String(row?.[idColumn]||'').trim();
      if(!id)continue;
      byKey.set(String(row.workspace_id||WORKSPACE_ID)+'|'+id,row);
    }
    return [...byKey.values()];
  }
  async function repairBackorderClosures(rows){
    const {data,error}=await supabaseClient.from('planner_orders_v2').select('order_id,data').eq('workspace_id',WORKSPACE_ID).in('order_id',rows.map(r=>r.order_id));
    if(error)throw error;let repaired=0;
    for(const row of rows){
      const saved=data?.find(r=>r.order_id===row.order_id)?.data;if(!saved)continue;
      const delivered=Number(saved.deliveredQty)||0,qty=Number(row.data.qty)||0;
      if(!(delivered>0&&delivered<qty&&(!row.active||row.status==='completed'||String(row.data.closed)==='true')))continue;
      const before=lastOrderSnapshots.get(row.data.id);if(before)for(const k of new Set([...Object.keys(before),...Object.keys(saved)])){if(!ORDER_COMPLETION_FIELDS.includes(k)&&hash(row.data[k]??null)===hash(before[k]??null)&&hash(saved[k]??null)!==hash(before[k]??null)){if(Object.hasOwn(saved,k))row.data[k]=structuredClone(saved[k]);else delete row.data[k]}}
      row.data.pendingBackorderCloseout={at:new Date().toISOString(),reason:'Afronden geblokkeerd: open backorder',attempted:structuredClone(row.data)};
      const completedQty=Math.max(Number(row.data.completedQty)||0,Number(saved.completedQty)||0,delivered),completionRevision=row.data.orderCompletionUpdatedAt;
      if(String(saved.projectCartUpdatedAt||'')>String(row.data.projectCartUpdatedAt||'')){row.data.projectCartNumber=saved.projectCartNumber;row.data.projectCartUpdatedAt=saved.projectCartUpdatedAt;}
      for(const k of ['active','status','closed','completedAt','completedAtDT','orderCompletionUpdatedAt','deliveries','deliveredQty','backorderQty','deliveryUpdatedAt','overdeliveredQty','billableQty','billableRevenue','overdeliveryAmount']){
        if(Object.hasOwn(saved,k))row.data[k]=structuredClone(saved[k]);else delete row.data[k];
      }
      if(saved.active===false||saved.status==='completed'||String(saved.closed)==='true'){row.data.qty=saved.qty;row.data.completedQty=saved.completedQty;}else row.data.completedQty=completedQty;if(String(completionRevision||'')>String(row.data.orderCompletionUpdatedAt||''))row.data.orderCompletionUpdatedAt=completionRevision;
      row.active=saved.active!==false;row.status=saved.status||'confirmed';row.data.active=row.active;row.data.status=row.status;row.completed_at=validDate(row.data.completedAt);repaired++;
    }
    return repaired;
  }

  async function repairTaskOrderVisibility(rows){
    const ids=[...new Set(rows.filter(r=>!r.deleted).map(r=>r.order_id))];
    if(!ids.length)return 0;
    const {data,error}=await supabaseClient.from('planner_orders_v2').select('order_id,active,deleted').eq('workspace_id',WORKSPACE_ID).in('order_id',ids);
    if(error)throw error;
    const parents=new Map((data||[]).map(o=>[o.order_id,o]));let repaired=0;
    for(const row of rows){
      const parent=parents.get(row.order_id);if(!parent||row.deleted)continue;
      // The order write can be corrected by the server (for example an open
      // backorder), after task rows were already collected from the snapshot.
      // Only reconcile derived visibility; retain every pending task edit.
      const active=parent.active===true&&!parent.deleted;
      if(row.order_active!==active){row.order_active=active;repaired++;}
    }
    return repaired;
  }

  async function upsertChunks(table,rows,returnRows=false){
    const clean=uniqueRows(table,rows);
    const conflict=table==='planner_tasks_v2'?'workspace_id,task_id':'workspace_id,order_id';
    const saved=[];
    for(let i=0;i<clean.length;i+=50){
      const chunk=clean.slice(i,i+50);let request=supabaseClient.from(table).upsert(chunk,{onConflict:conflict}),{data,error}=await(returnRows?request.select('data'):request);
      if(error&&table==='planner_orders_v2'&&/Er staat nog een backorder open/.test(error.message||'')){if(await repairBackorderClosures(chunk)){request=supabaseClient.from(table).upsert(chunk,{onConflict:conflict});({data,error}=await(returnRows?request.select('data'):request));}}
      if(error&&table==='planner_orders_v2'&&/Er staat nog een backorder open/.test(error.message||'')&&chunk.length>1){const accepted=[],failures=[];for(const row of chunk){try{accepted.push(...await upsertChunks(table,[row],returnRows))}catch(e){failures.push((row.order_no||row.order_id)+': '+e.message)}}if(failures.length)throw new Error('Overige orders zijn verwerkt. Controleer deze order(s): '+failures.join('; '));saved.push(...accepted);continue;}
      if(error&&table==='planner_tasks_v2'&&/Active order tasks cannot be hidden by a partial local snapshot/.test(error.message||'')&&await repairTaskOrderVisibility(chunk)){
        request=supabaseClient.from(table).upsert(chunk,{onConflict:conflict});({data,error}=await(returnRows?request.select('data'):request));
      }
      if(error){throw new Error(`${table} (${chunk.length} records): ${error.message||'opslaan mislukt'}${error.code?' ['+error.code+']':''}`)}
      if(returnRows&&data)saved.push(...data);
      await yieldUI();
    }
    return saved;
  }

  async function collectChanges(now,source=state){
    stampDeadlineChanges(source,lastOrderSnapshots,now);
    stampTaskProgressChanges(source,lastTaskSnapshots,now);
    const orders=source.orders||[],tasks=source.tasks||[],ordersById=new Map(orders.map(o=>[o.id,o])),activeByOrder=new Map(orders.map(o=>[o.id,!o.deleted&&o.active!==false&&o.status!=='completed']));
    const changedOrders=[],changedTasks=[],currentOrderIds=new Set(orders.map(o=>o.id)),currentTaskIds=new Set(tasks.map(t=>t.id));
    for(let i=0;i<orders.length;i++){const o=orders[i],h=hash(o);if(lastOrderHashes.get(o.id)!==h)changedOrders.push(orderRow(o,now));if(i&&i%DIFF_CHUNK===0)await yieldUI()}
    for(let i=0;i<tasks.length;i++){const t=tasks[i],h=hash(t);if(lastTaskHashes.get(t.id)!==h)changedTasks.push(taskRow(t,activeByOrder.get(t.orderId)!==false,now));if(i&&i%DIFF_CHUNK===0)await yieldUI()}
    // Missing records are NOT deleted. Only a confirmed deletion supplies a tombstone.
    for(const record of source.pendingRecordDeletions?.orders||[]){
      const deleted={...record,deleted:true,active:false,status:'deleted'};
      changedOrders.push(orderRow(deleted,now));
    }
    for(const record of source.pendingRecordDeletions?.tasks||[]){
      changedTasks.push(taskRow({...record,deleted:true},false,now));
    }
    // Archiving/restoring an order must also update the visibility of unchanged tasks.
    for(const t of tasks){
      const old=lastOrderSnapshots.get(t.orderId),current=ordersById.get(t.orderId);
      if(current&&old&&(!old.deleted&&old.active!==false&&old.status!=='completed')!==(!current.deleted&&current.active!==false&&current.status!=='completed'))changedTasks.push(taskRow(t,!current.deleted&&current.active!==false&&current.status!=='completed',now));
    }
    return {changedOrders,changedTasks};
  }

  async function saveNormalizedCloud(){
    if(!supabaseClient||!cloudUser||cloudLoading)return;
    if(!normalizedReady){if(normalizedInitBusy)return;const loaded=await loadNormalizedCloud(true);if(!loaded)return;}
    if(syncInFlight){syncQueued=true;return}
    syncInFlight=true;syncQueued=false;
    preserveMissing(state,lastOrderSnapshots,'orders');preserveMissing(state,lastTaskSnapshots,'tasks');
    state.pendingRecordDeletions ||= {orders:[],tasks:[]};
    const now=new Date().toISOString(),snapshot=structuredClone(state);
    try{
      const {data:latest,error:readError}=await supabaseClient.from('planner_shared_state').select('data,updated_at').eq('workspace_id',WORKSPACE_ID).maybeSingle();if(readError)throw readError;
      const localQuotes=hash(snapshot.quotes||[]);
      const localMetadata=structuredClone(snapshot);
      Object.assign(snapshot,mergeMetadata(latest?.data||{},snapshot,cloudMetadata));
      snapshot.quotes=mergeQuoteChanges(latest?.data?.quotes||[],snapshot.quotes||[],cloudQuotes);
      const {changedOrders,changedTasks}=await collectChanges(now,snapshot);
      if(changedOrders.length){const savedOrders=await upsertChunks('planner_orders_v2',changedOrders,true);acceptSavedDeadlines(savedOrders,snapshot)}
      if(changedTasks.length){const savedTasks=await upsertChunks('planner_tasks_v2',changedTasks,true);acceptSavedTaskProgress(savedTasks,snapshot)}
      const meta={...snapshot,quoteWriteBaseline:cloudQuotes,metadataWriteBaseline:cloudMetadata,orders:[],tasks:[],pendingRecordDeletions:{orders:[],tasks:[]},normalizedVersion:2};
      const sameMetadata=hash({...metadataOnly(meta),quotes:meta.quotes||[]})===hash({...metadataOnly(latest?.data||{}),quotes:latest?.data?.quotes||[]});
      let savedMeta=latest;if(!sameMetadata){const result=await supabaseClient.from('planner_shared_state').upsert({workspace_id:WORKSPACE_ID,data:meta,updated_at:now},{onConflict:'workspace_id'}).select('data,updated_at').maybeSingle();if(result.error)throw new Error('Centrale plannergegevens opslaan: '+result.error.message);savedMeta=result.data;}
      if(!savedMeta?.data)throw new Error('Opgeslagen planner-metadata kon niet worden bevestigd');
      for(const [key,value] of Object.entries(savedMeta.data))if(!OPERATIONAL_KEYS.has(key)){snapshot[key]=value;if(hash(state[key])===hash(localMetadata[key]))state[key]=structuredClone(value)}
      cloudMetadata=structuredClone(metadataOnly(savedMeta.data));
      cloudStamp=now;cloudOperationalStamp=now;
      cloudQuotes=structuredClone(snapshot.quotes);
      if(hash(state.quotes||[])===localQuotes)state.quotes=structuredClone(snapshot.quotes);
      for(const kind of ['orders','tasks']){
        const sent=new Map((snapshot.pendingRecordDeletions?.[kind]||[]).map(x=>[x.id,x.deletedAt]));
        if(state.pendingRecordDeletions?.[kind])state.pendingRecordDeletions[kind]=state.pendingRecordDeletions[kind].filter(x=>sent.get(x.id)!==x.deletedAt);
      }
      snapshot.pendingRecordDeletions=structuredClone(state.pendingRecordDeletions||{orders:[],tasks:[]});
      seedHashes(snapshot);cloudDirty=contentHash(state)!==contentHash(snapshot);scheduleLocalPersist();
      if(!cloudDirty)localStorage.removeItem(PENDING_KEY);else syncQueued=true;
      delete window.__RALAB_LAST_SYNC_ERROR;
      cloudStatus='online';renderOnlineBadge();
    }catch(e){window.__RALAB_LAST_SYNC_ERROR=String(e?.message||e);cloudStatus='error';renderOnlineBadge();const badge=document.getElementById('onlineBadge');if(badge){badge.title=window.__RALAB_LAST_SYNC_ERROR;badge.style.cursor='help';badge.onclick=()=>alert('Supabase synchronisatiefout:\n\n'+window.__RALAB_LAST_SYNC_ERROR)}console.error(e)}
    finally{
      syncInFlight=false;
      if(syncQueued){syncQueued=false;setTimeout(saveNormalizedCloud,100)}
    }
  }

  async function persistTaskProgress(tasks){
    if(!supabaseClient||!cloudUser)throw new Error('Log eerst in bij Supabase.');
    const snapshot={tasks:structuredClone(tasks)},now=new Date().toISOString(),active=new Map((state.orders||[]).map(o=>[o.id,!o.deleted&&o.active!==false&&o.status!=='completed']));
    const rows=uniqueRows('planner_tasks_v2',snapshot.tasks.map(t=>taskRow(t,active.get(t.orderId)!==false,now)));
    if(!rows.length)return true;
    const controller=new AbortController();let timer;
    try{
      const request=(async()=>{
        const write=()=>supabaseClient.from('planner_tasks_v2').upsert(rows,{onConflict:'workspace_id,task_id'}).select('task_id,data').abortSignal(controller.signal);
        let result=await write();
        if(result.error&&/Active order tasks cannot be hidden by a partial local snapshot/.test(result.error.message||'')&&await repairTaskOrderVisibility(rows))result=await write();
        return result;
      })();
      const result=await Promise.race([request,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('Online bevestiging duurt te lang. Je keuze blijft lokaal bewaard; controleer de opgeslagen stand voordat je opnieuw probeert.'));},12000)})]);
      if(result.error)throw new Error('Productiestap opslaan mislukt: '+result.error.message);
      if(!snapshot.tasks.every(t=>result.data?.some(r=>r.task_id===t.id&&r.data?.status===t.status&&r.data?.seq===t.seq&&r.data?.stageCorrection?.at===t.stageCorrection?.at)))throw new Error('De opgeslagen stap wijkt af van je keuze. Open de order opnieuw om de actuele stand te controleren.');
      acceptSavedTaskProgress(result.data,snapshot);scheduleLocalPersist();return true;
    }finally{clearTimeout(timer)}
  }

  async function flushCloudSave(timeoutMs=90000){
    if(!supabaseClient||!cloudUser)throw new Error('Log eerst in bij Supabase.');
    if(!normalizedReady){const loaded=await loadNormalizedCloud(true);if(!loaded)throw new Error('De actuele plannergegevens konden niet worden geladen.');}
    const deadline=Date.now()+Math.max(1000,Number(timeoutMs)||90000);let lastAttempt=0;
    while(syncInFlight||syncQueued||cloudDirty||localStorage.getItem(PENDING_KEY)){
      if(Date.now()>=deadline)throw new Error(window.__RALAB_LAST_SYNC_ERROR||'Niet alle wijzigingen zijn op tijd naar Supabase opgeslagen. Probeer het opnieuw.');
      if(!syncInFlight&&(cloudDirty||localStorage.getItem(PENDING_KEY))&&Date.now()-lastAttempt>=1000){lastAttempt=Date.now();await saveNormalizedCloud()}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    return true;
  }

  async function loadArchivedOrders(page=0,pageSize=100,search=''){
    if(!supabaseClient||!cloudUser||!normalizedReady)return (state.orders||[]).filter(o=>o.active===false||o.status==='completed').slice(page*pageSize,(page+1)*pageSize);
    let q=supabaseClient.from('planner_orders_v2').select('data',{count:'exact'}).eq('workspace_id',WORKSPACE_ID).eq('deleted',false).eq('active',false).order('updated_at',{ascending:false}).range(page*pageSize,page*pageSize+pageSize-1);
    if(search)q=q.ilike('order_no','%'+search.replace(/[%_]/g,'')+'%');const {data,error,count}=await q;if(error)throw error;const arr=(data||[]).map(r=>r.data);arr.total=count||arr.length;return arr;
  }
  async function loadOrderBundle(id){const local=getOrder(id);if(local)return {order:local,tasks:getOrderTasks(id)};if(!supabaseClient||!cloudUser||!normalizedReady)return null;const [oRes,tRes]=await Promise.all([supabaseClient.from('planner_orders_v2').select('data').eq('workspace_id',WORKSPACE_ID).eq('order_id',id).eq('deleted',false).maybeSingle(),supabaseClient.from('planner_tasks_v2').select('data').eq('workspace_id',WORKSPACE_ID).eq('order_id',id).eq('deleted',false).order('seq')]);if(oRes.error||tRes.error)throw(oRes.error||tRes.error);return oRes.data?.data?{order:oRes.data.data,tasks:(tRes.data||[]).map(r=>r.data)}:null}

  function install(){
    if(installed)return true;if(typeof render!=='function'||typeof orderAnalysis!=='function'||typeof loadCloudState!=='function'||typeof save!=='function'||typeof switchView!=='function')return false;
    const originalRender=render,originalOrderAnalysis=orderAnalysis,originalLoadCloudState=loadCloudState,originalSaveCloudState=saveCloudState;
    window.__RALAB_ORIGINAL_ORDER_ANALYSIS=originalOrderAnalysis;window.__RALAB_ORIGINAL_SAVE_CLOUD_STATE=originalSaveCloudState;
    order=id=>getOrder(id);orderTasks=id=>getOrderTasks(id);prevTask=t=>!t?null:getOrderTasks(t.orderId).find(x=>(Number(x.seq)||0)===(Number(t.seq)||0)-1)||null;
    scheduledEntries=function(date,emp=''){ensureIndexes();if(emp)return (dateEmpIndex.get(date+'|'+emp)||[]).slice();const out=[];for(const e of EMPLOYEES)out.push(...(dateEmpIndex.get(date+'|'+e)||[]));return out};
    employeePlannedMinutes=function(date,emp,excludeOrderId='',excludeTaskId=''){ensureIndexes();let total=0;for(const x of dateEmpIndex.get(date+'|'+emp)||[]){const t=x.task;if((excludeOrderId&&t.orderId===excludeOrderId)||(excludeTaskId&&t.id===excludeTaskId))continue;total+=Number(x.seg.minutes)||0}return total};
    machineOptions=sel=>{ensureIndexes();return uniqueMachines.map(m=>`<option ${m===sel?'selected':''}>${esc(m)}</option>`).join('')};

    orderAnalysis=function(o){if(!o)return originalOrderAnalysis(o);if(exactMode){const r=originalOrderAnalysis(o);analysisCache.set(o.id,r);return r}return analysisCache.get(o.id)||lightweightAnalysis(o)};
    window.RALAB_EXACT_ORDER_ANALYSIS=function(o){exactMode=true;try{return originalOrderAnalysis(o)}finally{exactMode=false}};

    const originalBacklogGroups=typeof backlogGroups==='function'?backlogGroups:null;
    if(originalBacklogGroups)backlogGroups=function(tasks){if((tasks||[]).length<500)return originalBacklogGroups(tasks);const by=new Map();for(const t of tasks){if(!by.has(t.orderId))by.set(t.orderId,[]);by.get(t.orderId).push(t)}const ids=[...by.keys()].sort((a,b)=>(getOrder(a)?.deadline||'9999').localeCompare(getOrder(b)?.deadline||'9999')).slice(0,BACKLOG_ORDER_LIMIT);return originalBacklogGroups(ids.flatMap(id=>by.get(id)||[]))};

    if(typeof confirmPlanEntireOrder==='function'){const originalConfirm=confirmPlanEntireOrder;confirmPlanEntireOrder=function(){exactMode=true;try{return originalConfirm.apply(this,arguments)}finally{exactMode=false}}}

    render=function(){ensureIndexes();return originalRender.apply(this,arguments)};
    save=function(){
      stampDeadlineChanges(state,lastOrderSnapshots);
      stampTaskProgressChanges(state,lastTaskSnapshots);
      preserveMissing(state,lastOrderSnapshots,'orders');preserveMissing(state,lastTaskSnapshots,'tasks');
      invalidate();cloudDirty=true;
      // Store immediately so even a quick screen refresh cannot undo the action.
      const txt=compactLocalState();if(txt)try{localStorage.setItem(KEY,txt);localStorage.setItem(PENDING_KEY,new Date().toISOString())}catch(_){}
      scheduleCloudSave();
    };
    saveCloudState=saveNormalizedCloud;
    loadCloudState=async function(silent=false){
      if(!normalizedReady)return originalLoadCloudState(silent);
      if(!supabaseClient||!cloudUser||cloudLoading||cloudDirty||syncInFlight)return;
      try{
        const [meta,orders,tasks]=await Promise.all([
          supabaseClient.from('planner_shared_state').select('updated_at').eq('workspace_id',WORKSPACE_ID).maybeSingle(),
          supabaseClient.from('planner_orders_v2').select('updated_at').eq('workspace_id',WORKSPACE_ID).order('updated_at',{ascending:false}).limit(1).maybeSingle(),
          supabaseClient.from('planner_tasks_v2').select('updated_at').eq('workspace_id',WORKSPACE_ID).order('updated_at',{ascending:false}).limit(1).maybeSingle()
        ]);
        if(meta.error||orders.error||tasks.error)throw(meta.error||orders.error||tasks.error);
        const nextMeta=meta.data?.updated_at||'',nextOperational=[orders.data?.updated_at||'',tasks.data?.updated_at||''].sort().at(-1)||'';
        if(nextMeta===cloudStamp&&nextOperational===cloudOperationalStamp)return;
        return loadNormalizedCloud(true)
      }catch(e){console.warn(e)}
    };
    switchView=function(v){currentView=v;document.querySelectorAll('section[id^="view-"]').forEach(x=>x.classList.add('hidden'));document.getElementById('view-'+v)?.classList.remove('hidden');document.querySelectorAll('.navbtn').forEach(b=>b.classList.toggle('active',b.dataset.view===v));if(pendingViewFrame)cancelAnimationFrame(pendingViewFrame);pendingViewFrame=requestAnimationFrame(()=>{pendingViewFrame=0;render()})};

    window.RALAB_PERFORMANCE={version:VERSION,invalidate,rebuild:()=>{invalidate();ensureIndexes()},getOrder,getOrderTasks,getActiveOrders:activeOrders,loadArchivedOrders,loadOrderBundle,isNormalized:()=>normalizedReady,markDeleted,cancelDeletion,ensureLoaded:()=>normalizedReady?Promise.resolve(true):loadNormalizedCloud(true),flushCloudSave,persistTaskProgress,exactOrderAnalysis:window.RALAB_EXACT_ORDER_ANALYSIS};
    installed=true;ensureIndexes();return true;
  }
  let tries=0;const timer=setInterval(()=>{tries++;if(install()||tries>100)clearInterval(timer)},100);
  const normTimer=setInterval(async()=>{if(!installed||normalizedReady||normalizedInitBusy||Date.now()<retryAfter)return;if(typeof supabaseClient!=='undefined'&&supabaseClient&&typeof cloudUser!=='undefined'&&cloudUser){const ok=await loadNormalizedCloud(true);if(ok)clearInterval(normTimer)}},350);
})();

