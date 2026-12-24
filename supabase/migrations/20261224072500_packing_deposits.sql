-- One ledger for manual movements and packing notes. Existing rows are return crates.
alter table planner_agreements.crates add column kind text not null default 'crate' check(kind in ('crate','rim','pallet'));
drop index planner_agreements.crates_per_note;
create unique index crates_per_note on planner_agreements.crates(customer_id,lower(reference),(movement>0),kind);
create table planner_agreements.packing_deposits(
 doc text primary key, customer_id text not null, reference text not null, order_id text not null,
 shipment text not null, quantities jsonb not null, charges jsonb not null, created_at timestamptz not null default now()
);
create index packing_bill on planner_agreements.packing_deposits(order_id,shipment);
alter table planner_agreements.packing_deposits enable row level security;
create policy internal_only on planner_agreements.packing_deposits using(false) with check(false);
revoke all on planner_agreements.packing_deposits from public,anon,authenticated;

create table planner_agreements.packed_orders(
 order_id text not null,shipment text not null,doc text not null references planner_agreements.packing_deposits(doc),
 primary key(order_id,shipment)
);
create index packed_orders_doc on planner_agreements.packed_orders(doc);
alter table planner_agreements.packed_orders enable row level security;
create policy internal_only on planner_agreements.packed_orders using(false) with check(false);
revoke all on planner_agreements.packed_orders from public,anon,authenticated;
create function planner_agreements.charges(oid text,sid text) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(x.value order by p.reference,x.ord),'[]')
 from planner_agreements.packing_deposits p cross join lateral jsonb_array_elements(p.charges) with ordinality x(value,ord)
 where p.order_id=oid and p.shipment=sid
$$;
revoke all on function planner_agreements.charges(text,text) from public,anon,authenticated;

create function planner_agreements.packing(lines jsonb,sid text,counts jsonb,is_group boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); lookup boolean:=counts is null; record_key text; first_id text; cid text; ref text; anchor jsonb;
 o jsonb; part jsonb; d jsonb; kind_name text; units int; row_item jsonb; fees jsonb:='[]'; saved planner_agreements.packing_deposits;
