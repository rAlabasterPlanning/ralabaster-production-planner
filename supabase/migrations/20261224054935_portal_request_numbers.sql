do $migration$
declare
 definition text:=pg_get_functiondef('public.portal_sync_metadata_trigger()'::regprocedure);
 prior text:=$old$coalesce(q->>'quoteNo','') like 'AAN-%'$old$;
begin
 if position(prior in definition)=0 then raise exception 'Unexpected portal sync version';end if;
 execute replace(definition,prior,'('||prior||$new$ or coalesce(q->>'quoteNo','') like 'PA+%')$new$);
end $migration$;
create unique index portal_request_pa_number on public.planner_request_reviews (quote_no)
 where source='portal' and quote_no like 'PA+%';
