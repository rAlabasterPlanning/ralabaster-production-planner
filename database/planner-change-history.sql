create schema if not exists planner_audit_private;
revoke all on schema planner_audit_private from public, anon, authenticated;
create table public.planner_change_log (
 id uuid primary key default gen_random_uuid(),
 changed_at timestamptz not null default clock_timestamp(),
 actor_user_id uuid,
 actor_email text,
 source text not null,
 table_name text not null,
 record_key jsonb not null,
 operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
 before_state jsonb,
 after_state jsonb,
 changed_fields text[] not null default '{}',
 transaction_id bigint not null default txid_current(),
 restores_change_id uuid
);
alter table public.planner_change_log enable row level security;
revoke all on public.planner_change_log from public, anon, authenticated;
grant select on public.planner_change_log to authenticated;
create policy planner_change_log_admin_read on public.planner_change_log for select to authenticated using ((select public.portal_is_admin()));
create index planner_change_log_date_idx on public.planner_change_log(changed_at desc);
create index planner_change_log_actor_idx on public.planner_change_log(actor_user_id, changed_at desc);
create or replace function planner_audit_private.capture_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
 o jsonb; n jsonb; before_change jsonb; after_change jsonb; d0 jsonb; d1 jsonb; d0changed jsonb; d1changed jsonb;
 rk jsonb := '{}'::jsonb; fields text[]; k text; base jsonb; actor uuid := auth.uid();
 hdr jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
 restore_id text := nullif(current_setting('ralabaster.audit_restore_id',true),'');
 au text;
begin
 if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
 if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
 base := coalesce(n,o);
 foreach k in array tg_argv loop rk := rk || jsonb_build_object(k,base->k); end loop;
 if tg_op='UPDATE' then
   o := o - 'updated_at'; n := n - 'updated_at';
   if tg_table_name='management_week_projects' then o:=o-'revision'; n:=n-'revision'; end if;
   if o=n then return new; end if;
   select coalesce(array_agg(key order by key),'{}') into fields from jsonb_object_keys(o||n) key where o->key is distinct from n->key;
   select coalesce(jsonb_object_agg(key,o->key),'{}'::jsonb),coalesce(jsonb_object_agg(key,n->key),'{}'::jsonb)
   into before_change,after_change from unnest(fields) key;
   if 'data'=any(fields) and jsonb_typeof(o->'data')='object' and jsonb_typeof(n->'data')='object' then
      d0:=o->'data'; d1:=n->'data';
      select coalesce(jsonb_object_agg(key,d0->key) filter(where d0 ? key),'{}'::jsonb),coalesce(jsonb_object_agg(key,d1->key) filter(where d1 ? key),'{}'::jsonb)
      into d0changed,d1changed from jsonb_object_keys(d0||d1) key where d0->key is distinct from d1->key;
      before_change:=jsonb_set(before_change,'{data}',d0changed); after_change:=jsonb_set(after_change,'{data}',d1changed);
   end if;
 else before_change:=o; after_change:=n; select coalesce(array_agg(key order by key),'{}') into fields from jsonb_object_keys(base) key;
 end if;
 au:=auth.jwt()->>'email';
 insert into public.planner_change_log(actor_user_id,actor_email,source,table_name,record_key,operation,before_state,after_state,changed_fields,restores_change_id)
 values(actor,au,case when restore_id is not null then 'Herstel' when actor is null then 'Systeem / beheer' when hdr->>'x-ralabaster-source'='chatgpt' then 'ChatGPT' else 'Planner / API' end,tg_table_name,rk,tg_op,before_change,after_change,fields,restore_id::uuid);
 return coalesce(new,old);
