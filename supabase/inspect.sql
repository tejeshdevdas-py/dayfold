-- Project readiness. Never select credentials, user data or subscription URLs.
select
  to_regclass('dayfold_private.planners') is not null as planner,
  to_regprocedure('public.dayfold_premium()') is not null as grants,
  exists (select from pg_catalog.pg_tables where schemaname = 'public') as other_tables,
  exists (select from auth.users) as has_users,
  (select count(*) from vault.secrets where name in
    ('dayfold_project_url','dayfold_cron_secret','dayfold_vapid_public',
     'dayfold_vapid_private','dayfold_vapid_subject')) as vault_count,
  (select decrypted_secret from vault.decrypted_secrets where name = 'dayfold_project_url') as endpoint,
  (select decrypted_secret from vault.decrypted_secrets where name = 'dayfold_vapid_public') as public_key;
