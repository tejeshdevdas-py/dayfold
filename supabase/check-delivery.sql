-- Check that the *actual* worker accepts Cron's credentials and can run
-- its authenticated backend RPCs. No test accounts, subscriptions or tasks.
-- This invokes the normal dispatcher once. It may deliver due reminders.
-- No secret is returned to the CLI or embedded in Cron history.
select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'dayfold_project_url')
          || '/functions/v1/dayfold-reminders',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'dayfold_cron_secret')
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 115000
) as request_id;
