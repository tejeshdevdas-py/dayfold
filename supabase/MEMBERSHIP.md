# Membership and project monitoring

Apply the [database migrations](README.md#1-connect-the-database) in order, through [billing processing](migrations/20261227000007_billing_processing.sql). Manual [Premium grants](README.md#manage-premium-access) and owner insights work without Stripe. With billing unavailable, the client displays the project's existing access and offers no checkout.

## Project owner

Check the operator's confirmed account UUID in Authentication → Users. As the database owner, replace the placeholder and run this once in the SQL editor.

```sql
insert into dayfold_private.membership_owner(user_id) values ('VERIFIED_USER_UUID');
```

Only one account can occupy this slot. To revoke access, delete this row as the database owner. The role grants visibility into project totals and does not grant Premium. The browser cannot set a role, grant Premium or change a Stripe binding. The membership tables use row-level security with no client policies or direct API grants.

Open **Settings → Membership → Owner dashboard**. The account count includes registered Auth users. Premium counts distinct accounts with current access. Saved revisions totals the revision counters of existing cloud planners. Delivery metrics count provider acceptance, retries, expired subscriptions and discarded attempts from the migration onward. A redelivered lease that has already been processed adds no counts. The queue includes pending reminders even if the owner's access has expired. If delays rise, check Cron, Edge Function availability and delivery retries. Only aggregate values reach this view. Dayfold sends no usage events or error reports to an analytics provider.

## Optional Stripe subscriptions

Use an isolated Stripe sandbox and Supabase project first. Give each environment its own customers, signing secret and price. Keep private keys in the Edge Function secrets manager. Never place them in client settings, logs, source control or screenshots.

1. Create a fixed recurring Stripe Price of **US$4.99 per month** with per-unit licensed billing, quantity one and no built-in trial. Checkout gives first-time subscribers a [14-day trial](https://docs.stripe.com/payments/checkout/free-trials) with a payment method. The subscription renews automatically every month after the trial until canceled. The browser cannot choose a price, customer, trial length or return URL.
2. In [Stripe Customer Portal](https://docs.stripe.com/customer-management/configure-portal), enable invoice history, payment updates and cancellation at period end. Keep product switching off. Use Stripe's default hosted domains. Configure trial reminders, receipts and the operator's business and tax settings before going live.
3. Configure a [Stripe snapshot webhook](https://docs.stripe.com/webhooks) at `https://PROJECT_REF.supabase.co/functions/v1/dayfold-billing` for this account. Select `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid` and `invoice.payment_failed`.
4. Configure the following secrets in the Supabase project.

| Secret | Value |
| --- | --- |
| `DAYFOLD_SITE_URL` | Exact public HTTPS site URL including its deployment path, without query or fragment |
| `DAYFOLD_STRIPE_KEY` | Stripe secret or restricted key with access to prices, customers, subscription and invoice reads, Checkout sessions and portal sessions |
| `DAYFOLD_STRIPE_PRICE` | The recurring `price_…` ID |
| `DAYFOLD_STRIPE_WEBHOOK_SECRET` | This endpoint's `whsec_…` signing secret |
| `DAYFOLD_CHECKOUT_MODE` | Leave unset to disable new checkout. Set exactly `test` for sandbox keys or `live` for production keys when ready. |

5. From the repository root, deploy the handler. If deploying through the Dashboard editor, include both `index.ts` and `billing.mjs`, and turn off gateway JWT verification for this function. The handler authenticates the two request types separately.

```sh
supabase functions deploy dayfold-billing --remote=YOUR_PROJECT_REF --no-verify-jwt --use-api
```

The shared endpoint verifies browser tokens against Supabase Auth and verifies Stripe's timestamped signature over the raw body. It rejects anonymous and unconfirmed accounts. A verified webhook causes a fresh [subscription lookup](https://docs.stripe.com/api/subscriptions/list) against the customer's stored binding. An earlier webhook cannot overwrite a concurrent change without fetching current data again. The handler grants a full paid period only when the matching subscription’s latest invoice is paid. A verified trial ends on Stripe’s trial end date. Stripe can [prepare a draft before collecting payment](https://docs.stripe.com/billing/invoices/subscription). Dayfold allows up to two hours from the cycle boundary for an unattempted, automatically collected draft renewal. The previous paid period or trial must have ended at that exact boundary on the same subscription. Repeated deliveries cannot extend this deadline. Failed payments, pauses and immediate cancellations end subscription access. A separate manual grant remains valid.

6. In the sandbox, set `DAYFOLD_CHECKOUT_MODE=test` with a test key and enable the client setting `billing: true`. Test checkout, returning before checkout completes, [invoice payment](https://docs.stripe.com/billing/subscriptions/webhooks), the pending renewal window, renewal, payment failure, cancellation and repeated webhook deliveries. Verify that **Settings → Membership → Refresh access** recovers a missing webhook and the portal lists invoices.
7. Leave production checkout disabled until the sandbox flow passes. To open subscriptions, set `DAYFOLD_CHECKOUT_MODE=live` with a live Stripe key, the matching production price and webhook secret. Enable `billing: true` in the public configuration and bump the service worker cache version when publishing the change. Starting sync still requires an explicit planner choice. Stripe handles card data outside Dayfold. Cancel subscriptions before removing Auth users so customers retain a way to manage payments.

**Pause new subscriptions** by unsetting `DAYFOLD_CHECKOUT_MODE`. A missing, invalid or mismatched mode blocks new checkout requests at the server. Keep the Stripe credentials and public billing UI enabled for existing customers so they can open the portal, cancel or download invoices. Webhooks and refresh continue working. The public `billing` flag only controls visibility. If an open Checkout link also needs to be closed, [expire the existing session in Stripe](https://docs.stripe.com/api/checkout/sessions/expire).

**Review changed terms** before checkout. Starting in 4.0.2, the client sends the trial eligibility shown to the user as the boolean `expectedTrial`. Only the server determines eligibility. If a webhook was missed and the offer changed, the function updates the saved membership and returns HTTP 409 so the user can review it again. HTTP 422 means an open checkout session has incompatible or unknown terms. Expire that session in Stripe or wait until it expires. Subscriptions to unrelated Stripe products do not consume the Dayfold trial.

**Recover a missed webhook** with **Refresh access**. The signed-in `refresh` action reads the immutable Stripe customer binding for that session, fetches current subscription details and updates the database with the same revision checks used by webhooks. It never creates a Stripe customer, checkout session or payment. An unlinked account makes no Stripe request. When Stripe settings are incomplete, both `status` and `refresh` return `{ "enabled": false }` without calling remote services or returning account details.

## Optional provider login

Enable the desired [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) or [Apple](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple) provider in Supabase Auth. Register its Supabase callback with the provider and allow the exact Dayfold return paths in Auth settings. Store provider credentials in Supabase only. Set the corresponding public `google` or `apple` flag in `config.js` or select the configured provider when entering a personal project. Refresh the service worker cache version on redeploy. Configure [SMTP](https://supabase.com/docs/guides/auth/auth-smtp) and set `teamOnly: false` for public email signup.

## Offline verification

```sh
node --test tests/billing.test.cjs tests/membership.test.cjs
node tests/membership-browser.cjs
deno check --config supabase/deno.json supabase/functions/dayfold-billing/index.ts
```

These tests use simulated Auth, Stripe and browser responses, with a disposable PGlite database for privilege and entitlement checks. A successful local run does not verify production credentials, provider callbacks or live charges.
