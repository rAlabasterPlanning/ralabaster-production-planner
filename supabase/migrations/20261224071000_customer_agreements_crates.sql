-- Customer policy is snapshotted once on insertion, never backfilled onto existing orders.
create schema planner_agreements;
revoke all on schema planner_agreements from public,anon,authenticated;
grant usage on schema planner_agreements to authenticated;
create table planner_agreements.customers(
 customer_id text primary key, terms jsonb, credit text not null default 'unknown',
 checked_at timestamptz, changed_by uuid, revision integer not null default 0
);
create table planner_agreements.orders(
 order_id text primary key, customer_id text not null, terms jsonb not null,
 checks jsonb not null default '{}', changed_at timestamptz, changed_by uuid
);
create table planner_agreements.crates(
 id uuid primary key, customer_id text not null, order_id text, reference text not null,
 movement integer not null check(movement<>0 and movement between -10000 and 10000),
 unit_eur integer not null default 20, recorded_at timestamptz not null default now(), recorded_by uuid not null
);
create index crates_by_customer on planner_agreements.crates(customer_id,recorded_at desc);
create unique index crates_per_note on planner_agreements.crates(customer_id,lower(reference),(movement>0));
create index agreements_per_customer on planner_agreements.orders(customer_id);
revoke all on all tables in schema planner_agreements from public,anon,authenticated;
do $$declare t text;begin
 foreach t in array array['customers','orders','crates'] loop
 execute format('alter table planner_agreements.%I enable row level security',t);
 execute format('create policy internal_only on planner_agreements.%I using(false) with check(false)',t);
 end loop;
end$$;
insert into planner_agreements.customers(customer_id,terms) values ('cus_1789046186535',
 '{"start":"2027-01-01","drawing":true,"complete":true,"confirm":true,"deposit":50,"inspection":7,"payment":7,"creditBlock":true,"months":24,"returns":true,"batch":true,"portal":true,"notes":"Bestel per batch. Prijs en levertijd hangen af van de batchgrootte en materiaalbeschikbaarheid. Geef het verwachte jaarvolume door voor een raamcontract met vaste prijs, vaste levertijd en extra korting. Meld speciale kisten tijdig aan. Deel tekeningen en wijzigingen in het portaal en meld technische problemen per e-mail."}');

create function planner_agreements.capture() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.workspace_id='ralabaster' and not new.deleted then
  insert into planner_agreements.orders(order_id,customer_id,terms)
   select new.order_id,c.customer_id,c.terms from planner_agreements.customers c
   where customer_id=new.data->>'customerId' and (c.terms->>'start')::date<=(now() at time zone 'Europe/Amsterdam')::date
   on conflict do nothing;
 end if;
 return new;
end $$;
create trigger capture_new_agreement after insert on public.planner_orders_v2 for each row execute function planner_agreements.capture();

create function planner_agreements.hold(oid text,shipping boolean) returns text
language plpgsql security definer set search_path='' as $$
declare a planner_agreements.orders; t jsonb; k jsonb; missing text[]:='{}';
begin
 select * into a from planner_agreements.orders where order_id=oid;
 if not found then return null;end if;
 t:=a.terms;k:=a.checks;
 if t->>'drawing'='true' and (k->>'drawing' is distinct from 'true' or nullif(trim(k->>'drawingRef'),'') is null) then missing:=array_append(missing,'goedgekeurde tekening met referentie');end if;
 if t->>'complete'='true' and k->>'complete' is distinct from 'true' then missing:=array_append(missing,'complete order');end if;
 if nullif(trim(k->>'missing'),'') is not null then missing:=array_append(missing,'openstaande gegevens');end if;
 if t->>'confirm'='true' and k->>'confirm' is distinct from 'true' then missing:=array_append(missing,'orderbevestiging');end if;
 if (t->>'deposit')::numeric>0 and k->>'paid' is distinct from 'true' then missing:=array_append(missing,(t->>'deposit')||'% aanbetaling');end if;
 if shipping and t->>'creditBlock'='true' and not exists(select from planner_agreements.customers where customer_id=a.customer_id and credit='clear'
  and (checked_at at time zone 'Europe/Amsterdam')::date=(now() at time zone 'Europe/Amsterdam')::date)
 then missing:=array_append(missing,'controle op vervallen facturen voor vandaag');end if;
 return nullif(array_to_string(missing,', '),'');
end $$;

