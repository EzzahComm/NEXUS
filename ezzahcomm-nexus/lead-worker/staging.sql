-- Preview only. Replace WORKER_DIGEST with the SHA256 hex digest of the preview token.
create or replace function public.ec_stage_qualification(answer jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare cfg ec_bridge.config; item record;
begin
 select * into strict cfg from ec_bridge.config where staging and enabled;
 if encode(sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-ec-worker','UTF8')),'hex')
 is distinct from 'WORKER_DIGEST' then raise insufficient_privilege; end if;
 select t.id,t.result,c.id as contact,t.payload->>'service' as service,
 case when c.notes ilike '%5-page%' then 5 end as page_count,c.notes ilike '%M-Pesa%' as payments,c.notes ilike '%six weeks%' as deadline,
 c.notes like '%95000%' as budget,c.notes ilike '%shop%' as shop
 into strict item from ec_bridge.receipts r join public.crm_contacts c on c.id=r.contact
 join nexus.tasks t on t.id=r.job where c.organization_id=cfg.org and t.tenant_id=cfg.tenant
 and c.email like '%@example.org' and c.notes like '%Synthetic QA NX749.%'
 order by r.received_at limit 1 for update of t;
 if item.result ? 'ai_review' then return '{"saved":true}'; end if;
 if answer is null then return to_jsonb(item)-'contact'-'result'; end if;
 if answer->>'id' is distinct from item.id::text or coalesce(answer->>'priority','') not in ('high','medium','low')
 or coalesce(length(answer->>'draft'),0) not between 15 and 700 or position('?' in answer->>'draft')=0
 then raise invalid_parameter_value; end if;
 insert into public.crm_activities(contact_id,actor_id,activity_type,body)
 values(item.contact,cfg.actor,'note',concat('AI draft for review only (',answer->>'priority','): ',answer->>'draft'));
 update nexus.tasks set result=result||jsonb_build_object('ai_review',answer->>'priority','sent',false) where id=item.id;
 return '{"saved":true}';
end $$;
revoke all on function public.ec_stage_qualification(jsonb) from public, authenticated,service_role,app_tenant;
grant execute on function public.ec_stage_qualification(jsonb) to anon;
