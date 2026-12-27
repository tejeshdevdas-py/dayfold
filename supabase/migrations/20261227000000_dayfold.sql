-- Nothing in this schema is reachable through the Data API. RLS denies all
-- direct client access. Only the owner of the narrow RPCs can read the tables.
create schema dayfold_private;
revoke all on schema dayfold_private from public, anon, authenticated, service_role;

create table dayfold_private.planners (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0,
  planner jsonb,
  check ((revision = 0 and planner is null) or (revision > 0 and planner is not null))
);

create table dayfold_private.devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references dayfold_private.planners on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null
);
create index devices_by_owner on dayfold_private.devices(owner_id);

create table dayfold_private.deliveries (
  device_id uuid not null references dayfold_private.devices on delete cascade,
  task_id text not null,
  title text not null,
  due_at timestamptz not null,
  -- Null available_at marks a terminal result. Keep it until the schedule
  -- changes so an unrelated edit does not queue a second delivery.
  available_at timestamptz,
  attempts smallint not null default 0,
  lease uuid,
  primary key(device_id, task_id)
);
create unique index delivery_leases on dayfold_private.deliveries(lease) where lease is not null;
create index delivery_expiration on dayfold_private.deliveries(due_at);
create index available_deliveries on dayfold_private.deliveries(available_at)
  where available_at is not null;

alter table dayfold_private.planners enable row level security;
alter table dayfold_private.devices enable row level security;
alter table dayfold_private.deliveries enable row level security;
revoke all on all tables in schema dayfold_private from public, anon, authenticated, service_role;

create function dayfold_private.account() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  account_id uuid := auth.uid();
begin
  if account_id is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Sign in with an account' using errcode = '42501';
  end if;
  return account_id;
end
$$;

-- Every planner or device mutation first serializes on the owner's row. The
-- initial insert handles a simultaneous pair of first writes.
create function dayfold_private.lock_account(account_id uuid) returns bigint
language plpgsql set search_path = '' as $$
declare
  current_revision bigint;
begin
  insert into dayfold_private.planners(owner_id) values (account_id)
    on conflict do nothing;
  select revision into strict current_revision from dayfold_private.planners
    where owner_id = account_id for update;
  return current_revision;
end
$$;

