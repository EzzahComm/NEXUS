create extension if not exists pg_net with schema extensions;
create table ec_bridge.ai_jobs(
 id uuid primary key references nexus.tasks(id), attempts int not null default 0,
 nonce uuid unique, claimed boolean default false, retry_at timestamptz default now(),
 finished timestamptz, request_id bigint);
revoke all on ec_bridge.ai_jobs from public,anon,authenticated,service_role;
create function ec_bridge.dispatch_stage() returns void language plpgsql security definer set search_path='' as $$
declare job uuid; ticket uuid:=gen_random_uuid(); request bigint;
begin
 if not exists(select from ec_bridge.config where enabled and staging) then return;end if;
 insert into ec_bridge.ai_jobs(id)
 select r.job from ec_bridge.receipts r join public.crm_contacts c on c.id=r.contact join ec_bridge.config cfg on c.organization_id=cfg.org
 join nexus.tasks t on t.id=r.job and t.tenant_id=cfg.tenant
 where c.email like '%@example.org' and r.received_at>='DEPLOY_DATE'::timestamptz
 and not (t.result ? 'ai_review') on conflict do nothing;
 select id into job from ec_bridge.ai_jobs where finished is null and attempts<3 and retry_at<=now() order by retry_at limit 1 for update skip locked;
 if not found then return;end if;
 select net.http_post(url:='https://ec-nexus-stage-worker.vercel.app/api/run',body:=jsonb_build_object('nonce',ticket),timeout_milliseconds:=50000) into request;
 update ec_bridge.ai_jobs set nonce=ticket,attempts=attempts+1,claimed=false,retry_at=now()+interval '90 seconds',request_id=request where id=job;
end $$;
revoke all on function ec_bridge.dispatch_stage() from public,anon,authenticated,service_role;
create function public.ec_worker_tick(nonce uuid, answer jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare item record;
begin
 if encode(sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-ec-worker','UTF8')),'hex') is distinct from 'WORKER_DIGEST' then raise insufficient_privilege;end if;
 select j.id,j.claimed,c.id as contact,cfg.actor,t.payload->>'service' as service,c.notes
 into item from ec_bridge.ai_jobs j join ec_bridge.receipts r on r.job=j.id
 join public.crm_contacts c on c.id=r.contact join ec_bridge.config cfg on cfg.org=c.organization_id
 join nexus.tasks t on t.id=j.id and t.tenant_id=cfg.tenant
 where j.nonce=$1 and j.finished is null and cfg.staging and cfg.enabled and c.email like '%@example.org' and j.retry_at>now()
 for update of j;
 if not found then return null;end if;
 if answer is null then
  if item.claimed then return null;end if;
  update ec_bridge.ai_jobs set claimed=true where id=item.id;
  return jsonb_build_object('service',item.service,'shop',item.notes~*'shop|commerce','payments',item.notes~*'m-?pesa|checkout','page_count_known',item.notes~*'[0-9]+[- ]pages?', 'budget_known',item.notes~*'KES|budget','timeline_known',item.notes~*'weeks?|months?|deadline');
 end if;
 if not item.claimed or coalesce(answer->>'priority','') not in ('high','medium','low') or coalesce(answer->>'draft','') !~ '^[^?<>@]{14,200}([^?<>@]{0,200})?[?]$' then raise invalid_parameter_value;end if;
 insert into public.crm_activities(contact_id,actor_id,activity_type,body) values(item.contact,item.actor,'note',concat('NEXUS review only (',answer->>'priority','): ',answer->>'draft'));
 update nexus.tasks set result=result||jsonb_build_object('ai_review',answer->>'priority','sent',false,'draft',answer->>'draft') where id=item.id;
 update ec_bridge.ai_jobs set finished=now(),nonce=null where id=item.id;
 return '{"saved":true}';
end $$;
revoke all on function public.ec_worker_tick(uuid,jsonb) from public,authenticated,service_role,app_tenant;
grant execute on function public.ec_worker_tick(uuid,jsonb) to anon;
select cron.schedule('ec-nexus-stage','* * * * *','select ec_bridge.dispatch_stage()');
