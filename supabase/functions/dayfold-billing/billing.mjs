// The browser may reject a changed offer but never choose its terms.
// Stripe customer IDs, prices, return URLs and access decisions stay server-side.
import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

const stripeVersion = "2026-12-16.endive";
const customerPattern = /^cus_[A-Za-z0-9]{1,128}$/;
const relevant = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
]);

async function body(req, limit) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error();
  const chunks = [];
  let length = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Buffer.concat(chunks);
    length += chunk.value.length;
    if (length > limit) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(chunk.value);
  }
}

function signedEvent(raw, signature, secret) {
  const fields = signature.split(",").map((part) => part.trim());
  const timestamp = fields.find((part) => /^t=\d{10}$/.test(part))?.slice(2);
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return null;
  const expected = createHmac("sha256", secret).update(timestamp + ".").update(raw).digest();
  const verified = fields.some((part) =>
    /^v1=[a-f0-9]{64}$/.test(part) && timingSafeEqual(expected, Buffer.from(part.slice(3), "hex"))
  );
  return verified ? JSON.parse(raw.toString("utf8")) : null;
}

function offer(price, config) {
  return price?.id === config.price && price.livemode === config.live &&
    price.currency === "usd" && price.unit_amount === 499 && price.billing_scheme === "per_unit" &&
    price.recurring?.interval === "month" && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === "licensed" && !price.transform_quantity && !price.custom_unit_amount;
}

function services(env, send, config) {
  const base = env("SUPABASE_URL");
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)) throw new Error();
  async function request(url, headers, data) {
    const res = await send(url, {
      method: data ? "POST" : "GET",
      headers,
      body: data,
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error();
    }
    return await res.json();
  }
  async function auth(bearer) {
    const key = JSON.parse(env("SUPABASE_PUBLISHABLE_KEYS") || "{}").default || env("SUPABASE_ANON_KEY");
    if (!key || !/^Bearer [A-Za-z0-9_.-]+$/.test(bearer || "")) return null;
    const user = await request(base + "/auth/v1/user", { apikey: key, authorization: bearer });
    return !user.is_anonymous && user.email_confirmed_at &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(user.id)
      ? user.id
      : null;
  }
  function rpc(name, data) {
    const key = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}").default ||
      env("SUPABASE_SERVICE_ROLE_KEY");
    if (!key) throw new Error();
    const headers = { apikey: key, "content-type": "application/json" };
    if (!key.startsWith("sb_secret_")) headers.authorization = "Bearer " + key;
    return request(base + "/rest/v1/rpc/dayfold_billing_" + name, headers, JSON.stringify(data));
  }
  function stripe(path, data, idempotency) {
    const headers = { authorization: "Bearer " + config.key, "Stripe-Version": stripeVersion };
    if (idempotency) headers["Idempotency-Key"] = idempotency;
    if (data) headers["content-type"] = "application/x-www-form-urlencoded";
    return request("https://api.stripe.com/v1/" + path, headers, data && new URLSearchParams(data));
  }
  return { auth, rpc, stripe };
}

// Automatic cycle invoices can still be drafts when Stripe starts a new
// period. Anchor the allowance to the cycle, never to the delivery time.
// Postgres separately verifies continuity with the last paid or trial period.
function processingDeadline(sub, item) {
  const invoice = sub.latest_invoice;
  const start = item.current_period_start;
  const deadline = start + 2 * 60 * 60;
  if (
    !Number.isSafeInteger(start) || start <= 0 ||
    !Number.isSafeInteger(item.current_period_end) || item.current_period_end < deadline ||
    (sub.cancel_at != null && (!Number.isSafeInteger(sub.cancel_at) || sub.cancel_at < deadline)) ||
    sub.collection_method !== "charge_automatically" || invoice?.status !== "draft" ||
    invoice.billing_reason !== "subscription_cycle" || invoice.collection_method !== sub.collection_method ||
    invoice.livemode !== sub.livemode || invoice.customer !== sub.customer || invoice.currency !== "usd" ||
    invoice.auto_advance !== true || invoice.attempt_count !== 0 || invoice.attempted !== false ||
    !Number.isSafeInteger(invoice.created) || invoice.created < start || invoice.created >= deadline
  ) return null;
  return deadline;
}

