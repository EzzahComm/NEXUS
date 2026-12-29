-- Run only on staging with exactly one pending unattempted synthetic job.
-- pg_net sends only after commit, so all test calls are discarded.
begin;
do $$
declare k uuid;old_ticket uuid;
begin
 select id into strict k from ec_bridge.ai_jobs where finished is null and attempts=0 limit 1 for update;
 perform ec_bridge.dispatch_stage();
 select nonce into strict old_ticket from ec_bridge.ai_jobs where id=k and attempts=1;
 perform ec_bridge.dispatch_stage();
 if not exists(select from ec_bridge.ai_jobs where id=k and attempts=1 and nonce=old_ticket) then raise exception 'lease';end if;
 for i in 2..4 loop
 update ec_bridge.ai_jobs set retry_at=now()-interval '1 minute' where id=k;
 perform ec_bridge.dispatch_stage();
 if not exists(select from ec_bridge.ai_jobs where id=k and attempts=least(i,3) and nonce<>old_ticket) then raise exception 'retry';end if;
 end loop;
end $$;
select 'lease, retry and cap passed' as tests;rollback;
