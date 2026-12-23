-- Messages stay bound to the original company even if an order is reassigned.
create table public.order_messages (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.portal_orders(id) on delete restrict,
 customer_id text not null,
 from_team boolean not null default public.portal_is_admin(),
 body text not null check (char_length(body) between 1 and 3000 and body ~ '[^[:space:]]'),
 created_at timestamptz not null default clock_timestamp()
);
create index order_messages_thread on public.order_messages(order_id,customer_id,created_at desc,id);
create table public.order_message_reads (
 message_id uuid not null references public.order_messages(id) on delete cascade,
 reader uuid not null default auth.uid() references auth.users(id) on delete cascade,
 primary key(reader,message_id)
);
create index order_reads_message on public.order_message_reads(message_id);
alter table public.order_messages enable row level security;
alter table public.order_message_reads enable row level security;
revoke all on public.order_messages,public.order_message_reads from public,anon,authenticated;
grant select,insert(id,order_id,customer_id,body) on public.order_messages to authenticated;
grant select,insert(message_id) on public.order_message_reads to authenticated;
create policy messages_visible on public.order_messages for select to authenticated using (
 exists(select 1 from public.portal_orders o where o.id=order_messages.order_id
 and o.customer_id=order_messages.customer_id and not o.hidden_from_customer
 and ((select public.portal_is_admin()) or o.customer_id=(select public.portal_current_customer_id())))
);
create policy messages_write on public.order_messages for insert to authenticated with check (
 from_team=(select public.portal_is_admin()) and
 exists(select 1 from public.portal_orders o where o.id=order_messages.order_id
 and o.customer_id=order_messages.customer_id and not o.hidden_from_customer
 and ((select public.portal_is_admin()) or o.customer_id=(select public.portal_current_customer_id())))
);
create policy own_reads on public.order_message_reads for select to authenticated using (reader=(select auth.uid()));
create policy mark_visible on public.order_message_reads for insert to authenticated with check (
 reader=(select auth.uid()) and exists(select 1 from public.order_messages m where m.id=message_id and m.from_team<>(select public.portal_is_admin()))
);
create function public.order_chat_inbox()
returns table(order_id uuid,order_no text,customer_id text,last_at timestamptz,unread bigint)
language sql stable security invoker set search_path='' as $$
 select m.order_id,o.order_no::text,m.customer_id,max(m.created_at),
 count(*) filter(where m.from_team<>(select public.portal_is_admin()) and r.message_id is null)
 from public.order_messages m join public.portal_orders o on o.id=m.order_id
 left join public.order_message_reads r on r.message_id=m.id and r.reader=(select auth.uid())
 group by m.order_id,o.order_no,m.customer_id order by max(m.created_at) desc
$$;
revoke all on function public.order_chat_inbox() from public,anon;
grant execute on function public.order_chat_inbox() to authenticated;
alter table public.order_messages add column reply_to uuid references public.order_messages(id);
create index order_messages_reply on public.order_messages(reply_to) where reply_to is not null;
grant insert(reply_to) on public.order_messages to authenticated;

create schema order_chat_private;
revoke all on schema order_chat_private from public,anon,authenticated;
create table order_chat_private.authors(
 message uuid primary key references public.order_messages(id), sender uuid not null
);
create table order_chat_private.mail(
 id uuid primary key default gen_random_uuid(),message uuid not null references public.order_messages(id),
 recipient uuid not null, status text not null default 'pending',
 changed_at timestamptz not null default now(),unique(message,recipient)
);
create index chat_mail_pending on order_chat_private.mail(status,changed_at);
revoke all on all tables in schema order_chat_private from public,anon,authenticated;
create function order_chat_private.enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.reply_to is not null and (not new.from_team or not exists(
  select 1 from public.order_messages q where q.id=new.reply_to and q.order_id=new.order_id
  and q.customer_id=new.customer_id and not q.from_team
 )) then raise exception 'Ongeldige vraag' using errcode='42501';end if;
 if not new.from_team then
  insert into order_chat_private.authors values(new.id,auth.uid());
 else
  insert into order_chat_private.mail(message,recipient)
   select new.id,c.user_id from public.portal_customer_users c
   join auth.users u on u.id=c.user_id and lower(u.email)=lower(c.email)
   where c.active and c.customer_id=new.customer_id and u.email_confirmed_at is not null
   and (new.reply_to is null or exists(select 1 from order_chat_private.authors a where a.message=new.reply_to and a.sender=c.user_id));
 end if;
 return new;
end $$;
revoke all on function order_chat_private.enqueue() from public,anon,authenticated;
create trigger order_chat_notify after insert on public.order_messages for each row execute function order_chat_private.enqueue();

-- Only the existing authenticated mail worker can claim an individual delivery.
create function order_chat_private.worker(p_token text,p_job uuid,p_result text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job uuid; payload jsonb;
begin
 if portal_private.notification_authorized(p_token) is not true then raise exception 'Niet toegestaan' using errcode='42501';end if;
 if p_job is not null then
  if p_result not in ('accepted','review') or p_result is null then raise exception 'Invalid status';end if;
  update order_chat_private.mail set status=p_result,changed_at=now() where id=p_job and status='sending';
  return jsonb_build_object('ok',found);
 end if;
 update order_chat_private.mail set status='review' where status='sending' and changed_at<now()-interval '10 minutes';
 select id into job from order_chat_private.mail where status='pending' order by changed_at,id limit 1 for update skip locked;
 if job is null then return null;end if;
 select jsonb_build_object('id',j.id,'recipient',u.email,'number',o.order_no,'question',q.body,'answer',m.body,'language',c.preferred_language)
 into payload from order_chat_private.mail j
 join public.order_messages m on m.id=j.message and m.from_team
 join public.portal_orders o on o.id=m.order_id and o.customer_id=m.customer_id and not o.hidden_from_customer
 join public.portal_customers c on c.customer_id=o.customer_id
 join public.portal_customer_users a on a.user_id=j.recipient and a.active and a.customer_id=o.customer_id
 join auth.users u on u.id=a.user_id and lower(u.email)=lower(a.email) and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
 left join public.order_messages q on q.id=m.reply_to and q.order_id=m.order_id and q.customer_id=m.customer_id and not q.from_team
 where j.id=job;
 update order_chat_private.mail set status=case when payload is null then 'skipped' else 'sending' end,changed_at=now() where id=job;
 return payload;
end $$;
revoke all on function order_chat_private.worker(text,uuid,text) from public,authenticated;
grant usage on schema order_chat_private to anon;
grant execute on function order_chat_private.worker(text,uuid,text) to anon;
create function public.order_chat_mail(p_token text,p_job uuid default null,p_result text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select order_chat_private.worker(p_token,p_job,p_result)
$$;
revoke all on function public.order_chat_mail(text,uuid,text) from public,authenticated;
grant execute on function public.order_chat_mail(text,uuid,text) to anon;

create function order_chat_private.wake() returns void language plpgsql security definer set search_path='' as $$
declare token text;
begin
 if not exists(select 1 from order_chat_private.mail where status='pending' or (status='sending' and changed_at<now()-interval '10 minutes')) then return;end if;
 select decrypted_secret into token from vault.decrypted_secrets where name='portal_notification_token';
 if token is null then return;end if;
 perform net.http_post(url:='https://ralabasterplanner.vercel.app/api/portal-notifications?chat=1',
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
 body:='{}'::jsonb,timeout_milliseconds:=120000);
end $$;
revoke all on function order_chat_private.wake() from public,anon,authenticated;
select cron.schedule('ralabaster_order_chat','* * * * *','select order_chat_private.wake()');
