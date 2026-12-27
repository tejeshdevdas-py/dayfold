-- A first invoice or a different subscription cannot extend an existing grant.
-- Leave earlier rows unbound until a verified paid or trial snapshot arrives.
alter table dayfold_private.billing_accounts
  add column subscription_id text check (subscription_id ~ '^sub_[A-Za-z0-9]{1,128}$'),
  drop constraint billing_accounts_plan_state_check,
  add constraint billing_accounts_plan_state_check check (plan_state in
    ('none','active','trialing','processing','incomplete','incomplete_expired',
     'past_due','canceled','unpaid','paused'));

-- Only the billing worker can submit an authoritative provider snapshot.
-- Check the old row and update it under the same revision guard. Processing
-- has a fixed deadline measured from the prior entitlement's exact end.
create function public.dayfold_billing_subscription(
  customer_key text, expected_revision integer, new_state text,
  expires timestamptz, canceling boolean, used_trial boolean, subscription_key text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update dayfold_private.billing_accounts as b
    set plan_state = new_state,
        subscription_id = subscription_key,
        valid_until = case
          when new_state in ('active','trialing') then expires
          when new_state = 'processing' and b.subscription_id = subscription_key
            and isfinite(expires) and (
              (b.plan_state in ('active','trialing') and b.valid_until = expires - interval '2 hours')
              or (b.plan_state = 'processing' and b.valid_until = expires)
            ) then expires
        end,
        ending = canceling, trial_used = b.trial_used or used_trial,
        checked_at = statement_timestamp(), revision = b.revision + 1
    where b.customer = customer_key and b.revision = expected_revision;
  return found;
end
$$;
revoke all on function public.dayfold_billing_subscription(text,integer,text,timestamptz,boolean,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.dayfold_billing_subscription(text,integer,text,timestamptz,boolean,boolean,text)
  to service_role;

-- Older workers can still apply renewals and cancellations, but their snapshots
-- carry no subscription ID and therefore cannot establish a processing grant.
create or replace function public.dayfold_billing_state(
  customer_key text, expected_revision integer, new_state text,
  expires timestamptz, canceling boolean, used_trial boolean
) returns boolean language sql security definer set search_path = '' as $$
  select public.dayfold_billing_subscription($1,$2,$3,$4,$5,$6,null);
$$;

create or replace function dayfold_private.has_premium(account_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from dayfold_private.premium_accounts
    where user_id = account_id and (expires_at is null or expires_at > statement_timestamp())
  ) or exists (
    select from dayfold_private.billing_accounts
    where user_id = account_id and plan_state in ('active','trialing','processing')
      and valid_until > statement_timestamp()
  );
$$;

-- Count temporary access in the total, separately from trials and paid plans.
create or replace function public.dayfold_admin() returns jsonb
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
      select user_id from dayfold_private.premium_accounts
        where expires_at is null or expires_at > statement_timestamp()
      union select user_id from dayfold_private.billing_accounts
        where plan_state in ('trialing','active','processing') and valid_until > statement_timestamp()
    ) entitled),
    'trials', (select count(*) from dayfold_private.billing_accounts
      where plan_state = 'trialing' and valid_until > statement_timestamp()),
    'subscribers', (select count(*) from dayfold_private.billing_accounts
      where plan_state = 'active' and valid_until > statement_timestamp()),
    'processing', (select count(*) from dayfold_private.billing_accounts
      where plan_state = 'processing' and valid_until > statement_timestamp()),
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
