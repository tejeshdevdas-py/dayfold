-- No automatic enrollment. Only database administrators grant access.
create table dayfold_private.premium_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expires_at timestamptz
);
alter table dayfold_private.premium_accounts enable row level security;
revoke all on dayfold_private.premium_accounts from public, anon, authenticated, service_role;

create function dayfold_private.signed_in_user() returns uuid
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

create function dayfold_private.has_premium(account_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from dayfold_private.premium_accounts
    where user_id = account_id and (expires_at is null or expires_at > statement_timestamp())
  );
$$;

-- This guard is called first by the original read, write and subscribe RPCs.
-- Replacing it in place also protects existing clients and prepared calls.
create or replace function dayfold_private.account() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  account_id uuid := dayfold_private.signed_in_user();
begin
  if not dayfold_private.has_premium(account_id) then
    raise exception 'Dayfold Premium required' using errcode = '42501';
  end if;
  return account_id;
end
$$;

create function public.dayfold_premium() returns boolean
language sql stable security definer set search_path = '' as $$
  select dayfold_private.has_premium(dayfold_private.signed_in_user());
$$;

-- A user can always retrieve their last saved document, without a revision,
-- a device list, or the ability to select a different owner.
create function public.dayfold_export() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.signed_in_user();
begin
  return (select planner from dayfold_private.planners where owner_id = account_id);
end
$$;

create or replace function public.dayfold_unsubscribe(endpoint text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid := dayfold_private.signed_in_user();
begin
  -- Serialize against planner edits without creating a row for a new account.
  perform 1 from dayfold_private.planners where owner_id = account_id for update;
  delete from dayfold_private.devices d where d.owner_id = account_id and d.endpoint = $1;
  return true;
end
$$;

-- Filter before LIMIT so inactive accounts cannot block other users' reminders.
create or replace function public.dayfold_claim()
returns table (lease uuid, subscription jsonb, payload jsonb)
language sql security definer set search_path = '' as $$
  with ready as (
    select q.device_id, q.task_id from dayfold_private.deliveries q
    join dayfold_private.devices d on d.id = q.device_id
    where q.available_at <= now() and q.due_at > now() - interval '15 minutes'
      and q.attempts < 5 and dayfold_private.has_premium(d.owner_id)
    order by q.available_at, q.device_id, q.task_id
    limit 24 for update of q skip locked
  ), claimed as (
    update dayfold_private.deliveries q
    set attempts = q.attempts + 1, lease = gen_random_uuid(),
        available_at = now() + interval '2 minutes'
    from ready r where (q.device_id,q.task_id) = (r.device_id,r.task_id)
    returning q.*
  )
  select c.lease,
    jsonb_build_object('endpoint',d.endpoint,'keys',
      jsonb_build_object('p256dh',d.p256dh,'auth',d.auth_key)),
    jsonb_build_object('id',c.task_id,'title',c.title,
      'at',(extract(epoch from c.due_at)*1000)::bigint)
  from claimed c join dayfold_private.devices d on c.device_id = d.id;
$$;

-- Recheck each group just before dispatch. Access may have expired, the
-- subscription may be gone, or a task edit may have invalidated its lease.
create function public.dayfold_eligible(leases uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(q.lease), '[]'::jsonb)
  from dayfold_private.deliveries q
  join dayfold_private.devices d on d.id = q.device_id
  where q.lease = any(leases)
    and q.available_at > statement_timestamp()
    and q.due_at > statement_timestamp() - interval '15 minutes'
    and dayfold_private.has_premium(d.owner_id);
$$;

revoke all on function dayfold_private.signed_in_user(), dayfold_private.has_premium(uuid),
  dayfold_private.account(), public.dayfold_premium(), public.dayfold_export(),
  public.dayfold_unsubscribe(text), public.dayfold_claim(), public.dayfold_eligible(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.dayfold_premium(), public.dayfold_export(),
  public.dayfold_unsubscribe(text) to authenticated;
grant execute on function public.dayfold_claim(), public.dayfold_eligible(uuid[]) to service_role;