end $$;
revoke all on function planner_audit_private.capture_change() from public, anon, authenticated;
create or replace function public.restore_management_week_change(p_change_id uuid) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, auth as $$
declare a public.planner_change_log%rowtype; cur public.management_week_projects%rowtype; restored public.management_week_projects%rowtype; k text; current_json jsonb; dest jsonb;
begin
 if not public.portal_is_admin() then raise exception 'Geen toegang'; end if;
 select * into a from public.planner_change_log where id=p_change_id;
 if not found or a.table_name<>'management_week_projects' or a.operation<>'UPDATE' then raise exception 'Deze wijziging vereist een gecontroleerd herstel via het normale proces.'; end if;
 select * into cur from public.management_week_projects where id=(a.record_key->>'id')::uuid for update;
 if not found then raise exception 'Weekproject bestaat niet meer.'; end if;
 current_json:=to_jsonb(cur);
 foreach k in array a.changed_fields loop
   if k not in ('title','week_start','goal','ralph_role','steps','progress','notes','reviewed','ralph_steps','ralph_progress','ralph_notes','kpi_label','kpi_unit','kpi_baseline','kpi_target','kpi_measurements') then raise exception 'Dit veld kan niet automatisch worden hersteld: %',k;end if;
   if current_json->k is distinct from a.after_state->k then raise exception 'Niet hersteld: veld % is na deze wijziging opnieuw aangepast.',k;end if;
 end loop;
 dest:=current_json||a.before_state;
 restored:=jsonb_populate_record(null::public.management_week_projects,dest);
 perform set_config('ralabaster.audit_restore_id',p_change_id::text,true);
 update public.management_week_projects set week_start=restored.week_start,title=restored.title,goal=restored.goal,ralph_role=restored.ralph_role,steps=restored.steps,progress=restored.progress,notes=restored.notes,reviewed=restored.reviewed,ralph_steps=restored.ralph_steps,ralph_progress=restored.ralph_progress,ralph_notes=restored.ralph_notes,kpi_label=restored.kpi_label,kpi_unit=restored.kpi_unit,kpi_baseline=restored.kpi_baseline,kpi_target=restored.kpi_target,kpi_measurements=restored.kpi_measurements,revision=cur.revision+1,updated_at=now() where id=cur.id;
 return jsonb_build_object('restored',true,'id',cur.id,'change_id',p_change_id);
end $$;
revoke all on function public.restore_management_week_change(uuid) from public, anon, authenticated;
grant execute on function public.restore_management_week_change(uuid) to authenticated;
create trigger zz_audit_change after insert or update or delete on public.planner_orders_v2 for each row execute function planner_audit_private.capture_change('workspace_id','order_id');
create trigger zz_audit_change after insert or update or delete on public.planner_tasks_v2 for each row execute function planner_audit_private.capture_change('workspace_id','task_id');
create trigger zz_audit_change after insert or update or delete on public.planner_shared_state for each row execute function planner_audit_private.capture_change('workspace_id');
create trigger zz_audit_change after insert or update or delete on public.management_week_projects for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_customers for each row execute function planner_audit_private.capture_change('customer_id');
create trigger zz_audit_change after insert or update or delete on public.portal_orders for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_order_lines for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_quotes for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_quote_lines for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_products for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_product_documents for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_order_change_requests for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.portal_product_requests for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.inventory_items for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.inventory_movements for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.inventory_product_links for each row execute function planner_audit_private.capture_change('item_id','product_template_id');
create trigger zz_audit_change after insert or update or delete on public.order_drawings for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.production_sessions for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.production_task_progress for each row execute function planner_audit_private.capture_change('workspace_id','task_id','workplace_name');
create trigger zz_audit_change after insert or update or delete on public.production_workplace_incidents for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.production_labor for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.production_attendance for each row execute function planner_audit_private.capture_change('workspace_id','day','employee');
create trigger zz_audit_change after insert or update or delete on public.production_materials for each row execute function planner_audit_private.capture_change('id');
create trigger zz_audit_change after insert or update or delete on public.production_material_moves for each row execute function planner_audit_private.capture_change('id');