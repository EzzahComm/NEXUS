begin;
do $$
declare k text:=gen_random_uuid()::text; l text:=gen_random_uuid()::text; tenant uuid; item record; review uuid; decision jsonb;
begin
 select org into strict tenant from ec_bridge.config where staging;
 insert into ec_ops.operators(login,pin,org,expires,enabled,permission) values
 ('qa-nx-owner',sha256(convert_to(k,'UTF8')),tenant,now()+interval '5 min',true,'owner'),
 ('qa-nx-reviewer',sha256(convert_to(l,'UTF8')),tenant,now()+interval '5 min',true,'reviewer');
 select t.id,t.result->>'draft' as draft into strict item from nexus.tasks t join ec_bridge.receipts r on r.job=t.id join public.crm_contacts c on c.id=r.contact where c.organization_id=tenant and c.email='nxredis01@example.org' and t.result->>'sent'='false';
 perform public.ec_admin_workspace('qa-nx-owner',k,null,jsonb_build_object('operation','propose','job',item.id,'proposal',item.draft));
 select id into strict review from ec_ops.reviews where job=item.id and requested_by='qa-nx-owner';
 decision:=jsonb_build_object('operation','decide','id',review,'outcome','Approved');
 begin perform public.ec_admin_workspace('qa-nx-owner',k,null,decision);raise exception 'self approval allowed';exception when insufficient_privilege then null;end;
 perform public.ec_admin_workspace('qa-nx-reviewer',l,null,decision);
 perform public.ec_admin_workspace('qa-nx-owner',k,null,jsonb_build_object('operation','complete','id',review,'note','Simulation only. No delivery.'));
 if not exists(select from ec_ops.reviews where id=review and completed_at is not null and decided_by<>requested_by) then raise exception 'missing completion'; end if;
end $$;
select 'independent approval and completion passed' as tests;
rollback;