// Re-fetch instead of trusting the order or payload of webhook deliveries.
// This also catches prior subscriptions before offering anyone a second trial.
async function subscriptions(api, customer, config) {
  if (!customerPattern.test(customer)) throw new Error();
  const list = await api.stripe(
    "subscriptions?customer=" + customer + "&status=all&limit=100&expand%5B%5D=data.latest_invoice",
  );
  if (list.has_more || !Array.isArray(list.data)) throw new Error();
  const records = list.data.filter((s) =>
    s.customer === customer && s.livemode === config.live &&
    s.items?.data?.some((i) => i.price?.id === config.price)
  );
  const ongoing = records.filter((s) => !["canceled", "incomplete_expired"].includes(s.status));
  const sub = ongoing.find((s) => ["active", "trialing"].includes(s.status)) || ongoing[0] || records[0];
  const item = sub?.items.data[0];
  if (sub && !/^sub_[A-Za-z0-9]{1,128}$/.test(sub.id)) throw new Error();
  const eligible = sub && !sub.items.has_more && sub.items.data.length === 1 && item.quantity === 1 &&
    offer(item.price, config) && !sub.pause_collection;
  let state = sub?.status || "none";
  if (["active", "trialing"].includes(state) && !eligible) state = "paused";
  let expires = null;
  if (state === "active" && sub.latest_invoice?.status !== "paid") {
    const deadline = processingDeadline(sub, item);
    state = deadline ? "processing" : "past_due";
    if (deadline) expires = new Date(deadline * 1000).toISOString();
  }
  if (state === "active" || state === "trialing") {
    let end = state === "trialing" ? sub.trial_end : item.current_period_end;
    if (sub.cancel_at) end = Math.min(end, sub.cancel_at);
    if (!Number.isSafeInteger(end) || end <= 0) throw new Error();
    expires = new Date(end * 1000).toISOString();
  }
  return {
    ongoing: ongoing.length > 0,
    snapshot: {
      subscription_key: sub?.id ?? null,
      new_state: state,
      expires,
      canceling: !!(sub?.cancel_at_period_end || sub?.cancel_at),
      used_trial: records.some((s) => s.status !== "incomplete_expired"),
    },
  };
}

async function reconcile(api, customer, config, initial, initialSnapshot) {
  for (let i = 0; i < 3; i++) {
    const account = i === 0 && initial
      ? initial
      : await api.rpc("account", { lookup_customer: customer });
    if (!account) return false; // Other Stripe products use this account too.
    const snapshot = i === 0 && initialSnapshot
      ? initialSnapshot
      : (await subscriptions(api, customer, config)).snapshot;
    if (
      await api.rpc("subscription", {
        customer_key: customer,
        expected_revision: account.revision,
        ...snapshot,
      })
    ) return true;
  }
  throw new Error();
}

async function checkout(api, user, config, expectedTrial) {
  let account = await api.rpc("account", { user_key: user });
  if (account.premium || expectedTrial !== !account.trialUsed) return { status: 409 };
  if (!account.customer) {
    const customer = await api.stripe("customers", {}, "dayfold-customer-" + account.seed);
    if (!customerPattern.test(customer.id) || customer.livemode !== config.live) throw new Error();
    account = await api.rpc("account", { user_key: user, link_customer: customer.id });
  }
  const { customer, seed } = account;
  if (!customerPattern.test(customer)) throw new Error();
  // Read sessions before subscriptions so a checkout completed in between
  // cannot cause a second subscription to be started.
  const sessions = await api.stripe("checkout/sessions?customer=" + customer + "&limit=1");
  const last = sessions.data[0];
  const { ongoing, snapshot } = await subscriptions(api, customer, config);
  if (ongoing || (!account.trialUsed && snapshot.used_trial)) {
    // A missed webhook changed access or eligibility. Update the membership
    // before asking the customer to review the current plan in a fresh dialog.
    await reconcile(api, customer, config, account, snapshot);
    return { status: 409 };
  }
  const trial = !account.trialUsed && !snapshot.used_trial;
  if (account.premium || expectedTrial !== trial) return { status: 409 };
  const trialDays = trial ? "14" : "0";
  if (last?.status === "open") {
    // Never hand out an older link if the offer was changed or is unknown.
    if (
      last.client_reference_id !== seed || last.mode !== "subscription" ||
      last.customer !== customer || last.livemode !== config.live ||
      last.metadata?.dayfold_price !== config.price || last.metadata?.dayfold_trial_days !== trialDays
    ) return { status: 422 };
    return { url: last.url };
  }
  const params = {
    mode: "subscription",
    customer,
    client_reference_id: seed,
    "metadata[dayfold_price]": config.price,
    "metadata[dayfold_trial_days]": trialDays,
    currency: "usd",
    "line_items[0][price]": config.price,
    "line_items[0][quantity]": "1",
    payment_method_collection: "always",
    "adaptive_pricing[enabled]": "false",
    success_url: config.site,
    cancel_url: config.site,
  };
  if (trial) params["subscription_data[trial_period_days]"] = trialDays;
  const result = await api.stripe(
    "checkout/sessions",
    params,
    "dayfold-checkout-" + seed + "-" + (last?.id || "first"),
  );
  return { url: result.url };
}

