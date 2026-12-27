-- Optional hosted Supabase setup. Run as postgres after provisioning Vault
-- and deploying dayfold-reminders. Re-running updates the same named job.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- An alternative to setting the four function secrets via the CLI. This
-- function is callable only by the backend's service role.
create or replace function public.dayfold_worker_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'secret',max(decrypted_secret) filter (where name = 'dayfold_cron_secret'),
    'subject',max(decrypted_secret) filter (where name = 'dayfold_vapid_subject'),
    'publicKey',max(decrypted_secret) filter (where name = 'dayfold_vapid_public'),
    'privateKey',max(decrypted_secret) filter (where name = 'dayfold_vapid_private')
  ) from vault.decrypted_secrets
    where name in ('dayfold_cron_secret','dayfold_vapid_subject','dayfold_vapid_public','dayfold_vapid_private');
$$;
revoke all on function public.dayfold_worker_config() from public, anon, authenticated, service_role;
grant execute on function public.dayfold_worker_config() to service_role;

-- Avoid invoking the Edge Function when there is no work. Keep secrets out of
-- cron.job.command and its history. No client can run this function.
create or replace function dayfold_private.tick() returns void
language plpgsql set search_path = '' as $$
declare
  project_url text;
  token text;
begin
  delete from dayfold_private.deliveries where due_at <= now() - interval '15 minutes';
  if not exists (
    select from dayfold_private.deliveries q
    join dayfold_private.devices d on d.id = q.device_id
    where q.available_at <= now() and q.attempts < 5 and dayfold_private.has_premium(d.owner_id)
  ) then
    return;
  end if;
  select decrypted_secret into strict project_url from vault.decrypted_secrets where name = 'dayfold_project_url';
  select decrypted_secret into strict token from vault.decrypted_secrets where name = 'dayfold_cron_secret';
  if project_url !~ '^https://[a-z0-9]+[.]supabase[.]co$' or token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Dayfold Cron configuration';
  end if;
  perform net.http_post(
    url := project_url || '/functions/v1/dayfold-reminders',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || token),
    body := '{}'::jsonb,
    -- Vault and claim plus four groups of six deliveries. Each group uses
    -- two RPCs and parallel pushes, for 10 x 8s + 4 x 6s = 104s in total.
    -- Leave startup headroom while staying below the two-minute lease.
    timeout_milliseconds := 115000
  );
end
$$;
revoke all on function dayfold_private.tick() from public, anon, authenticated, service_role;
select cron.schedule('dayfold-reminders', '* * * * *', 'select dayfold_private.tick()');
commit;
