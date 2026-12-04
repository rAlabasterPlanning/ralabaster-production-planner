create function public.portal_notification_attachments(p_token text,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare j public.quote_request_notifications; r public.portal_product_requests; result jsonb;
begin
 if not portal_private.notification_authorized(p_token) then raise exception 'Notification authorization required' using errcode='42501'; end if;
 select * into j from public.quote_request_notifications where id=p_id and delivery_channel='unipile_portal' and status in ('claimed','sending','accepted');
 if j.id is null then raise exception 'Unknown notification' using errcode='42501'; end if;
 if j.source='portal' then
  select * into r from public.portal_product_requests where id=j.request_id;
  select coalesce(jsonb_agg(jsonb_build_object('bucket','portal-files','path',x.path,'name',regexp_replace(x.path,'^.*/',''))),'[]'::jsonb) into result
  from (select distinct path from (
   select r.attachment_path as path
   union all select l->>'attachment_path' from jsonb_array_elements(coalesce(r.product_lines,'[]'::jsonb)) l
  ) p where nullif(path,'') is not null and split_part(path,'/',1)=r.customer_id) x;
 elsif j.source='portal_order' then
  select coalesce(jsonb_agg(jsonb_build_object('bucket','product-documents','path',x.storage_path,'name',x.file_name)),'[]'::jsonb) into result
  from (select distinct d.storage_path,d.file_name from public.portal_order_lines l
    join public.portal_orders o on o.id=l.order_id
    join public.portal_products p on (p.id=l.product_id or p.source_template_id=l.source_template_id) and p.customer_id=o.customer_id
    join public.portal_product_documents d on d.product_id=p.id and d.is_current
    where l.order_id=j.request_id) x;
 end if;
 return coalesce(result,'[]'::jsonb);
end $f$;
revoke all on function public.portal_notification_attachments(text,uuid) from public,anon,authenticated;
grant execute on function public.portal_notification_attachments(text,uuid) to anon;
