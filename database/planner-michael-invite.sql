create or replace function public.finalize_michael_invite(p_user_id uuid,p_actor_id uuid) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from public.portal_admins where user_id=p_actor_id) then raise exception 'Beheerder ontbreekt';end if;
 if exists(select 1 from public.portal_customer_users where user_id=p_user_id) then raise exception 'Klantaccount kan geen plannerbeheerder worden';end if;
 insert into public.portal_admins(user_id) values(p_user_id) on conflict do nothing;
 if found then
 insert into public.planner_change_log(actor_user_id,actor_email,source,table_name,record_key,operation,after_state,changed_fields)
 values(p_actor_id,'info@ralabaster.com','Accountbeheer','portal_admins',jsonb_build_object('user_id',p_user_id),'INSERT',jsonb_build_object('email','invoice@ralabaster.com','role','planner_admin'),array['email','role']);
 end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.finalize_michael_invite(uuid,uuid) from public, anon, authenticated;
grant execute on function public.finalize_michael_invite(uuid,uuid) to service_role;