create function dayfold_private.validate_plan(plan jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if plan is null or octet_length(plan::text) > 8388608
     or plan->'version' is distinct from '1'::jsonb
     or jsonb_typeof(plan->'tasks') is distinct from 'array'
     or jsonb_typeof(plan->'projects') is distinct from 'array'
     or jsonb_typeof(coalesce(plan->'settings','{}')) <> 'object' then
    raise exception 'Invalid planner or larger than 8 MiB' using errcode = '22023';
  end if;
  if exists (
    select 1 from (
      select value->>'id' as id from jsonb_array_elements(plan->'tasks')
      union all
      select value->>'id' from jsonb_array_elements(plan->'projects')
    ) ids group by id having id is null or id !~ '^[a-zA-Z0-9_-]{1,128}$' or count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(plan->'tasks') t
    where jsonb_typeof(t->'id') is distinct from 'string'
      or jsonb_typeof(t->'title') is distinct from 'string'
      or length(btrim(t->>'title')) = 0 or length(t->>'title') > 500
  ) then
    raise exception 'Invalid planner IDs or titles' using errcode = '22023';
  end if;

  -- Client-side model validation covers the full document. Validate every
  -- server-consumed reminder field again, including named zones and offsets.
  if exists (
    select 1 from jsonb_array_elements(plan->'tasks') t
    where t->>'reminder' is not null and (
      t->'reminder' not in ('0'::jsonb,'5','10','15','30','60','120','1440')
      or coalesce(t->>'when','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(t->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(t->>'timeZone','') !~ '^[A-Za-z][A-Za-z0-9._+/-]{0,127}$'
      or lower(t->>'timeZone') like 'posix/%'
      or lower(t->>'timeZone') like 'right/%'
      or lower(t->>'timeZone') not in (select lower(name) from pg_catalog.pg_timezone_names)
    )
  ) then
    raise exception 'Invalid reminder schedule' using errcode = '22023';
  end if;
end
$$;

-- PostgreSQL resolves local wall time in the recorded IANA zone before the
-- reminder offset is subtracted. Expired reminders are not replayed on login.
create function dayfold_private.refresh_queue(account_id uuid) returns void
language plpgsql set search_path = '' as $$
begin
  with scheduled as materialized (
    select t->>'id' as task_id, t->>'title' as title,
      (((t->>'when')::date + (t->>'time')::time) at time zone (t->>'timeZone'))
        - make_interval(mins => (t->>'reminder')::int) as due_at
    from dayfold_private.planners p, jsonb_array_elements(p.planner->'tasks') t
    where p.owner_id = account_id and t->>'reminder' is not null
      and coalesce(t->>'completed','') = '' and coalesce(t->>'deleted','') = ''
      and coalesce(t->'sample', 'false') = 'false'
  ), desired as materialized (
    select d.id as device_id, s.task_id, s.title, s.due_at
    from dayfold_private.devices d cross join scheduled s
    where d.owner_id = account_id and s.due_at > now() - interval '15 minutes'
  ), removed as (
    delete from dayfold_private.deliveries q
    using dayfold_private.devices d
    where q.device_id = d.id and d.owner_id = account_id
      and not exists (select from desired x where (x.device_id,x.task_id) = (q.device_id,q.task_id))
  )
  insert into dayfold_private.deliveries as q (device_id,task_id,title,due_at,available_at)
    select device_id,task_id,title,due_at,due_at from desired
    on conflict(device_id,task_id) do update set
      title = excluded.title,
      due_at = excluded.due_at,
      available_at = case when q.due_at <> excluded.due_at then excluded.due_at else q.available_at end,
      attempts = case when q.due_at <> excluded.due_at then 0 else q.attempts end,
      lease = case when q.due_at <> excluded.due_at then null else q.lease end
    where q.due_at <> excluded.due_at or q.title <> excluded.title;
end
$$;

create function public.dayfold_read() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.account();
begin
  return coalesce((
    select jsonb_build_object('revision',revision,'planner',planner)
    from dayfold_private.planners where owner_id = account_id
  ), '{"revision":0,"planner":null}'::jsonb);
end
$$;

create function public.dayfold_write(expected_revision bigint, new_planner jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.account();
  current_revision bigint := dayfold_private.lock_account(account_id);
begin
  if current_revision is distinct from expected_revision then
    return jsonb_build_object('ok',false,'revision',current_revision);
  end if;
  perform dayfold_private.validate_plan(new_planner);
  update dayfold_private.planners set revision = current_revision + 1, planner = new_planner
    where owner_id = account_id;
  perform dayfold_private.refresh_queue(account_id);
  return jsonb_build_object('ok',true,'revision',current_revision + 1);
end
$$;

create function public.dayfold_subscribe(subscription jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.account();
  target text := subscription->>'endpoint';
  public_key text := subscription#>>'{keys,p256dh}';
  auth_key text := subscription#>>'{keys,auth}';
begin
  if target is null or length(target) > 2048
     or target !~ '^https://(fcm[.]googleapis[.]com/(fcm/send|wp)|updates[.]push[.]services[.]mozilla[.]com/wpush/v[12]|web[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[a-zA-Z0-9_~%/:?&+=-]+$'
     or coalesce(public_key,'') !~ '^B[A-Za-z0-9_-]{86}$'
     or coalesce(auth_key,'') !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Unsupported push subscription' using errcode = '22023';
  end if;
  perform dayfold_private.lock_account(account_id);
  insert into dayfold_private.devices as d (owner_id,endpoint,p256dh,auth_key)
    values (account_id,target,public_key,auth_key)
    on conflict(endpoint) do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key
    where d.owner_id = account_id;
  if not found or (select count(*) from dayfold_private.devices where owner_id = account_id) > 10 then
    raise exception 'Cannot register this device' using errcode = '22023';
  end if;
  perform dayfold_private.refresh_queue(account_id);
  return true;
end
$$;

create function public.dayfold_unsubscribe(endpoint text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.account();
begin
  perform dayfold_private.lock_account(account_id);
  delete from dayfold_private.devices d where d.owner_id = account_id and d.endpoint = $1;
  return true;
end
$$;

-- Postgres grants EXECUTE to PUBLIC by default, and Supabase projects may have
-- additional default grants. Admit only the intended role explicitly.
revoke all on all functions in schema dayfold_private from public, anon, authenticated, service_role;
revoke all on function public.dayfold_read(), public.dayfold_write(bigint,jsonb),
  public.dayfold_subscribe(jsonb), public.dayfold_unsubscribe(text)
  from public, anon, authenticated, service_role;
grant execute on function public.dayfold_read(), public.dayfold_write(bigint,jsonb),
  public.dayfold_subscribe(jsonb), public.dayfold_unsubscribe(text) to authenticated;
