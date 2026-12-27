# Dayfold cloud setup

Local planning works without a server. Use your own hosted Supabase project for sign-in and Premium cloud sync. Add the optional worker for Premium reminders while the app is closed. Run CLI commands from the **repository root**.

## Upgrade to 4.0.3

Back up the database before upgrading. On Dayfold 4.0.2 with migrations 00 through 06 installed, apply only [billing processing](migrations/20261227000007_billing_processing.sql) in a transaction. For 4.0.0 and 4.0.1 installations through 05, first apply the [reminder privacy migration](migrations/20261227000006_reminder_privacy.sql). Run it once in a transaction. The new trigger invalidates an outstanding delivery claim when its title changes, including when a user enables encrypted sync. A worker that already passed its final eligibility check may still deliver its in-flight notification. Completed reminders stay completed.

After migration 07, deploy both [billing files](functions/dayfold-billing) together and publish the new web client. For existing subscribers, use **Refresh access** before renewal to record the verified subscription ID. Without that ID, a pending invoice cannot extend access. The server requires the client to confirm whether the displayed offer includes a trial. Close old tabs and reopen the planner before checking out.

### Upgrade from Dayfold 3

Verify the three earlier migrations are present. Apply [live updates](migrations/20261227000003_live.sql), [shared projects](migrations/20261227000004_sharing.sql), [membership](migrations/20261227000005_membership.sql), [reminder privacy](migrations/20261227000006_reminder_privacy.sql) and [billing processing](migrations/20261227000007_billing_processing.sql) in that order. On a manually managed database, use one transaction in the SQL editor. On a CLI-managed database, review the dry run below. Do not replay the earlier files. The upgrade preserves existing manual grants, planner data and push subscriptions.

Check that the publication `supabase_realtime` includes `public.dayfold_changes` and row-level security is on. Only authenticated users can subscribe to their own revision numbers. Set `realtime: true` in the public deployment configuration to enable the live channel. Existing polling continues during connection failures. Reopen the app on all devices and check **Settings → Privacy & history**. Exercise an edit on two isolated test devices. Verify that sign-out clears the account copy and that a recent delivery still succeeds. The existing Cron job and reminder worker are reused.

See [Membership](MEMBERSHIP.md) to appoint the operator, enable optional Stripe billing and configure public sign-in. [Calendar access and sharing](../CONNECTIONS.md) use separate provider approvals. Test these integrations on a staging project before inviting users.

## Deploy both services together