begin
 if actor is null or public.portal_is_admin() is not true then raise exception 'Alleen voor plannerbeheerders';end if;
 if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 or sid is null or is_group is null
 or ((sid<>'' or not is_group) and jsonb_array_length(lines)<>1)
 or (select count(distinct value->>'id') from jsonb_array_elements(lines))<>jsonb_array_length(lines) then raise exception 'Ongeldige pakbonregels';end if;
 if not lookup then perform pg_advisory_xact_lock(174009,171);end if;
 select jsonb_agg(jsonb_build_array(value->>'id',case when is_group then (value->>'amount')::int end) order by value->>'id')::text
 into record_key from jsonb_array_elements(lines);
 record_key:=jsonb_build_array(is_group,sid,record_key)::text;
 select * into saved from planner_agreements.packing_deposits where doc=record_key;
 if found then
  if not lookup and counts<>saved.quantities then raise exception 'Emballage is al geboekt met andere aantallen. Open de pakbon opnieuw.';end if;
  return jsonb_build_object('counts',saved.quantities,'reference',saved.reference,'charges',saved.charges);
 end if;
 if lookup then return '{}'::jsonb;end if;
 if jsonb_typeof(counts) is distinct from 'object' or counts-'crate'-'rim'-'pallet'<>'{}' then raise exception 'Controleer de emballage';end if;
 for part in select value from jsonb_array_elements(lines) order by value->>'id' loop
  select data into o from public.planner_orders_v2 where order_id=part->>'id' and workspace_id='ralabaster' and not deleted for update;
  if not found or nullif(o->>'customerId','') is null then raise exception 'Order of klant ontbreekt. Probeer opnieuw na synchronisatie.';end if;
  if anchor is null then
   anchor:=o;cid:=o->>'customerId';first_id:=part->>'id';
  elsif cid<>o->>'customerId' or not coalesce((nullif(anchor->>'orderGroupId','')=o->>'orderGroupId' or
    (nullif(anchor->>'orderGroupId','') is null and nullif(o->>'orderGroupId','') is null and nullif(anchor->>'sourceQuoteNo','')=o->>'sourceQuoteNo')),false)
    then raise exception 'Kies regels van één order en klant';end if;
  if exists(select from planner_agreements.packed_orders p where p.order_id=part->>'id' and p.shipment=sid)
    then raise exception 'Voor deze levering is al emballage geboekt op een andere pakbon. Controleer het klantoverzicht.';end if;
  if planner_agreements.hold(part->>'id',true) is not null then raise exception 'Levering geblokkeerd volgens klantafspraken';end if;
  if o->>'invoiceSent'='true' then raise exception 'Factuur al verstuurd. Controleer het statiegeld handmatig.';end if;
  if sid<>'' then
   select value into d from jsonb_array_elements(o->'deliveries') where value->>'id'=sid and nullif(value->>'voidedAt','') is null;
   if d is null or d#>>'{packing,originalOrderNo}' is distinct from o->>'orderNo' then raise exception 'Geen geldige levering';end if;
   ref:=d#>>'{packing,orderNo}';
  else
   if coalesce((o->>'deliveredQty')::numeric,0)>0 or exists(select from jsonb_array_elements(nullif(o->'deliveries','null')) where nullif(value->>'voidedAt','') is null)
    then raise exception 'Boek de emballage bij de afzonderlijke deellevering.';end if;
   if not (coalesce(o->>'closed','')='true' or coalesce(o->>'status','')='completed') or (part->>'amount')::numeric is distinct from (o->>'completedQty')::numeric or coalesce((part->>'amount')::numeric,0)<=0
    then raise exception 'Gebruik voor een gedeeltelijke levering Deellevering / pakbonnen. Rond volledige producten eerst af.';end if;
   ref:=case when is_group then null else o->>'orderNo' end;
  end if;
 end loop;
 if is_group then ref:='GP-'||upper(left(gen_random_uuid()::text,8));end if;
 if nullif(ref,'') is null then raise exception 'Pakbonnummer ontbreekt';end if;
 -- Attach a shared slip to exactly one line, preferring an existing open draft.
 select l.order_id into kind_name from planner_billing.draft_lines l where l.cancelled_at is null and l.shipment=sid
  and l.order_id in (select value->>'id' from jsonb_array_elements(lines)) order by l.created_at,l.order_id limit 1;
 first_id:=coalesce(kind_name,first_id);
 insert into planner_agreements.customers(customer_id) values(cid) on conflict do nothing;
 update planner_agreements.customers set revision=revision+1,changed_by=actor where customer_id=cid;
 foreach kind_name in array array['crate','rim','pallet'] loop
  units:=(counts->>kind_name)::integer;
  if units is null or units not between 0 and 10000 then raise exception 'Vul een geheel aantal van 0 tot 10000 in';end if;
  if units=0 then continue;end if;
  insert into planner_agreements.crates(id,customer_id,order_id,reference,movement,recorded_by,kind)
   values(gen_random_uuid(),cid,first_id,ref,units,actor,kind_name) on conflict do nothing;
  if not found then raise exception 'Bon al handmatig geboekt. Controleer de emballage bij de klant.';end if;
  row_item:=jsonb_build_object('kind',kind_name,'slip',ref,'qty',units,'price',20,'amount',20*units);
  fees:=fees||jsonb_build_array(row_item);
 end loop;
 if fees='[]' then raise exception 'Geen emballage geselecteerd';end if;
 insert into planner_agreements.packing_deposits(doc,customer_id,reference,order_id,shipment,quantities,charges)
 values(record_key,cid,ref,first_id,sid,counts,fees);
 insert into planner_agreements.packed_orders(order_id,shipment,doc) select value->>'id',sid,record_key from jsonb_array_elements(lines);
 update planner_billing.draft_lines set snapshot=jsonb_set(snapshot,'{deposits}',planner_agreements.charges(first_id,sid))
  where order_id=first_id and shipment=sid and cancelled_at is null;
 return jsonb_build_object('counts',counts,'reference',ref,'charges',fees);
