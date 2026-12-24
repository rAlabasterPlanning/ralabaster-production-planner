-- Internal reservations only. No accounting entries, tokens or order mutations.
create schema planner_billing;
revoke all on schema planner_billing from public, anon, authenticated;
grant usage on schema planner_billing to authenticated;
create table planner_billing.draft_lines (
 draft_id uuid not null,
 order_id text not null,
 shipment text not null,
 snapshot jsonb not null,
 created_at timestamptz not null default now(),
 created_by uuid not null,
 cancelled_at timestamptz,
 cancelled_by uuid,
 primary key(draft_id,order_id,shipment)
);
alter table planner_billing.draft_lines enable row level security;
revoke all on planner_billing.draft_lines from public,anon,authenticated;
create unique index one_pending_invoice_per_shipment on planner_billing.draft_lines(order_id,shipment) where cancelled_at is null;
create policy internal_only on planner_billing.draft_lines for all using(false) with check(false);

-- Only this private function can write reservations. It reconstructs every line
-- from the current ledger and compares it to the preview the operator approved.
create function planner_billing.prepare(p_order_id text,p_action text,p_lines jsonb,p_cancel uuid)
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
revoke all on function planner_billing.prepare(text,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function planner_billing.prepare(text,text,jsonb,uuid) to authenticated;
create function public.planner_invoice_prepare(p_order_id text,p_action text default 'preview',p_lines jsonb default '[]',p_cancel uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select planner_billing.prepare(p_order_id,p_action,p_lines,p_cancel)
$$;
revoke all on function public.planner_invoice_prepare(text,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.planner_invoice_prepare(text,text,jsonb,uuid) to authenticated;