create function planner_agreements.guard() returns trigger language plpgsql security definer set search_path='' as $$
declare shipping boolean:=false; msg text; oid text;
begin
 if new.workspace_id<>'ralabaster' then return new;end if;
 oid:=new.order_id;
 if tg_table_name in ('planner_orders_v2','planner_tasks_v2') and not exists(select from planner_agreements.orders where order_id=oid) then return new;end if;
 if tg_table_name='planner_orders_v2' then
  if new.deleted then return new;end if;
  if new.data->>'customerId' is distinct from old.data->>'customerId' then
   raise exception 'Deze order heeft klantafspraken. Maak een aparte order voor een andere klant.';
  end if;
  if new.data->>'qty' is distinct from old.data->>'qty' or new.data->>'product' is distinct from old.data->>'product' or new.data->>'saleUnit' is distinct from old.data->>'saleUnit' then
   update planner_agreements.orders set checks=checks-'complete'-'confirm'-'paid'-'drawing'-'drawingRef',changed_at=now() where order_id=oid;
   update planner_agreements.customers set revision=revision+1 where customer_id=new.data->>'customerId';
  end if;
  shipping:=coalesce((new.data->>'deliveredQty')::numeric,0)>coalesce((old.data->>'deliveredQty')::numeric,0)
    or (new.data->>'packingSlipSentAt' is not null and new.data->>'packingSlipSentAt' is distinct from old.data->>'packingSlipSentAt');
  if not shipping and not (coalesce(new.data->>'status','') in ('completed','in_progress','running','production') and new.data->>'status' is distinct from old.data->>'status')
    and not (new.data->>'closed' is not distinct from 'true' and old.data->>'closed' is distinct from 'true') then return new;end if;
 elsif tg_table_name='planner_tasks_v2' then
  if new.deleted then return new;end if;
  if not (coalesce(new.data->>'status','') in ('done','completed','running','in_progress','started','in_production','busy')
    or coalesce((new.data->>'doneQty')::numeric,0)>0 or coalesce((new.data->>'actual')::numeric,0)>0) then return new;end if;
  if tg_op='UPDATE' and new.data->>'status' is not distinct from old.data->>'status' and new.data->>'doneQty' is not distinct from old.data->>'doneQty' and new.data->>'actual' is not distinct from old.data->>'actual' then return new;end if;
 else
  select t.order_id into oid from public.planner_tasks_v2 t where t.workspace_id=new.workspace_id and t.task_id=new.task_id;
  oid:=coalesce(oid,new.order_id);
 end if;
 msg:=planner_agreements.hold(oid,shipping);
 if msg is not null then raise exception 'Geblokkeerd volgens klantafspraken. Controleer %',msg;end if;
 return new;
end $$;
create trigger agreement_guard_orders after update on public.planner_orders_v2 for each row execute function planner_agreements.guard();
create trigger agreement_guard_tasks after insert or update on public.planner_tasks_v2 for each row execute function planner_agreements.guard();
create trigger agreement_guard_session before insert on public.production_sessions for each row execute function planner_agreements.guard();
create trigger agreement_guard_progress before insert or update on public.production_task_progress for each row execute function planner_agreements.guard();
create function planner_agreements.manage(cid text,oid text,op text,v jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare c planner_agreements.customers; a planner_agreements.orders; n integer; balance bigint; ref text; who uuid:=auth.uid(); t jsonb; k text; result jsonb;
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
   n:=(v->>'qty')::integer;ref:=trim(v->>'reference');
   if n is null or n=0 or abs(n)>10000 or coalesce(length(ref),0) not between 1 and 120 then raise exception 'Vul een aantal en unieke bonreferentie in';end if;
   if n>0 and (planner_agreements.hold(oid,true) is not null or exists(select from planner_agreements.customers where customer_id=cid and terms->>'creditBlock'='true' and (terms->>'start')::date<=(now() at time zone 'Europe/Amsterdam')::date and credit='overdue')) then raise exception 'Uitgifte geblokkeerd. Controleer de klantafspraken.';end if;
   select coalesce(sum(movement),0) into balance from planner_agreements.crates where customer_id=cid;
   if balance+n<0 then raise exception 'Er staan slechts % kratten open',balance;end if;
   insert into planner_agreements.crates(id,customer_id,order_id,reference,movement,recorded_by) values ((v->>'id')::uuid,cid,oid,ref,n,who)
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
 'crates',result,'history',coalesce((select jsonb_agg(to_jsonb(m) order by recorded_at desc) from
 (select movement,reference,recorded_at,unit_eur from planner_agreements.crates where customer_id=cid order by recorded_at desc limit 50)m),'[]'::jsonb));
end $$;
revoke all on all functions in schema planner_agreements from public,anon,authenticated;
grant execute on function planner_agreements.manage(text,text,text,jsonb) to authenticated;
create function public.planner_customer_terms(p_customer text default null,p_order text default null,p_action text default 'get',p_values jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$select planner_agreements.manage(p_customer,p_order,p_action,p_values)$$;
revoke all on function public.planner_customer_terms(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.planner_customer_terms(text,text,text,jsonb) to authenticated;
