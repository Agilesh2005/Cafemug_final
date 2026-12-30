alter table cafemug.orders drop constraint orders_total_check, add constraint orders_total_check check(total>0);
alter table cafemug.users drop constraint users_phone_key, alter column phone drop not null,
 add constraint role_phone unique(role,phone), add column guest_name text, add column guest_phone text;
create table cafemug.login_attempts (role text primary key, since_ms bigint, tries integer);
create or replace function public.cafemug_api(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u cafemug.users%rowtype;
 o cafemug.orders%rowtype;
 n integer;
 now_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
begin
 case op
 when 'staffed' then return to_jsonb(exists(select from cafemug.users where role='kitchen'));
 when 'health' then return 'true'::jsonb;
 when 'guest' then
  insert into cafemug.users(handle,salt,hash,guest_name,guest_phone) values(p->>'handle','','',p->>'name',p->>'phone') returning id into n;
  delete from cafemug.sessions where expires<=now_ms;
  insert into cafemug.sessions values(p->>'token',n,now_ms+43200000);
  return 'true'::jsonb;
 when 'find' then
  if p->>'role' in ('kitchen','driver') then
   insert into cafemug.login_attempts as l values(p->>'role',now_ms,1)
   on conflict(role) do update set tries=case when l.since_ms<now_ms-60000 then 1 else l.tries+1 end,
   since_ms=case when l.since_ms<now_ms-60000 then now_ms else l.since_ms end returning tries into n;
   if n>8 then return null; end if;
  end if;
  select * into u from cafemug.users where phone=p->>'phone' and role=coalesce(p->>'role','customer');
  return case when found then jsonb_build_object('id',u.id,'salt',u.salt,'hash',u.hash) end;
 when 'register' then
  insert into cafemug.users(handle,phone,salt,hash) values(p->>'handle',p->>'phone',p->>'salt',p->>'hash')
   on conflict do nothing returning id into n;
  return to_jsonb(n);
 when 'session' then
  delete from cafemug.sessions where expires<=now_ms;
  insert into cafemug.sessions values(p->>'token',(p->>'uid')::integer,now_ms+43200000);
  return 'true'::jsonb;
 when 'logout' then
  delete from cafemug.sessions where token=p->>'token';
  return 'true'::jsonb;
 when 'role' then
  select * into u from cafemug.users where handle=p->>'handle' for update;
  if not found or exists(select from cafemug.orders where (owner=u.id or driver=u.id) and stage<4) then return 'false'::jsonb; end if;
  update cafemug.users set role=p->>'role' where id=u.id;
  delete from cafemug.sessions where uid=u.id;
  return 'true'::jsonb;
 else null;
 end case;
 select a.* into u from cafemug.users a join cafemug.sessions s on a.id=s.uid
 where s.token=p->>'token' and s.expires>now_ms for share of a,s;
 if not found then return null; end if;
 case op
 when 'user' then return jsonb_build_object('id',u.id,'handle',coalesce(u.guest_name,u.handle),'role',u.role,'phone',coalesce(u.guest_phone,u.phone));
 when 'checkout' then
  if u.role<>'customer' then return 'false'::jsonb; end if;
  delete from cafemug.checkouts where created<now_ms-604800000;
  insert into cafemug.checkouts values(p->>'gateway',u.id,p->'details',now_ms);
  return 'true'::jsonb;
 when 'pending' then
  return (select details from cafemug.checkouts where owner=u.id and gateway=p->>'gateway');
 when 'pin' then
  select * into o from cafemug.orders where id=(p->>'id')::integer and owner=u.id and stage=3 for update;
  if not found or u.role<>'customer' then return 'false'::jsonb; end if;
  if p->>'mode'='stop' then
   delete from cafemug.pins where oid=o.id and (p->>'hash' is null or grant_hash=p->>'hash');
  elsif p->>'mode'='start' then
   delete from cafemug.pins where oid=o.id;
   insert into cafemug.pins(oid,token,grant_hash,expires) values(o.id,p->>'token',p->>'hash',now_ms+30000);
  else
   update cafemug.pins set lat=(p->>'lat')::float8,lng=(p->>'lng')::float8,expires=now_ms+30000
    where oid=o.id and token=p->>'token' and grant_hash=p->>'hash' and expires>now_ms;
   if not found then return 'false'::jsonb; end if;
  end if;
  return 'true'::jsonb;
 when 'unpin' then
  update cafemug.orders set dropoff=null where id=(p->>'id')::integer and owner=u.id and u.role='customer';
  return to_jsonb(found);
 when 'orders' then
  delete from cafemug.pins where expires<=now_ms;
  return (select coalesce(jsonb_agg((case when u.role='kitchen' then to_jsonb(a)-'dropoff' else to_jsonb(a) end) || jsonb_build_object('location',case
   when a.stage=3 and z.expires>now_ms and u.role='customer' then 'true'::jsonb
   when a.stage=3 and z.expires>now_ms and z.lat is not null and u.role='driver' then jsonb_build_object('lat',z.lat,'lng',z.lng,'until',z.expires) end) order by a.id desc),'[]'::jsonb)
   from cafemug.orders a left join cafemug.pins z on z.oid=a.id where u.role='kitchen' or (u.role='customer' and a.owner=u.id)
    or (u.role='driver' and a.driver=u.id and a.stage=3));
 when 'drivers' then
  if u.role='kitchen' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'handle',handle)),'[]'::jsonb)
    from cafemug.users where role='driver');
  end if;
 when 'place' then
  if u.role<>'customer' then return 'false'::jsonb; end if;
  if p->>'gateway' is not null then delete from cafemug.checkouts where owner=u.id and gateway=p->>'gateway'; end if;
  insert into cafemug.orders(owner,request,name,phone,address,branch,items,total,created,payment_id,dropoff)
   values(u.id,p->>'request',p->>'name',p->>'phone',p->>'address',p->>'branch',p->>'items',(p->>'total')::integer,now_ms,p->>'payment_id',p->'dropoff')
   on conflict(owner,request) do nothing returning id into n;
  if found then insert into cafemug.history values(n,0,u.id,now_ms); end if;
  return 'true'::jsonb;
 when 'get','advance' then
  select * into o from cafemug.orders where id=(p->>'id')::integer for update;
  if not found then return null; end if;
  if op='get' then
   if u.role='kitchen' or (u.role='customer' and o.owner=u.id) or (u.role='driver' and o.driver=u.id and o.stage=3)
    then return jsonb_build_object('owner',o.owner,'stage',o.stage,'driver',o.driver,'id',o.id,'payment_id',o.payment_id); end if;
   return null;
  end if;
  if o.stage is distinct from (p->>'stage')::integer then return 'false'::jsonb; end if;
  if u.role='kitchen' and o.stage<3 then
   if p->>'assign'='true' then
    update cafemug.orders set driver=(p->>'driver')::integer where id=o.id and exists(select 1 from cafemug.users where role='driver' and id=(p->>'driver')::integer);
    return to_jsonb(found);
   end if;
   if o.stage=2 then
    select id into n from cafemug.users where id=(p->>'driver')::integer and role='driver' for share;
    if not found then return 'false'::jsonb; end if;
    o.driver:=n;
   end if;
  elsif u.role='driver' and o.stage=3 and o.driver=u.id and ((o.payment_id is null and p->>'cash'='true') or (o.payment_id is not null and p->>'handoff'='true')) then null;
  else return 'false'::jsonb;
  end if;
  delete from cafemug.pins where oid=o.id;
  update cafemug.orders set stage=o.stage+1,driver=o.driver,dropoff=case when o.stage=3 then null else o.dropoff end where id=o.id;
  insert into cafemug.history values(o.id,o.stage+1,u.id,now_ms);
  return 'true'::jsonb;
 else raise exception 'Unknown operation';
 end case;
 return null;
end;
$$;
revoke all on function public.cafemug_api(text,jsonb) from public, anon, authenticated;
grant execute on function public.cafemug_api(text,jsonb) to service_role;

