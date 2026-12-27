-- The administrator is appointed once by a database owner. Auth metadata,
-- email addresses and client-supplied roles never participate in authorization.
create table dayfold_private.membership_owner (
  slot boolean primary key default true check (slot),
  user_id uuid not null references auth.users(id) on delete cascade
);
create table dayfold_private.billing_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seed uuid not null default gen_random_uuid() unique,
  customer text unique check (customer ~ '^cus_[A-Za-z0-9]{1,128}$'),
  revision integer not null default 0,
  plan_state text not null default 'none' check (plan_state in
    ('none','active','trialing','incomplete','incomplete_expired','past_due','canceled','unpaid','paused')),
  valid_until timestamptz,
  ending boolean not null default false,
  trial_used boolean not null default false,
  checked_at timestamptz
);
create table dayfold_private.delivery_totals (
  day date primary key,
  sent bigint not null,
  retried bigint not null,
  expired bigint not null,
  discarded bigint not null
);
alter table dayfold_private.membership_owner enable row level security;
alter table dayfold_private.billing_accounts enable row level security;
alter table dayfold_private.delivery_totals enable row level security;
revoke all on dayfold_private.membership_owner, dayfold_private.billing_accounts,
  dayfold_private.delivery_totals from public, anon, authenticated, service_role;

-- A canceled or expired subscription must never remove an independent grant.
create or replace function dayfold_private.has_premium(account_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from dayfold_private.premium_accounts
    where user_id = account_id and (expires_at is null or expires_at > statement_timestamp())
  ) or exists (
    select from dayfold_private.billing_accounts
    where user_id = account_id and plan_state in ('active','trialing')
      and valid_until > statement_timestamp()
  );
$$;

create function public.dayfold_membership() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'premium', dayfold_private.has_premium(me.id),
    'manual', p.user_id is not null,
    'manualUntil', p.expires_at,
    'customer', b.customer is not null,
    'status', coalesce(b.plan_state, 'none'),
    'until', b.valid_until,
    'ending', coalesce(b.ending, false),
    'trialUsed', coalesce(b.trial_used, false),
    'owner', exists(select from dayfold_private.membership_owner where user_id = me.id)
  )
  from (select dayfold_private.signed_in_user() as id) me
  left join dayfold_private.premium_accounts p on p.user_id = me.id
    and (p.expires_at is null or p.expires_at > statement_timestamp())
  left join dayfold_private.billing_accounts b on b.user_id = me.id;
$$;

-- Service-only: bind a verified user to one immutable Stripe customer, or
-- look up that binding using a verified webhook's customer. No email matching.
create function public.dayfold_billing_account(
  user_key uuid default null, lookup_customer text default null, link_customer text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b dayfold_private.billing_accounts;
begin
  if user_key is not null and lookup_customer is null then
    insert into dayfold_private.billing_accounts (user_id) values (user_key) on conflict do nothing;
    if link_customer is not null then
      update dayfold_private.billing_accounts set customer = link_customer
        where user_id = user_key and customer is null;
    end if;
    select * into strict b from dayfold_private.billing_accounts where user_id = user_key;
  elsif user_key is null and lookup_customer is not null and link_customer is null then
    select * into b from dayfold_private.billing_accounts where customer = lookup_customer;
    if not found then return null; end if;
  else
    raise exception 'Invalid billing lookup' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'customer', b.customer, 'seed', b.seed, 'revision', b.revision,
    'trialUsed', b.trial_used, 'premium', dayfold_private.has_premium(b.user_id)
  );
end
$$;

-- The Edge Function fetches Stripe's current subscriptions after reading this
-- revision. A concurrent change forces a new fetch instead of a stale replay.
create function public.dayfold_billing_state(
  customer_key text, expected_revision integer, new_state text,
  expires timestamptz, canceling boolean, used_trial boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update dayfold_private.billing_accounts
    set plan_state = new_state,
        valid_until = case when new_state in ('active','trialing') then expires end,
        ending = canceling, trial_used = trial_used or used_trial,
        checked_at = statement_timestamp(), revision = revision + 1
    where customer = customer_key and revision = expected_revision;
  return found;
end
$$;

-- Count only outcomes that still own a current delivery lease. Store daily
-- aggregate counts alone. No payload, identifier, endpoint or error is copied.
alter function public.dayfold_finish(jsonb) set schema dayfold_private;
create function public.dayfold_finish(results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(results) is distinct from 'array' or jsonb_array_length(results) > 24 then
    raise exception 'Invalid delivery batch' using errcode = '22023';
  end if;
  with outcomes as (
    select r.outcome, q.attempts from dayfold_private.deliveries q
      join jsonb_to_recordset(results) r(lease uuid, outcome text) using (lease)
      order by q.lease for update of q
  )
  insert into dayfold_private.delivery_totals as d
    select (statement_timestamp() at time zone 'UTC')::date,
      count(*) filter (where outcome = 'sent'),
      count(*) filter (where outcome = 'retry' and attempts < 5),
      count(*) filter (where outcome = 'expired'),
      count(*) filter (where outcome = 'discard' or (outcome = 'retry' and attempts >= 5))
    from outcomes having count(*) > 0
    on conflict (day) do update set sent = d.sent + excluded.sent,
      retried = d.retried + excluded.retried, expired = d.expired + excluded.expired,
      discarded = d.discarded + excluded.discarded;
  perform dayfold_private.dayfold_finish(results);
end
$$;

create function public.dayfold_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := dayfold_private.signed_in_user();
begin
  if not exists (select from dayfold_private.membership_owner where user_id = me) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'accounts', (select count(*) from auth.users),
    'premium', (select count(*) from (
      select user_id from dayfold_private.premium_accounts where expires_at is null or expires_at > now()
      union select user_id from dayfold_private.billing_accounts
        where plan_state in ('trialing','active') and valid_until > now()
    ) entitled),
    'trials', (select count(*) from dayfold_private.billing_accounts
      where plan_state = 'trialing' and valid_until > now()),
    'subscribers', (select count(*) from dayfold_private.billing_accounts
      where plan_state = 'active' and valid_until > now()),
    'planners', (select count(*) from dayfold_private.planners where revision > 0),
    'writes', (select coalesce(sum(revision),0) from dayfold_private.planners),
    'devices', (select count(*) from dayfold_private.devices),
    'queued', (select count(*) from dayfold_private.deliveries where available_at is not null
      and attempts < 5 and due_at > now() - interval '15 minutes'),
    'delayed', (select count(*) from dayfold_private.deliveries where available_at <= now()
      and due_at between now() - interval '15 minutes' and now() - interval '2 minutes'),
    'recent', (select jsonb_build_object('sent', coalesce(sum(sent),0),
      'retried', coalesce(sum(retried),0), 'expired', coalesce(sum(expired),0),
      'discarded', coalesce(sum(discarded),0)) from dayfold_private.delivery_totals
      where day >= (now() at time zone 'UTC')::date - 6)
  );
end
$$;

revoke all on function dayfold_private.dayfold_finish(jsonb), public.dayfold_finish(jsonb),
  public.dayfold_membership(), public.dayfold_admin(), public.dayfold_billing_account(uuid,text,text),
  public.dayfold_billing_state(text,integer,text,timestamptz,boolean,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.dayfold_membership(), public.dayfold_admin() to authenticated;
grant execute on function public.dayfold_finish(jsonb), public.dayfold_billing_account(uuid,text,text),
  public.dayfold_billing_state(text,integer,text,timestamptz,boolean,boolean) to service_role;
