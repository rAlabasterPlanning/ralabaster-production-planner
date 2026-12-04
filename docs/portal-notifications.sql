begin;
create extension if not exists pg_net;
alter table public.quote_request_notifications
 add column if not exists delivery_channel text,
 add column if not exists provider_id text;
alter table public.quote_request_notifications drop constraint quote_request_notifications_source_check;
alter table public.quote_request_notifications add constraint quote_request_notifications_source_check check(source in ('portal','acquisition','portal_order'));

-- Only fresh portal submissions are enrolled. Historic queue entries retain a NULL channel.
create or replace function portal_private.queue_quote_notification() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
 if new.request_type in ('quote','order') then
  insert into public.quote_request_notifications(source,request_id,delivery_channel)
  values('portal',new.id,'unipile_portal') on conflict do nothing;
 end if;
 return new;
end $f$;
create function portal_private.queue_portal_checkout_notification() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
 if new.source_order_id is null and new.created_by is not null and new.status='submitted' then
  insert into public.quote_request_notifications(source,request_id,delivery_channel)
  values('portal_order',new.id,'unipile_portal') on conflict do nothing;
 end if;
 return new;
end $f$;
revoke all on function portal_private.queue_portal_checkout_notification() from public,anon,authenticated;
create trigger queue_portal_checkout_notification after insert on public.portal_orders
 for each row execute function portal_private.queue_portal_checkout_notification();

-- This server credential only authorizes the notification outbox, never general database access.
-- All private data remains behind RLS. No service-role key is provisioned to Vercel.
create function portal_private.notification_authorized(p_token text) returns boolean
language sql stable security definer set search_path='' as $f$
 select length(coalesce(p_token,''))>=40 and exists(
  select 1 from vault.decrypted_secrets where name='portal_notification_token'
  and extensions.digest(p_token,'sha256')=extensions.digest(decrypted_secret,'sha256')
 );
$f$;
revoke all on function portal_private.notification_authorized(text) from public,anon,authenticated;

create function public.claim_portal_notification(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare j public.quote_request_notifications; r jsonb; customer_payload jsonb;
begin
 if not portal_private.notification_authorized(p_token) then raise exception 'Notification authorization required' using errcode='42501'; end if;
 update public.quote_request_notifications set status='needs_review',last_error='Verzendresultaat onzeker; controleer berichtreferentie.'
 where delivery_channel='unipile_portal' and status='sending' and claimed_at<now()-interval '10 minutes';
 update public.quote_request_notifications set status='pending'
 where delivery_channel='unipile_portal' and status='claimed' and claimed_at<now()-interval '10 minutes';
 select * into j from public.quote_request_notifications
 where delivery_channel='unipile_portal' and status='pending' and available_at<=now()
 order by created_at for update skip locked limit 1;
 if j.id is null then return null; end if;
 update public.quote_request_notifications set status='claimed',claimed_at=now(),attempts=attempts+1 where id=j.id;
 if j.source='portal' then
  select to_jsonb(p),jsonb_build_object('company_name',pc.company_name,'contact_name',pc.contact_name,'email',pc.email)
  into r,customer_payload from public.portal_product_requests p left join public.portal_customers pc on pc.customer_id=p.customer_id where p.id=j.request_id;
 elsif j.source='portal_order' then
  select to_jsonb(o)||jsonb_build_object('product_lines',coalesce(
   (select jsonb_agg(to_jsonb(l) order by l.line_no) from public.portal_order_lines l where l.order_id=o.id),'[]'::jsonb)),
   jsonb_build_object('company_name',pc.company_name,'contact_name',pc.contact_name,'email',pc.email)
  into r,customer_payload from public.portal_orders o left join public.portal_customers pc on pc.customer_id=o.customer_id where o.id=j.request_id;
 end if;
 return jsonb_build_object('id',j.id,'source',j.source,'row',r,'customer',coalesce(customer_payload,'{}'::jsonb));
end $f$;
revoke all on function public.claim_portal_notification(text) from public,anon,authenticated;
grant execute on function public.claim_portal_notification(text) to anon;

create function public.portal_notification_result(p_token text,p_id uuid,p_status text,p_provider_id text default null,p_error text default null) returns boolean
language plpgsql security definer set search_path='' as $f$
declare j public.quote_request_notifications;
begin
 if not portal_private.notification_authorized(p_token) then raise exception 'Notification authorization required' using errcode='42501'; end if;
 select * into j from public.quote_request_notifications where id=p_id and delivery_channel='unipile_portal' for update;
 if j.id is null then raise exception 'Unknown notification'; end if;
 if not ((j.status='claimed' and p_status in ('sending','pending')) or (j.status='sending' and p_status in ('accepted','needs_review'))) then
  raise exception 'Invalid notification transition';
 end if;
 if p_status='accepted' and nullif(p_provider_id,'') is null then raise exception 'Provider reference required'; end if;
 update public.quote_request_notifications set
  status=case when p_status='pending' and attempts>=5 then 'failed' else p_status end,
  provider_id=coalesce(p_provider_id,provider_id),
  recipient=case when p_status='sending' then 'info@ralabaster.com' else recipient end,
  accepted_at=case when p_status='accepted' then now() else accepted_at end,
  last_error=left(p_error,200),
  available_at=case when p_status='pending' then now()+make_interval(mins=>least(60,power(2,attempts)::integer)) else available_at end
 where id=p_id;
 return true;
end $f$;
revoke all on function public.portal_notification_result(text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.portal_notification_result(text,uuid,text,text,text) to anon;

-- Legacy Microsoft worker must not claim these fresh Unipile jobs.
create or replace function public.claim_quote_notification() returns setof public.quote_request_notifications
language plpgsql security invoker set search_path='' as $f$
begin
 update public.quote_request_notifications set status='needs_review',last_error='Verzendresultaat onbekend; controleer Verzonden items.'
 where delivery_channel is null and status='sending' and claimed_at<now()-interval '10 minutes';
 update public.quote_request_notifications set status='pending'
 where delivery_channel is null and status='claimed' and claimed_at<now()-interval '10 minutes';
 return query update public.quote_request_notifications set status='claimed',claimed_at=now(),attempts=attempts+1
 where id=(select id from public.quote_request_notifications where delivery_channel is null and status='pending' and available_at<=now()
 order by created_at for update skip locked limit 1) returning *;
end $f$;

create function portal_private.invoke_portal_notifications() returns bigint
language plpgsql security definer set search_path='' as $f$
declare t text;
begin
 select decrypted_secret into t from vault.decrypted_secrets where name='portal_notification_token';
 if t is null then return null; end if;
 if not exists(select 1 from public.quote_request_notifications where delivery_channel='unipile_portal' and status in ('pending','claimed','sending')) then return null; end if;
 return net.http_post(url:='https://ralabasterplanner.vercel.app/api/portal-notifications',
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||t),
 body:='{}'::jsonb,timeout_milliseconds:=120000);
end $f$;
revoke all on function portal_private.invoke_portal_notifications() from public,anon,authenticated;
commit;
