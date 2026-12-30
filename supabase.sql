-- Apply once to the Cafemug project. No existing tables are modified.
begin;
create schema cafemug;
revoke all on schema cafemug from public, anon, authenticated;
create table cafemug.users (
 id integer generated always as identity primary key,
 handle text unique not null, phone text unique not null, salt text not null, hash text not null,
 role text not null default 'customer' check(role in ('customer','kitchen','driver'))
);
create table cafemug.sessions (
 token text primary key, uid integer references cafemug.users not null, expires bigint not null
);
create index on cafemug.sessions(expires);
create table cafemug.orders (
 id integer generated always as identity primary key,
 owner integer references cafemug.users not null, request text not null,
 name text not null, phone text not null, address text not null, branch text not null,
 items text not null,total integer not null check(total>=500),
 stage integer default 0 not null check(stage between 0 and 4),
 driver integer references cafemug.users, created bigint not null, unique(owner,request)
);
create index on cafemug.orders(driver,stage);
create table cafemug.history (
 oid integer references cafemug.orders,stage integer,actor integer references cafemug.users,
 time bigint not null,primary key(oid,stage)
);
alter table cafemug.users enable row level security;
alter table cafemug.sessions enable row level security;
alter table cafemug.orders enable row level security;
alter table cafemug.history enable row level security;

create function public.cafemug_api(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u cafemug.users%rowtype;
 o cafemug.orders%rowtype;
 n integer;
 now_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
begin
 case op
 when 'health' then return 'true'::jsonb;
 when 'find' then
  select * into u from cafemug.users where phone=p->>'phone';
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
 when 'user' then return jsonb_build_object('id',u.id,'handle',u.handle,'role',u.role);
 when 'orders' then
  return (select coalesce(jsonb_agg(to_jsonb(a) order by a.id desc),'[]'::jsonb)
   from cafemug.orders a where u.role='kitchen' or (u.role='customer' and a.owner=u.id)
    or (u.role='driver' and a.driver=u.id and a.stage=3));
 when 'drivers' then
  if u.role='kitchen' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'handle',handle)),'[]'::jsonb)
    from cafemug.users where role='driver');
  end if;
 when 'place' then
  if u.role<>'customer' then return 'false'::jsonb; end if;
  insert into cafemug.orders(owner,request,name,phone,address,branch,items,total,created)
   values(u.id,p->>'request',p->>'name',p->>'phone',p->>'address',p->>'branch',p->>'items',(p->>'total')::integer,now_ms)
   on conflict(owner,request) do nothing returning id into n;
  if found then insert into cafemug.history values(n,0,u.id,now_ms); end if;
  return 'true'::jsonb;
 when 'get','advance' then
  select * into o from cafemug.orders where id=(p->>'id')::integer for update;
  if not found then return null; end if;
  if op='get' then
   if u.role='kitchen' or (u.role='customer' and o.owner=u.id) or (u.role='driver' and o.driver=u.id and o.stage=3)
    then return jsonb_build_object('owner',o.owner,'stage',o.stage,'driver',o.driver,'id',o.id); end if;
   return null;
  end if;
  if o.stage is distinct from (p->>'stage')::integer then return 'false'::jsonb; end if;
  if u.role='kitchen' and o.stage<3 then
   if o.stage=2 then
    select id into n from cafemug.users where id=(p->>'driver')::integer and role='driver' for share;
    if not found then return 'false'::jsonb; end if;
    o.driver:=n;
   end if;
  elsif u.role='driver' and o.stage=3 and o.driver=u.id and p->>'cash'='true' then null;
  else return 'false'::jsonb;
  end if;
  update cafemug.orders set stage=o.stage+1,driver=o.driver where id=o.id;
  insert into cafemug.history values(o.id,o.stage+1,u.id,now_ms);
  return 'true'::jsonb;
 else raise exception 'Unknown operation';
 end case;
 return null;
end;
$$;
revoke all on function public.cafemug_api(text,jsonb) from public, anon, authenticated;
grant execute on function public.cafemug_api(text,jsonb) to service_role;
commit;