Use a dedicated, empty hosted project with the Data API and Vault enabled. Sign in to the [Supabase dashboard](https://supabase.com/dashboard) and copy its 20-letter project reference. Have an HTTPS support URL or monitored email address ready for the push service. Check the project's plan before creating any resources.

**Already ran migrations in the Dashboard SQL editor?** Before running `--apply` or `db push`, check the [migration history](#1-connect-the-database). Manually executed SQL may still appear pending in the CLI.

The deployment tool uses Node 22 or later and Supabase CLI 3.8.0. In PowerShell, replace the example project reference, contact and site below. The first run checks the target, public API key, existing Vault entries, migrations and Auth configuration without applying changes.

```powershell
npx --yes supabase@3.8.0 login
$ref = 'abcdefghijklmnopqrst'
$site = 'https://example.org/dayfold/'
npm run deploy:cloud -- $ref $site
```

For a first deployment, supply the contact only in the current terminal. Push services receive this value. Use an HTTPS support page on a domain with no credentials, custom port, query or fragment, or use a monitored address such as `mailto:admin@example.org`. The tool generates the VAPID pair and scheduler token in memory. It uses the CLI's Vault settings to store them, reuses existing keys on subsequent runs and stops on a partial or mismatched Vault setup. A pre-existing deployment using Edge Function secrets should follow the manual path below.

```powershell
$env:DAYFOLD_VAPID_SUBJECT = 'https://example.org/support'
npm run deploy:cloud -- $ref $site --apply
```

This installs the migrations, configures exact sign-in URLs, enables confirmed email sign-in, deploys the worker, schedules Cron and invokes the dispatcher once. A due reminder can be delivered during the check. It checks the HTTP result, verifies that anonymous access is refused and prepares `config.js` and `sw.js` for publication. Review and publish those two files together. No privileged credential belongs in either file.

**Email links are the default.** The tool omits email templates unless you opt in to codes. With the default templates, open the sign-in link on the device and in the browser that requested it. The [built-in email service](https://supabase.com/docs/guides/auth/auth-smtp) only delivers to organization members. Free projects created on or after June 3, 2026 cannot edit [email templates](https://supabase.com/docs/guides/auth/auth-email-templates) while using that service.

**Optional email codes.** Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) in the Dashboard before inviting other users. Once SMTP is working, you can add `--email-codes` to both commands to replace the Magic Link and Confirm Signup templates with [Dayfold's code template](templates/sign-in.html). The tool does not configure SMTP or test inbox delivery.

```powershell
npm run deploy:cloud -- $ref $site --email-codes
npm run deploy:cloud -- $ref $site --email-codes --apply
```

**Account activation is separate.** Sign in, [grant Premium](#manage-premium-access) to that verified account, then choose **Check access → Start sync**. Enable **Settings → Enable background alerts** on each device. Test with [the live verification steps](#4-verify). The deployment tool never grants Premium, subscribes devices or uploads local tasks.

Existing personal project settings take precedence over a new hosted default. To switch projects, sync or export your current planner first, sign out, then use the project controls in Dayfold Premium.

The following sections cover manual deployment and administration.

## 1. Connect the database

Use an empty project or review the [migrations](migrations/) against a staging copy first. Use a current Supabase CLI that supports `--remote` and check the target in its output. [Supabase CLI reference](https://supabase.com/docs/reference/cli/supabase-db-push)

If you ran migration files manually, compare `supabase migration list --remote=YOUR_PROJECT_REF` with the SQL actually applied. For each missing history entry, verify that the entire corresponding file ran successfully before using [migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair) to mark that version applied. Repair changes migration history only. Confirm the dry run lists only pending changes before pushing.

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push --remote --dry-run
supabase db push --remote
```

Keep the Data API enabled for `public`. Leave `dayfold_private` out of the exposed schemas. The migrations create private tables with row-level security and no direct client grants. Anonymous sign-ins are rejected. The database derives ownership from the signed session and deletes the account's data when its Auth user is removed.

## 2. Configure sign-in

1. Set the Auth Site URL to your HTTPS Dayfold URL. Allow the exact redirect paths people open, including any deployment subpath or `index.html`. For local development, run `npm start` and add [the local server](http://127.0.0.1:4173/) to the development project's redirects. The [upstream app](https://tejeshdevdas-py.github.io/dayfold/) uses the `/dayfold/` subpath. Only allow deployments you trust with sign-in credentials. [Redirect URL guidance](https://supabase.com/docs/guides/auth/redirect-urls)
2. Enable email and require confirmation. Keep the default templates for email links. Open each link in the same browser and device that requested it. Dayfold uses PKCE. Configure custom SMTP before inviting users outside the project team. To switch to one-time codes after SMTP setup, put `{{ .Token }}` in **both** the Magic Link and Confirm Signup templates. [Email codes](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow) · [SMTP delivery](https://supabase.com/docs/guides/auth/auth-smtp)
3. If you want Google sign-in, configure the Google provider, register the callback URL shown by Supabase with Google, and set `google: true` in Dayfold. [Google provider setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
4. In Dayfold's connection settings or [config.js](../config.js), set `url` to the Project URL `https://YOUR_PROJECT_REF.supabase.co` and `publishableKey` to the project's modern `sb_publishable_…` key. When editing the file manually, replace the hosted site's URL check with your own redirect paths and remove `teamOnly` once external email delivery is configured. Legacy anon JWTs are unsupported. Leave `vapidKey` empty until push is ready. Redeploy the static client after changing its defaults and bump its service worker cache version.

The [client's content security policy](../index.html) permits network connections to its own origin and `https://*.supabase.co`. Dayfold loads the bundled Auth client from the same origin. Use the standard hosted Project URL. Custom API domains and local Supabase endpoints require changing both the client URL checks and CSP.

**Keep server credentials out of your web root, repository and browser.** Only the project URL, publishable key, public VAPID key and Google toggle belong in the static configuration. The database stores readable task data. Project administrators with privileged access can read it.

### Manage Premium access

**New and existing accounts start without Premium.** The migration keeps existing planners and device registrations. After the user signs in, copy their UUID from Authentication → Users. As the database owner, replace `USER_UUID` and run the following in the SQL editor to grant or renew 30 days. Use `null` in place of the expiry expression for indefinite access.

```sql
insert into dayfold_private.premium_accounts (user_id, expires_at)
values ('USER_UUID', now() + interval '30 days')
on conflict (user_id) do update set expires_at = excluded.expires_at;
```

To revoke access while preserving the planner, run this separately.

```sql
delete from dayfold_private.premium_accounts where user_id = 'USER_UUID';
```

Grants are manual. There is no payment processing. The signed-in user's `dayfold_premium()` reports current access. Without an active grant, `dayfold_read`, `dayfold_write` and `dayfold_subscribe` fail with SQLSTATE `42501`. Users can still call `dayfold_export()` to retrieve their own last synced planner or `null`, and `dayfold_unsubscribe` to remove a device.

On upgrades, apply the migrations first. For background reminders, redeploy the worker and rerun [schedule.sql](schedule.sql). The queue checks Premium when claiming jobs and again before dispatch. A notification already sent to a provider may still arrive after revocation.

## 3. Optional closed-app reminders

### Provision keys

Choose one method. Keep the same key pair across deployments. Changing the VAPID public key requires registering devices again.

**Vault setup script.** Enable Vault in the project. Provide these environment variables to Deno from a secure shell or secret manager.

| Name | Value |
| --- | --- |
| `DAYFOLD_PROJECT_URL` | Project HTTPS URL without a trailing slash |
| `DAYFOLD_VAPID_SUBJECT` | An HTTPS support page such as `https://example.org/support` or a monitored address such as `mailto:admin@example.org` |
| `DATABASE_URL` | Owner connection URI for the same project, direct or session pooler, with an encoded password and no query string |
| `DAYFOLD_DB_CA` | Optional PEM root certificate from the database settings when the issuer is not trusted locally |

```sh
deno run --config supabase/deno.json --allow-env --allow-net supabase/setup.ts
```

The script generates keys, writes five Vault entries in one transaction and prints only the public `vapidKey`. Existing names stop the transaction. Remove the database credentials from your shell when done. To recover the public key, view only `dayfold_vapid_public` in Vault.

**Manual setup.** Generate a pair using `npx web-push@4.0.0 generate-vapid-keys --json` in a private terminal. Generate a separate random 32-byte token encoded as 64 lowercase hexadecimal characters. Create these entries in the [Vault dashboard](https://supabase.com/docs/guides/database/vault).

| Vault name | Value |
| --- | --- |
| `dayfold_project_url` | Project HTTPS URL without a trailing slash |
| `dayfold_cron_secret` | Random token |
| `dayfold_vapid_public` | Public key |
| `dayfold_vapid_private` | Private key |
| `dayfold_vapid_subject` | HTTPS support URL or monitored `mailto:` address |

The worker can also use [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets) instead of loading the keys from Vault. In that case keep `dayfold_project_url` and `dayfold_cron_secret` in Vault for Cron. Set all four uppercase equivalents of the last four rows together with `supabase secrets set --env-file PATH_TO_PRIVATE_FILE`. The Cron token must match in both places. Keep that file outside your site and source tree. Partial function configuration fails closed.

### Deploy and schedule

```sh
supabase functions deploy dayfold-reminders --remote=YOUR_PROJECT_REF --no-verify-jwt --use-api
```

The handler checks a dedicated bearer secret with a constant-time comparison. It rejects requests without that secret and ignores request bodies. Only its server credentials can claim or acknowledge deliveries or load the optional Vault configuration. The platform supplies those credentials. [Function authentication](https://supabase.com/docs/guides/functions/auth) · [Deployment](https://supabase.com/docs/guides/functions/deploy)

Run [schedule.sql](schedule.sql) as `postgres` in the project's SQL editor. It enables Cron and pg_net, installs the configuration RPC and schedules a single job named `dayfold-reminders`. It checks every minute and invokes the worker only when a delivery is due. Run `select cron.unschedule('dayfold-reminders');` to stop it. [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

Set `vapidKey` to the 87-character **public** key, then enable notifications on each device. Supported subscription destinations are explicitly limited to Google FCM, Mozilla, Apple Web Push and Windows notification URLs matching the rules in the migration and worker. To add a provider, review its destinations and update both allowlists. Redirects are rejected. The worker uses [web-push](https://github.com/web-push-libs/web-push) for message encryption and signing.

## 4. Verify

A successful Cron run confirms that the scheduler ran. To test the worker, run [check-delivery.sql](check-delivery.sql) once and copy the returned request ID. In a separate transaction, replace `REQUEST_ID` in the query below. Allow a few seconds for the response. Expect HTTP 200 without a timeout. This check can dispatch due reminders. It does not create test accounts or contact an arbitrary endpoint.

```sql
select status_code, timed_out, error_msg is not null as failed
from net._http_response where id = REQUEST_ID;
```

Run [planner.sql](tests/planner.sql) only on a fresh, **disposable** migrated database as `postgres`. It creates two temporary test accounts and rolls back. The tests cover account isolation, Premium grants, expiry, revocation, backup access, stale revisions, subscription ownership, scheduling, retries and cleanup. The Deno tests generate encrypted requests in memory using a fake provider. They send no messages.

```sh
psql -v ON_ERROR_STOP=1 -f supabase/tests/planner.sql
deno check --config supabase/deno.json supabase/functions/dayfold-reminders/index.ts supabase/setup.ts
deno test --config supabase/deno.json --allow-env supabase/tests/worker_test.ts
```

For the database test, point `psql` at the disposable instance using its usual connection environment variables. After deployment, sign in on two browsers with the same Premium test account, create a task on one and verify it appears on the other. Schedule a real task a few minutes ahead and close the subscribed client. Confirm delivery and check that completing another scheduled task before its reminder prevents delivery. Check Cron history and Edge Function status codes if a reminder is missing. Avoid logging subscription URLs, payloads, request headers and secrets.

## Data and delivery behavior

- `dayfold_read()` returns the account's document and revision. `dayfold_write(expected_revision, new_planner)` checks that revision under a row lock. A stale write returns `ok: false` and the current revision. The document and pending reminders change together in a single transaction. The database accepts up to 8 MiB of serialized JSON.
- `dayfold_subscribe(subscription)` accepts the browser's subscription JSON for up to ten devices per account. `dayfold_unsubscribe(endpoint)` removes only the calling account's device and its pending deliveries.
- An active, timed task uses the recorded IANA time zone, then subtracts the reminder minutes. Samples, completed tasks and trash are skipped. The encrypted message contains the task ID, title and reminder timestamp. Notification previews may show the title.
- The worker claims up to 24 device deliveries per minute, in groups of six. Temporary failures retry up to five total attempts within 15 minutes. HTTP 404 and 410 retire the subscription. A stalled worker's lease expires after two minutes. A send already in flight can arrive after an edit. Network failures and operating-system policies can delay or prevent delivery.
- Monitor queue latency, authentication rate limits and resource usage before opening registration broadly. Increase capacity for larger deployments. Changes made while offline take effect on the server only after the client syncs.
