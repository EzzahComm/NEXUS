-- Only the opaque lease is returned. No access to contacts, notes, or the model credential.
create function public.ec_redis_lease() returns uuid language plpgsql security definer set search_path='' as $$
declare job uuid; ticket uuid:=gen_random_uuid();
begin
 if encode(sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-ec-lease','UTF8')),'hex') is distinct from 'LEASE_DIGEST' then raise insufficient_privilege; end if;
 if not exists(select from ec_bridge.config where staging and enabled) then return null;end if;
 insert into ec_bridge.ai_jobs(id)
 select r.job from ec_bridge.receipts r join public.crm_contacts c on c.id=r.contact join ec_bridge.config cfg on c.organization_id=cfg.org
 join nexus.tasks t on t.id=r.job and t.tenant_id=cfg.tenant
 where c.email like '%@example.org' and r.received_at>=now()-interval '10 minutes'
 and not (t.result ? 'ai_review') on conflict do nothing;
 select id into job from ec_bridge.ai_jobs where finished is null and attempts<3 and retry_at<=now() order by retry_at limit 1 for update skip locked;
 if not found then return null;end if;
 update ec_bridge.ai_jobs set nonce=ticket,attempts=attempts+1,claimed=false,retry_at=now()+interval '90 seconds',request_id=null where id=job;
 return ticket;
end $$;
revoke all on function public.ec_redis_lease() from public,authenticated,service_role,app_tenant;
grant execute on function public.ec_redis_lease() to anon;