end $$;
revoke all on function planner_agreements.packing(jsonb,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function planner_agreements.packing(jsonb,text,jsonb,boolean) to authenticated;
create function public.planner_packing_deposits(p_lines jsonb,p_shipment text default '',p_counts jsonb default null,p_group boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
 select planner_agreements.packing(p_lines,p_shipment,p_counts,p_group)
$$;
revoke all on function public.planner_packing_deposits(jsonb,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.planner_packing_deposits(jsonb,text,jsonb,boolean) to authenticated;
create function public.planner_delivery_with_deposits(p_order_id text,p_qty integer,p_expected_delivered integer,p_request_id uuid,p_note text,p_allow_overdelivery boolean,p_counts jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare receipt jsonb; pack jsonb;
begin
 if auth.uid() is null or public.portal_is_admin() is not true then raise exception 'Alleen voor plannerbeheerders';end if;
 perform pg_advisory_xact_lock(174009,171);
 receipt:=public.planner_record_delivery_v2(p_order_id,p_qty,p_expected_delivered,p_request_id,p_note,p_allow_overdelivery);
 pack:=public.planner_packing_deposits(jsonb_build_array(jsonb_build_object('id',p_order_id)),p_request_id::text,p_counts,false);
 if pack->'charges' is null then raise exception 'Emballage niet bevestigd';end if;
 return receipt||jsonb_build_object('packaging',pack);
end $$;
revoke all on function public.planner_delivery_with_deposits(text,integer,integer,uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.planner_delivery_with_deposits(text,integer,integer,uuid,text,boolean,jsonb) to authenticated;
create or replace function planner_agreements.manage(cid text,oid text,op text,v jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare c planner_agreements.customers; a planner_agreements.orders; movement_kind text:=coalesce(v->>'kind','crate'); n integer; balance bigint; ref text; who uuid:=auth.uid(); t jsonb; k text; result jsonb;
begin
 if who is null then raise exception 'Log opnieuw in';end if;
 if op='portal' then
  if cid is null or (public.portal_current_customer_id() is distinct from cid and public.portal_is_admin() is not true) then raise exception 'Geen toegang';end if;
  select terms into t from planner_agreements.customers where customer_id=cid;
  return jsonb_build_object('terms',t,'today',(now() at time zone 'Europe/Amsterdam')::date);
 end if;
 if public.portal_is_admin() is not true then raise exception 'Alleen voor plannerbeheerders';end if;
 if op='gate' then
  if jsonb_typeof(v->'ids') is distinct from 'array' or jsonb_array_length(v->'ids') not between 1 and 200 then raise exception 'Controleer de orderselectie';end if;
  select jsonb_object_agg(a1.order_id,planner_agreements.hold(a1.order_id,v->>'shipping'='true')) into result
   from planner_agreements.orders a1 where a1.order_id in (select jsonb_array_elements_text(v->'ids'));
  return jsonb_build_object('holds',coalesce(result,'{}'));
 end if;
 if oid is not null then
  select data->>'customerId' into k from public.planner_orders_v2 where order_id=oid and workspace_id='ralabaster' and not deleted;
  if k is null or (cid is not null and cid<>k) then raise exception 'Order nog niet opgeslagen of klant gewijzigd. Probeer opnieuw.';end if;
  cid:=k;
 end if;
 if nullif(cid,'') is null then raise exception 'Kies een klant';end if;
 if op<>'get' then
  insert into planner_agreements.customers(customer_id) values(cid) on conflict do nothing;
  select * into c from planner_agreements.customers where customer_id=cid for update;
  if (v->>'revision')::int is distinct from c.revision then raise exception 'Gegevens gewijzigd. Open de klantafspraken opnieuw.';end if;
  if op='terms' then
   t:=v->'terms';
   if jsonb_typeof(t) is distinct from 'object' or (t->>'start')::date is null or length(t->>'notes')>2000 then raise exception 'Controleer de ingangsdatum en tekst';end if;
   foreach k in array array['complete','drawing','confirm','creditBlock','returns','batch','portal'] loop
    if jsonb_typeof(t->k) is distinct from 'boolean' then raise exception 'Ongeldige instelling';end if;
   end loop;
   foreach k in array array['deposit','inspection','payment','months'] loop
    if (t->>k)::int is null or (t->>k)::int not between 0 and (case when k='deposit' then 100 else 365 end) then raise exception 'Ongeldige termijn of percentage';end if;
   end loop;
   update planner_agreements.customers set terms=t where customer_id=cid;
  elsif op='credit' then
   if coalesce(v->>'credit','') not in ('clear','overdue','unknown') then raise exception 'Kies een betaalstatus';end if;
   update planner_agreements.customers set credit=v->>'credit',checked_at=now() where customer_id=cid;
  elsif op='checks' then
   if jsonb_typeof(v->'checks') is distinct from 'object' then raise exception 'Controle ontbreekt';end if;
   update planner_agreements.orders set checks=v->'checks',changed_at=now(),changed_by=who where order_id=oid and customer_id=cid;
   if not found then raise exception 'Geen afspraken bij deze order';end if;
  elsif op='crate' then
   if movement_kind not in ('crate','rim','pallet') then raise exception 'Onbekend type emballage';end if;
   n:=(v->>'qty')::integer;ref:=trim(v->>'reference');
   if n is null or n=0 or abs(n)>10000 or coalesce(length(ref),0) not between 1 and 120 then raise exception 'Vul een aantal en unieke bonreferentie in';end if;
   if n>0 and (planner_agreements.hold(oid,true) is not null or exists(select from planner_agreements.customers where customer_id=cid and terms->>'creditBlock'='true' and (terms->>'start')::date<=(now() at time zone 'Europe/Amsterdam')::date and credit='overdue')) then raise exception 'Uitgifte geblokkeerd. Controleer de klantafspraken.';end if;
   select coalesce(sum(movement),0) into balance from planner_agreements.crates where customer_id=cid and kind=movement_kind;
   if balance+n<0 then raise exception 'Er staan slechts % van dit type open',balance;end if;
   insert into planner_agreements.crates(id,customer_id,order_id,reference,movement,recorded_by,kind) values ((v->>'id')::uuid,cid,oid,ref,n,who,movement_kind)
    on conflict do nothing;
   if not found then raise exception 'Deze bon is al geregistreerd voor deze richting';end if;
  else raise exception 'Onbekende actie';end if;
  update planner_agreements.customers set revision=revision+1,changed_by=who where customer_id=cid;
 end if;
 select * into c from planner_agreements.customers where customer_id=cid;
 select * into a from planner_agreements.orders where order_id=oid and customer_id=cid;
 select jsonb_build_object('out',coalesce(sum(greatest(movement,0)),0),'back',coalesce(sum(greatest(-movement,0)),0),
 'balance',coalesce(sum(movement),0),'amount',coalesce(sum(movement*unit_eur),0)) into result from planner_agreements.crates where customer_id=cid;
 return jsonb_build_object('customer',cid,'terms',c.terms,'credit',c.credit,'checkedAt',c.checked_at,'revision',coalesce(c.revision,0),
 'orderTerms',a.terms,'checks',a.checks,'production',planner_agreements.hold(oid,false),'shipping',planner_agreements.hold(oid,true),
 'crates',result,'types',coalesce((select jsonb_object_agg(kind,to_jsonb(x)) from
 (select kind,sum(greatest(movement,0)) as issued,sum(greatest(-movement,0)) as returned,sum(movement) as balance,sum(movement*unit_eur) as amount from planner_agreements.crates where customer_id=cid group by kind)x),'{}'),'history',coalesce((select jsonb_agg(to_jsonb(m) order by recorded_at desc) from
 (select kind,movement,reference,recorded_at,unit_eur from planner_agreements.crates where customer_id=cid order by recorded_at desc limit 50)m),'[]'::jsonb));
end $$;
create or replace function planner_billing.prepare(p_order_id text,p_action text,p_lines jsonb,p_cancel uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 anchor jsonb; o jsonb; d jsonb; item jsonb; history jsonb; output_lines jsonb:='[]'; saved jsonb:='[]';
 target text; ids text[]:='{}'; reason text; price numeric; units numeric; shipped numeric;
 actor uuid:=auth.uid(); new_id uuid:=gen_random_uuid(); matched integer:=0; whole boolean;
begin
 if actor is null or public.portal_is_admin() is not true then raise exception 'Alleen voor plannerbeheerders';end if;
 if p_action is null or p_action not in ('preview','reserve','cancel') then raise exception 'Onbekende actie';end if;
 if p_action='reserve' and (jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 500) then raise exception 'Kies 1 tot 500 regels';end if;
 if p_action<>'preview' then perform pg_advisory_xact_lock(174009,171);end if;
 select data into anchor from public.planner_orders_v2 where workspace_id='ralabaster' and order_id=p_order_id and not deleted;
 if anchor is null then raise exception 'Order niet gevonden';end if;
 for target,o in
  select order_id,data from public.planner_orders_v2
  where workspace_id='ralabaster' and not deleted and (order_id=p_order_id or
   (nullif(anchor->>'customerId','')=data->>'customerId' and
    (nullif(anchor->>'orderGroupId','')=data->>'orderGroupId' or
     (nullif(anchor->>'orderGroupId','') is null and nullif(data->>'orderGroupId','') is null
      and nullif(anchor->>'sourceQuoteNo','')=data->>'sourceQuoteNo'))))
  order by order_no,order_id
 loop
  if p_action='reserve' then
   perform 1 from public.planner_orders_v2 where workspace_id='ralabaster' and order_id=target and not deleted and data=o for update;
   if not found then raise exception 'Order gewijzigd. Open de factuurcontrole opnieuw.';end if;
  end if;
  ids:=array_append(ids,target);
  select coalesce(jsonb_agg(x.value order by x.idx),'[]'),coalesce(sum((x.value->>'qty')::numeric),0)
   into history,shipped from jsonb_array_elements(coalesce(nullif(o->'deliveries','null'),'[]')) with ordinality x(value,idx)
   where nullif(x.value->>'voidedAt','') is null;
  whole:=jsonb_array_length(history)=0;
  if whole then history:='[{}]';end if;
  for d in select value from jsonb_array_elements(history) loop
   units:=case when whole then coalesce(nullif(o->>'completedQty','')::numeric,0) else (d->>'qty')::numeric end;
   price:=coalesce(nullif(d->>'unitPrice','')::numeric,nullif(o->>'saleUnit','')::numeric,
    nullif(o->>'totalSale','')::numeric/nullif((o->>'qty')::numeric,0));
   price:=round(price,6);
   reason:=case
    when o->>'invoiceSent'='true' then 'Factuur al verstuurd'
    when nullif(o->>'product','') is null then 'Product ontbreekt'
    when nullif(o->>'customerId','') is null then 'Klant ontbreekt'
    when o->>'quantityPending'='true' then 'Aantal nog niet bevestigd'
    when shipped<>coalesce((o->>'deliveredQty')::numeric,0) then 'Controleer de leveringshistorie'
    when whole and not (coalesce(o->>'status','')='completed' or coalesce(o->>'closed','')='true') then 'Nog niet afgerond of geleverd'
    when not whole and (nullif(d->>'id','') is null or d#>>'{packing,originalOrderNo}' is distinct from o->>'orderNo'
      or coalesce(d#>>'{packing,customerId}',o->>'customerId')<>o->>'customerId') then 'Controleer de bron van de pakbon'
    when units is null or units<=0 or units<>trunc(units) then 'Controleer het aantal'
    when price is null or price<0 then 'Verkoopprijs ontbreekt of is ongeldig'
    when exists(select from planner_billing.draft_lines l where l.order_id=target and l.cancelled_at is null
      and (whole or l.shipment='' or l.shipment=d->>'id' or not exists(select from jsonb_array_elements(history) h where h->>'id'=l.shipment)))
      then 'Gereserveerd in concept'
   end;
   item:=jsonb_build_object('id',target,'orderNo',o->>'orderNo','shipment',coalesce(d->>'id',''),
    'slip',d#>>'{packing,orderNo}','product',o->>'product','customerId',o->>'customerId','customer',o->>'customerName',
    'reference',coalesce(nullif(o->>'customerReference',''),o->>'customerRef',o->>'reference'),
    'project',o->>'project','qty',units,'price',price,'amount',round(units*price,2),'reason',reason);
   if exists(select from planner_agreements.packing_deposits p where p.order_id=target and p.shipment=item->>'shipment') then
    item:=item||jsonb_build_object('deposits',planner_agreements.charges(target,item->>'shipment'));
   end if;
   output_lines:=output_lines||jsonb_build_array(item);
   if p_action='reserve' and reason is null and exists(select from jsonb_array_elements(p_lines) requested where requested=item) then
    insert into planner_billing.draft_lines(draft_id,order_id,shipment,snapshot,created_by)
     values(new_id,target,item->>'shipment',item,actor);
    matched:=matched+1;
   end if;
  end loop;
 end loop;
 if p_action='reserve' then
  if matched<>jsonb_array_length(p_lines) then raise exception 'Selectie gewijzigd of al gereserveerd. Heropen de factuurcontrole.';end if;
  return jsonb_build_object('id',new_id);
 end if;
 if p_action='cancel' then
  if not exists(select from planner_billing.draft_lines where draft_id=p_cancel and order_id=any(ids) and cancelled_at is null)
   then raise exception 'Concept is niet meer actief';end if;
  update planner_billing.draft_lines set cancelled_at=now(),cancelled_by=actor where draft_id=p_cancel and cancelled_at is null;
  return jsonb_build_object('cancelled',p_cancel);
 end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.created desc),'[]') into saved from (
  select draft_id as id,min(created_at) as created,jsonb_agg(snapshot order by snapshot->>'orderNo',shipment) as lines
  from planner_billing.draft_lines where cancelled_at is null and draft_id in
   (select draft_id from planner_billing.draft_lines where order_id=any(ids) and cancelled_at is null)
  group by draft_id) q;
 return jsonb_build_object('lines',output_lines,'drafts',saved);
end $$;