export async function run(req, env, send = fetch) {
  const headers = { "cache-control": "no-store", vary: "Origin" };
  const reply = (value, status = 200) => Response.json(value, { status, headers });
  const fail = (status) => reply({ error: "Billing request unavailable" }, status);
  try {
    const site = env("DAYFOLD_SITE_URL");
    const key = env("DAYFOLD_STRIPE_KEY");
    const secret = env("DAYFOLD_STRIPE_WEBHOOK_SECRET");
    const price = env("DAYFOLD_STRIPE_PRICE");
    const signature = req.headers.get("stripe-signature");
    if (!signature) {
      const url = new URL(site);
      if (
        url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        req.headers.get("origin") !== url.origin
      ) return fail(403);
      headers["access-control-allow-origin"] = url.origin;
      headers["access-control-allow-headers"] = "authorization, apikey, content-type, x-client-info";
      headers["access-control-allow-methods"] = "POST, OPTIONS";
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    }
    if (req.method !== "POST") return fail(405);
    const mode = /^(?:sk|rk)_(live|test)_[a-zA-Z0-9]+$/.exec(key)?.[1];
    const configured = !!mode &&
      /^whsec_[A-Za-z0-9]+$/.test(secret) && /^price_[A-Za-z0-9]+$/.test(price);
    // Selling subscriptions requires a separate server-side opt-in. Existing
    // customers still need cancellation, invoicing and entitlement updates.
    const enabled = configured && env("DAYFOLD_CHECKOUT_MODE") === mode;
    const config = { site, key, price, live: mode === "live" };
    if (signature) {
      if (!configured) return fail(503);
      let event;
      try {
        event = signedEvent(await body(req, 1048576), signature, secret);
      } catch {
        return fail(400);
      }
      if (!event || event.livemode !== config.live || event.account) return fail(400);
      const customer = event.data?.object?.customer;
      if (relevant.has(event.type) && customerPattern.test(customer)) {
        await reconcile(services(env, send, config), customer, config);
      }
      return reply({ received: true });
    }
    let action, expectedTrial;
    try {
      ({ action, expectedTrial } = JSON.parse((await body(req, 1024)).toString("utf8")));
    } catch {
      return fail(400);
    }
    if (!["status", "refresh", "portal", "checkout"].includes(action)) return fail(400);
    if (!configured) {
      // No account information is returned and no remote lookup is needed.
      if (action === "status" || action === "refresh") return reply({ enabled: false });
      return fail(503);
    }
    if (action === "checkout" && !enabled) return fail(503);
    if (action === "checkout" && typeof expectedTrial !== "boolean") return fail(400);
    const api = services(env, send, config);
    const user = await api.auth(req.headers.get("authorization")).catch(() => null);
    if (!user) return fail(401);
    if (action === "refresh") {
      const account = await api.rpc("account", { user_key: user });
      const linked = customerPattern.test(account.customer);
      const refreshed = linked && await reconcile(api, account.customer, config, account);
      return reply({ enabled, portal: linked, refreshed });
    }
    if (action === "status" && !enabled) return reply({ enabled: false, portal: true });
    let url;
    if (action === "portal") {
      const { customer } = await api.rpc("account", { user_key: user });
      if (!customerPattern.test(customer)) return fail(409);
      url = (await api.stripe("billing_portal/sessions", { customer, return_url: site })).url;
    } else {
      const item = await api.stripe("prices/" + price);
      const available = !!item.active && offer(item, config) && item.recurring.trial_period_days == null;
      if (action === "status") return reply({ enabled: available, portal: true });
      if (!available) return fail(503);
      const session = await checkout(api, user, config, expectedTrial);
      if (session.status) return fail(session.status);
      url = session.url;
    }
    const origin = action === "portal" ? "https://billing.stripe.com" : "https://checkout.stripe.com";
    if (new URL(url).origin !== origin) return fail(502);
    return reply({ url });
  } catch {
    // Never echo OAuth tokens, financial records, Stripe URLs or raw failures.
    return fail(503);
  }
}
