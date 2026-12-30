create or replace function public.management_auto_metric(p_kind text,p_from date,p_to date) returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare v numeric; n bigint:=0; active_days bigint:=0; lo timestamptz; hi timestamptz; 
begin
 if not public.portal_is_admin() then raise exception 'Geen toegang';end if;
 if p_to<=p_from or p_to-p_from>31 then return jsonb_build_object('value',null,'sample',0,'from',p_from,'to',p_to);end if;
 lo:=p_from::timestamp at time zone 'Europe/Amsterdam';hi:=p_to::timestamp at time zone 'Europe/Amsterdam';
 if p_kind in ('on_time','lead') then
   with parsed as (select deadline,
    case when pg_input_is_valid(left(coalesce(nullif(data->>'completedAt',''),completed_at::text),10),'date') then left(coalesce(nullif(data->>'completedAt',''),completed_at::text),10)::date end as done,
    case when pg_input_is_valid(left(coalesce(nullif(data->>'createdAt',''),nullif(data->>'created','')),10),'date') then left(coalesce(nullif(data->>'createdAt',''),nullif(data->>'created','')),10)::date end as created
    from public.planner_orders_v2 where workspace_id='ralabaster' and not deleted and status='completed' and coalesce(data->>'isTestOrder','false')<>'true' and coalesce(data->>'isGeneralWork','false')<>'true')
   select count(*),case when p_kind='on_time' then 100.0*count(*) filter(where done<=deadline)/nullif(count(*),0) else avg((done-created)/7.0) end into n,v from parsed where done>=p_from and done<p_to and ((p_kind='on_time' and deadline is not null) or (p_kind='lead' and created is not null and created<=done));
 elsif p_kind='registration' then
   with completed as (select task_id,case when pg_input_is_valid(left(data->>'completedAt',10),'date') then left(data->>'completedAt',10)::date end as done from public.planner_tasks_v2 where workspace_id='ralabaster' and not deleted and status='done' and task_type='internal' and coalesce(data->>'isGeneralWork','false')<>'true' and coalesce(data->>'isStaffAbsence','false')<>'true')
   select count(*),100.0*count(*) filter(where exists(select 1 from public.production_sessions s where s.workspace_id='ralabaster' and s.task_id=c.task_id and s.ended_at is not null and s.ended_at>s.started_at and not coalesce(s.review_needed,false) and not coalesce(s.is_backfill,false)))/nullif(count(*),0) into n,v from completed c where c.done>=p_from and c.done<p_to;
 elsif p_kind in ('prep_wait','downtime') then
   select count(distinct (s.started_at at time zone 'Europe/Amsterdam')::date),count(*) into active_days,n from public.production_sessions s where s.workspace_id='ralabaster' and s.started_at>=lo and s.started_at<hi and s.ended_at is not null and s.workplace_type='machine' and not coalesce(s.review_needed,false) and not coalesce(s.is_backfill,false);
   if active_days>=5 and p_to-p_from>=7 then
    with ranges as (select s.workplace_id,range_agg(tstzrange(greatest(p.started_at,lo),least(p.ended_at,hi),'[)')) as spans
     from public.production_phases p join public.production_sessions s on s.workspace_id=p.workspace_id and s.id=p.session_id
     where p.workspace_id='ralabaster' and s.workplace_type='machine' and s.workplace_id is not null and p.ended_at>greatest(p.started_at,lo) and p.started_at<hi and not coalesce(s.review_needed,false) and not coalesce(s.is_backfill,false)
     and ((p_kind='prep_wait' and p.phase='waiting' and p.reason in ('Gereedschap','Materiaal / steen','Onderdelen / vorige bewerking')) or (p_kind='downtime' and p.phase='downtime'))
     group by s.workplace_id)
    select coalesce(sum(extract(epoch from upper(span)-lower(span)))/3600,0)*7/(p_to-p_from) into v from ranges cross join lateral unnest(spans) span;
   end if;
 elsif p_kind='scrap' then
   select count(*),100.0*sum(coalesce(scrap,0))/nullif(sum(coalesce(good,0)+coalesce(scrap,0)+coalesce(rework,0)),0) into n,v from public.production_sessions s where workspace_id='ralabaster' and workplace_type='machine' and phase='production' and ended_at>=lo and ended_at<hi and not coalesce(review_needed,false) and not coalesce(is_backfill,false) and coalesce(good,0)+coalesce(scrap,0)+coalesce(rework,0)>0;
 end if;
 if n<3 then v:=null;end if;
 return jsonb_build_object('value',round(v,2),'sample',n,'active_days',active_days,'from',p_from,'to',p_to-1);
end $$;
revoke all on function public.management_auto_metric(text,date,date) from public,anon,authenticated;
grant execute on function public.management_auto_metric(text,date,date) to authenticated;
create or replace function public.management_auto_kpis() returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare r record; q int; qs date; qe date; actual_from date; today date:=(now() at time zone 'Europe/Amsterdam')::date; result jsonb:='{}'; measurements jsonb; baseline jsonb;
begin
 if not public.portal_is_admin() then raise exception 'Geen toegang';end if;
 for r in select * from (values
 (date '2027-01-04','on_time','Afgeronde productieorders met bekende deadline en voltooiingsdatum; niet verzending.'),
 (date '2027-01-11','registration','Afgeronde interne taken met ten minste één afgesloten, gecontroleerde realtime sessie (geen backfill).'),
 (date '2027-01-25','prep_wait','Geregistreerde machine-wachtfasen door materiaal, gereedschap of voorafgaande bewerking; alleen bij voldoende registratiedagen.'),
 (date '2027-02-01','lead','Gemiddelde kalenderweken tussen geregistreerde orderaanmaak en afronding; alleen bekende, geldige datums.'),
 (date '2027-02-08','scrap','Afkeur binnen geregistreerde, afgesloten machinebewerkingen; geen eindproduct-uitvalpercentage.'),
 (date '2027-02-22','downtime','Geregistreerde machine-storingsfasen; alleen bij voldoende registratiedagen.')
 ) as x(week_start,kind,source) loop
  baseline:=public.management_auto_metric(r.kind,r.week_start-28,least(r.week_start,today));
  measurements:='{}';
  for q in 1..4 loop
    qs:=make_date(2027,1+3*(q-1),1);qe:=least((qs+interval '3 months')::date,today);
    actual_from:=greatest(qs,r.week_start,qe-28);
    if qe-actual_from>=7 then measurements:=measurements||jsonb_build_object('Q'||q,public.management_auto_metric(r.kind,actual_from,qe));end if;
  end loop;
  result:=result||jsonb_build_object(r.week_start::text,jsonb_build_object('source',r.source,'baseline',baseline,'quarters',measurements));
 end loop;
 return result;
end $$;
revoke all on function public.management_auto_kpis() from public,anon,authenticated;
grant execute on function public.management_auto_kpis() to authenticated;